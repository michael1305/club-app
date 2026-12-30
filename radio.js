// "Radio HaRokdim" inside the app: sound only, straight from the station's own live stream.
// A button on the home page (#btn-radio) and a small bar at the bottom while it plays. The bar follows from the home page to
// the card page and back. Nothing about the listener is sent, and only the name of the song is read, shown as plain text.
(function () {
    const HOST = 'https://live.ecast.co.il', STREAM = HOST + '/8022/stream', INFO = HOST + '/AudioPlayer/rokdim/playerInfo';
    const KEY = 'club_radio', TEXT = { load: 'מתחבר לשידור…', play: 'משדר עכשיו', stop: 'ההשמעה נעצרה', fail: 'השידור לא זמין כרגע' };
    const END = 'club_radio_end';   // when the broadcast in the app ends for this listener (0 = no end); kept from page to page
    let end = 0; try { end = Number(sessionStorage.getItem(END)) || 0; } catch (e) { /* private mode */ }
    const over = () => end > 0 && Date.now() >= end;
    let audio = null, state = 'off', song = '', tries = 0, retry = 0, slow = 0, poll = 0;   // off | load | play | stop | fail

    const css = document.createElement('style');
    css.textContent = '.radio-bar{position:fixed;z-index:9;left:50%;transform:translateX(-50%);bottom:calc(12px + env(safe-area-inset-bottom));width:calc(100% - 24px);max-width:456px;display:flex;align-items:center;gap:10px;background:#141414;color:#fff;border-radius:16px;padding:8px 10px;box-shadow:0 8px 24px rgba(0,0,0,.35);font-family:"Assistant",Arial,sans-serif;box-sizing:border-box}'
        + '.with-tabbar .radio-bar{bottom:calc(84px + env(safe-area-inset-bottom))}.radio-bar[hidden],.rb-text small[hidden]{display:none}'
        + '.radio-bar button{flex:none;width:44px;height:44px;border:0;border-radius:50%;background:#c8202f;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}.radio-bar .rb-x{background:none;font-size:1.2rem}'
        + '.radio-bar svg{width:22px;height:22px;fill:currentColor;stroke:none}.rb-text{flex:1;min-width:0}.rb-text b,.rb-text small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rb-text small{opacity:.8}'
        + 'body.radio-on{padding-bottom:72px}body.radio-on .staff-fab{bottom:calc(150px + env(safe-area-inset-bottom))}body.radio-on .lang-fab{bottom:calc(84px + env(safe-area-inset-bottom))!important}';
    document.head.appendChild(css);
    const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>', STOP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h12v12H6z"/></svg>';
    const bar = document.createElement('div');
    bar.className = 'radio-bar'; bar.hidden = true; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'רדיו ריקודי עם');
    bar.innerHTML = '<button type="button" class="rb-go"></button><div class="rb-text"><b>רדיו ריקודי עם</b><small class="rb-state" role="status"></small><small class="rb-song" data-no-i18n dir="auto"></small></div><button type="button" class="rb-x" aria-label="סגירת הרדיו">✕</button>';
    document.body.appendChild(bar);
    const go = bar.querySelector('.rb-go'), home = document.getElementById('btn-radio');

    const on = () => state === 'load' || state === 'play';
    function mark(v) { try { if (v) sessionStorage.setItem(KEY, String(Date.now())); else sessionStorage.removeItem(KEY); } catch (e) { /* only the move between pages is lost */ } }
    function set(s) {
        state = s;
        bar.hidden = s === 'off'; document.body.classList.toggle('radio-on', s !== 'off');
        go.innerHTML = on() ? STOP : PLAY; go.setAttribute('aria-label', on() ? 'עצירת הרדיו' : 'הפעלת הרדיו');
        bar.querySelector('.rb-state').textContent = TEXT[s] || '';
        bar.querySelector('.rb-state').hidden = s === 'play' && !!song; bar.querySelector('.rb-song').textContent = s === 'play' ? song : '';
        if (home) { home.setAttribute('aria-pressed', String(on())); home.querySelector('.rd-ico').innerHTML = on() ? STOP : PLAY; home.querySelector('small').textContent = on() ? TEXT[s] : 'לחיצה אחת ושומעים, שידור חי'; }
        const ms = navigator.mediaSession; if (!ms) return;
        ms.playbackState = on() ? 'playing' : s === 'off' ? 'none' : 'paused';
        if (window.MediaMetadata) ms.metadata = s === 'off' ? null : new MediaMetadata({ title: song || 'רדיו ריקודי עם', artist: song ? 'רדיו ריקודי עם' : 'שידור חי', artwork: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }] });
    }
    // A live stream is never paused: the connection is closed (no data is used), and playing again joins the broadcast as it is now
    function close() {
        clearTimeout(retry); clearTimeout(slow); clearInterval(poll);
        if (!audio) return;
        const a = audio; audio = null; a.pause(); a.removeAttribute('src'); a.load();
    }
    function stop(s) { close(); tries = 0; mark(false); set(s || 'stop'); }
    function again() { if (!audio) return; close(); if (tries++ < 4) { set('load'); retry = setTimeout(open, 1500 * tries); } else stop('fail'); }
    function open() {
        close();
        const a = audio = new Audio(); a.preload = 'none';
        const mine = f => () => { if (audio === a) f(); };
        a.addEventListener('playing', mine(() => { clearTimeout(slow); tries = 0; mark(true); set('play'); }));
        a.addEventListener('waiting', mine(() => { set('load'); clearTimeout(slow); slow = setTimeout(mine(again), 15000); }));
        a.addEventListener('error', mine(again)); a.addEventListener('ended', mine(again));
        a.addEventListener('pause', mine(() => { if (!a.ended && !a.error) stop(); }));   // a phone call, headphones pulled out, another player
        slow = setTimeout(mine(again), 15000);
        a.src = STREAM;
        const p = a.play();
        if (p) p.catch(e => { if (audio === a && e.name === 'NotAllowedError') stop(); });   // the phone wants a tap first: the bar offers one
        poll = setInterval(readSong, 25000); readSong();
    }
    function start() { if (over()) { stop('off'); return; } tries = 0; set('load'); open(); }
    async function readSong() {
        if (document.hidden && !navigator.mediaSession) return;
        try {
            const j = await (await fetch(INFO, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })).json();
            const s = typeof j.nowplaying === 'string' ? j.nowplaying.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 120) : '';
            if (s !== song) { song = s; if (state === 'play') set('play'); }
        } catch (e) { /* the sound does not depend on it */ }
    }

    go.addEventListener('click', () => on() ? stop() : start());
    bar.querySelector('.rb-x').addEventListener('click', () => stop('off'));
    let gate = () => false;   // home.js decides who may listen; until it does, nobody
    if (home) home.addEventListener('click', () => { if (on()) stop('off'); else if (gate()) start(); });
    if (navigator.mediaSession) for (const [k, f] of [['play', start], ['pause', () => stop()], ['stop', () => stop('off')]]) { try { navigator.mediaSession.setActionHandler(k, f); } catch (e) { /* an older phone */ } }
    // A dance video was tapped: the radio makes way for it
    window.addEventListener('blur', () => setTimeout(() => { const f = document.activeElement; if (on() && f && f.tagName === 'IFRAME' && /^https:\/\/www\.youtube(-nocookie)?\.com\//.test(f.src)) stop(); }, 0));
    // From page to page inside the app
    window.addEventListener('pagehide', () => { if (on()) { mark(true); close(); } });
    function resume() {
        let t = 0; try { t = Number(sessionStorage.getItem(KEY)) || 0; } catch (e) { /* private mode */ }
        mark(false);
        if (t && Date.now() - t < 15000) start(); else if (on()) stop('off');
    }
    window.addEventListener('pageshow', e => { if (e.persisted) resume(); });
    set('off'); resume();
    function until(t) { end = t; try { sessionStorage.setItem(END, String(t)); } catch (e) { /* private mode */ } if (over() && state !== 'off') stop('off'); }
    setInterval(() => { if (over() && state !== 'off') stop('off'); }, 5000);
    window.clubRadio = { playing: on, until, gate: f => { gate = f; } };
})();
