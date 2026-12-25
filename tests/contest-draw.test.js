// The prize draw behind the presentation link, with a made-up Firestore: node tests/contest-draw.test.js
// Nothing leaves this computer: every fetch is answered here, and an unknown address fails the test.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cd-')), 'w.mjs');
fs.copyFileSync(path.join(__dirname, '../contest-api/src/index.js'), tmp);
const s = stringValue => ({ stringValue }), t = booleanValue => ({ booleanValue }), KEY = 'k'.repeat(43);
const voter = (name, city, o = {}) => ({ name: s(name), city: s(city), email: s('secret@example.com'), votedAt: s('2026-12-20'), ...o });
const db = {
  'contestConfig/vote': { open: t(true), testing: t(false) },
  'contestInstructors/0500000009': { name: s('מרקיד לדוגמה') },
  'contestVoters/0500000001': voter('דנה כהן', 'חולון'), 'contestVoters/0500000002': voter('יוסי לוי', 'חיפה'),
  'contestVoters/0500000003': voter('ג׳ון סמית', 'צרפת'), 'contestVoters/33600000000': voter('Jean Petit', 'Paris'),
  'contestVoters/0500000009': voter('שם אחר', 'חולון'), 'contestVoters/0500000008': voter('מרקיד לדוגמה', 'חולון'),
  'contestVoters/0500000007': voter('רק בדיקה', 'חולון', { test: t(true) }), 'contestVoters/0500000006': { name: s('לא הצביע'), city: s('חולון') }
};
let hits = {}, tick = 0;
global.fetch = async (url, o = {}) => {
  const j = (b, status = 200) => new Response(JSON.stringify(b), { status });
  if (url.includes('signInWithPassword')) return j({ idToken: 'bot', expiresIn: '3600' });
  assert.strictEqual(o.headers.Authorization, 'Bearer bot');
  if (url.endsWith(':commit')) { const k = JSON.parse(o.body).writes[0].update.name; assert(k.includes('contestVoteLimits')); hits[k] = (hits[k] || 0) + 1; return j({ writeResults: [{ transformResults: [{ integerValue: String(hits[k]) }] }] }); }
  const k = url.split('/documents/')[1].split('?')[0];
  if (o.method === 'PATCH') { assert(k.startsWith('contestWinners/') && url.includes('exists=false')); if (db[k]) return j({}, 409); db[k] = JSON.parse(o.body).fields; return j({}); }
  if (!k.includes('/')) return j({ documents: Object.keys(db).filter(x => x.startsWith(k + '/')).map(x => ({ name: 'x/' + x, fields: db[x] })) });
  return db[k] ? j({ fields: db[k], updateTime: 't' + (++tick) }) : j({}, 404);
};
(async () => {
  const worker = (await import('file://' + tmp.replace(/\\/g, '/'))).default, env = { SESSION_SECRET: 'x'.repeat(40), CONTEST_BOT_PASSWORD: 'y', DRAW_KEY: KEY };
  const call = async (b, key = KEY, e = env, ip = '1.1.1.1') => { const r = await worker.fetch(new Request('https://w/api/contest/draw', { method: 'POST', headers: { 'CF-Connecting-IP': ip, ...(key ? { Authorization: 'Bearer ' + key } : {}) }, body: JSON.stringify(b) }), e); return [r.status, await r.json()]; };
  const rid = i => String(i).padStart(32, '0'), wins = () => Object.keys(db).filter(k => k.startsWith('contestWinners/'));
  let n = 0; const ok = (name, a, b) => { assert.deepStrictEqual(a, b, name); n++; };
  ok('no key', (await call({ act: 'hello' }, ''))[0], 401); ok('wrong key', (await call({ act: 'draw', rid: rid(1) }, 'z'.repeat(43)))[0], 401);
  ok('closed when no key is set', (await call({ act: 'hello' }, KEY, { ...env, DRAW_KEY: undefined }))[0], 503); ok('a short key is not accepted as set', (await call({ act: 'hello' }, 'abc', { ...env, DRAW_KEY: 'abc' }))[0], 503);
  ok('unknown act', (await call({ act: 'list' }))[0], 400); ok('a bad request id', (await call({ act: 'draw', rid: '../x' }))[0], 400);
  const h = await call({ act: 'hello' }); ok('only dancers in Israel who voted, short names', [h[0], h[1].trial, h[1].names.sort(), Object.keys(h[1]).sort()], [200, true, ['דנה כ׳', 'יוסי ל׳'], ['names', 'trial']]);
  const seen = new Set(); for (let i = 0; i < 25; i++) { const r = (await call({ act: 'draw', rid: rid(i) }, KEY, env, '2.2.2.2'))[1]; assert.deepStrictEqual([Object.keys(r).sort(), Object.keys(r.winner).sort(), r.trial], [['trial', 'winner'], ['city', 'name'], true]); seen.add(r.winner.name); }
  ok('trial: both can win, again and again, nothing saved', [[...seen].sort(), wins()], [['דנה כהן', 'יוסי לוי'], []]);
  db['contestConfig/vote'].open = t(false);
  const a = await call({ act: 'draw', rid: rid(1) }), again = await call({ act: 'draw', rid: rid(1) }); ok('closed: a real draw', [a[0], a[1].trial, wins().length], [200, false, 1]); ok('the same request gives the same winner', [again, wins().length], [a, 1]);
  const b = await call({ act: 'draw', rid: rid(2) }); ok('a winner is not drawn twice', [b[1].winner.name !== a[1].winner.name, wins().length], [true, 2]);
  ok('nobody left', (await call({ act: 'draw', rid: rid(3) }))[0], 409);
  assert(!/05\d{8}|secret@/.test(JSON.stringify([h, a, b]))); n++;
  delete db['contestInstructors/0500000009']; ok('no instructors list: no draw', (await call({ act: 'hello' }))[0], 503);
  let last; for (let i = 0; i < 61; i++) last = await call({ act: 'hello' }, 'z'.repeat(43), env, '3.3.3.3'); ok('guessing is limited', last[0], 429);
  console.log('contest-draw: ' + n + ' checks passed');
})().catch(e => { console.error(e); process.exit(1); });
