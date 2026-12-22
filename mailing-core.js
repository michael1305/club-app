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
    const STOP = 'ברשימת "לא לשלוח"';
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

    // Israeli mobiles in pasted text, with or without names around them. bad = pieces that look like a number but are not one
    function phonesIn(text) {
        const found = new Set(), bad = [];
        for (const line of String(text == null ? '' : text).split(/[\n,;\t]+/)) {
            const rest = line.replace(/(?<!\d)(?:\+?972|00972)?[\s\-.()]*0?[\s\-.()]*5\d(?:[\s\-.]?\d){7}(?!\d)/g, m => { const p = phone(m); if (!isIL(p)) return m; found.add(p); return ' '; });
            if (/\d/.test(rest)) bad.push(line.trim());
        }
        return { phones: [...found], bad };
    }

    // Statuses (Micropay's list and delivery report) that mean: do not send to this number again.
    // A message that merely was not delivered is not one of them, the phone may have been off
    const DEAD = /הוסר|הסר|חסו[םמ]|מבוטל|שגוי|(לא|אינו) *(קיים|פעיל|תקין|חוקי|מעוניין)|block|remov|unsub|invalid|inactive/i;
    const statusCol = head => head.findIndex(h => /סטטוס|סטאטוס|מצב|status/i.test(h));
    const PHONE_COL = /נייד|טלפון|מספר יעד|נמען|phone|mobile/i;
    // A file of people to stop: the numbers by their status ('' = the file has no status column)
    function byStatus(sheets) {
        const out = new Map();
        for (const s of sheets) {
            const text = r => (r || []).map(c => String(c == null ? '' : c).trim());
            const at = s.rows.slice(0, 10).findIndex(r => text(r).some(h => PHONE_COL.test(h))), head = at < 0 ? [] : text(s.rows[at]);
            const st = statusCol(head), cols = head.map((h, i) => PHONE_COL.test(h) ? i : -1).filter(i => i >= 0);
            for (const r of s.rows.slice(at + 1)) {
                const k = st < 0 ? '' : String(r[st] == null ? '' : r[st]).trim() || 'בלי סטטוס';
                (cols.length ? cols.map(i => r[i]) : r).forEach(c => { const p = /^[\d\s+\-().']{9,22}$/.test(String(c == null ? '' : c).trim()) ? phone(c) : ''; if (isIL(p)) { if (!out.has(k)) out.set(k, new Set()); out.get(k).add(p); } });
            }
        }
        return out;
    }

    // rows: sheets as arrays of cells ([{ name, rows: [[...]] }]). Returns what the file holds, keys only.
    function readList(sheets, ch) {
        const has = new Set(), removed = new Set(), groups = new Set();
        for (const s of sheets) {
            const head = (s.rows[0] || []).map(c => String(c == null ? '' : c).trim());
            const wants = head.indexOf('מעוניין בהודעות דואר'), group = head.indexOf('שם קבוצה'), status = ch === 'sms' ? statusCol(head) : -1;
            const phoneCols = head.map((h, i) => /נייד|טלפון|phone|mobile/i.test(h) ? i : -1).filter(i => i >= 0);
            for (const r of s.rows) {
                const out = s.name === 'הוסרו' || (wants >= 0 && String(r[wants] || '').trim().toLowerCase() === 'no') || (status >= 0 && DEAD.test(String(r[status] || '')));
                const into = out ? removed : has;
                if (ch === 'email') r.forEach(c => (String(c == null ? '' : c).toLowerCase().match(EMAIL) || []).forEach(e => { if (email(e)) into.add(e); }));
                else (phoneCols.length ? phoneCols.map(i => r[i]) : r).forEach(c => { if (/^[\d\s+\-().']{9,22}$/.test(String(c == null ? '' : c).trim())) { const p = phone(c); if (p) into.add(p); } });
                if (group >= 0 && r !== s.rows[0] && r[group]) groups.add(String(r[group]).trim());
            }
        }
        has.forEach(k => removed.delete(k));   // listed twice: the active row counts
        return { has, removed, groups };
    }

    // Is this phone or email in the file. Abroad: some are saved there without the country code
    function finder(list, ch) {
        const tails = list && ch !== 'email' ? new Set([...list.has].filter(p => !p.startsWith('972')).map(p => p.slice(-10))) : null;
        return k => !!list && (list.has.has(k) || !!tails && !k.startsWith('972') && tails.has(k.slice(-10)));
    }
    // The club cards a community file holds: ids only, this is what the page saves
    const idsIn = (members, list) => { const has = finder(list, 'whatsapp'); return members.filter(m => { const k = phone(m.phone); return !!k && has(k); }).map(m => m.id); };

    // mark: everyone who agreed up to this time was already handled. list: null = no file was chosen.
    // blocked: the "do not send" numbers (Map number → { at }), used for SMS only
    // known: ids of club cards whose phone or email the owner's last lists already held (mailingKnown), counted as on the list
    function compare(members, ch, mark, list, blocked, known) {
        const stop = ch === 'sms' && blocked || new Map();
        const until = new Date(mark).getTime(), yes = new Map(), off = new Map();
        const inFile = finder(list, ch);
        let noKey = 0;
        for (const m of members) {
            const c = consent(m, ch); if (!c) continue;
            const k = keyOf(m, ch);
            if (!k) { if (c === 'yes') noKey++; continue; }
            const into = c === 'yes' ? yes : off, at = new Date(m.consentAt || 0).getTime() || 0;
            // the same phone or email on two cards: the latest consent
            if (!into.has(k) || into.get(k).at < at) into.set(k, { id: m.id, key: k, at, name: m.name || '', last: m.lastName || '', phone: phone(m.phone), city: m.city || (m.country !== 'ישראל' && m.country) || '', abroad: abroad(m, ch), joined: String(m.createdAt || '').slice(0, 10) });
        }
        const r = { add: [], decide: [], remove: [], old: [], noKey, inFile: 0, known: 0, skipped: 0 };
        for (const [k, p] of yes) {
            if (off.has(k)) { r.decide.push({ ...p, why: 'יש כרטיס נוסף עם אותו פרט, שביטל' }); off.delete(k); continue; }
            if (stop.has(k)) {
                if (p.at > until && p.at > stop.get(k).at) r.decide.push({ ...p, why: 'ברשימת "לא לשלוח", ואישר אחרי זה במועדון. כדי לשלוח לו צריך קודם למחוק אותו משם' });
                else if (inFile(k)) r.remove.push({ ...p, why: STOP });
                continue;
            }
            if (inFile(k)) { r.inFile++; continue; }
            if (!list && known && known.has(p.id)) { r.known++; continue; }   // a file just chosen is newer, and decides alone
            // SMS costs money and goes only to Israeli mobiles
            if (ch === 'sms' && !isIL(k)) { if (p.at > until) r.skipped++; continue; }
            if (p.at <= until) { if (list) r.old.push(p); continue; }
            if (list && list.removed.has(k)) r.decide.push({ ...p, why: 'הוסר בעבר מהרשימה, ואישר מחדש במועדון' });
            else r.add.push(p);
        }
        for (const [k, p] of off) if (!list || inFile(k)) r.remove.push(p);
        // Numbers to stop that are still in the file, also when they are not club members or never agreed
        if (list && stop.size) {
            const listed = new Set([...r.remove, ...r.decide].map(p => p.key)), who = new Map(members.map(m => [phone(m.phone), m]));
            for (const k of stop.keys()) if (list.has.has(k) && !listed.has(k) && !yes.has(k)) { const m = who.get(k) || {}; r.remove.push({ key: k, at: 0, name: m.name || '', city: m.city || '', abroad: false, joined: String(m.createdAt || '').slice(0, 10), why: STOP }); }
        }
        const late = (a, b) => b.at - a.at;
        r.add.sort(late); r.decide.sort(late); r.old.sort(late); r.remove.sort(late);
        return r;
    }

    // WhatsApp invitations sent by hand: everyone who agreed, is in none of the communities (known) and was not invited yet.
    // Only people in Israel (owner's request, 2026-12-21).
    // By phone, not by card: a second card with the same number is the same person. The mark ("handled") does not matter here.
    const inviteQueue = (members, known, invited, list) => community(members, known, invited, list).add;
    // The WhatsApp groups of the page (owner's request, 2026-12-22): the owner brings only the file of the community the link leads to.
    // The other communities count through known. add = still to invite, old = invited and not in any community yet, abroad = never invited
    function community(members, known, invited, list) {
        const ask = l => compare(members, 'whatsapp', '1960-01-01T00:00:00Z', l, null, known), all = ask(null), file = list && ask(list);
        const phones = has => new Set(members.filter(m => has.has(m.id)).map(m => phone(m.phone)));
        const inside = phones(known), sent = phones(invited), fresh = file && new Set(file.add.map(p => p.key));
        const out = all.add.filter(p => !inside.has(p.key) && (!fresh || fresh.has(p.key))), il = out.filter(p => !p.abroad);
        const listed = new Set(file ? file.remove.map(p => p.key) : []);
        return { add: il.filter(p => !sent.has(p.key)), old: il.filter(p => sent.has(p.key)), abroad: out.length - il.length,
            decide: all.decide, remove: all.remove.filter(p => inside.has(p.key) || listed.has(p.key)), noKey: all.noKey, inFile: file ? file.inFile : 0, known: 0, skipped: 0 };
    }
    // On a computer wa.me hands over to the installed program, and the owner works with WhatsApp in the browser. On a phone only wa.me works.
    const inviteLink = (key, text, web) => (web ? 'https://web.whatsapp.com/send?phone=' : 'https://wa.me/') + String(key).replace(/\D/g, '') + (web ? '&' : '?') + 'text=' + encodeURIComponent(text);

    // Excel must never run a member's text as a formula
    const safeCell = v => { const s = String(v == null ? '' : v).replace(/[\x00-\x1f]/g, ''); return /^[=+\-@]/.test(s) ? "'" + s : s; };

    // The file the mail system imports, exactly as its own example: tab-separated UTF-16 text named .xls, 16 columns.
    // wants: 'yes' or 'no', the words that system uses. What the club does not send there (address, birthday) stays empty.
    const MAIL_HEAD = ['דואר אלקטרוני', 'שם משפחה', 'שם פרטי', 'שם מלא', 'כתובת', 'עיר', 'טלפון נייד', 'טלפון', 'פקס', 'מיקוד', 'סיסמא', 'מעוניין בהודעות דואר', 'חברה', 'תאריך יום הולדת', 'תאריך יום הולדת', 'תאריך יום הולדת'];
    function mailFile(people, wants) {
        const rows = people.map(p => {
            // as nameParts() in app.js: an older card holds only the full name, and its last word is the family name
            const full = String(p.name || '').trim().replace(/\s+/g, ' '), known = String(p.last || '').trim().replace(/\s+/g, ' ');
            const last = known && full.endsWith(' ' + known) ? known : full.includes(' ') ? full.slice(full.lastIndexOf(' ') + 1) : '';
            return [p.key, last, full.slice(0, full.length - last.length).trim(), full, '', p.city, p.phone ? showPhone(p.phone) : '', '', '', '', '', wants, '', '', '', ''].map(v => safeCell(v).replace(/"/g, '״'));
        });
        const text = '\uFEFF' + [MAIL_HEAD, ...rows].map(r => r.join('\t') + '\r\n').join(''), out = new Uint8Array(text.length * 2);
        for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[2 * i] = c & 255; out[2 * i + 1] = c >> 8; }
        return out;
    }

    const api = { mailFile, consent, abroad, phone, email, isIL, showPhone, readList, phonesIn, byStatus, DEAD, compare, community, idsIn, inviteQueue, inviteLink, safeCell };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MailingCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
