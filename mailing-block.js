// "Do not send SMS" (mailing.html, SMS tab): the numbers that must never get a marketing SMS, kept in Firestore smsBlocked/{972…}.
// This is the only place the mailing screen saves numbers: the number, the time, and how it was added. Never a name.
// The rules decide who may read, add (all who open this screen) and delete (full staff only).
(function (root) {
    'use strict';
    const COL = 'smsBlocked', PART = 400;   // a Firestore batch holds up to 500
    // → Map: number → time it was added (ms)
    async function load(db) {
        const out = new Map();
        (await db.collection(COL).get({ source: 'server' })).forEach(d => { const at = d.data().at; out.set(d.id, { at: at && at.toMillis ? at.toMillis() : 0, why: d.data().why === 'file' ? 'file' : 'manual' }); });
        return out;
    }
    // Adds only numbers that are not there yet, because an existing one may not be changed.
    async function add(db, now, phones, why) {
        const fresh = [...new Set(phones)].filter(p => /^9725\d{8}$/.test(p));
        const had = await load(db), todo = fresh.filter(p => !had.has(p));
        for (let i = 0; i < todo.length; i += PART) {
            const b = db.batch();
            todo.slice(i, i + PART).forEach(p => b.set(db.collection(COL).doc(p), { at: now(), why }));
            await b.commit();
        }
        return todo.length;
    }
    const remove = (db, phone) => db.collection(COL).doc(phone).delete();

    const api = { load, add, remove };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MailingBlock = api;
})(typeof window !== 'undefined' ? window : globalThis);
