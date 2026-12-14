// Mailing lists (mailing.html): who to add to each list, who to take off, and who a person must decide about.
// Pure functions, no page and no network, so tests/mailing-core.test.js can run them in Node with made-up people.
(function (root) {
    'use strict';
    const FLAG = { email: 'mailEmail', sms: 'mailSms', whatsapp: 'mailWhatsapp' };
    // The channel counts only if the wording the member agreed to names it
    const NAMED = { email: /דוא|מייל/, sms: /SMS/i, whatsapp: /וואטסאפ|ווטסאפ/ };
    const EMAIL = /[^\s@<>"',;:()]+@[^\s@<>"',;:()]+\.[^\s@<>"',;:()]{2,}/g;

    const email = v => { const m = String(v == null ? '' : v).trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m) ? m : ''; };
    // Phones are compared as international digits: 050-1234567 → 972501234567
    function phone(v) {
        let s = String(v == null ? '' : v).replace(/\D/g, '');
        if (s.startsWith('00')) s = s.slice(2);
        if (s.startsWith('9720')) s = '972' + s.slice(4);
        if (s.startsWith('0')) s = '972' + s.slice(1);
        else if (s.length === 9 && s.startsWith('5')) s = '972' + s;   // Excel dropped the leading 0
        return s.length >= 9 && s.length <= 15 ? s : '';
    }
    const isIL = p => /^9725\d{8}$/.test(p);
    const showPhone = p => p.startsWith('972') ? '0' + p.slice(3) : p;
    // Israel or abroad. Messages go by the number, so SMS and WhatsApp follow the phone; email follows the country on the card
    function abroad(m, ch) {
        const p = phone(m.phone);
        if (ch === 'email' && m.country) return m.country !== 'ישראל';
        return !!p && !p.startsWith('972');
    }
    const keyOf = (m, ch) => ch === 'email' ? email(m.email) : phone(m.phone);

    // 'yes' = agreed to this channel, 'off' = turned it off after agreeing, '' = never agreed to it
    function consent(m, ch) {
        if (m.leaving) return 'off';
        if (m[FLAG[ch]] === false) return 'off';
        if (m.marketingConsent !== true) return m.consentAt ? 'off' : '';
        return NAMED[ch].test(m.consentText || '') ? 'yes' : '';
    }

    // rows: sheets as arrays of cells ([{ name, rows: [[...]] }]). Returns what the file holds, keys only.
    function readList(sheets, ch) {
        const has = new Set(), removed = new Set(), groups = new Set();
        for (const s of sheets) {
            const head = (s.rows[0] || []).map(c => String(c == null ? '' : c).trim());
            const wants = head.indexOf('מעוניין בהודעות דואר'), group = head.indexOf('שם קבוצה');
            const phoneCols = head.map((h, i) => /נייד|טלפון|phone|mobile/i.test(h) ? i : -1).filter(i => i >= 0);
            for (const r of s.rows) {
                const out = s.name === 'הוסרו' || (wants >= 0 && String(r[wants] || '').trim().toLowerCase() === 'no');
                const into = out ? removed : has;
                if (ch === 'email') r.forEach(c => (String(c == null ? '' : c).toLowerCase().match(EMAIL) || []).forEach(e => { if (email(e)) into.add(e); }));
                else (phoneCols.length ? phoneCols.map(i => r[i]) : r).forEach(c => { if (/^[\d\s+\-().']{9,22}$/.test(String(c == null ? '' : c).trim())) { const p = phone(c); if (p) into.add(p); } });
                if (group >= 0 && r !== s.rows[0] && r[group]) groups.add(String(r[group]).trim());
            }
        }
        has.forEach(k => removed.delete(k));   // listed twice: the active row counts
        return { has, removed, groups };
    }

    // mark: everyone who agreed up to this time was already handled. list: null = no file was chosen.
    function compare(members, ch, mark, list) {
        const until = new Date(mark).getTime(), yes = new Map(), off = new Map();
        const tails = list && ch !== 'email' ? new Set([...list.has].filter(p => !p.startsWith('972')).map(p => p.slice(-10))) : null;
        const inFile = k => !!list && (list.has.has(k) || !!tails && !k.startsWith('972') && tails.has(k.slice(-10)));   // abroad: saved without the country code
        let noKey = 0;
        for (const m of members) {
            const c = consent(m, ch); if (!c) continue;
            const k = keyOf(m, ch);
            if (!k) { if (c === 'yes') noKey++; continue; }
            const into = c === 'yes' ? yes : off, at = new Date(m.consentAt || 0).getTime() || 0;
            // the same phone or email on two cards: the latest consent
            if (!into.has(k) || into.get(k).at < at) into.set(k, { key: k, at, name: m.name || '', city: m.city || (m.country !== 'ישראל' && m.country) || '', abroad: abroad(m, ch), joined: String(m.createdAt || '').slice(0, 10) });
        }
        const r = { add: [], decide: [], remove: [], old: [], noKey, inFile: 0, skipped: 0 };
        for (const [k, p] of yes) {
            if (off.has(k)) { r.decide.push({ ...p, why: 'יש כרטיס נוסף עם אותו פרט, שביטל' }); off.delete(k); continue; }
            if (inFile(k)) { r.inFile++; continue; }
            // SMS costs money and goes only to Israeli mobiles
            if (ch === 'sms' && !isIL(k)) { if (p.at > until) r.skipped++; continue; }
            if (p.at <= until) { if (list) r.old.push(p); continue; }
            if (list && list.removed.has(k)) r.decide.push({ ...p, why: 'הוסר בעבר מהרשימה, ואישר מחדש במועדון' });
            else r.add.push(p);
        }
        for (const [k, p] of off) if (!list || inFile(k)) r.remove.push(p);
        const late = (a, b) => b.at - a.at;
        r.add.sort(late); r.decide.sort(late); r.old.sort(late); r.remove.sort(late);
        return r;
    }

    // Excel must never run a member's text as a formula
    const safeCell = v => { const s = String(v == null ? '' : v).replace(/[\x00-\x1f]/g, ''); return /^[=+\-@]/.test(s) ? "'" + s : s; };

    const api = { consent, abroad, phone, email, isIL, showPhone, readList, compare, safeCell };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MailingCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
