// The "update Micropay" endpoint of contest-api, with a made-up Firestore and Micropay: node tests/mailing-micropay.test.js
// Nothing leaves this computer: every fetch is answered here, and an unknown address fails the test.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-')), 'w.mjs');
fs.copyFileSync(path.join(__dirname, '../contest-api/src/index.js'), tmp);
const S = v => ({ stringValue: v }), B = v => ({ booleanValue: v });
const ok = { marketingConsent: B(true), consentText: S('מאשר SMS ומייל') };
const MEMBERS = {
  good: { ...ok, phone: S('050-0000001') }, already: { ...ok, phone: S('0500000002') }, stopped: { ...ok, phone: S('+972500000003') },
  turnedOff: { ...ok, phone: S('0500000004'), mailSms: B(false) }, never: { phone: S('0500000005') }, noSms: { marketingConsent: B(true), consentText: S('מייל בלבד'), phone: S('0500000006') },
  abroad: { ...ok, phone: S('+12025550100') }, left: { phone: S('0500000007'), marketingConsent: B(false), consentAt: S('2026-12-01') }, 'old.id': { ...ok, phone: S('0500000008') }
};
let kept = [], calls, micropay, tokens, leaving = [];
global.fetch = async (url, o = {}) => {
  const j = (b, status = 200) => new Response(JSON.stringify(b), { status }), auth = (o.headers || {}).Authorization;
  if (url.endsWith(':runQuery')) {
    tokens.add(auth);
    if (auth !== 'Bearer staff.ok.sig') return j({}, auth === 'Bearer old.old.old' ? 401 : 403);
    const q = JSON.parse(o.body).structuredQuery, col = q.from[0].collectionId;
    if (col === 'smsBlocked') return j([{ document: { name: 'x/smsBlocked/972500000003' } }, { document: { name: 'x/smsBlocked/972500000009' } }]);
    if (col === 'deletionRequests') return j(leaving.map(i => ({ document: { name: 'x/deletionRequests/' + i } })));
    return j(q.where.fieldFilter.value.arrayValue.values.map(v => v.referenceValue.split('/').pop()).filter(i => MEMBERS[i]).map(i => ({ document: { name: 'x/members/' + i, fields: MEMBERS[i] } })));
  }
  if (url.includes('signInWithPassword')) return j({ idToken: 'bot', expiresIn: '3600' });
  if (url.endsWith(':commit')) for (const w of JSON.parse(o.body).writes) if (w.update.name.includes('/smsMaster/')) { assert(!w.delete && w.updateTransforms[0].appendMissingElements); kept.push(...w.updateTransforms[0].appendMissingElements.values.map(v => v.stringValue)); }
  if (url.endsWith(':commit')) return j({ writeResults: [{ transformResults: [{ integerValue: '1' }] }] });
  if (url === 'https://www.micropay.co.il/extApi/poolMembers.php') { const b = JSON.parse(o.body); calls.push(b); return j(micropay(b)); }
  throw new Error('unexpected address ' + url);
};
(async () => {
  const worker = (await import('file://' + tmp.replace(/\\/g, '/'))).default;
  const ENV = { SESSION_SECRET: 'x'.repeat(40), CONTEST_BOT_PASSWORD: 'x', MICROPAY_LIST_TOKEN: 'LIST', MICROPAY_TOKEN: 'SMS' };
  const run = async (body, auth = 'Bearer staff.ok.sig', env = ENV, mp) => {
    calls = []; kept = []; tokens = new Set(); micropay = mp || (b => ({ status: 1, message: 'OK', data: b.act === 'add' ? { ALREADY_REG: b.list.split(',').filter(p => p === '0500000002') } : { NOT_REG: ['0500000009'] } }));
    const r = await worker.fetch(new Request('https://w/api/mailing/micropay', { method: 'POST', headers: auth ? { Authorization: auth } : {}, body: JSON.stringify(body) }), env);
    return { s: r.status, b: await r.json() };
  };
  let n = 0; const t = async (name, f) => { await f(); n++; console.log('PASS ' + name); };
  const log = console.error; console.error = () => {};
  const all = { add: ['good', 'already', 'stopped', 'turnedOff', 'never', 'noSms', 'abroad', 'ghost'], off: ['left'] };

  await t('only members who agreed to SMS and are not on the stop list are added, also to our copy; nobody is ever removed', async () => {
    const r = await run(all); assert.strictEqual(r.s, 200);
    assert.deepStrictEqual(calls.map(c => [c.act, c.pid, c.token, c.list]), [['add', '1353242', 'LIST', '0500000001,0500000002']]);
    assert.deepStrictEqual(r.b, { added: 1, already: 1, refused: 6 }); assert.deepStrictEqual(kept.sort(), ['0500000001', '0500000002']);
  });
  await t('a page that asks to remove people is ignored', async () => { const r = await run({ add: [], off: ['good', 'never', 'turnedOff', 'left'] }); assert.strictEqual(r.s, 200); assert.strictEqual(calls.length, 0); });
  await t('a member who asked to leave is never added', async () => { leaving = ['good']; const r = await run({ add: ['good'] }); leaving = []; assert.strictEqual(r.s, 200); assert.strictEqual(calls.length, 0); });
  await t('an old member id with a dot works', async () => { const r = await run({ add: ['old.id'], off: [] }); assert.strictEqual(r.b.added, 1); });
  await t('nobody new: Micropay is not called', async () => { const r = await run({ add: [], off: [] }); assert.strictEqual(r.s, 200); assert.strictEqual(calls.length, 0); });
  for (const [name, auth, s] of [['no sign-in', '', 401], ['not a sign-in token', 'Bearer abc', 401], ['an expired sign-in', 'Bearer old.old.old', 401], ['a signed-in person who is not staff', 'Bearer some.one.else', 403]])
    await t(name + ': refused, and Micropay is not called', async () => { const r = await run(all, auth); assert.strictEqual(r.s, s); assert.strictEqual(calls.length, 0); assert(!tokens.has('Bearer bot')); });
  for (const bad of [{}, { add: ['a/b'], off: [] }, { add: [{ x: 1 }], off: [] }, { add: ['__all__'], off: [] }, { add: ['..'], off: [] }, { add: 'good', off: [] }, { add: Array(301).fill('good'), off: [] }])
    await t('bad input is refused: ' + JSON.stringify(bad).slice(0, 40), async () => { const r = await run(bad); assert.strictEqual(r.s, 400); assert.strictEqual(calls.length, 0); });
  await t('without the list token nothing runs, and the SMS token is never used instead', async () => { const r = await run(all, undefined, { ...ENV, MICROPAY_LIST_TOKEN: '' }); assert.strictEqual(r.s, 503); assert.strictEqual(calls.length, 0); });
  await t('an error from Micropay is an error on the screen, without its details', async () => { const r = await run(all, undefined, ENV, () => ({ status: 0, message: 'ERROR', data: { description: 'secret detail' } })); assert.strictEqual(r.s, 502); assert(!JSON.stringify(r.b).includes('secret')); assert.strictEqual(calls.length, 1); assert.strictEqual(kept.length, 0); });
  await t('a partial failure in Micropay is an error', async () => { const r = await run(all, undefined, ENV, () => ({ status: 1, message: 'OK', data: { ACTION_ERROR: ['0500000003'] } })); assert.strictEqual(r.s, 502); });
  console.error = log; fs.rmSync(path.dirname(tmp), { recursive: true }); console.log(n + ' checks passed');
})().catch(e => { console.log('FAIL', e); process.exit(1); });
