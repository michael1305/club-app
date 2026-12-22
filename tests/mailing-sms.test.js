// "SMS to the whole list" of contest-api, with a made-up Firestore and Micropay: node tests/mailing-sms.test.js
// Nothing leaves this computer: every fetch is answered here, and an unknown address fails the test.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-')), 'w.mjs');
fs.copyFileSync(path.join(__dirname, '../contest-api/src/index.js'), tmp);
const S = v => ({ stringValue: v }), B = v => ({ booleanValue: v }), val = f => Object.values(f)[0];
const MEMBERS = { a: { phone: S('0500000001'), mailSms: B(false) }, b: { phone: S('0500000002'), marketingConsent: B(false), consentAt: S('x') }, c: { phone: S('0500000003'), marketingConsent: B(false) }, d: { phone: S('0500000004') }, bare: { phone: S('50-0000010'), mailSms: B(false) } };
const MASTER = ['0500000001', '0500000002', '0500000003', '0500000004', '0500000005', '0500000006', '0500000009', '0500000010'];
let blocked = [], gone = [], failBlock = false, kept = [], noRefusals = false, master = MASTER, credits = [], cron = false, failTask = false, docs = {}, calls = [], sms, ver = 0, counts = {};
const T = 'https://www.micropay.co.il/extApi/';
global.fetch = async (url, o = {}) => {
  const j = (b, status = 200) => new Response(JSON.stringify(b), { status }), auth = (o.headers || {}).Authorization;
  if (url.endsWith(':runQuery') && auth === 'Bearer bot' && !cron) { const q = JSON.parse(o.body).structuredQuery; return j(q.from[0].collectionId === 'members' && q.limit === 5 ? Object.entries(MEMBERS).filter(([, m]) => q.where.fieldFilter.value.arrayValue.values.some(v => v.stringValue === m.phone.stringValue)).map(([id, fields]) => ({ document: { name: 'x/members/' + id, fields } })) : []); }
  if (url.endsWith(':runQuery')) {
    if (auth !== 'Bearer owner.ok.sig' && !(auth === 'Bearer bot' && cron)) return j({}, auth === 'Bearer old.old.old' ? 401 : 403);
    const q = JSON.parse(o.body).structuredQuery, col = q.from[0].collectionId, f = q.where && q.where.fieldFilter, wrap = (c, l) => j(l.map(([id, fields]) => ({ document: { name: 'x/' + c + '/' + id, fields } })));
    if (col === 'smsCampaigns' && f) return wrap(col, Object.entries(docs).map(([id, d]) => [id, d.fields]).filter(([, d]) => d.state && val(d.state) === f.value.stringValue));
    if (col === 'smsCampaigns') return wrap(col, Object.entries(docs).filter(([, d]) => d.fields.createdAt).map(([id, d]) => [id, d.fields]).sort((x, y) => val(y[1].createdAt) - val(x[1].createdAt)).slice(0, q.limit));
    if (noRefusals) return j({}, 500);
    if (col === 'smsBlocked') return wrap(col, [['972500000009', {}]]);
    if (col === 'deletionRequests') return wrap(col, [['d', {}]]);
    if (f.op === 'EQUAL') return wrap(col, Object.entries(MEMBERS).filter(([, m]) => m[f.field.fieldPath] && m[f.field.fieldPath].booleanValue === f.value.booleanValue));
    return wrap(col, f.value.arrayValue.values.map(v => v.referenceValue.split('/').pop()).map(i => [i, MEMBERS[i]]));
  }
  if (url.includes('signInWithPassword')) return j({ idToken: 'bot', expiresIn: '3600' });
  if (url.endsWith(':batchGet')) {
    assert.strictEqual(auth, 'Bearer bot');
    return j(JSON.parse(o.body).documents.map(name => {
      const [c, id] = name.split('/').slice(-2), fields = c === 'smsMaster' ? id === 'd0' && master.length && { phones: { arrayValue: { values: master.map(S) } } } : c === 'members' ? MEMBERS[id] : c === 'smsBlocked' ? id === '972500000009' && {} : assert.fail(c);
      return fields ? { found: { name, fields } } : { missing: name };
    }));
  }
  if (url.endsWith(':commit') && o.body.includes('/smsBlocked/')) { if (failBlock) return j({}, 403); for (const w of JSON.parse(o.body).writes) { assert(!w.delete && w.currentDocument.exists === false); blocked.push(w.update.name.split('/').pop()); } return j({}); }
  if (url.endsWith(':commit') && o.body.includes('"delete"')) { gone.push(...JSON.parse(o.body).writes.map(w => w.delete.split('/').slice(-2).join('/'))); return j({}); }
  if (url.endsWith(':commit') && o.body.includes('/smsMaster/')) { for (const w of JSON.parse(o.body).writes) kept.push(...w.updateTransforms[0].appendMissingElements.values.map(v => v.stringValue)); return j({}); }
  if (url.endsWith(':commit')) { const n = JSON.parse(o.body).writes[0].update.name; counts[n] = (counts[n] || 0) + 1; return j({ writeResults: [{ transformResults: [{ integerValue: String(counts[n]) }] }] }); }
  const mem = /\/documents\/members\/(\w+)$/.exec(url); if (mem) return MEMBERS[mem[1]] ? j({ name: 'x/' + mem[1], fields: MEMBERS[mem[1]] }) : j({}, 404);
  const m = /\/smsCampaigns\/([0-9a-z]+)(\?.*)?$/.exec(url);
  if (m) {
    assert.strictEqual(auth, 'Bearer bot'); const d = docs[m[1]];
    if (!o.method) return d ? j({ name: 'x/' + m[1], fields: d.fields, updateTime: d.t }) : j({}, 404);
    const q = m[2] || '', want = /updateTime=([^&]+)/.exec(q); if (want && (!d || d.t !== want[1])) return j({}, 409); if (q.includes('exists=false') && d) return j({}, 409); if (o.failWrites || (failTask && JSON.parse(o.body).fields.taskId)) return j({}, 500);
    docs[m[1]] = { fields: { ...(q.includes('updateMask') ? d.fields : {}), ...JSON.parse(o.body).fields }, t: 't' + ++ver }; return j({});
  }
  if (url.startsWith(T)) { const b = JSON.parse(o.body); (b.act === 'credit' ? credits : calls).push([url.slice(T.length), b]); return sms(url.slice(T.length), b, j); }
  throw new Error('unexpected address ' + url);
};
(async () => {
  const worker = (await import('file://' + tmp.replace(/\\/g, '/'))).default;
  const ENV = { SESSION_SECRET: 'x'.repeat(40), CONTEST_BOT_PASSWORD: 'x', MICROPAY_LIST_TOKEN: 'LIST', MICROPAY_TOKEN: 'SMS', MICROPAY_FROM: 'club' };
  const good = (p, b, j) => j({ status: 1, message: 'OK', data: b.act === 'credit' ? { credit: 90000 } : p === 'scheduleSms.php' ? { taskId: '77' } : p === 'taskStatus.php' && !b.act ? { taskStatus: 'done' } : {} });
  const run = async (body, mp = good, auth = 'Bearer owner.ok.sig') => {
    calls = []; credits = []; sms = mp;
    const r = await worker.fetch(new Request('https://w/api/mailing/sms', { method: 'POST', headers: auth ? { Authorization: auth } : {}, body: JSON.stringify(body) }), ENV);
    return { s: r.status, b: await r.json() };
  };
  const TEXT = 'שלום\nלהסרה השיבו 10', state = id => val(docs[id].fields.state);
  const trial = async () => (await run({ act: 'trial', text: TEXT, phone: '050-0000008' })).b.id, reset = () => { docs = {}; counts = {}; };
  let n = 0; const t = async (name, f) => { reset(); await f(); n++; console.log('PASS ' + name); };
  const log = console.error; console.error = () => {};

  for (const [name, auth, s] of [['no sign-in', '', 401], ['an expired sign-in', 'Bearer old.old.old', 401], ['staff without full access', 'Bearer some.one.else', 403]])
    for (const act of ['list', 'add', 'trial', 'send', 'cancel']) await t(name + ' cannot ' + act, async () => { const r = await run({ act, text: TEXT, phone: '0500000008', phones: ['0500000008'], id: 'a'.repeat(32) }, good, auth); assert.strictEqual(r.s, s); assert.strictEqual(calls.length + credits.length, 0); });
  await t('a trial goes to the one phone only', async () => { const id = await trial(); assert.strictEqual(calls.length, 1); assert.strictEqual(calls[0][1].list, '0500000008'); assert(!('pid' in calls[0][1])); assert.strictEqual(state(id), 'trial'); assert(!JSON.stringify(docs).includes('0500000008')); });
  for (const [x, body] of [['no text', { text: ' ', phone: '0500000008' }], ['no way to unsubscribe', { text: 'שלום', phone: '0500000008' }], ['too long', { text: 'הסר' + 'א'.repeat(1000), phone: '0500000008' }], ['many phones', { text: TEXT, phone: '0500000008,0500000007' }], ['text that is not text', { text: { a: 1 }, phone: '0500000008' }]])
    await t('a trial is refused: ' + x, async () => { const r = await run({ act: 'trial', ...body }); assert.strictEqual(r.s, 400); assert.strictEqual(calls.length, 0); });
  await t('to the list: everyone on the master list but the refusals, exactly the tried text, a few minutes ahead', async () => {
    const id = await trial(), r = await run({ act: 'send', id, text: 'אחר' }); assert.strictEqual(r.s, 200);
    assert.deepStrictEqual(calls.map(c => c[0]), ['scheduleSms.php']);   // the master list itself is never touched

    const c = calls[0][1]; assert.strictEqual(c.list, '0500000003,0500000005,0500000006'); assert(!('pid' in c)); assert.strictEqual(c.msg, TEXT.replace('\n', '\r')); 
    const wait = r.b.sendAt - Date.now(); assert(wait > 4.9 * 60e3 && wait <= 6 * 60e3);
    assert.strictEqual(c.dy + c.dm + c.dd + c.dh + c.di, new Date(r.b.sendAt).toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).replace(/\D/g, '').slice(0, 12));
    assert.strictEqual(state(id), 'scheduled');
    assert.strictEqual((await run({ act: 'send', id })).s, 409); assert.strictEqual(calls.length, 0);
    const other = await trial(); assert.strictEqual((await run({ act: 'send', id: other })).s, 409); assert.strictEqual(calls.length, 0);
  });
  await t('two taps at the same moment send once', async () => { const id = await trial(); calls = []; const go = () => worker.fetch(new Request('https://w/api/mailing/sms', { method: 'POST', headers: { Authorization: 'Bearer owner.ok.sig' }, body: JSON.stringify({ act: 'send', id }) }), ENV); const r = await Promise.all([go(), go()]); assert.strictEqual(r.filter(x => x.status === 200).length, 1); assert.strictEqual(calls.filter(c => c[0] === 'scheduleSms.php').length, 1); });
  await t('two devices with two different trials at the same moment: one message goes out', async () => { const a = await trial(), b = await trial(); calls = []; const go = id => worker.fetch(new Request('https://w/api/mailing/sms', { method: 'POST', headers: { Authorization: 'Bearer owner.ok.sig' }, body: JSON.stringify({ act: 'send', id }) }), ENV); const r = await Promise.all([go(a), go(b)]); assert.strictEqual(r.filter(x => x.status === 200).length, 1); assert.strictEqual(calls.filter(c => c[0] === 'scheduleSms.php').length, 1); });
  await t('a campaign that could not be recorded: the page is told it cannot be cancelled here', async () => { const id = await trial(); failTask = true; const r = await run({ act: 'send', id }); failTask = false; assert.strictEqual(r.s, 200); assert.strictEqual(r.b.cancel, false); assert.strictEqual((await run({ act: 'send', id })).s, 409); });
  await t('after a cancel a corrected message can go out right away', async () => { const id = await trial(); await run({ act: 'send', id }); await run({ act: 'cancel', id }); assert.strictEqual((await run({ act: 'send', id: await trial() })).s, 200); });
  await t('a campaign Micropay does not know is not shown as cancelled', async () => { const id = await trial(); await run({ act: 'send', id }); docs[id].fields.sendAt = { integerValue: '1' }; const r = await run({ act: 'list' }, (p, b, j) => p === 'taskStatus.php' ? j({ status: 1, message: 'OK', data: { taskStatus: 'na' } }) : good(p, b, j)); assert.strictEqual(r.b.items[0].state, 'missing'); });
  await t('without a trial, or with an old one, nothing goes out', async () => { assert.strictEqual((await run({ act: 'send', id: 'b'.repeat(32) })).s, 409); const id = await trial(); docs[id].fields.createdAt = { integerValue: String(Date.now() - 9e7) }; assert.strictEqual((await run({ act: 'send', id })).s, 409); assert.strictEqual(calls.length, 0); });
  await t('a strange id is refused', async () => { for (const id of ['../members/a', '', 'A'.repeat(32), { a: 1 }]) assert.strictEqual((await run({ act: 'send', id })).s, 400); });
  await t('no master list, or refusals that cannot be read: nothing is sent', async () => { const id = await trial(); master = []; const r = await run({ act: 'send', id }); master = MASTER; assert.strictEqual(r.s, 503); assert.strictEqual(calls.length, 0); assert.strictEqual(state(id), 'trial'); noRefusals = true; const x = await run({ act: 'send', id }); noRefusals = false; assert.strictEqual(x.s, 500); assert.strictEqual(calls.length, 0); assert.strictEqual(state(id), 'trial'); assert.strictEqual((await run({ act: 'send', id })).s, 200); });
  await t('a balance that is too small: nothing is sent, so the sign-in codes keep working', async () => { const id = await trial(), poor = (p, b, j) => b.act === 'credit' ? j({ status: 1, message: 'OK', data: { credit: 2 } }) : good(p, b, j), r = await run({ act: 'send', id }, poor); assert.strictEqual(r.s, 409); assert.strictEqual(calls.length, 0); assert.strictEqual(state(id), 'trial'); });
  await t('the page is told how many people would get it, and no numbers', async () => { const r = await run({ act: 'list', people: true }); assert.strictEqual(r.b.people, 3); assert.strictEqual(r.b.skipped, 5); assert(!/05\d{8}/.test(JSON.stringify(r.b))); });
  await t('no answer from Micropay: marked as unknown and never repeated', async () => { const id = await trial(), r = await run({ act: 'send', id }, (p, b, j) => { if (p === 'scheduleSms.php' && b.act !== 'credit') throw new Error('x'); return good(p, b, j); }); assert.strictEqual(r.s, 504); assert.strictEqual(state(id), 'unknown'); assert.strictEqual((await run({ act: 'send', id })).s, 409); assert.strictEqual(calls.length, 0); });
  await t('Micropay says no: its details stay on the server', async () => { const id = await trial(), r = await run({ act: 'send', id }, (p, b, j) => p === 'scheduleSms.php' && b.act !== 'credit' ? j({ status: 0, message: 'ERROR', data: { description: 'secret detail' } }) : good(p, b, j)); assert.strictEqual(r.s, 502); assert(!JSON.stringify(r.b).includes('secret')); assert.strictEqual(state(id), 'trial'); });
  await t('cancel before it leaves; after that it cannot be cancelled', async () => { const id = await trial(); await run({ act: 'send', id }); const no = await run({ act: 'cancel', id }, (p, b, j) => j({ status: 0, message: 'ERROR' })); assert.strictEqual(no.s, 409); assert.strictEqual(state(id), 'scheduled'); const r = await run({ act: 'cancel', id }); assert.strictEqual(r.s, 200); assert.deepStrictEqual(calls[0], ['taskStatus.php', { token: 'SMS', act: 'del', tid: '77' }]); assert.strictEqual(state(id), 'cancelled'); assert.strictEqual((await run({ act: 'cancel', id })).s, 409); });
  await t('the list shows the balance and what happened, without trials or campaign numbers', async () => { const id = await trial(); await run({ act: 'send', id }); await trial(); docs[id].fields.sendAt = { integerValue: String(Date.now() - 1000) }; const r = await run({ act: 'list' }); assert.strictEqual(r.b.credit, 90000); assert.deepStrictEqual(r.b.items.map(c => [c.id, c.state]), [[id, 'done']]); assert(!JSON.stringify(r.b).includes('77"')); });
  // ---- new club members who agreed go onto the master list by themselves, before a message goes out ----
  const YES = { marketingConsent: B(true), consentText: S('וואטסאפ, SMS ודוא"ל'), consentAt: S('x') };
  const NEW = { n1: { phone: S('0500000021'), ...YES }, n2: { phone: S('50-0000022'), ...YES }, n2b: { phone: S('0500000022'), ...YES }, old: { phone: S('0500000003'), ...YES }, no1: { phone: S('0500000023'), ...YES, mailSms: B(false) }, no2: { phone: S('0500000024'), ...YES, consentText: S('דוא"ל') }, no3: { phone: S('0500000009'), ...YES }, no4: { phone: S('+34600000003'), ...YES }, no5: { phone: S('0500000001'), ...YES } };
  const withNew = async f => { Object.assign(MEMBERS, NEW); kept = []; blocked = []; try { await f(); } finally { Object.keys(NEW).forEach(k => delete MEMBERS[k]); } };
  const added = l => l.filter(c => c[0] === 'poolMembers.php');
  await t('new members who agreed are added first, and only then the message goes out, to them too', () => withNew(async () => {
    const id = await trial(); assert.deepStrictEqual(calls.map(c => c[0]), ['scheduleSms.php']);
    const l = await run({ act: 'list', people: true }); assert.deepStrictEqual([l.b.people, l.b.fresh], [5, 2]); assert.strictEqual(calls.length + kept.length, 0);
    const r = await run({ act: 'send', id }); assert.strictEqual(r.s, 200); assert.strictEqual(r.b.added, 2);
    assert.deepStrictEqual(calls.map(c => c[0]), ['poolMembers.php', 'scheduleSms.php']); assert.deepStrictEqual(calls[0][1], { token: 'LIST', pid: '1353242', act: 'add', list: '0500000021,0500000022' });
    assert.strictEqual(calls[1][1].list, '0500000003,0500000005,0500000006,0500000021,0500000022'); assert.deepStrictEqual(kept.sort(), ['0500000021', '0500000022']);
  }));
  await t('the new ones could not be added: the message does not go out, and the trial stays good', () => withNew(async () => { const bad = (p, b, j) => p === 'poolMembers.php' ? j({ status: 0, message: 'ERROR' }) : good(p, b, j), id = await trial(); for (const at of [undefined, new Date(Date.now() + 864e5).toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).slice(0, 16).replace(' ', 'T')]) { const r = await run({ act: 'send', id, ...(at ? { at } : {}) }, bad); assert.strictEqual(r.s, 502); assert.deepStrictEqual(calls.map(c => c[0]), ['poolMembers.php']); assert.strictEqual(state(id), 'trial'); assert.strictEqual(kept.length, 0); } }));
  await t('a new one who refused in Micropay does not get it, and is refused here too', () => withNew(async () => { const id = await trial(), r = await run({ act: 'send', id }, (p, b, j) => p === 'poolMembers.php' ? j({ status: 1, message: 'OK', data: { BLOCKED: ['0500000021'] } }) : good(p, b, j)); assert.strictEqual(r.b.added, 1); assert(!calls[1][1].list.includes('0500000021') && calls[1][1].list.includes('0500000022')); assert.deepStrictEqual(blocked, ['972500000021']); }));
  await t('an empty master list is never filled by a sending', () => withNew(async () => { const id = await trial(); master = []; const l = await run({ act: 'list', people: true }), r = await run({ act: 'send', id }); master = MASTER; assert.strictEqual(l.b.people, 0); assert.strictEqual(r.s, 503); assert.strictEqual(calls.length + kept.length, 0); assert.strictEqual(state(id), 'trial'); }));
  await t('without a trial nobody is added', () => withNew(async () => { for (const at of [{}, { at: new Date(Date.now() + 864e5).toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).slice(0, 16).replace(' ', 'T') }]) { assert.strictEqual((await run({ act: 'send', id: 'c'.repeat(32), ...at })).s, 409); assert.strictEqual(calls.length + kept.length, 0); } }));
  // ---- set for later ----
  const il = ms => new Date(ms).toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).slice(0, 16).replace(' ', 'T');
  const tick = async (shift, mp = good) => { calls = []; sms = mp; cron = true; const real = Date.now; Date.now = () => real() + shift; try { await worker.scheduled({}, ENV); } finally { Date.now = real; cron = false; } return calls; };
  const DAY = 864e5, plan = async (ms = DAY) => { const id = await trial(), r = await run({ act: 'send', id, at: il(Date.now() + ms) }); assert.strictEqual(r.s, 200); return id; };
  await t('set for later: nothing goes to Micropay that day; ten minutes ahead it is handed over once, without the refusals of that moment', async () => {
    const id = await plan(); assert.strictEqual(calls.length, 0); assert.strictEqual(state(id), 'planned');
    assert.strictEqual((await tick(DAY - 20 * 60e3)).length, 0);
    MEMBERS.late = { phone: S('0500000006'), mailSms: B(false) }; const c = await tick(DAY - 9 * 60e3); delete MEMBERS.late;
    assert.deepStrictEqual(c.map(x => x[0]), ['scheduleSms.php']); assert.strictEqual(c[0][1].list, '0500000003,0500000005');
    const p = c[0][1]; assert.strictEqual(p.dy + p.dm + p.dd + p.dh + p.di, il(Number(val(docs[id].fields.sendAt))).replace(/\D/g, '')); assert.strictEqual(p.msg, TEXT.replace('\n', '\r'));
    assert.strictEqual(state(id), 'scheduled'); assert.strictEqual((await tick(DAY - 4 * 60e3)).length, 0);
  });
  await t('set for later: the new ones are added at once, and whoever joins until then is added when it goes out', () => withNew(async () => {
    const id = await trial(), r = await run({ act: 'send', id, at: il(Date.now() + DAY) }); assert.strictEqual(r.s, 200); assert.strictEqual(r.b.added, 2); assert.deepStrictEqual(calls.map(c => c[0]), ['poolMembers.php']);
    MEMBERS.late = { phone: S('0500000031'), ...YES }; master = [...MASTER, '0500000021', '0500000022']; const c = await tick(DAY - 9 * 60e3); delete MEMBERS.late; master = MASTER;
    assert.strictEqual(added(c)[0][1].list, '0500000031'); assert.deepStrictEqual(c.map(x => x[0]), ['poolMembers.php', 'scheduleSms.php']); assert(c[1][1].list.endsWith('0500000021,0500000022,0500000031')); assert.strictEqual(state(id), 'scheduled');
  }));
  await t('two rounds at the same moment hand it over once', async () => { await plan(); calls = []; sms = good; cron = true; const real = Date.now; Date.now = () => real() + DAY - 9 * 60e3; await Promise.all([worker.scheduled({}, ENV), worker.scheduled({}, ENV)]); Date.now = real; cron = false; assert.strictEqual(calls.filter(c => c[0] === 'scheduleSms.php').length, 1); });
  await t('a planned message can be cancelled, and then never goes out', async () => { const id = await plan(), r = await run({ act: 'cancel', id }); assert.strictEqual(r.s, 200); assert.strictEqual(calls.length, 0); assert.strictEqual(state(id), 'cancelled'); assert.strictEqual((await tick(DAY - 5 * 60e3)).length, 0); });
  await t('a round that could not read the refusals is tried again, and nothing goes out meanwhile', async () => { const id = await plan(); noRefusals = true; const c = await tick(DAY - 10 * 60e3); noRefusals = false; assert.strictEqual(c.length, 0); assert.strictEqual(state(id), 'planned'); await tick(DAY - 5 * 60e3); assert.strictEqual(state(id), 'scheduled'); });
  await t('no answer from Micropay: a planned message is never repeated', async () => { const id = await plan(); await tick(DAY - 9 * 60e3, (p, b, j) => { if (p === 'scheduleSms.php' && b.act !== 'credit') throw new Error('x'); return good(p, b, j); }); assert.strictEqual(state(id), 'unknown'); assert.strictEqual((await tick(DAY - 4 * 60e3)).length, 0); });
  await t('much too late: given up, not sent at a strange hour', async () => { const id = await plan(); assert.strictEqual((await tick(DAY + 40 * 60e3)).length, 0); assert.strictEqual(state(id), 'missed'); });
  await t('strange, past and far times are refused, and the trial stays good', async () => { const id = await trial(); for (const at of ['', null, 5, 'tomorrow', '2026-13-40T10:00', '2027-02-31T10:00', il(Date.now() - 6e4), il(Date.now() + 2 * 6e4), il(Date.now() + 90 * DAY)]) assert.strictEqual((await run({ act: 'send', id, at })).s, 400, String(at)); assert.strictEqual(state(id), 'trial'); });
  await t('two messages for about the same hour are refused, another day is fine', async () => { await plan(); const id = await trial(); assert.strictEqual((await run({ act: 'send', id, at: il(Date.now() + DAY + 5 * 60e3) })).s, 409); assert.strictEqual((await run({ act: 'send', id, at: il(Date.now() + 2 * DAY) })).s, 200); });
  await t('a balance that would leave nothing for the sign-in codes, or that cannot be read: nothing is sent', async () => { const id = await trial(); for (const [credit, s] of [[502, 409], ['?', 503]]) { const r = await run({ act: 'send', id }, (p, b, j) => b.act === 'credit' ? j({ status: 1, message: 'OK', data: { credit } }) : good(p, b, j)); assert.strictEqual(r.s, s); assert.strictEqual(calls.length, 0); assert.strictEqual(state(id), 'trial'); } });
  await t('a planned message stays on the screen however many trials came after it', async () => { const id = await trial(); docs[id].fields = { ...docs[id].fields, state: S('planned'), sendAt: { integerValue: String(Date.now() + 9e7) }, createdAt: { integerValue: '1' } }; for (let i = 0; i < 120; i++) docs['x' + i] = { fields: { text: S('t'), state: S('trial'), createdAt: { integerValue: String(100 + i) } }, t: 'z' }; assert((await run({ act: 'list' })).b.items.some(c => c.id === id && c.state === 'planned')); });
  await t('whoever refused in Micropay is refused here too', async () => { blocked = []; const r = await run({ act: 'add', phones: ['0500000011', '0500000009'] }, (p, b, j) => j({ status: 1, message: 'OK', data: { BLOCKED: ['0500000011', '0500000009'] } })); assert.strictEqual(r.s, 200); assert.strictEqual(r.b.blocked, 2); assert.deepStrictEqual(blocked, ['972500000011']); });
  const leave = async id => { blocked = []; gone = []; const r = await worker.fetch(new Request('https://w/api/club/leave', { method: 'POST', body: JSON.stringify({ memberId: id }) }), ENV); return r.status; };
  MEMBERS.goes = { phone: S('0500000012'), marketingConsent: B(true) };
  await t('a member who leaves is refused first, and only then deleted', async () => { assert.strictEqual(await leave('goes'), 200); assert.deepStrictEqual(blocked, ['972500000012']); assert(gone.includes('members/goes')); });
  await t('a second card with the number keeps it, unless the one that leaves had refused', async () => { MEMBERS.twin = MEMBERS.goes; assert.strictEqual(await leave('goes'), 200); assert.deepStrictEqual(blocked, []); MEMBERS.twin = { ...MEMBERS.goes, mailSms: B(false) }; assert.strictEqual(await leave('twin'), 200); assert.deepStrictEqual(blocked, ['972500000012']); delete MEMBERS.twin; });
  await t('the refusal could not be saved: the card is not deleted', async () => { failBlock = true; const s = await leave('goes'); failBlock = false; assert.strictEqual(s, 500); assert.strictEqual(gone.length, 0); });
  await t('numbers added to the master go to Micropay and to our copy, once each', async () => { kept = []; const r = await run({ act: 'add', phones: ['0500000001', '+972 50-0000077', '0500000077', 'x', '036000000'] }); assert.strictEqual(r.s, 200); assert.deepStrictEqual(r.b, { added: 1, already: 1, blocked: 0 }); assert.deepStrictEqual(calls, [['poolMembers.php', { token: 'LIST', pid: '1353242', act: 'add', list: '0500000001,0500000077' }]]); assert.deepStrictEqual(kept.sort(), ['0500000001', '0500000077']); });
  await t('Micropay did not take them: our copy does not either', async () => { kept = []; const r = await run({ act: 'add', phones: ['0500000077'] }, (p, b, j) => j({ status: 0, message: 'ERROR' })); assert.strictEqual(r.s, 502); assert.strictEqual(kept.length, 0); });
  await t('strange additions are refused', async () => { for (const phones of [undefined, [], 'x', [{ a: 1 }], ['x'], Array(10001).fill('0500000001')]) assert.strictEqual((await run({ act: 'add', phones })).s, 400); assert.strictEqual(calls.length, 0); });
  await t('counting messages as Micropay does', async () => { const { parts } = require('../mailing-sms.js'); assert.deepStrictEqual([parts(''), parts('א'.repeat(70)), parts('א'.repeat(71)), parts('א'.repeat(135)), parts('a'.repeat(140)), parts('a'.repeat(141))], [0, 1, 2, 3, 1, 2]); });
  console.error = log; fs.rmSync(path.dirname(tmp), { recursive: true }); console.log(n + ' checks passed');
})().catch(e => { console.log('FAIL', e); process.exit(1); });
