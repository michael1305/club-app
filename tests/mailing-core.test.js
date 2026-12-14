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
t('no valid email is counted, not listed', () => { const r = C.compare([m(1, { email: 'none' })], 'email', MARK, null); assert.equal(r.add.length, 0); assert.equal(r.noKey, 1); });
t('Excel never gets a formula', () => ['=1+1', '+1', '-1', '@x', '\t=1'].forEach(v => assert.ok(C.safeCell(v).startsWith("'"))));
t('living abroad: the country stands in for the town', () => { const c = o => C.compare([m(1, o)], 'email', MARK, null).add[0].city; assert.equal(c({ country: 'צרפת' }), 'צרפת'); assert.equal(c({ country: 'ישראל' }), ''); assert.equal(c({ country: 'ישראל', city: 'חיפה' }), 'חיפה'); });
t('Israel or abroad: WhatsApp by the number, email by the country', () => {
    const a = (o, ch) => C.compare([m(1, o)], ch, MARK, null).add[0].abroad;
    assert.equal(a({ country: 'צרפת' }, 'whatsapp'), false); assert.equal(a({ phone: '+33 612345678' }, 'whatsapp'), true);
    assert.equal(a({ country: 'צרפת' }, 'email'), true); assert.equal(a({ country: 'ישראל', phone: '+33 612345678' }, 'email'), false); assert.equal(a({ phone: '+33 612345678' }, 'email'), true); assert.equal(a({}, 'email'), false); });
t('SMS never lists a number abroad or a landline', () => { const f = C.readList([{ name: 'x', rows: [['טלפון'], ['0500000009']] }], 'sms'); [null, f].forEach(l => { const r = C.compare([m(1), m(2, { phone: '+33 612345678' }), m(3, { phone: '03-5000000' }), m(4, { phone: '+33 612345679', consentAt: OLD })], 'sms', MARK, l); assert.deepEqual(keys(r.add), ['972500000001']); assert.equal(r.skipped, 2); assert.equal(r.old.length, 0); }); });
console.log(n + ' checks passed');
