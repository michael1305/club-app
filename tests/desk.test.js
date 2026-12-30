// Temporary staff (/api/desk) of contest-api, with a made-up Firestore: node tests/desk.test.js
// Nothing leaves this computer: every fetch is answered here, and an unknown address fails the test.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), crypto = require('crypto');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dk-')), 'w.mjs');
fs.copyFileSync(path.join(__dirname, '../contest-api/src/index.js'), tmp);
const enc = v => Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v };
const dec = f => 'arrayValue' in f ? (f.arrayValue.values || []).map(dec) : 'integerValue' in f ? Number(f.integerValue) : 'nullValue' in f ? null : Object.values(f)[0];
const fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)]));
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (phone, dom = 'club-staff.local') => 'h.' + b64({ email: 's' + phone + '-abc123@' + dom }) + '.sig';
const doorKey = id => crypto.createHash('sha256').update('door:' + id).digest('hex').slice(0, 24);
const DESK = '0500000001', OFF = '0500000002', DOOR = '0500000003', FULL = '0500000004', GONE = '0500000005', SCAN = '0500000006', CLUB = '0500000007', CONT = '0500000008', GUESTS = '0500000009', ODD = '0500000010', NOROLE = '0500000011', LIST = '0500000012';
let sent = [], db, ver, conflictOnce, dropAnswer, counts;
const put = (p, o) => { db[p] = { o, t: 't' + ++ver }; };
function reset() {
  db = {}; ver = 0; sent = []; conflictOnce = null; dropAnswer = false; counts = {};
  const soon = new Date(Date.now() + 3600e3).toISOString();
  put('staff/' + DESK, { name: 'דנה', role: 'desk', activeUntil: soon });
  put('staff/' + OFF, { name: 'כבוי', role: 'desk', activeUntil: new Date(Date.now() - 1000).toISOString() });
  put('staff/' + SCAN, { name: 'רון', role: 'deskscan', activeUntil: soon });
  put('staff/' + LIST, { name: 'נגה', role: 'deskguests', activeUntil: soon });
  put('staff/' + CONT, { name: 'תוכן', role: 'content' }); put('staff/' + GUESTS, { name: 'אורחים', role: 'guests' }); put('staff/' + ODD, { name: 'ריק', role: '' }); put('staff/' + NOROLE, { name: 'ותיק' });
  put('staff/' + CLUB, { name: 'קבועה', role: 'club' });
  put('staff/' + DOOR, { name: 'סורק', role: 'door', activeUntil: soon });
  put('staff/' + FULL, { name: 'מלא', role: 'admin' });
  put('settings/main', { singlePrice: '300' });
  put('members/mem1', { id: 'mem1', name: 'אבי כהן', phone: '0521111111', email: 'a@b.co', birthDate: '1980-01-01', balance: 3, doorKey: doorKey('mem1'), nfcTag: 'https://club.gadibitton.co.il/user.html?id=mem1&c=good' });
  put('members/mem2', { id: 'mem2', name: 'רות לוי', phone: '0522222222', balance: 0, doorKey: doorKey('mem2'), nfcTag: null });
  put('members/vip1', { id: 'vip1', name: 'אורח', balance: 5, vipSlots: 1, doorKey: doorKey('vip1') });
  put('members/h1', { id: 'h1', name: 'יעל בר', balance: 8, sharedPair: 'pp', sharedHolder: true, doorKey: doorKey('h1') });
  put('members/h2', { id: 'h2', name: 'גיל בר', balance: 0, sharedPair: 'pp', doorKey: doorKey('h2') });
  put('members/old1', { id: 'old1', name: 'כרטיס ישן', balance: 1, nfcTag: '04:a1:b2:c3' });
  put('phones/0521111111', { createdAt: 'x' });
}
global.fetch = async (url, o = {}) => {
  const j = (b, status = 200) => new Response(JSON.stringify(b), { status }), auth = (o.headers || {}).Authorization || '';
  if (url.startsWith('https://www.micropay.co.il/extApi/scheduleSms.php')) { const q = new URL(url).searchParams; sent.push([q.get('list'), q.get('msg')]); return new Response('OK 1'); }
  if (url.includes('signInWithPassword')) return j({ idToken: 'bot', expiresIn: '3600' });
  const p = decodeURIComponent(url.split('/documents')[1] || '');
  const doc = (k) => ({ name: 'x/documents/' + k, fields: fields(db[k].o), updateTime: db[k].t });
  if (/^\/staff\/\d+$/.test(p) && auth !== 'Bearer bot') {   // the caller's own sign-in: the rules show each person only their own entry
    const ph = p.slice(7), k = 'staff/' + ph; if (auth === 'Bearer ' + jwt(GONE)) return j({}, 403); if (auth !== 'Bearer ' + jwt(ph)) return j({}, 401);
    const f = fields(db[k].o); if (f.activeUntil) f.activeUntil = { timestampValue: db[k].o.activeUntil }; return j({ name: 'x', fields: f });
  }
  assert.strictEqual(auth, 'Bearer bot', 'only the bot from here: ' + url);
  if (p === ':commit') {
    const w = JSON.parse(o.body).writes, key = n => n.split('/documents/')[1];
    if (w[0].updateTransforms) { const k = key(w[0].update.name); counts[k] = (counts[k] || 0) + 1; return j({ writeResults: [{ transformResults: [{ integerValue: String(counts[k]) }] }] }); }
    if (conflictOnce) { conflictOnce(); conflictOnce = null; }
    for (const x of w) { if (x.delete ? /^guestcheckins\//.test(key(x.delete)) : /^guestcheckins\//.test(key(x.update.name))) continue; assert(!x.delete, 'nothing is deleted'); const k = key(x.update.name), c = x.currentDocument; assert(c, 'every write has a condition'); if (c.exists === false ? db[k] : !db[k] || db[k].t !== c.updateTime) return j({}, 409); }
    for (const x of w) { if (x.delete) { delete db[key(x.delete)]; continue; } const k = key(x.update.name), n = Object.fromEntries(Object.entries(x.update.fields).map(([a, v]) => [a, dec(v)])); put(k, x.updateMask ? { ...db[k].o, ...n } : n); }
    if (dropAnswer) { dropAnswer = false; return j({}, 500); }
    return j({});
  }
  if (p.endsWith(':runQuery')) {
    const q = JSON.parse(o.body).structuredQuery, base = p.slice(1, -9), f = q.where.fieldFilter, pre = (base ? base + '/' : '') + q.from[0].collectionId + '/';
    const vals = f.op === 'IN' ? f.value.arrayValue.values.map(dec) : null;
    let ks = Object.keys(db).filter(k => k.startsWith(pre) && !k.slice(pre.length).includes('/')).filter(k => { const v = db[k].o[f.field.fieldPath]; return vals ? vals.includes(v) : f.op === 'EQUAL' ? v === dec(f.value) : v !== undefined && v > dec(f.value); });
    if (q.orderBy) ks.sort((a, b) => db[a].o.timestamp < db[b].o.timestamp ? 1 : -1);
    return j(ks.length ? ks.slice(0, q.limit).map(k => ({ document: doc(k) })) : [{}]);
  }
  if (o.method === 'PATCH') { const [k, q] = p.slice(1).split('?'); assert(/^(clubRegOtps|contestVoters)\//.test(k), 'plain write: ' + k); if (q && (q.includes('exists=false') ? db[k] : !db[k] || !q.includes(db[k].t))) return j({}, 409); put(k, Object.fromEntries(Object.entries(JSON.parse(o.body).fields).map(([a, v]) => [a, dec(v)]))); return j({}); }
  if (!o.method) return db[p.slice(1)] ? j(doc(p.slice(1))) : j({}, 404);
  throw new Error('unexpected address ' + url);
};
(async () => {
  const worker = (await import('file://' + tmp.replace(/\\/g, '/'))).default;
  const ENV = { SESSION_SECRET: 'x'.repeat(40), CONTEST_BOT_PASSWORD: 'x' };
  const run = async (body, token = jwt(DESK)) => {
    const r = await worker.fetch(new Request('https://w/api/desk', { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: JSON.stringify(body) }), ENV);
    return { s: r.status, b: await r.json() };
  };
  let r0 = 0; const rid = () => (++r0).toString(16).padStart(32, '0');
  const open = async id => (await run({ act: 'open', door: doorKey(id) })).b;
  const list = pre => Object.keys(db).filter(k => k.startsWith(pre)), bal = id => db['members/' + id].o.balance;
  let n = 0; const t = async (name, f) => { reset(); await f(); n++; console.log('PASS ' + name); };
  const err = console.error; console.error = () => {};

  await t('nobody, a stranger, other roles and a switched-off worker get nothing', async () => {
    const before = JSON.stringify(db);
    for (const [tok, s] of [['', 401], ['abc', 401], [jwt(DESK, 'gmail.com'), 403], [jwt(GONE), 403], [jwt(OFF), 403], [jwt(DOOR), 403], [jwt(CONT), 403], [jwt(GUESTS), 403], [jwt(ODD), 403], ['h.' + b64({ email: 's' + DESK + '-abc123@club-staff.local' }) + '.forged', 401]])
      for (const act of ['hello', 'open', 'view', 'enter', 'sell', 'move', 'code', 'add', 'card', 'linked', 'zzz']) assert.strictEqual((await run({ act, id: 'mem1', first: 'אא', last: 'בב', phone: '0529999999' }, tok)).s, s, tok + act);
    assert.strictEqual(JSON.stringify(db), before);
  });
  await t('an entry code opens one member, and no phone, email, birth date or card id comes back', async () => {
    const v = await open('mem1'); assert.strictEqual(v.name, 'אבי כהן'); assert.strictEqual(v.balance, 3); assert.strictEqual(v.price, 300);
    const raw = v.ticket.split('.').map(x => Buffer.from(x, 'base64url').toString('latin1')).join('|'); for (const x of ['mem1', DESK, '"i"']) assert(!raw.includes(x) && !v.ticket.includes(x), 'readable ticket: ' + x);
    assert.notStrictEqual(v.ticket, (await open('mem1')).ticket); assert.strictEqual(v.ticket.length, (await open('vip1')).ticket.length);
    const { ticket, ...rest } = v, s = JSON.stringify(rest); for (const x of ['0521111111', 'a@b.co', '1980', 'user.html', 'mem1', doorKey('mem1')]) assert(!s.includes(x), x);
  });
  await t('there is no search: a name, a part of a code or an unknown code finds nobody', async () => {
    for (const b of [{}, { door: 'אבי' }, { door: doorKey('mem1').slice(0, 23) }, { door: doorKey('zz') }, { id: '../staff/x' }, { id: '..' }, { serial: '%' }, { serial: '04:a1:b2' }, { door: { a: 1 } }]) assert.strictEqual((await run({ act: 'open', ...b })).s, 404, JSON.stringify(b));
  });
  await t('a planted code of another member is refused', async () => { db['members/mem2'].o.doorKey = doorKey('zz9'); assert.strictEqual((await run({ act: 'open', door: doorKey('zz9') })).s, 404); });
  await t('cards: the linked one opens; replaced and unlinked do not; an old one opens by its serial', async () => {
    assert.strictEqual((await run({ act: 'open', nfc: true, id: 'mem1', c: 'good' })).s, 200);
    assert.strictEqual((await run({ act: 'open', nfc: true, id: 'mem1', c: 'old' })).s, 409);
    assert.strictEqual((await run({ act: 'open', nfc: true, id: 'mem2', c: 'x' })).s, 409);
    assert.strictEqual((await run({ act: 'open', nfc: true, serial: '04:A1:B2:C3' })).b.name, 'כרטיס ישן');
  });
  await t('scans are limited per hour', async () => { for (let i = 0; i < 400; i++) await run({ act: 'open', door: 'x' }); assert.strictEqual((await run({ act: 'open', door: doorKey('mem1') })).s, 429); });
  await t('an entry takes 1 or 2 off and is recorded twice with the worker name', async () => {
    const v = await open('mem1'), id = rid(), a = await run({ act: 'enter', kind: 'couple', ticket: v.ticket, rid: id });
    assert.strictEqual(a.b.balance, 1); assert.strictEqual(a.b.before.couple, true);
    const c = db['checkins/k' + id].o; assert.deepStrictEqual(c, db['members/mem1/checkins/k' + id].o); assert.strictEqual(c.terminal, 'צוות זמני: דנה'); assert.strictEqual(c.memberId, 'mem1');
  });
  await t('the same request sent twice is saved once, also when the first answer was lost', async () => {
    const v = await open('mem1'), b = { act: 'enter', kind: 'single', ticket: v.ticket, rid: rid() }; dropAnswer = true;
    assert.strictEqual((await run(b)).s, 500); assert.strictEqual((await run(b)).b.balance, 2); assert.strictEqual(list('checkins/').length, 1);
    const s = { act: 'sell', method: 'cash', ticket: v.ticket, rid: rid() }; await run(s); await run(s); assert.strictEqual(bal('mem1'), 13); assert.strictEqual(list('payments/').length, 1);
  });
  await t('a second entry the same evening only after approval', async () => {
    const v = await open('mem1'); await run({ act: 'enter', kind: 'single', ticket: v.ticket, rid: rid() });
    const x = await run({ act: 'enter', kind: 'single', ticket: v.ticket, rid: rid() }); assert.strictEqual(x.s, 409); assert(/כבר נרשמה/.test(x.b.error)); assert.strictEqual(bal('mem1'), 2);
    assert.strictEqual((await run({ act: 'enter', kind: 'single', ticket: v.ticket, rid: rid(), again: true })).b.balance, 1);
  });
  await t('never below zero, no entry for a free member, no odd kinds', async () => {
    const v = await open('mem2'); assert.strictEqual((await run({ act: 'enter', kind: 'single', ticket: v.ticket, rid: rid() })).s, 409); assert.strictEqual(bal('mem2'), 0);
    const f = await open('vip1'); assert.strictEqual(f.free, true); assert.strictEqual((await run({ act: 'enter', kind: 'single', ticket: f.ticket, rid: rid() })).s, 409);
    for (const kind of ['vip-single', 'birthday', '', null]) assert.strictEqual((await run({ act: 'enter', kind, ticket: v.ticket, rid: rid() })).s, 400);
    for (const bad of [undefined, '', '../x', 'g'.repeat(32), 5]) assert.strictEqual((await run({ act: 'sell', method: 'cash', ticket: v.ticket, rid: bad })).s, 400);
  });
  await t('a balance that changed in between is read again, not overwritten', async () => {
    const v = await open('mem1'); conflictOnce = () => put('members/mem1', { ...db['members/mem1'].o, balance: 10 });
    assert.strictEqual((await run({ act: 'enter', kind: 'single', ticket: v.ticket, rid: rid() })).b.balance, 9);
  });
  await t('a sale: 11 entries at the price of the settings, whatever the page sends', async () => {
    const v = await open('mem2'), id = rid(), a = await run({ act: 'sell', method: 'credit', invoice: true, amount: 1, quantity: 500, price: 1, terminal: 'x', memberId: 'mem1', ticket: v.ticket, rid: id });
    assert.strictEqual(a.b.balance, 11); assert.strictEqual(bal('mem1'), 3); const p = db['payments/k' + id].o;
    assert.strictEqual(p.amount, 300); assert.strictEqual(p.quantity, 11); assert.strictEqual(p.paymentMethod, 'credit'); assert.strictEqual(p.wantsInvoice, true); assert.strictEqual(p.terminal, 'צוות זמני: דנה');
    for (const method of ['punchcard', '', undefined]) assert.strictEqual((await run({ act: 'sell', method, ticket: v.ticket, rid: rid() })).s, 400);
    put('settings/main', {}); assert.strictEqual((await run({ act: 'sell', method: 'cash', ticket: v.ticket, rid: rid() })).s, 409); assert.strictEqual(bal('mem2'), 11);
  });
  await t('a new card: only right after a sale by the same worker, to a member who has none; linked once it is written', async () => {
    const v = await open('mem2'), sale = rid(), card = (o = {}, tok) => run({ act: 'card', ticket: v.ticket, sale, ...o }, tok), before = db['members/mem2'].o.nfcTag;
    assert.strictEqual(v.card, false); assert.strictEqual((await open('mem1')).card, true);
    assert.strictEqual((await card()).s, 409); for (const x of [undefined, '', '../x', 5]) assert.strictEqual((await card({ sale: x })).s, 400);
    await run({ act: 'sell', method: 'cash', ticket: v.ticket, rid: sale });
    const a = await card(); assert.strictEqual(a.s, 200); assert(/^https:\/\/club\.gadibitton\.co\.il\/user\.html\?id=mem2&c=[A-Za-z0-9]{20}$/.test(a.b.write), a.b.write); assert.strictEqual(db['members/mem2'].o.nfcTag, before);
    assert.strictEqual((await card()).b.write, a.b.write);
    const m1 = await open('mem1'); assert.strictEqual((await run({ act: 'card', ticket: m1.ticket, sale })).s, 409);   // another member's sale
    assert.strictEqual((await card({}, jwt(SCAN))).s, 403); assert.strictEqual((await card({}, jwt(CLUB))).s, 410);
    const c2 = (await run({ act: 'open', door: doorKey('mem2') }, jwt(CLUB))).b; db['staff/' + CLUB].o.role = 'desk'; db['staff/' + CLUB].o.activeUntil = db['staff/' + DESK].o.activeUntil; assert.strictEqual((await run({ act: 'card', ticket: c2.ticket, sale }, jwt(CLUB))).s, 409);   // another worker's sale
    dropAnswer = true; assert.strictEqual((await card({ done: true })).s, 500); const d = await card({ done: true, url: 'https://evil', nfcTag: 'x' }); assert.strictEqual(d.b.card, true); assert.strictEqual(d.b.balance, 11); assert(!JSON.stringify(d.b).includes('user.html'));
    assert.strictEqual(db['members/mem2'].o.nfcTag, a.b.write); assert.strictEqual(list('memberLog/').length, 1); assert.strictEqual(db[list('memberLog/')[0]].o.terminal, 'צוות זמני: דנה');
    assert.strictEqual((await run({ act: 'open', nfc: true, id: 'mem2', c: a.b.write.split('&c=')[1] })).s, 200);
    const s2 = rid(); await run({ act: 'sell', method: 'cash', ticket: v.ticket, rid: s2 }); for (const o of [{}, { done: true }]) assert.strictEqual((await card({ sale: s2, ...o })).s, 409); assert.strictEqual(db['members/mem2'].o.nfcTag, a.b.write);
  });
  await t('regular club staff link a card without a sale, but never replace one', async () => {
    const go = (v, o) => run({ act: 'card', ticket: v.ticket, sale: 'a'.repeat(32), ...o }, jwt(CLUB)), v = (await run({ act: 'open', door: doorKey('mem2') }, jwt(CLUB))).b;
    const w = await go(v); assert.strictEqual(w.s, 200); assert.strictEqual(db['members/mem2'].o.nfcTag, null); assert.strictEqual((await go(v, { done: true })).b.card, true); assert.strictEqual(db['members/mem2'].o.nfcTag, w.b.write); assert.strictEqual(bal('mem2'), 0);
    assert.strictEqual((await go(v, { sale: 'b'.repeat(32) })).s, 409); const m = (await run({ act: 'open', door: doorKey('mem1') }, jwt(CLUB))).b, old = db['members/mem1'].o.nfcTag;
    for (const o of [{}, { done: true }]) assert.strictEqual((await go(m, o)).s, 409); assert.strictEqual(db['members/mem1'].o.nfcTag, old);
  });
  await t('a card cannot be made from an old or a cancelled sale', async () => {
    for (const x of [{ date: new Date(Date.now() - 21 * 60e3).toISOString() }, { canceledAt: 'x' }]) { reset(); const v = await open('mem2'), sale = rid(); await run({ act: 'sell', method: 'cash', ticket: v.ticket, rid: sale }); Object.assign(db['payments/k' + sale].o, x);
      for (const o of [{}, { done: true }]) assert.strictEqual((await run({ act: 'card', ticket: v.ticket, sale, ...o })).s, 409); assert.strictEqual(db['members/mem2'].o.nfcTag, null); }
  });
  await t('regular club staff use the same screen, with no time limit, under their own label', async () => {
    for (const x of [FULL, NOROLE]) { const f = (await run({ act: 'hello' }, jwt(x))).b; assert.strictEqual(f.quick, true); assert.strictEqual(f.sell, true); }
    const h = (await run({ act: 'hello' }, jwt(CLUB))).b; assert.strictEqual(h.quick, true); assert.strictEqual(h.sell, true); assert.strictEqual((await run({ act: 'hello' })).b.quick, false);
    const v = (await run({ act: 'open', door: doorKey('mem1') }, jwt(CLUB))).b, id = rid(); assert.strictEqual((await run({ act: 'enter', kind: 'single', ticket: v.ticket, rid: id }, jwt(CLUB))).b.balance, 2);
    assert.strictEqual(db['checkins/k' + id].o.terminal, 'כניסה מהירה: קבועה');
  });
  await t('a paper card cannot be typed in: there is no such action', async () => {
    const v = await open('mem2'), before = JSON.stringify(db['members/mem2']); assert.strictEqual((await run({ act: 'move', n: 7, ticket: v.ticket, rid: rid() })).s, 400); assert.strictEqual(JSON.stringify(db['members/mem2']), before);
  });
  await t('a whole phone number opens one member; a part, an unknown or a doubled one does not', async () => {
    for (const phone of ['0521111111', '052-1111111', '+972521111111']) assert.strictEqual((await run({ act: 'open', phone })).b.name, 'אבי כהן');
    for (const phone of ['052', '1111111', '052111111', 'אבי', '', null, { a: 1 }]) assert.strictEqual((await run({ act: 'open', phone })).s, 400);
    assert.strictEqual((await run({ act: 'open', phone: '0529999999' })).s, 404);
    put('members/twin', { id: 'twin', name: 'תאום', phone: '0521111111', balance: 1 }); assert.strictEqual((await run({ act: 'open', phone: '0521111111' })).s, 409);
  });
  await t('phone lookups are limited per hour', async () => { for (let i = 0; i < 100; i++) await run({ act: 'open', phone: '0529999999' }); assert.strictEqual((await run({ act: 'open', phone: '0521111111' })).s, 429); });
  await t('a shared card: everything goes to the one balance, both histories', async () => {
    const v = await open('h2'); assert.strictEqual(v.balance, 8); assert.strictEqual(v.shared, 'יעל');
    const id = rid(); await run({ act: 'enter', kind: 'couple', ticket: v.ticket, rid: id }); assert.strictEqual(bal('h1'), 6); assert.strictEqual(bal('h2'), 0); assert.strictEqual(db['checkins/k' + id].o.card, 'h1');
    await run({ act: 'sell', method: 'cash', ticket: v.ticket, rid: rid() }); assert.strictEqual(bal('h1'), 17);
    assert(list('memberLog/').some(k => db[k].o.memberId === 'h1')); assert.strictEqual(bal('h2'), 0);
  });
  await t('a ticket: not forged, not of another worker, not after 20 minutes', async () => {
    const v = await open('mem1'), b = { act: 'enter', kind: 'single' };
    put('staff/' + OFF, { name: 'שני', role: 'desk', activeUntil: new Date(Date.now() + 9e5).toISOString() });
    assert.strictEqual((await run({ ...b, ticket: v.ticket, rid: rid() }, jwt(OFF))).s, 410);
    const [iv, sig] = v.ticket.split('.'); for (const x of ['', 'x.y', '.', '%.%', iv + '.' + (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1), v.ticket.slice(0, -4), b64({ i: 'mem2', s: DESK, e: Date.now() + 1e6 }) + '.' + sig, null, 5]) assert.strictEqual((await run({ ...b, ticket: x, rid: rid() })).s, 410);
    const now = Date.now; Date.now = () => now() + 21 * 60e3; try { assert.strictEqual((await run({ ...b, ticket: v.ticket, rid: rid() })).s, 410); } finally { Date.now = now; }
    assert.strictEqual(bal('mem1'), 3);
  });
  const NEW = { first: 'נועה', last: 'כץ', phone: '052-333 4444', city: 'חיפה', birthDate: '1980-12-31' }, smsCode = () => /\d{6}/.exec(sent.at(-1)[1])[0];
  await t('a new member: only with the code sent to that phone; name and phone, balance 0', async () => {
    const c = await run({ act: 'code', ...NEW }); assert.deepStrictEqual(c, { s: 200, b: { ok: true } }); assert.strictEqual(sent[0][0], '0523334444');
    const good = smsCode(), wrong = good === '123456' ? '123457' : '123456';
    for (const code of [undefined, '', '12345', wrong]) assert.strictEqual((await run({ act: 'add', ...NEW, code })).s, 400);
    assert.strictEqual((await run({ act: 'add', ...NEW, phone: '0523334445', code: good })).s, 400);   // the code of another phone
    assert.strictEqual(list('members/').length, 6);
    const a = await run({ act: 'add', ...NEW, code: good, balance: 99, vipSlots: 3, marketingConsent: true }); assert.strictEqual(a.b.name, 'נועה כץ'); assert.strictEqual(a.b.balance, 0); assert(!/חיפה|1980/.test(JSON.stringify(a.b)));
    { const m = Object.entries(db).find(([k, v]) => k.startsWith('members/') && v.o.name === 'נועה כץ')[1].o; assert.deepStrictEqual([m.city, m.country, m.birthDate], ['חיפה', 'ישראל', '1980-12-31']); }
    const k = list('members/').find(x => db[x].o.phone === '0523334444'), m = db[k].o;
    assert.deepStrictEqual(Object.keys(m).sort(), ['balance', 'birthDate', 'city', 'country', 'createdAt', 'doorKey', 'id', 'lastName', 'name', 'phone', 'phoneVerifiedAt']); assert.strictEqual(m.doorKey, doorKey(m.id)); assert(db['phones/0523334444']);
    assert.strictEqual((await run({ act: 'open', door: doorKey(m.id) })).b.name, 'נועה כץ'); assert(list('memberLog/').some(x => db[x].o.memberId === m.id)); assert(!JSON.stringify(a.b).includes(m.id) && !Buffer.from(a.b.ticket.split('.')[1], 'base64url').toString('latin1').includes(m.id));
  });
  await t('five wrong codes close the code; a second SMS within a minute is refused', async () => {
    await run({ act: 'code', ...NEW }); const good = smsCode(), wrong = good === '123456' ? '123457' : '123456'; assert.strictEqual((await run({ act: 'code', ...NEW })).s, 429); assert.strictEqual(sent.length, 1);
    for (let i = 0; i < 5; i++) await run({ act: 'add', ...NEW, code: wrong }); assert.strictEqual((await run({ act: 'add', ...NEW, code: good })).s, 400); assert.strictEqual(list('members/').length, 6);
  });
  await t('a phone that is taken, a bad phone and a bad name are refused before an SMS', async () => {
    const x = await run({ act: 'code', ...NEW, phone: '0521111111' }); assert.strictEqual(x.s, 409); assert(!x.b.error.includes('אבי')); assert.strictEqual((await run({ act: 'code', ...NEW, phone: '0522222222' })).s, 409);
    for (const b of [{ phone: '+33612345678' }, { phone: '1' }, { first: 'א' }, { last: '' }, { last: '05' }, { city: '' }, { city: 'רחוב 5' }, { birthDate: '' }, { birthDate: '1980-02-31' }, { birthDate: '2026-01-01' }, { birthDate: '1700-01-01' }]) assert.strictEqual((await run({ act: 'code', ...NEW, ...b })).s, 400); assert.strictEqual(sent.length, 0);
  });
  await t('"scan only": opens a member and records an entry; no sale, no new member, no SMS', async () => {
    const tok = jwt(SCAN); assert.strictEqual((await run({ act: 'hello' }, tok)).b.sell, false); assert.strictEqual((await run({ act: 'hello' })).b.sell, true);
    const v = (await run({ act: 'open', door: doorKey('mem1') }, tok)).b; assert.strictEqual(v.name, 'אבי כהן'); assert.strictEqual((await run({ act: 'open', phone: '0521111111' }, tok)).s, 200);
    const id = rid(); assert.strictEqual((await run({ act: 'enter', kind: 'single', ticket: v.ticket, rid: id }, tok)).b.balance, 2); assert.strictEqual(db['checkins/k' + id].o.terminal, 'צוות זמני: רון');
    const before = JSON.stringify(db), seller = (await open('mem1')).ticket;
    for (const b of [{ act: 'sell', method: 'cash' }, { act: 'code', ...NEW }, { act: 'add', ...NEW, code: '123456' }, { act: 'zzz' }, {}]) for (const ticket of [v.ticket, seller]) assert.strictEqual((await run({ ...b, ticket, rid: rid(), sell: true, role: 'desk' }, tok)).s, 403, JSON.stringify(b));
    assert.strictEqual(JSON.stringify(db), before); assert.strictEqual(sent.length, 0);
    db['staff/' + SCAN].o.activeUntil = new Date(Date.now() - 1000).toISOString(); assert.strictEqual((await run({ act: 'open', door: doorKey('mem1') }, tok)).s, 403);
  });
  const party = () => {
    const today = new Date().getUTCDay(), soon = new Date(Date.now() + 9e6).toISOString(), past = new Date(Date.now() - 1000).toISOString();
    put('guests/g1', { id: 'g1', name: 'דוד', slots: 2, expiresAt: soon }); put('guests/g2', { id: 'g2', name: 'פג תוקף', slots: 1, expiresAt: past });
    put('members/v2', { id: 'v2', name: 'קבוע היום', phone: '0527777777', balance: 4, vipSlots: 3, days: [today] }); put('members/v3', { id: 'v3', name: 'קבוע מחר', vipSlots: 1, days: [(today + 1) % 7] });
    put('members/r1', { id: 'r1', name: 'רץ', marathonSlots: 1 }); put('members/r0', { id: 'r0', name: 'לא רץ', marathonSlots: 0 });
  };
  await t('guest list: only who is invited tonight, names and numbers only, for each kind of temporary staff', async () => {
    party();
    for (const p of [LIST, SCAN, DESK, CLUB]) {
      const { s, b } = await run({ act: 'guests' }, jwt(p)); assert.strictEqual(s, 200);
      assert.deepStrictEqual(b.guests.map(g => [g.name, g.type, g.slots, g.came]).sort(), [['אורח', 'vip', 1, 0], ['דוד', 'temp', 2, 0], ['קבוע היום', 'vip', 3, 0], ['רץ', 'marathon', 1, 0]].sort());
      assert.deepStrictEqual(Object.keys(b.guests[0]).sort(), ['came', 'name', 'ref', 'slots', 'type']); for (const x of ['0527777777', '"g1"', 'v2', 'vip1', '"r1"']) assert(!JSON.stringify(b).includes(x), x);
    }
    for (const tok of ['', jwt(OFF), jwt(DOOR), jwt(CONT), jwt(GUESTS), jwt(GONE), jwt(ODD)]) for (const act of ['guests', 'guest']) assert([401, 403].includes((await run({ act }, tok)).s));
  });
  await t('guest list: mark, change how many, take off; also a mark made in the club screen; never twice', async () => {
    party(); const tok = jwt(LIST), of = (b, n) => b.guests.find(g => g.name === n), marks = () => list('guestcheckins/').map(k => db[k].o), date = new Date().toISOString().slice(0, 10);
    const ref = of((await run({ act: 'guests' }, tok)).b, 'דוד').ref;
    await Promise.all([run({ act: 'guest', ref, count: 2 }, tok), run({ act: 'guest', ref, count: 2 }, jwt(DESK))]); assert.strictEqual(marks().length, 1);
    { const m = marks()[0]; assert.deepStrictEqual([m.refId, m.type, m.date, m.count, m.name], ['g1', 'temp', date, 2, 'דוד']); assert(m.terminal.startsWith('צוות זמני: ')); }
    assert.strictEqual(of((await run({ act: 'guest', ref, count: 1 }, tok)).b, 'דוד').came, 1); assert.strictEqual(marks().length, 1); assert.strictEqual(marks()[0].count, 1);
    for (const count of [3, -1, 1.5, '1', null, undefined]) assert.strictEqual((await run({ act: 'guest', ref, count }, tok)).s, 400); for (const r of ['g1', '', null, {}, 'x'.repeat(24)]) assert.strictEqual((await run({ act: 'guest', ref: r, count: 1 }, tok)).s, 404);
    assert.strictEqual(of((await run({ act: 'guest', ref, count: 0 }, tok)).b, 'דוד').came, 0); assert.strictEqual(marks().length, 0); assert.strictEqual((await run({ act: 'guest', ref, count: 0 }, tok)).s, 200);
    put('guestcheckins/adm', { id: 'adm', refId: 'v2', name: 'קבוע היום', type: 'vip', date, count: 3, terminal: 'ראשי' });
    const v = of((await run({ act: 'guests' }, tok)).b, 'קבוע היום'); assert.strictEqual(v.came, 3); await run({ act: 'guest', ref: v.ref, count: 2 }, tok); assert.strictEqual(marks().length, 1); assert.strictEqual(db['guestcheckins/adm'].o.count, 2);
    await run({ act: 'guest', ref: v.ref, count: 0 }, tok); assert.strictEqual(marks().length, 0);
  });
  await t('"guests only": no member is opened, no entry, no sale, no new member, no SMS; off = locked out', async () => {
    party(); const tok = jwt(LIST), ticket = (await open('mem1')).ticket; assert.strictEqual((await run({ act: 'hello' }, tok)).b.guestsOnly, true); assert.strictEqual((await run({ act: 'hello' })).b.guestsOnly, false); const before = JSON.stringify(db);
    for (const b of [{ act: 'open', door: doorKey('mem1') }, { act: 'open', phone: '0521111111' }, { act: 'view' }, { act: 'enter', kind: 'single' }, { act: 'sell', method: 'cash' }, { act: 'card', sale: rid() }, { act: 'code', ...NEW }, { act: 'add', ...NEW, code: '123456' }, { act: 'zzz' }, {}]) assert.strictEqual((await run({ ...b, ticket, rid: rid(), guestsOnly: false }, tok)).s, 403, JSON.stringify(b));
    assert.strictEqual(JSON.stringify(db), before); assert.strictEqual(sent.length, 0);
    db['staff/' + LIST].o.activeUntil = new Date(Date.now() - 1000).toISOString(); assert.strictEqual((await run({ act: 'guests' }, tok)).s, 403);
  });
  await t('no card address is ever given: linking a card is left to the regular staff', async () => {
    const v = await open('mem2'); for (const act of ['card', 'linked']) assert.strictEqual((await run({ act, c: 'a'.repeat(16), ticket: v.ticket })).s, 400); assert.strictEqual(db['members/mem2'].o.nfcTag, null);
  });
  console.error = err; console.log(n + ' checks passed');
})().catch(e => { console.log(e); process.exit(1); });
