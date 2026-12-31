import { env } from 'cloudflare:workers';
import { kbCategories } from '../lib/content';
import { listPublicLinks } from '../lib/links';

type Scope = 'admin' | 'public';
type Hit = {
  kind: 'kb' | 'trip' | 'day' | 'event' | 'flight' | 'link' | 'ledger';
  id: string; anchor: string; title: string; meta: string; excerpt: string; draft: number;
};
const labels = { kb: '笔记', trip: '行程', day: '行程日', event: '活动', flight: '航班', link: '链接', ledger: '账本' };
const pageSize = 20;

// Request-local index. A single statement rebuilds the permitted rows and selects
// matches in the same D1 snapshot. No stale documents or write on a page request.
function indexSql(scope: Scope) {
  const visible = scope === 'public' ? 'WHERE t.draft=0' : '';
  const shared = `
    SELECT 'kb',n.id,'',n.title,n.summary,n.tags||' '||n.category||' '||coalesce(c.name,''),n.body,n.draft,n.updated_at,'','',''
    FROM kb_notes n LEFT JOIN categories c ON c.slug=n.category ${scope === 'public' ? 'WHERE n.draft=0' : ''}
    UNION ALL
    SELECT 'trip',t.id,'',t.title,t.destination,t.summary,t.body,t.draft,t.updated_at,'','',''
    FROM trips t ${visible}
    UNION ALL
    SELECT 'day',t.id,d.id,coalesce(nullif(d.title,''),d.city),t.title||' · '||d.city||
      CASE WHEN t.dates_tbd OR d.date='' THEN '' ELSE ' · '||d.date END,'','',t.draft,t.updated_at,'','',''
    FROM trip_days d JOIN trips t ON t.id=d.trip_id ${visible}
    UNION ALL
    SELECT 'event',t.id,e.id,e.title,t.title||' · '||d.city||
      CASE WHEN t.dates_tbd OR d.date='' THEN '' ELSE ' · '||d.date END,
      coalesce(e.location_address,'')||' '||CASE WHEN e.type='transit' AND json_valid(e.data)
        THEN coalesce(json_extract(e.data,'$.from'),'')||' '||coalesce(json_extract(e.data,'$.to'),'') ELSE '' END,
      coalesce(e.note,''),t.draft,t.updated_at,'','',''
    FROM travel_events e JOIN trip_days d ON d.id=e.day_id JOIN trips t ON t.id=d.trip_id ${visible}`;
  if (scope === 'admin') return shared + `
    UNION ALL
    SELECT 'ledger',id,'',title,category||' · '||status||' · '||executor,summary,content_md,0,updated_at,'','',''
    FROM deliverables`;
  // D1 limits the number of terms in each compound SELECT.
  return 'SELECT * FROM (' + shared + `)
    UNION ALL
    SELECT 'flight',f.id,'',trim(f.flight_number||'  '||f.from_airport||' → '||f.to_airport),
      a.city||' → '||b.city||' · '||CASE f.date_precision WHEN 'unknown' THEN '日期不详'
        WHEN 'month' THEN substr(f.date,1,7) ELSE f.date END,
      a.name||' '||b.name||' '||coalesce(f.airline_name,''),'',0,f.date,
      replace(replace(lower(f.flight_number),' ',''),'-',''),lower(f.from_airport),lower(f.to_airport)
    FROM flights f JOIN airports a ON a.code=f.from_airport JOIN airports b ON b.code=f.to_airport
    UNION ALL
    SELECT 'link',json_extract(value,'$.url'),'',json_extract(value,'$.title'),json_extract(value,'$.description'),
      json_extract(value,'$.url'),'',0,'','','','' FROM json_each(?4)`;
}

function href(hit: Hit, scope: Scope) {
  const id = encodeURIComponent(hit.id);
  if (hit.kind === 'link') return hit.id;
  if (hit.kind === 'flight') return `/flights/${id}/`;
  if (hit.kind === 'ledger') return `/admin/ledger/${id}`;
  const path = (hit.kind === 'kb' ? '/kb/' : '/travel/') + id;
  const anchor = hit.anchor ? '#' + hit.kind + '-' + encodeURIComponent(hit.anchor) : '';
  return (scope === 'admin' ? '/admin' + path : path + '/') + anchor;
}

async function search(scope: Scope, text: string, page: number) {
  const q = text.normalize('NFKC').trim().toLowerCase().slice(0, 100);
  if (!q) return { items: [], hasMore: false };
  const code = q.replace(/[\s-]/g, '');
  const sql = `WITH categories(slug,name) AS (
      SELECT json_extract(value,'$.slug'),json_extract(value,'$.title') FROM json_each(?3)
    ), documents(kind,id,anchor,title,meta,aliases,body,draft,stamp,number,origin,arrival) AS (
      ${indexSql(scope)}
    ), ranked AS (
      SELECT kind,id,anchor,title,substr(meta,1,150) meta,draft,stamp,
        CASE WHEN instr(lower(body),?1)>0 THEN substr(body,max(1,instr(lower(body),?1)-28),110) ELSE '' END excerpt,
        CASE WHEN ?2<>'' AND ?2 IN (number,origin,arrival) THEN 0
             WHEN lower(title)=?1 THEN 1 WHEN instr(lower(title),?1)>0 THEN 2
             WHEN instr(lower(meta),?1)>0 OR instr(lower(aliases),?1)>0 THEN 3
             WHEN instr(lower(body),?1)>0 THEN 4 END priority
      FROM documents
    )
    SELECT kind,id,anchor,title,meta,draft,excerpt FROM ranked WHERE priority IS NOT NULL
    ORDER BY priority,stamp DESC,kind,id,anchor LIMIT ${pageSize + 1} OFFSET ?`;
  const params: (string | number)[] = [q, code, JSON.stringify(kbCategories)];
  if (scope === 'public') params.push(JSON.stringify((await listPublicLinks()).map(({ data }) => data)));
  params.push((Math.max(1, Math.min(10000, Math.trunc(page) || 1)) - 1) * pageSize);
  const { results = [] } = await env.DB.prepare(sql).bind(...params).all<Hit>();
  const items = results.slice(0, pageSize).map(hit => ({
    type: labels[hit.kind], title: hit.title, draft: !!hit.draft, href: href(hit, scope),
    detail: [hit.meta, hit.excerpt.replace(/\s+/g,' ').trim()].filter(Boolean).join(' · '),
  }));
  return { items, hasMore: results.length > pageSize };
}

export const searchPublic = (q: string, page = 1) => search('public', q, page);
export const searchAdmin = (q: string, page = 1) => search('admin', q, page);
