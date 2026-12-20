// Shared punch card (two members, one balance) in app.js, with a made-up database: node tests/shared-card.test.js
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const cut = (from, to) => { const i = src.indexOf(from), j = src.indexOf(to, i); assert(i >= 0 && j > i, 'missing ' + from); return src.slice(i, j); };
const code = cut('function _changeBalance(', 'function _updateMember(');
let writes, members;
const ref = id => ({ id, collection: c => ({ doc: d => ({ path: id + '/' + c + '/' + d }) }) });
const _db = { batch: () => ({ update: (r, f) => writes.push(['update', r.id || r.path, f]), set: (r, f) => writes.push(['set', r.id || r.path, f]), commit: () => Promise.resolve() }),
  collection: c => ({ doc: id => c === 'members' ? ref(id) : { id: c + '/' + id } }) };
const firebase = { firestore: { FieldValue: { increment: n => ({ inc: n }) } } };
const num = v => Number(v) || 0, _saved = () => {};
const api = new Function('_db', 'firebase', 'num', '_saved', 'getMembers', '_members', code + '; return { _changeBalance, _partnerOf, _cardOf, _balanceOf };');
let n = 0; const t = (name, f) => { writes = []; f(); n++; console.log('PASS ' + name); };
const setup = list => { members = list; return api(_db, firebase, num, _saved, () => members, members); };

t('a member of a pair uses the holder\'s balance, and an entry is taken from the holder', () => {
  const A = setup([{ id: 'h', name: 'H', balance: 10, sharedPair: 'k1', sharedHolder: true }, { id: 'p', name: 'P', balance: 0, sharedPair: 'k1' }]);
  assert.strictEqual(A._balanceOf(members[1]), 10);
  A._changeBalance(members[1], -2, {}, 'x', (b, r) => b.set(r.collection('checkins').doc('c1'), {}));
  assert.deepStrictEqual(writes, [['update', 'h', { balance: { inc: -2 } }], ['set', 'p/checkins/c1', {}]]);
  assert.strictEqual(members[0].balance, 8); assert.strictEqual(members[1].balance, 0);
});
t('the member\'s own fields stay on the member, the entries go to the holder', () => {
  const A = setup([{ id: 'h', balance: 0, sharedPair: 'k1', sharedHolder: true }, { id: 'p', balance: 0, sharedPair: 'k1' }]);
  A._changeBalance(members[1], 11, { punchCardMigrated: 11 }, 'x');
  assert.deepStrictEqual(writes, [['update', 'p', { punchCardMigrated: 11 }], ['update', 'h', { balance: { inc: 11 } }]]);
});
t('two holders, a lone card or three cards on one pair id are not shared', () => {
  const A = setup([{ id: 'h', balance: 5, sharedPair: 'k1', sharedHolder: true }, { id: 'p', balance: 1, sharedPair: 'k1', sharedHolder: true }, { id: 'q', balance: 2, sharedPair: 'gone' }, { id: 'r', balance: 4, sharedPair: 'k3' }, { id: 's', balance: 0, sharedPair: 'k3' }, { id: 't', balance: 0, sharedPair: 'k3', sharedHolder: true }]);
  assert.strictEqual(A._balanceOf(members[1]), 1); assert.strictEqual(A._partnerOf(members[1]), null); assert.strictEqual(A._balanceOf(members[2]), 2);
  assert.strictEqual(A._partnerOf(members[3]), null, 'three cards with one pair id are not shared');
  A._changeBalance(members[1], -1, {}, 'x');
  assert.deepStrictEqual(writes, [['update', 'p', { balance: { inc: -1 } }]]);
});
t('a card of its own works as before', () => {
  const A = setup([{ id: 'a', balance: 3 }]);
  A._changeBalance(members[0], -1, { lastBirthdayCheckinWeek: 'w' }, 'x');
  assert.deepStrictEqual(writes, [['update', 'a', { lastBirthdayCheckinWeek: 'w', balance: { inc: -1 } }]]);
});
t('the holder finds the partner too', () => {
  const A = setup([{ id: 'h', sharedPair: 'k1', sharedHolder: true }, { id: 'p', sharedPair: 'k1' }]);
  assert.strictEqual(A._partnerOf(members[0]).id, 'p'); assert.strictEqual(A._cardOf(members[0]).id, 'h');
});
t('cancelling after the sharing ended goes back to the card that paid', () => {
  const A = setup([{ id: 'h', balance: 6 }, { id: 'p', balance: 0 }]);
  A._changeBalance(members[1], 1, {}, 'x', null, 'h');
  assert.deepStrictEqual(writes, [['update', 'h', { balance: { inc: 1 } }]]);
});
console.log(n + ' checks passed');
