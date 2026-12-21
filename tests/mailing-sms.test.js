// "SMS to the whole list" of contest-api, with a made-up Firestore and Micropay: node tests/mailing-sms.test.js
// Nothing leaves this computer: every fetch is answered here, and an unknown address fails the test.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-')), 'w.mjs');
fs.copyFileSync(path.join(__dirname, '../contest-api/src/index.js'), tmp);
const S = v => ({ stringValue: v }), B = v => ({ booleanValue: v }), val = f => Object.values(f)[0];
const MEMBERS = { a: { phone: S('0500000001'), mailSms: B(false) }, b: { phone: S('0500000002'), marketingConsent: B(false), consentAt: S('x') }, c: { phone: S('0500000003'), marketingConsent: B(false) }, d: { phone: S('0500000004') } };
let failTask = false, docs = {}, calls = [], sms, ver = 0, counts = {};
const T = 'https://www.micropay.co.il/extApi/';
global.fetch = async (url, o = {}) => {
  const j = (b, status = 200) => new Response(JSON.stringify(b), { status }), auth = (o.headers || {}).Authorization;
  if (url.endsWith(':runQuery')) {
    if (auth !== 'Bearer owner.ok.sig') return j({}, auth === 'Bearer old.old.old' ? 401 : 403);
    const q = JSON.parse(o.body).structuredQuery, col = q.from[0].collectionId, f = q.where && q.where.fieldFilter, wrap = (c, l) => j(l.map(([id, fields]) => ({ document: { name: 'x/' + c + '/' + id, fields } })));
    if (col === 'smsCampaigns') return wrap(col, Object.entries(docs).filter(([, d]) => d.fields.createdAt).map(([id, d]) => [id, d.fields]).sort((x, y) => val(y[1].createdAt) - val(x[1].createdAt)));
    if (col === 'smsBlocked') return wrap(col, [['972500000009', {}]]);
    if (col === 'deletionRequests') return wrap(col, [['d', {}]]);
    if (f.op === 'EQUAL') return wrap(col, Object.entries(MEMBERS).filter(([, m]) => m[f.field.fieldPath] && m[f.field.fieldPath].booleanValue === false));
    return wrap(col, f.value.arrayValue.values.map(v => v.referenceValue.split('/').pop()).map(i => [i, MEMBERS[i]]));
  }
  if (url.includes('signInWithPassword')) return j({ idToken: 'bot', expiresIn: '3600' });
  if (url.endsWith(':commit')) { const n = JSON.parse(o.body).writes[0].update.name; counts[n] = (counts[n] || 0) + 1; return j({ writeResults: [{ transformResults: [{ integerValue: String(counts[n]) }] }] }); }
  const m = /\/smsCampaigns\/([0-9a-z]+)(\?.*)?$/.exec(url);
  if (m) {
    assert.strictEqual(auth, 'Bearer bot'); const d = docs[m[1]];
    if (!o.method) return d ? j({ name: 'x/' + m[1], fields: d.fields, updateTime: d.t }) : j({}, 404);
    const q = m[2] || '', want = /updateTime=([^&]+)/.exec(q); if (want && (!d || d.t !== want[1])) return j({}, 409); if (q.includes('exists=false') && d) return j({}, 409); if (o.failWrites || (failTask && JSON.parse(o.body).fields.taskId)) return j({}, 500);
    docs[m[1]] = { fields: { ...(q.includes('updateMask') ? d.fields : {}), ...JSON.parse(o.body).fields }, t: 't' + ++ver }; return j({});
  }
  if (url.startsWith(T)) { const b = JSON.parse(o.body); calls.push([url.slice(T.length), b]); return sms(url.slice(T.length), b, j); }
  throw new Error('unexpected address ' + url);
};
(async () => {
  const worker = (await import('file://' + tmp.replace(/\\/g, '/'))).default;
  const ENV = { SESSION_SECRET: 'x'.repeat(40), CONTEST_BOT_PASSWORD: 'x', MICROPAY_LIST_TOKEN: 'LIST', MICROPAY_TOKEN: 'SMS', MICROPAY_FROM: 'club' };
  const good = (p, b, j) => j({ status: 1, message: 'OK', data: b.act === 'credit' ? { credit: 900 } : p === 'scheduleSms.php' ? { taskId: '77' } : p === 'taskStatus.php' && !b.act ? { taskStatus: 'done' } : {} });
  const run = async (body, mp = good, auth = 'Bearer owner.ok.sig') => {
    calls = []; sms = mp;
    const r = await worker.fetch(new Request('https://w/api/mailing/sms', { method: 'POST', headers: auth ? { Authorization: auth } : {}, body: JSON.stringify(body) }), ENV);
    return { s: r.status, b: await r.json() };
  };
  const TEXT = 'שלום\nלהסרה השיבו הסר', state = id => val(docs[id].fields.state);
  const trial = async () => (await run({ act: 'trial', text: TEXT, phone: '050-0000008' })).b.id, reset = () => { docs = {}; counts = {}; };
  let n = 0; const t = async (name, f) => { reset(); await f(); n++; console.log('PASS ' + name); };
  const log = console.error; console.error = () => {};

  for (const [name, auth, s] of [['no sign-in', '', 401], ['an expired sign-in', 'Bearer old.old.old', 401], ['staff who are not owners', 'Bearer some.one.else', 403]])
    for (const act of ['list', 'trial', 'send', 'cancel']) await t(name + ' cannot ' + act, async () => { const r = await run({ act, text: TEXT, phone: '0500000008', id: 'a'.repeat(32) }, good, auth); assert.strictEqual(r.s, s); assert.strictEqual(calls.length, 0); });
  await t('a trial goes to the one phone only', async () => { const id = await trial(); assert.strictEqual(calls.length, 1); assert.strictEqual(calls[0][1].list, '0500000008'); assert(!('pid' in calls[0][1])); assert.strictEqual(state(id), 'trial'); assert(!JSON.stringify(docs).includes('0500000008')); });
  for (const [x, body] of [['no text', { text: ' ', phone: '0500000008' }], ['no way to unsubscribe', { text: 'שלום', phone: '0500000008' }], ['too long', { text: 'הסר' + 'א'.repeat(1000), phone: '0500000008' }], ['many phones', { text: TEXT, phone: '0500000008,0500000007' }], ['text that is not text', { text: { a: 1 }, phone: '0500000008' }]])
    await t('a trial is refused: ' + x, async () => { const r = await run({ act: 'trial', ...body }); assert.strictEqual(r.s, 400); assert.strictEqual(calls.length, 0); });
  await t('to the list: first whoever must not get it is removed, then exactly the tried text, a few minutes ahead', async () => {
    const id = await trial(), r = await run({ act: 'send', id, text: 'אחר' }); assert.strictEqual(r.s, 200);
    assert.deepStrictEqual(calls.map(c => c[0]), ['poolMembers.php', 'scheduleSms.php']);
    assert.deepStrictEqual(calls[0][1], { token: 'LIST', pid: '1353242', act: 'del', list: '0500000009,0500000001,0500000002,0500000004' });
    const c = calls[1][1]; assert.strictEqual(c.pid, '1353242'); assert.strictEqual(c.msg, TEXT.replace('\n', '\r')); assert(!('list' in c));
    const wait = r.b.sendAt - Date.now(); assert(wait > 4.9 * 60e3 && wait <= 6 * 60e3);
    assert.strictEqual(c.dy + c.dm + c.dd + c.dh + c.di, new Date(r.b.sendAt).toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).replace(/\D/g, '').slice(0, 12));
    assert.strictEqual(state(id), 'scheduled');
    assert.strictEqual((await run({ act: 'send', id })).s, 409); assert.strictEqual(calls.length, 0);
    const other = await trial(); assert.strictEqual((await run({ act: 'send', id: other })).s, 409); assert.strictEqual(calls.length, 0);
  });
  await t('two taps at the same moment send once', async () => { const id = await trial(); calls = []; const go = () => worker.fetch(new Request('https://w/api/mailing/sms', { method: 'POST', headers: { Authorization: 'Bearer owner.ok.sig' }, body: JSON.stringify({ act: 'send', id }) }), ENV); const r = await Promise.all([go(), go()]); assert.strictEqual(r.filter(x => x.status === 200).length, 1); assert.strictEqual(calls.filter(c => c[1].pid && c[0] === 'scheduleSms.php').length, 1); });
  await t('two devices with two different trials at the same moment: one message goes out', async () => { const a = await trial(), b = await trial(); calls = []; const go = id => worker.fetch(new Request('https://w/api/mailing/sms', { method: 'POST', headers: { Authorization: 'Bearer owner.ok.sig' }, body: JSON.stringify({ act: 'send', id }) }), ENV); const r = await Promise.all([go(a), go(b)]); assert.strictEqual(r.filter(x => x.status === 200).length, 1); assert.strictEqual(calls.filter(c => c[1].pid && c[0] === 'scheduleSms.php').length, 1); });
  await t('a campaign that could not be recorded: the page is told it cannot be cancelled here', async () => { const id = await trial(); failTask = true; const r = await run({ act: 'send', id }); failTask = false; assert.strictEqual(r.s, 200); assert.strictEqual(r.b.cancel, false); assert.strictEqual((await run({ act: 'send', id })).s, 409); });
  await t('after a cancel a corrected message can go out right away', async () => { const id = await trial(); await run({ act: 'send', id }); await run({ act: 'cancel', id }); assert.strictEqual((await run({ act: 'send', id: await trial() })).s, 200); });
  await t('a campaign Micropay does not know is not shown as cancelled', async () => { const id = await trial(); await run({ act: 'send', id }); docs[id].fields.sendAt = { integerValue: '1' }; const r = await run({ act: 'list' }, (p, b, j) => p === 'taskStatus.php' ? j({ status: 1, message: 'OK', data: { taskStatus: 'na' } }) : good(p, b, j)); assert.strictEqual(r.b.items[0].state, 'missing'); });
  await t('without a trial, or with an old one, nothing goes out', async () => { assert.strictEqual((await run({ act: 'send', id: 'b'.repeat(32) })).s, 409); const id = await trial(); docs[id].fields.createdAt = { integerValue: String(Date.now() - 9e7) }; assert.strictEqual((await run({ act: 'send', id })).s, 409); assert.strictEqual(calls.length, 0); });
  await t('a strange id is refused', async () => { for (const id of ['../members/a', '', 'A'.repeat(32), { a: 1 }]) assert.strictEqual((await run({ act: 'send', id })).s, 400); });
  await t('when the removal fails nothing is sent', async () => { const id = await trial(), r = await run({ act: 'send', id }, (p, b, j) => p === 'poolMembers.php' ? j({ status: 0, message: 'ERROR' }) : good(p, b, j)); assert.strictEqual(r.s, 502); assert.deepStrictEqual(calls.map(c => c[0]), ['poolMembers.php']); assert.strictEqual(state(id), 'trial'); });
  await t('no answer from Micropay: marked as unknown and never repeated', async () => { const id = await trial(), r = await run({ act: 'send', id }, (p, b, j) => { if (b.pid && p === 'scheduleSms.php') throw new Error('x'); return good(p, b, j); }); assert.strictEqual(r.s, 504); assert.strictEqual(state(id), 'unknown'); assert.strictEqual((await run({ act: 'send', id })).s, 409); assert.strictEqual(calls.length, 0); });
  await t('Micropay says no: its details stay on the server', async () => { const id = await trial(), r = await run({ act: 'send', id }, (p, b, j) => p === 'scheduleSms.php' ? j({ status: 0, message: 'ERROR', data: { description: 'secret detail' } }) : good(p, b, j)); assert.strictEqual(r.s, 502); assert(!JSON.stringify(r.b).includes('secret')); assert.strictEqual(state(id), 'trial'); });
  await t('cancel before it leaves; after that it cannot be cancelled', async () => { const id = await trial(); await run({ act: 'send', id }); const no = await run({ act: 'cancel', id }, (p, b, j) => j({ status: 0, message: 'ERROR' })); assert.strictEqual(no.s, 409); assert.strictEqual(state(id), 'scheduled'); const r = await run({ act: 'cancel', id }); assert.strictEqual(r.s, 200); assert.deepStrictEqual(calls[0], ['taskStatus.php', { token: 'SMS', act: 'del', tid: '77' }]); assert.strictEqual(state(id), 'cancelled'); assert.strictEqual((await run({ act: 'cancel', id })).s, 409); });
  await t('the list shows the balance and what happened, without trials or campaign numbers', async () => { const id = await trial(); await run({ act: 'send', id }); await trial(); docs[id].fields.sendAt = { integerValue: String(Date.now() - 1000) }; const r = await run({ act: 'list' }); assert.strictEqual(r.b.credit, 900); assert.deepStrictEqual(r.b.items.map(c => [c.id, c.state]), [[id, 'done']]); assert(!JSON.stringify(r.b).includes('77"')); });
  await t('counting messages as Micropay does', async () => { const { parts } = require('../mailing-sms.js'); assert.deepStrictEqual([parts(''), parts('א'.repeat(70)), parts('א'.repeat(71)), parts('א'.repeat(135)), parts('a'.repeat(140)), parts('a'.repeat(141))], [0, 1, 2, 3, 1, 2]); });
  console.error = log; fs.rmSync(path.dirname(tmp), { recursive: true }); console.log(n + ' checks passed');
})().catch(e => { console.log('FAIL', e); process.exit(1); });
