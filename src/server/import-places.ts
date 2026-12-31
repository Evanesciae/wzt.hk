import { loadPlaces } from './place-data.ts';

type Source = { table: string; key: string };
type Node = Source & { id: string; kind: 'place' | 'trip' | 'event'; name: string };
type Link = { from: Source; relation: string; to: Source };

// Only create missing candidates. A reviewed source can already point to a different
// entity, so resolve both endpoints from the saved mappings when inserting links.
const insertEntities = `
  INSERT INTO entities (id, kind, name)
  SELECT json_extract(value,'$.id'), json_extract(value,'$.kind'), json_extract(value,'$.name')
  FROM json_each(?) WHERE NOT EXISTS (
    SELECT 1 FROM entity_sources
    WHERE source_table=json_extract(value,'$.table') AND source_id=json_extract(value,'$.key')
  )
  ON CONFLICT(id) DO NOTHING`;

const insertSources = `
  INSERT INTO entity_sources (source_table, source_id, entity_id, fingerprint)
  SELECT json_extract(value,'$.table'), json_extract(value,'$.key'), json_extract(value,'$.id'),
    json_array(json_extract(value,'$.id'),json_extract(value,'$.name'))
  FROM json_each(?) WHERE true
  ON CONFLICT(source_table,source_id) DO NOTHING`;

const insertLinks = `
  INSERT INTO entity_links (from_id, relation, to_id, evidence)
  SELECT a.entity_id, json_extract(value,'$.relation'), b.entity_id, value
  FROM json_each(?)
  JOIN entity_sources a ON a.source_table=json_extract(value,'$.from.table') AND a.source_id=json_extract(value,'$.from.key')
  JOIN entity_sources b ON b.source_table=json_extract(value,'$.to.table') AND b.source_id=json_extract(value,'$.to.key')
  WHERE a.entity_id <> b.entity_id
  ON CONFLICT(from_id,relation,to_id) DO NOTHING`;

// Explicit offline import only. The places page reads the source tables independently.
export async function importPlaces(db: D1Database) {
  const nodes = new Map<string, Node>();
  const edges = new Map<string, Link>();
  function source(table: string, key: string, id: string, kind: Node['kind'], name: string): Source {
    nodes.set(table + ':' + key, { table, key, id, kind, name });
    return { table, key };
  }
  function link(from: Source, relation: string, to: Source) {
    const edge = { from, relation, to };
    edges.set(JSON.stringify(edge), edge);
  }
  for (const place of await loadPlaces(db)) {
    const id = 'place:' + place.key;
    if (place.kind === 'saved') {
      source('city_places', place.key.slice('saved:'.length), id, 'place', place.name);
      continue;
    }
    const airport = place.kind === 'airport'
      ? source('airports', place.key.slice('airport:'.length), id, 'place', place.name)
      : undefined;
    for (const ref of place.refs) {
      if (ref.kind === 'saved') continue;
      const table = ref.kind === 'trip' ? 'trips' : ref.kind === 'flight' ? 'flights' : 'travel_events';
      const parent = source(table, ref.id, ref.kind + ':' + ref.id, ref.kind === 'trip' ? 'trip' : 'event', ref.title);
      if (ref.tripId) {
        const trip = source('trips', ref.tripId, 'trip:' + ref.tripId, 'trip', ref.tripTitle || ref.tripId);
        link(trip, 'has_event', parent);
      }
      // A single event can supply two distinct places. Namespace its derived
      // endpoints by role, keeping the original row ID stable across title edits.
      const endpoint = airport ?? source(table + '.' + ref.role, ref.id, id, 'place', place.name);
      link(parent, ref.role, endpoint);
    }
  }

  const added = { entities: 0, sources: 0, links: 0 };
  const rows = [...nodes.values()];
  const links = [...edges.values()];
  for (let i = 0; i < rows.length; i += 50) {
    const chunk = JSON.stringify(rows.slice(i, i + 50));
    const [entities, sources] = await db.batch([
      db.prepare(insertEntities).bind(chunk),
      db.prepare(insertSources).bind(chunk),
    ]);
    added.entities += Number(entities.meta.changes);
    added.sources += Number(sources.meta.changes);
  }
  for (let i = 0; i < links.length; i += 50) {
    const result = await db.prepare(insertLinks).bind(JSON.stringify(links.slice(i, i + 50))).run();
    added.links += Number(result.meta.changes);
  }
  return added;
}
