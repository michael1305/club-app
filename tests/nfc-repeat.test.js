// A card held to the phone is read again and again: what the club screen says. node tests/nfc-repeat.test.js
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8').replace(/\r/g, '');
const cut = (a, b) => { const i = app.indexOf(a), j = app.indexOf(b, i); assert(i >= 0 && j > i, a); return app.slice(i, j); };
const code = cut('let _checkinResultTimer', 'function hideCheckinResult') + cut('let _lastNfcSerial = null', 'function _nfcMessageTexts') + cut('function _nfcCardCheck', 'function _newNfcCardUrl') + cut('function _nfcHandleCard', 'function toggleNfc')
  + "\nreturn { read(serial, texts) { if (_nfcRepeat(serial)) return; _nfcHandleCard(_nfcCardCheck(texts, serial)); }, close() { _lastNfcSerialTs = Date.now(); } };";
const url = (id, c) => `https://club.gadibitton.co.il/user.html?id=${id}&c=${c}`;
function make(onCheckin) {
  const s = { now: 1e6, toasts: [], boxes: [], opened: [], line: { hidden: true }, closeBox: null };
  const doc = { getElementById: id => id === 'page-checkin' ? { classList: { contains: () => onCheckin } } : s.line };
  const members = [{ id: 'a', name: 'א', nfcTag: url('a', '1') }, { id: 'b', name: 'ב', nfcTag: null }];
  s.app = new Function('document', 'Date', 'showToast', 'tellUser', 'doCheckin', 'getMembers', 'extractMemberIdFromText', '_nfcAvailable', 'startNfc', 'hideCheckinResult', 'setTimeout', 'clearTimeout', code)(
    doc, { now: () => s.now }, t => s.toasts.push(t), t => { s.boxes.push(t); return { then: f => { s.closeBox = f; } }; }, id => s.opened.push(id), () => members, t => new URL(t).searchParams.get('id'), () => false, () => {}, () => {}, () => 0, () => {});
  return s;
}
{ // a cancelled card on the members page: the reason, every time, and never only "wait"
  const s = make(false);
  for (let i = 0; i < 20; i++) { s.app.read('x', [url('b', '9')]); s.now += 400; }
  assert.strictEqual(s.boxes.length, 1); assert(/בוטל/.test(s.boxes[0])); s.closeBox();
  s.now += 500; s.app.read('x', [url('b', '9')]); assert.strictEqual(s.boxes.length, 1);
  s.now += 2000; s.app.read('x', [url('b', '9')]); assert.strictEqual(s.boxes.length, 2); assert.strictEqual(s.toasts.length, 0); assert.strictEqual(s.opened.length, 0);
}
{ // replaced, unknown and empty cards are explained too
  for (const [t, re] of [[[url('a', 'old')], /הוחלף/], [[], /לא מזוהה/]]) { const s = make(false); s.app.read('y', t); assert(re.test(s.boxes[0])); assert.strictEqual(s.opened.length, 0); }
}
{ // on the check-in page the reason stays in its line
  const s = make(true); s.app.read('x', [url('b', '9')]); assert(/בוטל/.test(s.line.textContent)); assert.strictEqual(s.boxes.length, 0);
}
{ // a good card: opened once while it is held, and again 5 seconds after the member was closed
  const s = make(false);
  s.app.read('g', [url('a', '1')]); s.now += 1000; s.app.close(); s.now += 4900; s.app.read('g', [url('a', '1')]); assert.strictEqual(s.opened.length, 1); assert.strictEqual(s.toasts.length, 1);
  s.now += 200; s.app.read('g', [url('a', '1')]); assert.strictEqual(s.opened.length, 2);
}
console.log('PASS nfc repeat');
