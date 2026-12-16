// The "update Micropay" button (mailing.html, SMS tab). Asks our server (contest-api) to update the SMS list in Micropay.
// Sends only member ids and the staff sign-in: the server looks up each phone and consent by itself, and adds the "do not send" list by itself.
(function (root) {
    'use strict';
    const API = 'https://club-contest-api.contest-api.workers.dev/api/mailing/micropay', PART = 300;
    // → {added, already, removed, refused}; throws with a Hebrew message. Running it again is safe.
    async function update(user, add, off) {
        const ids = l => [...new Set(l.map(p => p.id).filter(Boolean))], a = ids(add), o = ids(off);
        const sum = { added: 0, already: 0, removed: 0, refused: 0 };
        for (let i = 0; i === 0 || i < Math.max(a.length, o.length); i += PART) {
            let r, j = {};
            try {
                r = await fetch(API, { method: 'POST', cache: 'no-store', headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ add: a.slice(i, i + PART), off: o.slice(i, i + PART) }) });
                j = await r.json();
            } catch (e) { throw new Error('אין תשובה מהשרת. אפשר לנסות שוב.'); }
            if (!r.ok) throw new Error(j.error || 'העדכון נכשל. אפשר לנסות שוב.');
            Object.keys(sum).forEach(k => { sum[k] += Number(j[k]) || 0; });
        }
        return sum;
    }
    const api = { update };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MailingMicropay = api;
})(typeof window !== 'undefined' ? window : globalThis);
