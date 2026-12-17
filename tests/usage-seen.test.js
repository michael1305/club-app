// The "count an opening" endpoint of contest-api, with a made-up Firestore: node tests/usage-seen.test.js
// Nothing leaves this computer: every fetch is answered here, and an unknown address fails the test.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'us-')), 'w.mjs');
fs.copyFileSync(path.join(__dirname, '../contest-api/src/index.js'), tmp);
const db = { 'members/staff123': { phone: { stringValue: '050-0000001' } }, 'staff/0500000001': { role: { stringValue: 'admin' } }, 'members/later123': { phone: { stringValue: '0500000002' } }, 'members/card1234': { createdAt: { stringValue: 'x' } } }, times = {}, limits = {};
let tick = 0, commits = 0;
const val = f => f && Number(f.integerValue || 0), key = n => n.split('/documents/')[1];
global.fetch = async (url, o = {}) => {
  const j = (b, status = 200) => new Response(JSON.stringify(b), { status });
  if (url.includes('signInWithPassword')) return j({ idToken: 'bot', expiresIn: '3600' });
  assert.strictEqual((o.headers || {}).Authorization, 'Bearer bot');
  if (url.endsWith(':commit')) {
    const w = JSON.parse(o.body).writes;
    if (w[0].update && w[0].update.name.includes('contestVoteLimits')) { const k = w[0].update.name; limits[k] = (limits[k] || 0) + 1; return j({ writeResults: [{ transformResults: [{ integerValue: String(limits[k]) }] }] }); }
    commits++;
    for (const x of w) { const k = key(x.delete || x.update.name), c = x.currentDocument || {};
      if ('exists' in c && c.exists !== !!db[k] || c.updateTime && c.updateTime !== times[k]) return j({}, 409); }
    for (const x of w) { const k = key(x.delete || x.update.name);
      if (x.delete) { delete db[k]; continue; }
      if (x.updateTransforms) { const d = db[k] = db[k] || {}; x.updateTransforms.forEach(t => { d[t.fieldPath] = { integerValue: String((val(d[t.fieldPath]) || 0) + Number(t.increment.integerValue)) }; }); }
      else db[k] = x.update.fields;
      times[k] = 't' + (++tick); }
    return j({ writeResults: [] });
  }
  const k = key(url).split('?')[0];
  return db[k] ? j({ fields: db[k], updateTime: times[k] }) : j({}, 404);
};
(async () => {
  const worker = (await import('file://' + tmp.replace(/\\/g, '/'))).default, env = { SESSION_SECRET: 'x'.repeat(40), CONTEST_BOT_PASSWORD: 'y' };
  const realNow = Date.now; let now = Date.parse('2026-12-17T10:00:00Z'); Date.now = () => now;
  const A = 'a'.repeat(32), B = 'b'.repeat(32);
  const hit = async (device, memberId) => { const r = await worker.fetch(new Request('https://w/api/seen', { method: 'POST', headers: { 'CF-Connecting-IP': '1.2.3.4' }, body: JSON.stringify({ device, memberId }) }), env); return [r.status, JSON.stringify(await r.json())]; };
  const day = d => ['opens', 'members', 'guests'].map(f => val((db['usageDays/' + d] || {})[f]) || 0).join('/');
  let n = 0; const ok = (name, a, b) => { assert.deepStrictEqual(a, b, name); n++; };
  ok('a new device counts', await hit(A), [200, '{"ok":true}']); ok('day: one guest', day('2026-12-17'), '1/0/1');
  now += 10 * 60e3; const before = commits; await hit(A); ok('the same visit is not counted twice', [day('2026-12-17'), commits], ['1/0/1', before]);
  await hit(A, 'card1234'); ok('signing in: one person, the same opening', day('2026-12-17'), '1/1/0');
  ok('the device doc is gone', db['usageDevices/' + A], undefined); ok('the member has one entry', [val(db['usageMembers/card1234'].n), val(db['usageMembers/card1234'].days)], [1, 1]);
  now += 60 * 60e3; await hit(A, 'card1234'); ok('an hour later: another opening, the same person', [day('2026-12-17'), val(db['usageMembers/card1234'].n)], ['2/1/0', 2]);
  now += 24 * 3600e3; await hit(A, 'card1234'); ok('the next day', [day('2026-12-18'), val(db['usageMembers/card1234'].n), val(db['usageMembers/card1234'].days)], ['1/1/0', 3, 2]);
  ok('a card that does not exist answers the same', await hit(B, 'nosuchcard'), [200, '{"ok":true}']); ok('and is counted as a device', [!!db['usageMembers/nosuchcard'], !!db['usageDevices/' + B]], [false, true]);
  now += 3600e3; await Promise.all([hit(B), hit(B)]); ok('two at the same moment: one counts', val(db['usageDevices/' + B].n), 2);
  now += 3600e3; await hit(B, 'card1234'); ok('a member on a second device', [val(db['usageMembers/card1234'].n), db['usageDevices/' + B]], [4, undefined]); ok('is not two people', day('2026-12-18'), '4/1/0');
  ok('a bad device id is refused', (await hit('../x'))[0], 400); ok('a path as a card id is not a member', (await hit(A, '../staff/1'))[0], 200);
  ok('only the expected fields are kept', Object.keys(db['usageMembers/card1234']).sort(), ['day', 'days', 'first', 'last', 'n']);
  const C = 'c1'.repeat(16), D = 'd1'.repeat(16), before2 = day('2026-12-18');
  ok('staff: the same answer', await hit(C, 'staff123'), [200, '{"ok":true}']); ok('staff are not counted', [day('2026-12-18'), db['usageMembers/staff123'], db['usageDevices/' + C]], [before2, undefined, undefined]);
  await hit(C); await hit(C, 'staff123'); ok('staff who were counted before signing in are taken out', [day('2026-12-18'), db['usageDevices/' + C]], [before2, undefined]);
  await hit(D, 'later123'); db['staff/0500000002'] = {}; now += 31 * 60e3; await hit(D, 'later123'); ok('someone who joined the staff is taken out', [day('2026-12-18'), db['usageMembers/later123']], [before2, undefined]);
  Object.keys(limits).forEach(k => { limits[k] = 1000; }); ok('too many from one address', (await hit(A))[0], 429);
  now = Date.parse('2026-12-19T22:30:00Z'); await hit('c'.repeat(32)); ok('the day changes at midnight in Israel', day('2026-12-20'), '1/0/1');
  Date.now = realNow; console.log(n + ' checks passed');
})().catch(e => { console.error(e); process.exit(1); });
