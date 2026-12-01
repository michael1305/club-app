// Back office: send a push notification to everyone who turned on the bell on the home page.
// Flow: write pushMessages/{id} (status 'pending', admins only), then call the Worker
// (contest-api /api/push/send) page by page until it says done. See contest-api/src/index.js.
const PUSH_API = 'https://club-contest-api.contest-api.workers.dev/api/push/send';
let _pushSending = false;

async function _pushRefreshCount() {
    const el = document.getElementById('push-count');
    if (!el) return;
    try {
        const snap = await _db.collection('pushSubs').count().get();
        el.textContent = 'מכשירים שהפעילו התראות: ' + snap.data().count;
    } catch (e) { el.textContent = ''; }
}

function _startPush() {
    _pushRefreshCount();
    _db.collection('pushMessages').orderBy('createdAt', 'desc').limit(5).onSnapshot(snap => {
        const box = document.getElementById('push-history');
        if (!box) return;
        box.innerHTML = snap.docs.map(d => {
            const m = d.data();
            const when = m.createdAt ? new Date(m.createdAt).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '';
            const st = m.status === 'sent' ? '✅ נשלח ל-' + (m.sent || 0) + (m.failed ? ' (' + m.failed + ' נכשלו)' : '') : m.status === 'sending' ? '⏳ בשליחה' : '⏸ לא נשלח';
            return '<div style="border:1px solid #dfe6e9;border-radius:10px;padding:8px 10px;margin-bottom:6px">' +
                '<div style="font-weight:700">' + escHtml(m.title) + '</div>' +
                (m.body ? '<div style="font-size:0.85rem">' + escHtml(m.body) + '</div>' : '') +
                '<div style="font-size:0.75rem;color:var(--text-light)">' + escHtml(when) + ' · ' + st + '</div></div>';
        }).join('');
    }, () => {});
}

async function sendPush() {
    if (_pushSending) return;
    const title = document.getElementById('push-title').value.trim();
    const body = document.getElementById('push-body').value.trim();
    let url = document.getElementById('push-url').value.trim();
    if (!title) { showToast('יש להזין כותרת'); return; }
    if (url && !/^https:\/\//.test(url)) { showToast('קישור חייב להתחיל ב-https://'); return; }
    if (!confirm('לשלוח את ההתראה "' + title + '" לכל מי שהפעיל התראות?')) return;
    const btn = document.getElementById('push-send-btn');
    _pushSending = true; btn.disabled = true; btn.textContent = '⏳ שולח...';
    try {
        const id = generateId();
        await _db.collection('pushMessages').doc(id).set({
            id, title, body, url: url || '', status: 'pending', createdAt: new Date().toISOString(),
            sentBy: (firebase.app('admin').auth().currentUser || {}).email || ''
        });
        let page = '', res = null;
        for (let i = 0; i < 200; i++) {
            const r = await fetch(PUSH_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, page }) });
            res = await r.json();
            if (!r.ok) throw new Error(res.error || r.status);
            if (res.done) break;
            page = res.next;
        }
        showToast('נשלח ל-' + (res ? res.sent : 0) + ' מכשירים ✓');
        document.getElementById('push-title').value = '';
        document.getElementById('push-body').value = '';
        document.getElementById('push-url').value = '';
        _pushRefreshCount();
    } catch (e) {
        showToast('שגיאה בשליחה: ' + (e.message || e));
    } finally {
        _pushSending = false; btn.disabled = false; btn.textContent = '🔔 שליחת התראה';
    }
}
