// Back office → "שימוש באפליקציה": who opened the app and how often. Read only (firestore.rules: full staff).
// usageDays/{yyyy-mm-dd} {opens, members, guests} · usageMembers/{card id} and usageDevices/{device} {n, days, day, first, last}
window.UsageStats = (function () {
    const ROOT = 'projects/club-app-8f954/databases/(default)/documents', API = 'https://firestore.googleapis.com/v1/' + ROOT;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = v => (Number(v) || 0).toLocaleString('he-IL');
    const WD = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'], PAGE = 50;
    const isoDay = ms => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' });
    const shortDay = iso => { const d = new Date(iso + 'T12:00:00Z'); return WD[d.getUTCDay()] + ' ' + d.getUTCDate() + '.' + (d.getUTCMonth() + 1); };
    const when = v => { const d = new Date(v); return isNaN(d) ? '' : d.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); };
    async function call(path, body, token) {
        const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
        if (!r.ok) throw new Error('usage ' + r.status);
        return r.json();
    }
    async function howMany(coll, since, token) {
        const q = { from: [{ collectionId: coll }] };
        if (since) q.where = { fieldFilter: { field: { fieldPath: 'last' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: since } } };
        const j = await call(':runAggregationQuery', { structuredAggregationQuery: { structuredQuery: q, aggregations: [{ alias: 'c', count: {} }] } }, token);
        return Number(j[0].result.aggregateFields.c.integerValue);
    }
    // Only the name is read, not the whole member (which holds a photo)
    async function names(ids, token) {
        const out = {};
        if (!ids.length) return out;
        (await call(':batchGet', { documents: ids.map(i => ROOT + '/members/' + i), mask: { fieldPaths: ['name'] } }, token)).forEach(x => {
            if (x.found) out[x.found.name.split('/').pop()] = ((x.found.fields || {}).name || {}).stringValue || '';
        });
        return out;
    }
    const tile = (title, n, sub) => '<div class="us-tile"><small>' + title + '</small><b>' + num(n) + '</b><small>' + sub + '</small></div>';
    const split = (m, g) => num(m) + ' חברים · ' + num(g) + ' לא מחוברים';

    async function load(db, user, box) {
        box.innerHTML = '<p class="hint">טוען...</p>';
        try {
            const token = await user.getIdToken(), now = Date.now(), today = isoDay(now), week = new Date(now - 7 * 864e5).toISOString();
            const [days, mAll, gAll, mWeek, gWeek] = await Promise.all([
                db.collection('usageDays').where(firebase.firestore.FieldPath.documentId(), '>=', isoDay(now - 29 * 864e5)).get(),
                howMany('usageMembers', '', token), howMany('usageDevices', '', token), howMany('usageMembers', week, token), howMany('usageDevices', week, token)]);
            const list = days.docs.map(d => ({ day: d.id, opens: 0, members: 0, guests: 0, ...d.data() })).sort((a, b) => a.day < b.day ? 1 : -1);
            const t = list.find(d => d.day === today) || { opens: 0, members: 0, guests: 0 };
            if (!mAll && !gAll) { box.innerHTML = '<div class="card"><p>עוד אין נתונים. הספירה מתחילה ביום שבו היא פורסמה.</p></div>'; return; }
            const top = Math.max(1, ...list.map(d => d.members + d.guests));
            box.innerHTML = '<div class="us-tiles">' + tile('אנשים היום', t.members + t.guests, split(t.members, t.guests) + '<br>' + num(t.opens) + ' כניסות') +
                tile('אנשים ב-7 ימים', mWeek + gWeek, split(mWeek, gWeek)) + tile('אנשים מתחילת הספירה', mAll + gAll, split(mAll, gAll)) + '</div>' +
                '<div class="card"><h2>לפי ימים</h2>' + list.map(d => '<div class="us-day"><span>' + esc(shortDay(d.day)) + '</span><i><u style="width:' + Math.round((d.members + d.guests) / top * 100) + '%"></u></i><span><b>' +
                    num(d.members + d.guests) + '</b> אנשים · ' + num(d.opens) + ' כניסות</span></div>').join('') + '</div>' +
                '<div class="card"><h2>כמה נכנס כל חבר</h2><div id="us-list"></div><button class="btn light" id="us-more" type="button">עוד חברים</button></div>' +
                '<p class="hint">כניסה = פתיחה של האפליקציה. חזרה תוך חצי שעה נחשבת לאותה כניסה. מי שלא מחובר נספר לפי מכשיר, בלי שם. אנשי צוות לא נספרים.</p>';
            const more = box.querySelector('#us-more'), out = box.querySelector('#us-list');
            let after = null;
            const next = async () => {
                more.disabled = true;
                try {
                    let q = db.collection('usageMembers').orderBy('n', 'desc').limit(PAGE);
                    if (after) q = q.startAfter(after);
                    const s = await q.get(), who = await names(s.docs.map(d => d.id), await user.getIdToken());
                    out.insertAdjacentHTML('beforeend', s.docs.map(d => { const x = d.data(); return '<div class="us-row"><span><b>' + esc(d.id in who ? who[d.id] || 'ללא שם' : 'כרטיס שנמחק') + '</b><small>כניסה אחרונה: ' + esc(when(x.last)) +
                        '</small></span><span>' + num(x.n) + ' כניסות<small>ב-' + num(x.days) + ' ימים</small></span></div>'; }).join('') || (after ? '' : '<p class="hint">עוד אין חברים מחוברים ברשימה.</p>'));
                    after = s.docs[s.docs.length - 1] || after;
                    more.hidden = s.docs.length < PAGE;
                } catch (e) { out.insertAdjacentHTML('beforeend', '<p class="hint">הטעינה נכשלה, נא לנסות שוב.</p>'); }
                more.disabled = false;
            };
            more.addEventListener('click', next);
            await next();
        } catch (e) { box.innerHTML = '<div class="card"><p>הנתונים לא נטענו. נא לבדוק את החיבור ולנסות שוב.</p></div>'; }
    }
    return { load };
})();
