// Mailing lists: remembers the last files in this browser only, for a week (owner's decision, 14.12.2026).
// Keeps phones or emails and dates, never names. This is the only place the mailing screen may store anything.
// Deleted: after 7 days (the next time the office or the screen opens), on sign-out, for another staff user, or with the button.
(function (root) {
    'use strict';
    const KEY = 'club_mailing_files', DAYS = 7, CHANNELS = ['email', 'sms', 'whatsapp'];
    const fresh = x => !!x && x.saved <= Date.now() + 60000 && x.saved > Date.now() - DAYS * 864e5;

    function forget() { try { localStorage.removeItem(KEY); } catch (e) { /* storage is off */ } }
    // Reads what is stored, and deletes at once whatever is too old, damaged or (when uid is given) another user's
    function tidy(uid) {
        const empty = { v: 1, uid: uid || '', files: {} };
        try {
            const raw = localStorage.getItem(KEY); if (!raw) return empty;
            let d = null; try { d = JSON.parse(raw); } catch (e) { /* damaged */ }
            if (!d || d.v !== 1 || !d.files || (uid && d.uid !== uid)) { forget(); return empty; }
            const files = {};
            CHANNELS.forEach(c => { const l = (Array.isArray(d.files[c]) ? d.files[c] : []).filter(fresh); if (l.length) files[c] = l; });
            const out = { v: 1, uid: d.uid, files }, text = JSON.stringify(out);
            if (!Object.keys(files).length) forget(); else if (text !== raw) localStorage.setItem(KEY, text);
            return out;
        } catch (e) { return empty; }
    }
    // parts: [{ at, saved, list: { has, removed, groups } }]. An empty list deletes the channel. false = not stored
    function save(uid, ch, parts) {
        if (!uid || !CHANNELS.includes(ch)) return false;
        const d = tidy(uid);
        if (parts.length) d.files[ch] = parts.map(x => ({ at: x.at, saved: x.saved, group: [...x.list.groups][0] || '', has: [...x.list.has], removed: [...x.list.removed] }));
        else delete d.files[ch];
        if (!Object.keys(d.files).length) { forget(); return true; }
        try { localStorage.setItem(KEY, JSON.stringify(d)); return true; }
        catch (e) { forget(); return false; }   // full: better nothing than an old copy that looks current
    }
    // clean: email or phone from MailingCore, so only real keys come back in
    function load(uid, ch, clean) {
        if (!uid) return [];
        const keys = a => new Set((Array.isArray(a) ? a : []).map(clean).filter(Boolean));
        return (tidy(uid).files[ch] || []).map(x => ({ at: Number(x.at) || 0, saved: x.saved, list: { has: keys(x.has), removed: keys(x.removed), groups: new Set(x.group ? [String(x.group)] : []) } })).filter(x => x.list.has.size);
    }
    // For the pages: clean up now, and delete everything once nobody is signed in
    function guard(auth) { tidy(); auth.onAuthStateChanged(u => { if (!u || u.isAnonymous) forget(); }); }

    const api = { save, load, forget, tidy, guard, DAYS };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MailingStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
