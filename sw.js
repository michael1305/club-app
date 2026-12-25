const CACHE_NAME = 'club-v337';
const NEVER_CACHE = ['app.js', 'index.html', 'admin.html', 'home.js'];
const ASSETS = ['./', './admin.html', './office.html', './app.js', './home.js', './radio.js', './i18n.js', './cities.js', './push-client.js', './admin-mobile.css', './style.css', './safe-top.css', './user.html', './register.html', './guest.html', './desk.html', './admin-auth.js', './keyboard.js', './ask.js', './admin-promos.js', './admin-requests.js', './LOGO.jpg', './jsQR.js', './qrcode.min.js', './manifest.json'];

self.addEventListener('install', e => {
    e.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(ASSETS)));
    self.skipWaiting();
});

self.addEventListener('activate', e => {
    e.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// Kept for the next time there is no internet. A failed answer is never kept.
function keep(req, r) {
    if ((r.ok && !r.redirected) || r.type === 'opaque') { const copy = r.clone(); caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {}); }
    return r;
}
// The exact copy, or the same file from another version (app.js?v=1 / app.js)
async function saved(req) {
    const r = await caches.match(req) || (new URL(req.url).origin === location.origin && await caches.match(req, { ignoreSearch: true }));
    return r || Response.error();
}

self.addEventListener('fetch', e => {
    const url = new URL(e.request.url);
    // Only the app's own files and scripts, fonts and pictures are kept on the device - never data from the database
    if (e.request.method !== 'GET' || (url.origin !== location.origin && !['script', 'style', 'font', 'image'].includes(e.request.destination))) return;
    const noCache = url.pathname.endsWith('/') || NEVER_CACHE.some(f => url.pathname.endsWith(f)); // '/' = app home (index.html)
    if (noCache) {
        e.respondWith(fetch(e.request, { cache: 'no-store' }).then(r => keep(e.request, r)).catch(() => saved(e.request)));
        return;
    }
    // Pages: always ask the server if there is a newer copy (the browser alone keeps an old one for 10 minutes)
    e.respondWith(
        (url.origin === location.origin && url.pathname.endsWith('.html') ? fetch(e.request, { cache: 'no-cache' }) : fetch(e.request))
            .then(r => keep(e.request, r))
            .catch(() => saved(e.request))
    );
});

// ---------------- Push notifications (the bell on the home page) ----------------
// The push itself is empty (see contest-api pushSend): show the newest pushMessages doc.
const PUSH_FEED = 'https://firestore.googleapis.com/v1/projects/club-app-8f954/databases/(default)/documents/pushMessages?orderBy=createdAt%20desc&pageSize=1';
self.addEventListener('push', e => {
    e.waitUntil((async () => {
        let title = 'מחול ישראלי', body = 'יש עדכון חדש באפליקציה', url = './', tag = 'club', image = '';
        try {
            const j = await (await fetch(PUSH_FEED, { cache: 'no-store' })).json();
            const f = (j.documents && j.documents[0] && j.documents[0].fields) || {};
            const s = k => (f[k] && f[k].stringValue) || '';
            if (s('title')) { title = s('title'); body = s('body'); url = s('url') || './'; tag = s('id') || tag;
                if (/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(s('image'))) image = s('image'); }
        } catch (err) { /* offline: generic text */ }
        await self.registration.showNotification(title, { body, icon: 'icon-192.png', badge: 'icon-192.png', dir: 'rtl', lang: 'he', tag, data: { url }, ...(image ? { image } : {}) });
    })());
});
self.addEventListener('notificationclick', e => {
    e.notification.close();
    let url = (e.notification.data && e.notification.data.url) || './';
    try { url = new URL(url, self.registration.scope).href; } catch (err) { url = self.registration.scope; }
    e.waitUntil((async () => {
        const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const same = url.startsWith(self.registration.scope);
        for (const w of wins) if (same && 'navigate' in w) { await w.focus(); return w.navigate(url); }
        return self.clients.openWindow(url);
    })());
});
