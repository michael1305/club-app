// Back office: send a push notification to everyone who turned on the bell on the home page.
// Flow: write pushMessages/{id} (status 'pending', admins only), then call the Worker
// (contest-api /api/push/send) page by page until it says done. See contest-api/src/index.js.
const PUSH_API = 'https://club-contest-api.contest-api.workers.dev/api/push/send';
let _pushSending = false;
let _pushImage = '';   // optional picture: a small JPEG data URL (firestore.rules allows only data:image/jpeg, under 200,000 chars)
const PUSH_IMAGE_MAX = 190000;

// Shrink the chosen picture to a JPEG that fits in the pushMessages document (longest side up to 1024px)
async function pushPickImage(input) {
    const f = input.files && input.files[0];
    input.value = '';
    if (!f) return;
    if (!/^image\//.test(f.type)) { showToast('יש לבחור קובץ תמונה'); return; }
    try {
        const src = URL.createObjectURL(f);
        const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
        URL.revokeObjectURL(src);
        let out = '';
        for (const [w, q] of [[1024, 0.8], [1024, 0.65], [800, 0.6], [640, 0.55], [480, 0.5]]) {
            const scale = Math.min(1, w / img.naturalWidth, w / img.naturalHeight);
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.naturalWidth * scale));
            c.height = Math.max(1, Math.round(img.naturalHeight * scale));
            const g = c.getContext('2d');
            g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
            g.drawImage(img, 0, 0, c.width, c.height);
            out = c.toDataURL('image/jpeg', q);
            if (out.length <= PUSH_IMAGE_MAX) break;
        }
        if (!out.startsWith('data:image/jpeg;base64,') || out.length > PUSH_IMAGE_MAX) { showToast('התמונה גדולה מדי'); return; }
        _pushImage = out;
        const pv = document.getElementById('push-image-preview');
        pv.src = out; pv.style.display = '';
        document.getElementById('push-image-remove').style.display = '';
    } catch (e) { showToast('לא הצלחתי לקרוא את התמונה'); }
}

function pushClearImage() {
    _pushImage = '';
    const pv = document.getElementById('push-image-preview');
    pv.removeAttribute('src'); pv.style.display = 'none';
    document.getElementById('push-image-remove').style.display = 'none';
}

async function _pushRefreshCount() {
    const el = document.getElementById('push-count');
    if (!el) return;
    try {
        // the compat SDK has no count(): read the list (small documents, staff only by firestore.rules)
        const snap = await _db.collection('pushSubs').get();
        el.textContent = 'מכשירים שהפעילו התראות: ' + snap.size;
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
                (typeof m.image === 'string' && m.image.startsWith('data:image/jpeg;base64,') ? '<img src="' + escHtml(m.image) + '" alt="" style="display:block;max-width:160px;max-height:80px;border-radius:6px;margin:4px 0">' : '') +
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
    if (!(await askYes('לשלוח את ההתראה "' + title + '" לכל מי שהפעיל התראות?', 'שליחה'))) return;
    const btn = document.getElementById('push-send-btn');
    _pushSending = true; btn.disabled = true; btn.textContent = '⏳ שולח...';
    try {
        const id = generateId();
        const msg = { id, title, body, url: url || '', status: 'pending', createdAt: new Date().toISOString() };   // public document: never who sent it
        if (_pushImage) msg.image = _pushImage;
        await _db.collection('pushMessages').doc(id).set(msg);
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
        pushClearImage();
        _pushRefreshCount();
    } catch (e) {
        showToast('שגיאה בשליחה: ' + (e.message || e));
    } finally {
        _pushSending = false; btn.disabled = false; btn.textContent = '🔔 שליחת התראה';
    }
}
