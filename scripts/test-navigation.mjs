// Run after npm run build. This worker has no persistent storage, R2 or network access.
import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Miniflare, Response } from 'miniflare';

const config = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'));
const origin = 'https://example.test';
const password = randomBytes(24).toString('base64url');
const salt = randomBytes(16);
const mf = new Miniflare({
  modules: true, modulesRoot: 'dist/server', scriptPath: 'dist/server/' + config.main,
  compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  cf: false, d1Databases: ['DB'], kvNamespaces: ['SESSION'],
  bindings: {
    APP_TIME_ZONE: 'Asia/Hong_Kong',
    ADMIN_PASSWORD_HASH: ['pbkdf2-sha256', 100_000, salt.toString('base64url'),
      pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('base64url')].join('$'),
  },
  outboundService: () => new Response(null, { status: 502 }),
  serviceBindings: { ASSETS: () => new Response(null, { status: 404 }) },
});

try {
  const db = await mf.getD1Database('DB');
  for (const name of ['0001_initial', '0014_memes', '0015_deliverables', '0016_ntu', '0017_study']) {
    const schema = await readFile('migrations/' + name + '.sql', 'utf8');
    const statements = schema.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    await db.batch(statements.map(sql => db.prepare(sql)));
  }
  await db.batch([
    db.prepare(`INSERT INTO airports (code,name,city,country,lat,lng) VALUES
      ('CKG','江北','重庆','中国',29.72,106.64), ('HKG','香港','香港','中国',22.31,113.91)`),
    db.prepare(`INSERT INTO flights (id,date,flight_number,from_airport,to_airport,created_at,updated_at)
      VALUES ('sample-flight','2024-03-15','HK123','CKG','HKG','2024-03-15','2024-03-15')`),
    db.prepare(`INSERT INTO kb_notes (id,title,summary,category,created_at,updated_at,draft) VALUES
      ('test-note','视频测试笔记','镜头','ai-video','2024-03-15','2024-03-15',0),
      ('test-code','开发测试笔记','代码','development','2024-03-16','2024-03-16',0),
      ('draft','未发布笔记','草稿','ai-video','2024-03-17','2024-03-17',1)`),
    db.prepare(`INSERT INTO trips (id,title,destination,status,start_date,end_date,summary,updated_at,draft)
      VALUES ('test-trip','过去的行程','重庆','upcoming','2024-01-01','2024-01-02','','2024-01-01',0),
             ('draft','未发布行程','香港','upcoming','2099-01-01','2099-01-02','','2024-01-01',1)`),
    db.prepare(`INSERT INTO deliverables (id,title,category,executor,status,summary,created_at,updated_at)
      VALUES ('record','测试记录','课程','Muse','进行中','内容','2024-01-01','2024-01-01')`),
    db.prepare("INSERT INTO ntu_courses(id,name,code,updated_at) VALUES ('local:test','测试课程','','2024-01-01')"),
    db.prepare("INSERT INTO study_folders(id,course_id,name,created_at) VALUES ('week','local:test','第一周','2024-01-01')"),
    db.prepare(`INSERT INTO study_sources(id,course_id,folder_id,kind,title,updated_at)
      VALUES ('exercise','local:test','week','assignment','作业','2024-01-01')`),
  ]);
