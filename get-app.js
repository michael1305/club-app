// app.html: one download link. Android goes to Google Play, iPhone and iPad to the App Store.
(function () {
    const ua = navigator.userAgent, $ = id => document.getElementById(id);
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const android = /Android/.test(ua);
    const go = id => location.replace($(id).href);

    // Opened inside the app itself: nothing to download
    if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) { location.replace('index.html'); return; }
    if (android) { $('ios').hidden = true; go('android'); return; }
    if (!ios) return;

    // Not in the App Store yet (Apple lists 0 results): say so, and offer the website, instead of opening an error page.
    // Apple's list may lag behind the store, so the store button stays.
    // No answer from Apple: go to the store anyway.
    $('android').hidden = true;
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 2500);
    fetch('https://itunes.apple.com/lookup?id=6814430977&country=il&t=' + Date.now(), { signal: stop.signal, cache: 'no-store' }).then(r => r.json()).then(j => {
        if (j.resultCount !== 0) return go('ios');
        $('msg').textContent = 'האפליקציה לאייפון בדרך לחנות. אם היא עוד לא מופיעה שם, אפשר להיכנס בינתיים לאתר.';
    }).catch(() => go('ios'));
})();
