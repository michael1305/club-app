// Mailing lists logic, with made-up people:  node tests/mailing-core.test.js
'use strict';
const assert = require('assert'), C = require('../mailing-core.js');
const ALL = 'עדכונים ב-SMS, בוואטסאפ ובדוא"ל.', SMS = 'עדכונים בSMS. (אושר בפרופיל)';
const MARK = '2030-01-10T10:00:00Z', OLD = '2030-01-09T10:00:00Z', NEW = '2030-01-11T10:00:00Z';
const m = (n, o) => ({ name: 'P' + n, email: 'p' + n + '@example.com', phone: '05000000' + String(n).padStart(2, '0'), marketingConsent: true, consentText: ALL, consentAt: NEW, createdAt: NEW, ...o });
const keys = l => l.map(p => p.key);
let n = 0; const t = (name, f) => { f(); n++; console.log('PASS ' + name); };

t('phones: every way of writing is the same number', () => ['050-0000001', '+972 50 000 0001', '00972500000001', '9720500000001', 500000001].forEach(v => assert.equal(C.phone(v), '972500000001')));
t('phones: too short is not a phone', () => assert.equal(C.phone('12345678'), ''));
t('handled before the mark is not new', () => assert.deepEqual(keys(C.compare([m(1, { consentAt: OLD }), m(2)], 'sms', MARK, null).add), ['972500000002']));
t('a veteran who agreed only now is new', () => assert.equal(C.compare([m(1, { createdAt: OLD })], 'email', MARK, null).add.length, 1));
t('no consent is never listed', () => ['email', 'sms', 'whatsapp'].forEach(ch => { const r = C.compare([m(1, { marketingConsent: false, consentAt: undefined, consentText: '' }), m(2, { marketingConsent: undefined, consentAt: undefined })], ch, MARK, null); assert.equal(r.add.length + r.remove.length + r.decide.length, 0); }));
t('consent to SMS only is not consent to email or WhatsApp', () => { const x = [m(1, { consentText: SMS })]; assert.equal(C.compare(x, 'sms', MARK, null).add.length, 1); assert.equal(C.compare(x, 'email', MARK, null).add.length, 0); assert.equal(C.compare(x, 'whatsapp', MARK, null).add.length, 0); });
t('turning a channel off stops only that channel', () => { const x = [m(1, { mailEmail: false })]; assert.equal(C.compare(x, 'email', MARK, null).add.length, 0); assert.equal(C.compare(x, 'email', MARK, null).remove.length, 1); assert.equal(C.compare(x, 'sms', MARK, null).add.length, 1); });
t('a member who asked to leave goes to removal', () => assert.equal(C.compare([m(1, { leaving: true })], 'sms', MARK, null).remove.length, 1));
t('removal lists only people who are in the file', () => { const f = C.readList([{ name: 'x', rows: [['טלפון'], ['0500000001']] }], 'sms'); assert.deepEqual(keys(C.compare([m(1, { mailSms: false }), m(2, { mailSms: false })], 'sms', MARK, f).remove), ['972500000001']); });
t('one phone, two cards, yes and no: a person decides', () => { const r = C.compare([m(1), m(1, { mailSms: false })], 'sms', MARK, null); assert.equal(r.add.length, 0); assert.equal(r.remove.length, 0); assert.equal(r.decide.length, 1); });
t('already in the file is not added', () => { const f = C.readList([{ name: 'x', rows: [['P1@Example.com ', 'abc']] }], 'email'); const r = C.compare([m(1), m(2)], 'email', MARK, f); assert.deepEqual(keys(r.add), ['p2@example.com']); assert.equal(r.inFile, 1); });
t('removed in the past and agreed again: a person decides', () => { const f = C.readList([{ name: 'רשימה נקייה', rows: [['אימייל'], ['z@example.com']] }, { name: 'הוסרו', rows: [['אימייל'], ['p1@example.com']] }], 'email'); const r = C.compare([m(1)], 'email', MARK, f); assert.equal(r.add.length, 0); assert.equal(r.decide.length, 1); });
t('the old list: "no" in the wants-mail column is removed, not active', () => { const f = C.readList([{ name: 's', rows: [['אימייל', 'מעוניין בהודעות דואר'], ['a@example.com', 'No'], ['b@example.com', 'Yes']] }], 'email'); assert.deepEqual([...f.has], ['b@example.com']); assert.deepEqual([...f.removed], ['a@example.com']); });
t('handled but missing from the file is shown apart', () => { const f = C.readList([{ name: 'x', rows: [['טלפון'], ['0500000009']] }], 'sms'); const r = C.compare([m(1, { consentAt: OLD })], 'sms', MARK, f); assert.equal(r.add.length, 0); assert.equal(r.old.length, 1); });
t('only the phone column is read when there is one', () => { const f = C.readList([{ name: 'x', rows: [['טלפון', 'מספר חבר'], ['0500000001', 512345678]] }], 'sms'); assert.equal(f.has.size, 1); });
t('communities are counted by name', () => assert.equal(C.readList([{ name: 'a', rows: [['מספר נייד', 'שם קבוצה'], ['972500000001', 'A'], ['972500000002', 'A']] }, { name: 'b', rows: [['מספר נייד', 'שם קבוצה'], ['972500000001', 'B']] }], 'whatsapp').groups.size, 2));
t('a number abroad saved without its country code still matches', () => { const f = C.readList([{ name: 'x', rows: [['טלפון'], ['2025550123']] }], 'whatsapp'); assert.equal(C.compare([m(1, { phone: '+1 202 555 0123' })], 'whatsapp', MARK, f).inFile, 1); });
// 2026-12-22, owner's request: the email download is the mail system's own import format (his example file)
t('the file for the mail system: UTF-16, 16 columns, yes or no', () => {
    const r = C.compare([m(1, { name: 'Dana Bar Lev', lastName: 'Bar Lev', city: 'X\tY' }), m(2, { name: '=Evil "A"' })], 'email', MARK, null), b = Buffer.from(C.mailFile(r.add, 'yes'));
    assert.deepEqual([b[0], b[1]], [0xff, 0xfe]);
    const text = b.toString('utf16le').slice(1), rows = text.split('\r\n'); assert.equal(rows.pop(), '');
    const cells = rows.map(x => x.split('\t')); assert.equal(cells.length, 3); cells.forEach(c => assert.equal(c.length, 16));
    assert.equal(cells[0].join('|'), 'דואר אלקטרוני|שם משפחה|שם פרטי|שם מלא|כתובת|עיר|טלפון נייד|טלפון|פקס|מיקוד|סיסמא|מעוניין בהודעות דואר|חברה|תאריך יום הולדת|תאריך יום הולדת|תאריך יום הולדת');
    const a = cells.find(c => c[0] === 'p1@example.com'), e = cells.find(c => c[0] === 'p2@example.com');
    assert.deepEqual([a[1], a[2], a[3], a[5], a[11]], ['Bar Lev', 'Dana', 'Dana Bar Lev', 'XY', 'yes']); assert.equal(C.phone(a[6]), C.phone('0500000001'));
    assert(e[3].startsWith("'=") && !text.includes('"'));
    assert.equal(Buffer.from(C.mailFile([], 'no')).length, 314);   // the empty file is the example, byte for byte
});
t('no valid email is counted, not listed', () => { const r = C.compare([m(1, { email: 'none' })], 'email', MARK, null); assert.equal(r.add.length, 0); assert.equal(r.noKey, 1); });
t('Excel never gets a formula', () => ['=1+1', '+1', '-1', '@x', '\t=1'].forEach(v => assert.ok(C.safeCell(v).startsWith("'"))));
t('living abroad: the country stands in for the town', () => { const c = o => C.compare([m(1, o)], 'email', MARK, null).add[0].city; assert.equal(c({ country: 'צרפת' }), 'צרפת'); assert.equal(c({ country: 'ישראל' }), ''); assert.equal(c({ country: 'ישראל', city: 'חיפה' }), 'חיפה'); });
t('Israel or abroad: WhatsApp by the number, email by the country', () => {
    const a = (o, ch) => C.compare([m(1, o)], ch, MARK, null).add[0].abroad;
    assert.equal(a({ country: 'צרפת' }, 'whatsapp'), false); assert.equal(a({ phone: '+33 612345678' }, 'whatsapp'), true);
    assert.equal(a({ country: 'צרפת' }, 'email'), true); assert.equal(a({ country: 'ישראל', phone: '+33 612345678' }, 'email'), false); assert.equal(a({ phone: '+33 612345678' }, 'email'), true); assert.equal(a({}, 'email'), false); });
t('SMS never lists a number abroad or a landline', () => { const f = C.readList([{ name: 'x', rows: [['טלפון'], ['0500000009']] }], 'sms'); [null, f].forEach(l => { const r = C.compare([m(1), m(2, { phone: '+33 612345678' }), m(3, { phone: '03-5000000' }), m(4, { phone: '+33 612345679', consentAt: OLD })], 'sms', MARK, l); assert.deepEqual(keys(r.add), ['972500000001']); assert.equal(r.skipped, 2); assert.equal(r.old.length, 0); }); });
const B = (k, at) => new Map([[k, { at: new Date(at).getTime() }]]), F = (...p) => C.readList([{ name: 'x', rows: [['טלפון'], ...p.map(x => [x])] }], 'sms');
t('do not send: never offered for adding, with or without a file, and other channels are not affected', () => { const b = B('972500000001', '2030-01-12T10:00:00Z'); [null, F('0500000009')].forEach(l => { const r = C.compare([m(1), m(2)], 'sms', MARK, l, b); assert.deepEqual(keys(r.add), ['972500000002']); assert.equal(r.decide.length + r.old.length, 0); }); assert.equal(C.compare([m(1)], 'email', MARK, null, b).add.length, 1); assert.equal(C.compare([m(1)], 'whatsapp', MARK, null, b).add.length, 1); });
t('do not send: still in the file goes to removal once, member or not', () => { const b = new Map([...B('972500000001', NEW), ...B('972500000007', NEW), ...B('972500000003', NEW), ...B('972500000004', NEW)]); const r = C.compare([m(1, { consentAt: OLD }), m(3, { mailSms: false })], 'sms', MARK, F('0500000001', '0500000007', '0500000003'), b); assert.deepEqual(keys(r.remove).sort(), ['972500000001', '972500000003', '972500000007']); });
t('do not send, then agreed again in the club: a person decides', () => { const r = C.compare([m(1)], 'sms', MARK, null, B('972500000001', OLD)); assert.equal(r.add.length, 0); assert.equal(r.decide.length, 1); });
t('pasted numbers: any writing, names around, two on a line, and the bad ones come back', () => { const r = C.phonesIn('דנה 050-1234567\n+972 52 123 4567, 0531234567 0541234567\n+972 (0)55-1234567;501234567\n03-5551234\n05012345678\nבלי מספר'); assert.deepEqual(r.phones.sort(), ['972501234567', '972521234567', '972531234567', '972541234567', '972551234567']); assert.deepEqual(r.bad, ['03-5551234', '05012345678']); });
t('a status file is split by status, and only clear refusals are ticked', () => { const s = C.byStatus([{ name: 'x', rows: [['דוח'], ['טלפון', 'סטטוס'], ['0500000001', 'פעיל'], [500000002, 'הוסר'], ['0500000003', 'לא קיים'], ['0500000004', ''], ['035550000', 'הוסר']] }]); assert.deepEqual([...s].map(([k, v]) => k + v.size), ['פעיל1', 'הוסר1', 'לא קיים1', 'בלי סטטוס1']); ['הוסר', 'לא קיים', 'מספר שגוי', 'לא פעיל', 'חסום'].forEach(x => assert.ok(C.DEAD.test(x), x)); ['פעיל', 'נמסר', 'לא נמסר', 'נשלח', ''].forEach(x => assert.ok(!C.DEAD.test(x), x)); });
t('the master list: a removed number in it is not active', () => { const f = C.readList([{ name: 'x', rows: [['טלפון', 'סטטוס'], ['0500000001', 'פעיל'], ['0500000002', 'הוסר']] }], 'sms'); assert.deepEqual([...f.has], ['972500000001']); assert.deepEqual([...f.removed], ['972500000002']); });
t('a card already on the owner\'s list is not new, and is counted apart', () => { const r = C.compare([m(1, { id: 'm1' }), m(2, { id: 'm2' })], 'sms', MARK, null, new Map(), new Set(['m1'])); assert.deepEqual(keys(r.add), ['972500000002']); assert.equal(r.known, 1); assert.equal(r.inFile, 0); });
t('a known card that turned the channel off is still to remove', () => { const r = C.compare([m(1, { id: 'm1', mailSms: false })], 'sms', MARK, null, new Map(), new Set(['m1'])); assert.equal(r.remove.length, 1); });
t('a file just chosen decides alone, the stored list is not used', () => { const r = C.compare([m(1, { id: 'm1' })], 'sms', MARK, C.readList([{ name: 'x', rows: [['טלפון'], ['0500000009']] }], 'sms'), new Map(), new Set(['m1'])); assert.equal(r.add.length, 1); assert.equal(r.known, 0); });
t('invitations: agreed, not in a community, not invited yet, whatever the mark says', () => {
  const all = [m(1, { id: 'm1' }), m(2, { id: 'm2', consentAt: OLD }), m(3, { id: 'm3' }), m(4, { id: 'm4' }), m(5, { id: 'm5', mailWhatsapp: false }), m(6, { id: 'm6', leaving: true })];
  assert.deepEqual(C.inviteQueue(all, new Set(['m3']), new Map([['m4', 1]])).map(p => p.id).sort(), ['m1', 'm2']); });
t('invitations: a second card with the same phone is not invited again', () => assert.equal(C.inviteQueue([m(1, { id: 'a' }), m(1, { id: 'b' })], new Set(), new Map([['a', 1]])).length, 0));
t('invitations: a newer community file chosen on the page counts too', () => assert.equal(C.inviteQueue([m(1, { id: 'a' })], new Set(), new Map(), C.readList([{ name: 'x', rows: [['טלפון'], ['0500000001']] }], 'whatsapp')).length, 0));
t('invitations: a new card with the phone of a community member is not invited', () => assert.equal(C.inviteQueue([m(1, { id: 'a', consentAt: OLD }), m(1, { id: 'b' })], new Set(['a']), new Map()).length, 0));
t('invitations: two cards with one phone show once', () => assert.equal(C.inviteQueue([m(1, { id: 'a' }), m(1, { id: 'b' })], new Set(), new Map()).length, 1));
t('a community file gives only the ids of club cards in it', () => assert.deepEqual(C.idsIn([m(1, { id: 'a' }), m(2, { id: 'b' }), m(3, { id: 'c', phone: '' })], C.readList([{ name: 'x', rows: [['טלפון'], ['0500000001'], ['0500000077']] }], 'whatsapp')), ['a']));
t('community: one file is enough, invited people move to "not joined", known and abroad are never counted', () => {
  const all = [1, 2, 3, 4].map(i => m(i, { id: 'c' + i })).concat(m(5, { id: 'c5', phone: '+34600000003', country: 'ספרד' })), f = C.readList([{ name: 'x', rows: [['טלפון'], ['0500000001']] }], 'whatsapp');
  const r = C.community(all, new Set(['c2']), new Map([['c3', 1]]), f);
  assert.deepEqual([r.add.map(p => p.id), r.old.map(p => p.id), r.abroad, r.inFile], [['c4'], ['c3'], 1, 1]); });
t('community: whoever cancelled is to be removed only if in a community', () => {
  const all = [1, 2, 3].map(i => m(i, { id: 'c' + i, mailWhatsapp: false })), f = C.readList([{ name: 'x', rows: [['טלפון'], ['0500000001']] }], 'whatsapp');
  assert.deepEqual(C.community(all, new Set(['c2']), new Map(), f).remove.map(p => p.id).sort(), ['c1', 'c2']); });
t('invitations: people abroad are not shown', () => assert.deepEqual(C.inviteQueue([m(1, { id: 'a' }), m(2, { id: 'b', phone: '+34600000003', country: 'ספרד' })], new Set(), new Map()).map(p => p.id), ['a']));
t('invitations: the link holds only digits and the text', () => assert.equal(C.inviteLink('972500000001', 'א&b'), 'https://wa.me/972500000001?text=%D7%90%26b'));
t('invitations: on a computer the link opens WhatsApp in the browser', () => assert.equal(C.inviteLink('972500000001', 'א&b', true), 'https://web.whatsapp.com/send?phone=972500000001&text=%D7%90%26b'));
console.log(n + ' checks passed');
