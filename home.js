// Front office (member-facing home): welcome -> menu -> promotions / my card.
(function () {
    const cfg = {
        apiKey: "AIzaSyCOBQNSRju9Fgxy3_DZAWapzuyv0DoUUCo",
        projectId: "club-app-8f954",
        appId: "1:181296970595:web:6cd7578d10d563f3c73156"
    };
    const STORE_KEY = 'club_member_id';
    // How much the phone enlarges letters (Android "font size"): the page is told, so that it fits (index.html, --tz).
    // Measured in three ways, because phones differ in which of them shows it.
    (function bigText() {
        try {
            const el = document.createElement('span'), c = document.createElement('canvas').getContext('2d');
            el.textContent = 'MMMMMMMM';
            el.style.cssText = 'position:absolute;top:0;visibility:hidden;white-space:nowrap;font:100px/1 Arial,sans-serif;letter-spacing:0;transform:scale(.01)';
            el.style.insetInlineStart = '0';
            document.body.appendChild(el);
            c.font = '100px Arial,sans-serif';
            const k = Math.max(parseFloat(getComputedStyle(el).fontSize) / 100, el.offsetHeight / 100, el.offsetWidth / c.measureText(el.textContent).width);
            el.remove();
            if (!(k > 1.1 && k < 6)) return;
            const h = document.documentElement;
            h.style.setProperty('--tz', k.toFixed(2));
            h.classList.add('bigger-text');
            h.classList.toggle('big-text', k > 1.25);
        } catch (e) { /* the usual layout */ }
    })();
    const $ = id => document.getElementById(id);
    // Punch cards (and VIP free entry) are not launched yet: members see no card, no entry code.
    // Turn on together with CARDS_LIVE in user.html.
    const CARDS_LIVE = false;
    if (!CARDS_LIVE) document.querySelectorAll('.cw-enter, .h-bar-enter').forEach(b => { b.hidden = true; });

    // The phone kept an old copy of the page while this script is new: buttons would do nothing. Load the page afresh, once.
    if (!$('id-form') || !$('cw-label')) {
        let tried = true;
        try { tried = sessionStorage.getItem('club_fresh') === '1'; sessionStorage.setItem('club_fresh', '1'); } catch (e) { /* private mode */ }
        if (!tried) { fetch(location.pathname + location.search, { cache: 'reload' }).catch(() => {}).then(() => location.reload()); return; }
    } else { try { sessionStorage.removeItem('club_fresh'); } catch (e) { /* private mode */ } }
    function getStored() { try { return localStorage.getItem(STORE_KEY); } catch (e) { return null; } }
    function setStored(v) { try { localStorage.setItem(STORE_KEY, v); } catch (e) { /* private mode */ } }
    // Back from the card page, phones show this page exactly as it was left: reload it if someone signed in (or out) meanwhile
    const idAtLoad = getStored();
    addEventListener('pageshow', e => { if (e.persisted && getStored() !== idAtLoad) location.reload(); });
    function clearStored() { try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ } }

    // ---------- navigation ----------
    // Every screen is a history entry, so the phone's Back button / swipe steps back to the
    // previous screen (menu, welcome) instead of leaving the app, and "index.html#menu" lets
    // other pages (e.g. the card) return straight to the menu.
    const SCREENS = ['welcome', 'menu', 'promos', 'dances', 'karmiel', 'camp', 'beginners', 'calendar', 'web'];
    const ON_SHOW = {}; // screen name -> function run when that screen opens (filled in below)
    function screenFromHash() {
        const h = location.hash.replace('#', '');
        return SCREENS.indexOf(h) >= 0 ? h : 'menu'; // no welcome screen any more: the app opens on the home screen
    }
    let opened = false;
    function show(name, fromHistory) {
        if (SCREENS.indexOf(name) < 0) name = 'menu';
        // The in-app site screen has nothing to show without a site (reload, or Forward after leaving it)
        if (name === 'web' && !$('web-box').firstChild) name = 'menu';
        if (name !== 'web') closeWeb(); // stops its sound and video
        document.body.classList.toggle('with-tabbar', name !== 'welcome'); // the bottom bar shows on every screen
        document.querySelectorAll('.tabbar [data-tab="home"], .tabbar [data-screen="calendar"]').forEach(b => b.classList.toggle('on', b.dataset.tab === 'home' ? name === 'menu' : name === 'calendar'));
        if (name === 'web') $('screen-web').style.paddingBottom = document.querySelector('.tabbar').offsetHeight + 'px';
        document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + name));
        window.scrollTo(0, 0);
        // Screen readers and keyboard: continue from the title of the screen that opened
        const title = opened && document.querySelector('#screen-' + name + ' h1, #screen-' + name + ' h2');
        if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
        opened = true;
        setTimeout(() => { if (ON_SHOW[name]) ON_SHOW[name](); }, 0); // checked later: ON_SHOW is filled further down
        if (!fromHistory) {
            try { history.pushState({ screen: name }, '', name === 'welcome' ? location.pathname + location.search : '#' + name); } catch (e) { /* ignore */ }
        }
    }
    // The "back" buttons: step back in history when we got here from another screen of this page
    document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => {
        if (history.state && history.state.screen && history.length > 1) history.back();
        else show(b.dataset.go);
    }));
    // Outside sites that allow it open inside the app, between the top bar and the bottom bar. Only these hosts;
    // every other outside link (WhatsApp, Waze, Facebook, ...) opens as before, since those sites refuse a frame.
    const IN_APP_SITES = ['www.idbacademy.co.il', 'www.campbitnua.co.il', 'dance.gadibitton.co.il'];
    document.addEventListener('click', e => {
        const a = e.target.closest && e.target.closest('a[href]');
        if (!a || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return;
        let u;
        try { u = new URL(a.href); } catch (err) { return; }
        if (u.protocol !== 'https:' || IN_APP_SITES.indexOf(u.hostname) < 0) return;
        e.preventDefault();
        openWeb(u.href, (a.dataset.webTitle || a.textContent || '').trim().slice(0, 60));
    });
    // A new frame each time, removed on leaving: its own pages then never mix into the app's Back history
    function closeWeb() { $('web-box').textContent = ''; }
    function openWeb(url, title) {
        closeWeb();
        const f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox');
        f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        f.setAttribute('allow', 'fullscreen');
        f.title = $('web-title').textContent = title;
        f.src = url;
        $('web-box').appendChild(f);
        show('web');
    }
    $('web-back').addEventListener('click', () => {
        closeWeb();
        if (history.state && history.state.screen && history.length > 1) history.back(); else show('menu');
    });
    window.addEventListener('popstate', e => {
        if ($('ev-pic').classList.contains('open')) { $('ev-pic').classList.remove('open'); return; } // Back closes the picture only
        $('contact').classList.remove('open');
        $('notif').classList.remove('open');
        closeIdentify();
        show((e.state && e.state.screen) || screenFromHash(), true);
    });
    show((history.state && history.state.screen) || screenFromHash(), true);
    // Android app: the phone's Back button works like in any other app. It closes an open window first,
    // from any other screen it goes to the home screen, and on the home screen it puts the app away (not closed).
    (function () {
        const c = window.Capacitor, app = c && c.Plugins && c.Plugins.App;
        if (!app || typeof app.addListener !== 'function' || !c.getPlatform || c.getPlatform() !== 'android') return;
        try {
            app.addListener('backButton', () => {
                if ($('ev-pic').classList.contains('open')) { history.back(); return; }   // popstate closes the picture
                if ($('identify').classList.contains('open')) { closeIdentify(); return; }
                if ($('onboarding').classList.contains('open')) { closeOnb(); return; }
                const sheet = ['contact', 'notif'].map($).find(el => el && el.classList.contains('open'));
                if (sheet) { sheet.classList.remove('open'); return; }
                if ($('screen-menu').classList.contains('active')) { if (app.minimizeApp) app.minimizeApp(); return; }
                show('menu');
            });
        } catch (e) { /* older app: the default Back stays */ }
    })();
    // A device where an admin already signed in goes straight to the back office
    // (admin.html shows the login again if the session expired). "?member=1" skips this
    // so an admin can still view the member side on the same device.
    function isAdminDevice() {
        try { return localStorage.getItem('club_admin_device') === '1' && !/[?&]member=1(&|$)/.test(location.search); }
        catch (e) { return false; }
    }
    // On an admin device, offer the member side too (card, NFC button) - e.g. for demos and tests.
    if (isAdminDevice()) {
        const mv = $('btn-member-view');
        mv.style.display = 'block';
        mv.addEventListener('click', () => show('menu'));
    }
    // Sheets: focus moves in when one opens and back when it closes; Esc closes
    document.querySelectorAll('.sheet-bg').forEach(bg => {
        let from = null, was = false;
        new MutationObserver(() => {
            const open = bg.classList.contains('open');
            if (open === was) return;
            was = open;
            if (open) { from = document.activeElement; const h = bg.querySelector('h3'); h.tabIndex = -1; h.focus({ preventScroll: true }); }
            else if (from) from.focus({ preventScroll: true });
        }).observe(bg, { attributes: true, attributeFilter: ['class'] });
    });
    document.addEventListener('keydown', e => {
        const bg = e.key === 'Escape' && document.querySelector('.sheet-bg.open');
        if (bg) bg.querySelector('[id*="close"]').click();
    });
    // ---------- first-run walkthrough ----------
    const ONB_KEY = 'club_onboarded_v1';
    // Each step points a bubble at one menu button (target: null = centered welcome card)
    const ONB = [
        { target: null, ico: '💃', title: 'כיף שבאת!', text: 'סיור קצר של חצי דקה באפליקציה של מועדון מחול ישראלי.' },
        { target: '#btn-card', ico: '🎫', title: 'הכרטיסייה שלי', text: 'כמה כניסות נשארו, וכפתור כניסה להרקדה עם QR אישי. התחברות אחת, והטלפון זוכר אותך.' },
        { target: '#btn-dances', ico: '🗓️', title: 'ההרקדות השבוע', text: 'לחיצה על יום פותחת מקום, ניווט ולוח הזמנים של הערב.' },
        { target: '.acts', ico: '💃', title: 'כל הפעילויות', text: 'מועדון חברים, חוגי מתחילים, הריקודים שלי, מצעד הריקודים השנתי ועוד.' },
        { target: '.tab-join', ico: '👑', title: 'הצטרפות למועדון', text: 'עוד לא במועדון? ההרשמה כאן.' }
    ];
    if (!CARDS_LIVE) ONB.splice(ONB.findIndex(s => s.target === '#btn-card'), 1);   // no punch cards yet: no card step
    let onbStep = 0;
    function placeOnb() {
        const s = ONB[onbStep];
        const box = $('onboarding'), hole = $('coach-hole'), bub = $('coach-bubble');
        const el = s.target && document.querySelector(s.target);
        box.classList.toggle('no-target', !el);
        bub.classList.remove('above', 'below');
        if (!el) { bub.style.top = Math.max(16, (innerHeight - bub.offsetHeight) / 2) + 'px'; return; }
        const r = el.getBoundingClientRect(), pad = 6;
        Object.assign(hole.style, { top: (r.top - pad) + 'px', left: (r.left - pad) + 'px', width: (r.width + pad * 2) + 'px', height: (r.height + pad * 2) + 'px' });
        const gap = 16, h = bub.offsetHeight;
        const below = r.bottom + pad + gap + h <= innerHeight - 8 || r.top < innerHeight / 2;
        bub.classList.add(below ? 'below' : 'above');
        bub.style.top = Math.max(8, below ? r.bottom + pad + gap : r.top - pad - gap - h) + 'px';
        const br = bub.getBoundingClientRect();
        const ax = Math.min(Math.max(r.left + r.width / 2 - br.left, 28), br.width - 28);
        bub.style.setProperty('--ax', ax + 'px');
    }
    function renderOnb() {
        const s = ONB[onbStep];
        $('onb-ico').textContent = s.ico;
        $('onb-title').textContent = s.title;
        $('onb-text').textContent = s.text;
        $('onb-dots').innerHTML = ONB.map((_, i) => '<span class="' + (i === onbStep ? 'on' : '') + '"></span>').join('');
        const last = onbStep === ONB.length - 1;
        $('onb-next').textContent = last ? 'סיימנו! 💃' : (onbStep === 0 ? 'יאללה' : 'הבא');
        $('onb-skip').style.visibility = last ? 'hidden' : 'visible';
        const el = s.target && document.querySelector(s.target);
        if (el) {
            const r = el.getBoundingClientRect();
            if (r.top < 70 || r.bottom > innerHeight - 220) window.scrollBy(0, r.top - innerHeight / 2 + r.height / 2);
        }
        requestAnimationFrame(placeOnb);
    }
    window.addEventListener('resize', () => { if ($('onboarding').classList.contains('open')) placeOnb(); });
    function openOnb() { onbStep = 0; $('onboarding').classList.add('open'); renderOnb(); }
    function closeOnb() {
        $('onboarding').classList.remove('open');
        window.scrollTo(0, 0);
        try { localStorage.setItem(ONB_KEY, '1'); } catch (e) { /* private mode */ }
    }
    function onbSeen() { try { return localStorage.getItem(ONB_KEY) === '1'; } catch (e) { return true; } }
    $('onb-next').addEventListener('click', () => { if (onbStep < ONB.length - 1) { onbStep++; renderOnb(); } else closeOnb(); });
    $('onb-skip').addEventListener('click', closeOnb);
    $('btn-help').addEventListener('click', openOnb);
    $('btn-bell').addEventListener('click', openNotif);
    // "בקרוב" cards open an event page inside the app
    document.querySelectorAll('[data-screen]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); show(a.dataset.screen); }));
    // "בית" in the bottom bar: back to the home screen
    document.querySelectorAll('[data-tab="home"]').forEach(b => b.addEventListener('click', () => { if (!$('screen-menu').classList.contains('active')) show('menu'); else window.scrollTo({ top: 0, behavior: 'smooth' }); }));
    document.querySelectorAll('[data-card]').forEach(b => b.addEventListener('click', () => {
        const id = getStored();
        if (id) location.href = 'user.html?id=' + encodeURIComponent(id) + '&profile=1'; // only here: leaving the club, mailing lists
        else openIdentify();
    }));
    // "כניסה" (QR icon): opens the personal entry QR, or identification first
    document.querySelectorAll('[data-enter]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); openEntry(); }));

    // ---------- home: compact bar once the hero scrolls away ----------
    window.addEventListener('scroll', () => {
        const on = $('screen-menu').classList.contains('active') && window.scrollY > $('hero').offsetHeight - 40;
        $('h-bar').classList.toggle('show', on);
    }, { passive: true });

    $('btn-enter').addEventListener('click', () => {
        if (isAdminDevice()) { location.href = 'admin.html'; return; }
        show('menu');
        if (!onbSeen()) openOnb();
    });
    // The app now opens straight on the home screen (no welcome/"כניסה" step):
    // a staff device still goes to the back office, and first-timers get the short walkthrough.
    // Staff device: the app works as usual, with a button to the back office (no forced redirect — they could not get out)
    // Same button for a club member whose phone is on the staff list. Only shows the way in: office.html still asks for an SMS code.
    // The radio button: the staff always; everyone on the contest evening, 31.12 from 20:00 to midnight (Israel time).
    // Only club members hear it: anyone else who taps it is asked to join (or to sign in). A display choice, not a permission: the station's stream is open to everyone.
    const RADIO_FROM = Date.parse('2026-12-31T20:00:00+02:00'), RADIO_TO = Date.parse('2027-01-01T00:00:00+02:00');
    let radioStaff = false, noSuchMember = false;
    function showRadio() {
        const now = Date.now(), evening = now >= RADIO_FROM && now < RADIO_TO, member = !!getStored() && !noSuchMember;
        $('btn-radio').hidden = !(radioStaff || evening);
        if (window.clubRadio) clubRadio.until(radioStaff ? 0 : member ? RADIO_TO : 1);   // the sound ends then too; 1 = long over, nothing plays
        return radioStaff || member;
    }
    addEventListener('load', () => { if (window.clubRadio) clubRadio.gate(() => { const ok = showRadio(); if (!ok) $('radio-join').classList.add('open'); return ok; }); });
    const closeJoin = () => $('radio-join').classList.remove('open');
    $('btn-close-radio').addEventListener('click', closeJoin);
    $('radio-join').addEventListener('click', e => { if (e.target === $('radio-join')) closeJoin(); });
    $('btn-radio-login').addEventListener('click', () => { closeJoin(); openIdentify(); });
    setInterval(showRadio, 15000);   // a page left open: the button comes and goes on time
    document.addEventListener('visibilitychange', () => { if (!document.hidden) showRadio(); });
    const showFab = (on, role, active) => {
        radioStaff = !!on; showRadio();   // only the server's answer, not an old mark on the phone
        const f = $('staff-fab'); if (!f) return;
        f.hidden = !getStored() || !(on || isAdminDevice())   // nobody identified in the app: no staff button
            || (['door', 'desk', 'deskscan', 'deskguests'].includes(role) && !active);                  // a scanner switched off (staff list ✓): no button
        f.textContent = on && role === 'guests' ? '🎫 הזמנת אורחים' : on && ['desk', 'deskscan', 'deskguests'].includes(role) ? '🎟️ צוות זמני' : '⚙️ משרד אחורי';
        // club-only and scanner staff work only in the club screen: straight there, no stop at the back office
        f.href = on && role === 'guests' ? 'guest.html' : on && ['desk', 'deskscan', 'deskguests'].includes(role) ? 'desk.html' : on && (role === 'club' || role === 'door') ? 'admin.html' : 'office.html';
    };
    (async () => {
        const id = getStored(), KEY = 'club_staff_check';
        let c = {};
        try { c = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { /* none */ }
        const mine = !!id && c.id === id;
        showFab(mine && c.staff, mine ? c.role : '', c.active);   // the last answer, until the server answers (the page itself checks again)
        if (!id || mine && c.staff && c.at && !['door', 'desk', 'deskscan', 'deskguests'].includes(c.role) && Date.now() - c.at < 600e3) return;   // asked each time: a scanner (switched on/off), and whoever is not on the staff (may have just been added)
        try {
            const r = await fetch('https://club-contest-api.contest-api.workers.dev/api/staff/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memberId: id }) });
            if (!r.ok) return;
            const { staff, role, active } = await r.json();
            showFab(staff, role, active);
            localStorage.setItem(KEY, JSON.stringify({ id, staff, role, active: !!active, until: Date.now() + 600e3, at: Date.now() }));
        } catch (e) { /* offline */ }
    })();
    if ($('screen-menu').classList.contains('active') && !onbSeen()) setTimeout(openOnb, 600);

    // "מועדון" tile and the gold tab: members open their card, everyone else joins
    function openClub() { if (getStored()) openCard(); else location.href = 'register.html?v=69'; }
    document.querySelectorAll('[data-club]').forEach(b => b.addEventListener('click', openClub));
    if (getStored()) { $('act-club-text').textContent = 'המועדון שלי'; $('tab-join-text').textContent = 'המועדון'; }
    // "הרקדות" opens the landing page (club.gadibitton.co.il/harkadot, kept up to date from site-admin)
    $('btn-contact').addEventListener('click', () => $('contact').classList.add('open'));
    $('btn-close-contact').addEventListener('click', () => $('contact').classList.remove('open'));
    $('contact').addEventListener('click', e => { if (e.target === $('contact')) $('contact').classList.remove('open'); });
    $('btn-promos').addEventListener('click', () => show('promos')); // "בקרוב" for now (loadPromos kept for later)
    $('btn-card').addEventListener('click', openCard);

    // Staff entry: long-press (1.2s) either logo to open the back office login (admin.html).
    document.querySelectorAll('#screen-welcome .logo, #brand-logo').forEach(img => {
        let timer = null;
        const start = () => { clearTimeout(timer); timer = setTimeout(() => { location.href = 'office.html'; }, 1200); };
        const cancel = () => { clearTimeout(timer); timer = null; };
        img.addEventListener('pointerdown', start);
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => img.addEventListener(ev, cancel));
        img.addEventListener('contextmenu', e => e.preventDefault()); // no "save image" menu on long-press
        img.draggable = false;
        img.style.webkitTouchCallout = 'none';
        img.style.userSelect = 'none';
    });

    // c: the physical card's own number. It must go along, or a cancelled card would open
    function goCard(id, c) { location.href = 'user.html?id=' + encodeURIComponent(id) + (c ? '&c=' + encodeURIComponent(c) : ''); }

    function openEntry() {
        const id = getStored();
        if (id) location.href = 'user.html?id=' + encodeURIComponent(id) + '&qr=1';
        else openIdentify(true);
    }

    function openCard() {
        const id = getStored();
        if (id) goCard(id);
        else openIdentify();
    }

    // ---------- Firebase (anonymous, read-only usage) ----------
    let dbPromise = null;
    function getDb() {
        if (!dbPromise) {
            dbPromise = (async () => {
                // The Firebase files load without holding up the page: wait for them here
                if (!(window.firebase && firebase.firestore) && document.readyState !== 'complete') await new Promise(r => { document.addEventListener('DOMContentLoaded', r, { once: true }); addEventListener('load', r, { once: true }); });
                if (!firebase.apps.length) firebase.initializeApp(cfg);
                await firebase.auth().signInAnonymously();
                return firebase.firestore();
            })();
            dbPromise.catch(() => { dbPromise = null; });
        }
        return dbPromise;
    }

    // ---------- promotions ----------
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    async function loadPromos() {
        const box = $('promos-list');
        box.innerHTML = '<div class="empty">טוען...</div>';
        try {
            const db = await getDb();
            const snap = await db.collection('promotions').get();
            const now = Date.now();
            const items = snap.docs.map(d => d.data())
                .filter(p => p.active !== false && (!p.expiresAt || new Date(p.expiresAt).getTime() >= now))
                .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
            if (!items.length) { box.innerHTML = '<div class="empty">אין מבצעים כרגע.<br>שווה לבדוק שוב בקרוב 🙂</div>'; return; }
            box.innerHTML = items.map(p =>
                '<div class="promo"><h3>' + esc(p.title) + '</h3>' +
                (p.body ? '<p>' + esc(p.body) + '</p>' : '') +
                (p.expiresAt ? '<div class="until">בתוקף עד ' + esc(new Date(p.expiresAt).toLocaleDateString('he-IL')) + '</div>' : '') +
                '</div>').join('');
        } catch (e) {
            box.innerHTML = '<div class="empty">לא ניתן לטעון מבצעים כרגע.<br>נא לנסות שוב מאוחר יותר.</div>';
        }
    }

    // ---------- home: this week's dances (same details as club.gadibitton.co.il/harkadot) ----------
    // Built-in copy = fallback. The live details (times, schedule per hall, team, links) are loaded
    // from Firestore sitePages/harkadot + sitePages/beginners — the same data site-admin.html edits
    // for the landing pages — so an edit there shows up here too (loadSitePages below).
    const DANCE_WA = 'https://chat.whatsapp.com/FSq4gk3cEp60TDmvuTVd6F';
    const PARTNER = 'https://www.facebook.com/groups/315210246628021';
    const SESSIONS = [
        { dow: 0, day: 'ראשון', time: '19:15', durationMin: 225, short: 'רעננה', photo: 'dance-raanana.jpg', place: 'אולם לב הפארק, יאיר שטרן 3, רעננה', parking: 'חניה בשפע', price: '40 ₪', waze: 'https://waze.com/ul?ll=32.19350049,34.84822512&navigate=yes', whatsapp: DANCE_WA, partner: PARTNER, team: 'גדי ביטון · ורדית חדד · הילה בר · גלית שם טוב', halls: [] },
        { dow: 2, day: 'שלישי', time: '19:15', durationMin: 225, short: 'כפר המכביה', photo: 'dance-maccabiah.jpg', place: 'מרכז הספורט, כפר המכביה', parking: 'חניה חינם במלון הכפר ובחניון מרכז הספורט · יש להביא את פתק החניה לקופה', price: '40 ₪', waze: 'https://waze.com/ul/hsv8y2e8ku', whatsapp: DANCE_WA, partner: PARTNER, team: '', halls: [] },
        { dow: 4, day: 'חמישי', time: '20:00', durationMin: 315, short: 'אונ׳ ת״א', photo: 'dance-tau.jpg', place: 'מרכז הספורט, אוניברסיטת תל אביב', parking: 'חניה חינם · חניון חיצוני שער 9 | חניון פנימי דרך שער 4', price: '40 ₪', waze: 'https://ul.waze.com/ul?ll=32.11526595%2C34.80205446&navigate=yes&zoom=17', whatsapp: DANCE_WA, partner: PARTNER, team: '', halls: [] }
    ];
    let PERKS = [{ icon: '📝', text: 'אין צורך ברישום מוקדם' }, { icon: '☕', text: 'פינת קפה איכותית' }, { icon: '👟', text: 'מומלץ להגיע בנעלי ספורט נוחות' }, { icon: '🎶', text: 'מוזיקה ישראלית משובחת כל הערב' }];
    const DAY_DOW = { 'ראשון': 0, 'שני': 1, 'שלישי': 2, 'רביעי': 3, 'חמישי': 4, 'שישי': 5, 'שבת': 6 };
    const minutesOf = t => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
    const ICO = {
        wa: '<svg viewBox="0 0 24 24"><path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1c-1 0-2.5-1.5-2.5-2.5l1-1-1-2z"/></svg>',
        clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
        pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
        car: '<svg viewBox="0 0 24 24"><path d="M5 16V11l2-5h10l2 5v5M3 16h18v3H3zM7 19v2M17 19v2"/></svg>',
        qr: '<svg viewBox="0 0 24 24" style="fill:currentColor;stroke:none"><path d="M3 3h8v8H3zM5 5v4h4V5zM13 3h8v8h-8zM15 5v4h4V5zM3 13h8v8H3zM5 15v4h4v-4zM13 13h3v3h-3zM18 13h3v3h-3zM13 18h3v3h-3zM18 18h3v3h-3z"/></svg>',
        nav: '<svg viewBox="0 0 24 24"><path d="M12 3l7 18-7-4-7 4z"/></svg>',
        cal: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
        ticket: '<svg viewBox="0 0 24 24"><path d="M3 8a2 2 0 0 0 0 4v4h18v-4a2 2 0 0 1 0-4V4H3zM14 4v16" stroke-dasharray="2 2"/></svg>',
        list: '<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>',
        team: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20a6 6 0 0 1 12 0M14 20a4.5 4.5 0 0 1 7.5-3.3"/></svg>'
    };
    // Special evenings / events (upcoming-events strip, badges on the dance days, yearly calendar).
    // dow = the regular dance night it replaces (tapping the card opens that day).
    const SPECIALS = [
        { date: '2026-12-06', dow: 0, title: 'הרקדת חנוכה', place: 'רעננה', kind: 'hanuka', ico: '🕎' },
        { date: '2026-12-08', dow: 2, title: 'הרקדת אומנים — חנוכה', place: 'כפר המכביה', kind: 'artists', ico: '🎤' },
        { date: '2026-12-10', dow: 4, title: 'הרקדת חנוכה', place: 'אוניברסיטת ת״א', kind: 'hanuka', ico: '🕎' },
        { date: '2026-12-31', title: 'מצעד הריקודים', place: 'לבחירת הריקודים האהובים עליך', kind: 'contest', ico: '🏆', url: 'vote.html' }
    ];
    const isoDay = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const specialOn = (d, dow) => SPECIALS.find(x => x.date === isoDay(d) && x.dow === dow);
    // Each session's next date (tonight's counts until it ends)
    function upcoming() {
        const now = new Date();
        return SESSIONS.map(s => {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            let add = (s.dow - now.getDay() + 7) % 7;
            const endMin = Math.min(minutesOf(s.time) + (Number(s.durationMin) || 180), 24 * 60 - 1);
            if (add === 0 && now.getHours() * 60 + now.getMinutes() > endMin) add = 7;
            d.setDate(d.getDate() + add);
            return Object.assign({ date: d, inDays: add }, s);
        }).sort((a, b) => a.date - b.date);
    }
    const pad = n => (n < 10 ? '0' : '') + n;
    // Weekly Google Calendar event for a group on its next date (end may pass midnight)
    function calLink(title, s, date) {
        const st = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, minutesOf(s.time));
        const en = new Date(st.getTime() + (Number(s.durationMin) || 120) * 60e3);
        const f = d => d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00';
        return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) +
            '&dates=' + f(st) + '/' + f(en) + '&ctz=Asia/Jerusalem&recur=' +
            encodeURIComponent('RRULE:FREQ=WEEKLY;BYDAY=' + ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][s.dow]) + '&location=' + encodeURIComponent(s.place);
    }
    // Schedule per hall (from site-admin): name, who, time → what
    function scheduleHtml(halls) {
        const hs = (halls || []).filter(h => h && (h.slots || []).length);
        if (!hs.length) return '';
        return '<div class="dd-sched" id="dd-sched" hidden>' + hs.map(h =>
            '<div class="sch-hall"><div class="sch-name">' + esc(h.name || 'אולם') + (h.who ? '<small>' + esc(h.who) + '</small>' : '') + '</div>' +
            h.slots.map(x => '<div class="sch-row"><b>' + esc(String(x.time || '').trim()) + '</b><span>' + esc(String(x.what || '').trim()) + '</span></div>').join('') +
            '</div>').join('') + '</div>';
    }
    let openDay = null;
    function renderDays() {
        const list = upcoming();
        $('btn-dances').innerHTML = list.map(s =>
            '<button class="day' + (s.inDays === 0 ? ' today' : '') + (openDay === s.dow ? ' open' : '') + '" data-dow="' + s.dow + '" aria-expanded="' + (openDay === s.dow) + '" aria-label="' + esc('יום ' + s.day + ' ' + s.date.getDate() + '.' + (s.date.getMonth() + 1) + ', ' + s.time + ', ' + s.short + (specialOn(s.date, s.dow) ? ', ' + specialOn(s.date, s.dow).title : '')) + '">' +
            (specialOn(s.date, s.dow) ? '<span class="d-badge special">' + specialOn(s.date, s.dow).ico + (s.inDays === 0 ? ' הערב' : /חנוכה/.test(specialOn(s.date, s.dow).title) ? ' חנוכה' : ' מיוחד') + '</span>' : s.inDays === 0 ? '<span class="d-badge">הערב</span>' : s.inDays === 1 ? '<span class="d-badge">מחר</span>' : '') +
            '<div class="d-name">' + s.day + '</div><div class="d-num">' + s.date.getDate() + '.' + (s.date.getMonth() + 1) + '</div>' +
            '<div class="d-time">' + s.time + '</div><div class="d-place">' + esc(s.short) + '</div><span class="d-chev">⌄</span></button>').join('');
        const box = $('day-detail');
        const s = list.find(x => x.dow === openDay);
        if (!s) { box.hidden = true; box.innerHTML = ''; return; }
        box.hidden = false;
        box.innerHTML =
            '<div class="dd-head"><h3>' + (specialOn(s.date, s.dow) ? s.day + ' - ' + esc(specialOn(s.date, s.dow).title) : 'הרקדת ' + s.day) + '</h3><button class="dd-close" aria-label="סגירה">×</button></div>' +
            '<img class="dd-photo" src="' + s.photo + '" alt="ההרקדה ב' + esc(s.short) + '">' +
            '<div class="dd-row">' + ICO.clock + '<span>' + s.date.getDate() + '.' + (s.date.getMonth() + 1) + ' · החל מ-' + s.time + '</span></div>' +
            '<div class="dd-row">' + ICO.pin + '<span>' + esc(s.place) + '</span></div>' +
            (s.parking ? '<div class="dd-row">' + ICO.car + '<span>' + esc(s.parking) + '</span></div>' : '') +
            (SESSIONS.every(x => x.team) ? '<div class="dd-row">' + ICO.team + '<span>מרקידים: ' + esc(s.team) + '</span></div>' : '') +
            '<div class="dd-row">' + ICO.ticket + '<span>' + esc(s.price || '40 ₪') + ' · כרטיסיות מכובדות</span></div>' +
            '<div class="dd-btns">' + (scheduleHtml(s.halls) ? '<button class="primary" id="dd-sched-btn" aria-expanded="false">' + ICO.list + 'לוח זמנים</button>' : '') +
            '<a href="' + esc(s.waze) + '" target="_blank" rel="noopener">' + ICO.nav + 'Waze</a>' +
            '<a href="' + esc(calLink('הרקדה עם גדי ביטון — יום ' + s.day, s, s.date)) + '" target="_blank" rel="noopener">' + ICO.cal + 'ליומן</a></div>' +
            scheduleHtml(s.halls) +
            '<div class="dd-more">' +
            (s.whatsapp ? '<a class="wa" href="' + esc(s.whatsapp) + '" target="_blank" rel="noopener">' + ICO.wa + 'קהילת ההרקדה</a>' : '') +
            (s.partner ? '<a href="' + esc(s.partner) + '" target="_blank" rel="noopener"><span aria-hidden="true">👫</span><span>מציאת בן/בת זוג להרקדה</span></a>' : '') +
            '</div>';
        box.querySelector('.dd-close').addEventListener('click', () => { openDay = null; renderDays(); });
        const sb = box.querySelector('#dd-sched-btn');
        if (sb) sb.addEventListener('click', () => {
            const sc = $('dd-sched'); sc.hidden = !sc.hidden;
            sb.setAttribute('aria-expanded', String(!sc.hidden)); sb.classList.toggle('on', !sc.hidden);
            if (!sc.hidden) sc.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
    }
    $('btn-dances').addEventListener('click', e => {
        const b = e.target.closest('.day'); if (!b) return;
        const dow = Number(b.dataset.dow);
        openDay = openDay === dow ? null : dow;
        renderDays();
    });
    // A tap anywhere outside the days and their details closes the open day
    document.addEventListener('click', e => {
        // (a tap on a day re-renders the days first, so its target is already detached: skip those)
        if (openDay === null || !e.target.isConnected || e.target.closest('#btn-dances, #day-detail, #ev-strip')) return;
        openDay = null;
        renderDays();
    });
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || openDay === null || document.querySelector('.sheet-bg.open, #ev-pic.open')) return;
        const dow = openDay;
        openDay = null;
        renderDays();
        $('btn-dances').querySelector('[data-dow="' + dow + '"]').focus({ preventScroll: true });
    });
    renderDays();

    // ---------- upcoming-events strip ----------
    const WDN = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
    function renderStrip() {
        const today = isoDay(new Date());
        const list = SPECIALS.filter(x => x.date >= today).sort((a, b) => a.date < b.date ? -1 : 1);
        $('ev-strip').closest('.h-sec').hidden = !list.length;
        $('ev-strip').innerHTML = list.map((x, i) => {
            const d = new Date(x.date + 'T12:00:00');
            const when = (x.date === today ? 'הערב · ' : '') + WDN[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1);
            const inner = (x.image ? '<span class="ev-card-img has-img" style="background-image:url(\'' + x.image + '\')"></span>'
                    : '<span class="ev-card-img ev-c-' + x.kind + '"><span>' + x.ico + '</span></span>') +
                '<span class="soon-tag' + (x.kind === 'contest' ? '' : ' gold') + '">' + when + '</span><b>' + esc(x.title) + '</b><small>' + esc(x.place) + '</small>';
            return x.url ? '<a class="ev-card" href="' + esc(x.url) + '">' + inner + '</a>'
                : '<button class="ev-card" data-sp="' + i + '">' + inner + '</button>';
        }).join('');
        $('ev-strip').onclick = e => {
            const b = e.target.closest('[data-sp]'); if (!b) return;
            const x = list[Number(b.dataset.sp)];
            if (x.pic) { openPic(x.pic, x.title, x.image); return; }
            const s = upcoming().find(y => y.dow === x.dow);
            if (s && isoDay(s.date) === x.date) { openDay = x.dow; renderDays(); $('btn-dances').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
            else show('calendar'); // not this week yet: show it in the yearly calendar
        };
    }
    renderStrip();

    // An event without a link can open a picture on the whole screen (eventPics/{id}, set in the back office)
    const _pics = {};
    async function openPic(id, title, small) {   // small: the event's little picture, when the big one is missing
        const box = $('ev-pic'), img = $('ev-pic-img'), st = $('ev-pic-st');
        img.hidden = true; img.removeAttribute('src'); img.alt = title; st.textContent = 'טוען...'; st.hidden = false;
        box.dataset.id = id; box.classList.add('open'); $('ev-pic-close').focus({ preventScroll: true });
        try { history.pushState(Object.assign({}, history.state, { pic: 1 }), ''); } catch (e) { /* ignore */ }
        try {
            if (!_pics[id]) {
                const r = await fetch('https://firestore.googleapis.com/v1/projects/club-app-8f954/databases/(default)/documents/eventPics/' + encodeURIComponent(id));
                const d = r.ok && (await r.json()).fields.data.stringValue;
                if (!/^data:image\/jpeg;base64,/.test(d || '')) throw new Error('no picture');
                _pics[id] = d;
            }
            if (box.dataset.id !== id) return;
            img.src = _pics[id]; img.hidden = false; st.hidden = true;
        } catch (e) {
            if (box.dataset.id !== id) return;
            if (small) { img.src = small; img.hidden = false; st.hidden = true; } else st.textContent = 'שגיאה — נא לנסות שוב.';
        }
    }
    function closePic() {
        if (history.state && history.state.pic) history.back(); // popstate hides it
        else $('ev-pic').classList.remove('open');
    }
    $('ev-pic').addEventListener('click', e => { if (e.target.id !== 'ev-pic-img') closePic(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('ev-pic').classList.contains('open')) closePic(); });

    // ---------- beginners class page (same details as club.gadibitton.co.il/beginners) ----------
    const BEGINNERS = [
        { dow: 0, day: 'ראשון', short: 'רעננה', time: '19:00', durationMin: 120, place: 'לב הפארק, יאיר שטרן 3, רעננה', parking: 'חניה חינם', price: '40 ₪',
          wa: 'https://chat.whatsapp.com/IefeSq7Fv2jA0nJXpXyS4p', waze: 'https://waze.com/ul?ll=32.19350049,34.84822512&navigate=yes',
          videos: [['מעגלים', 'https://www.youtube.com/playlist?list=PLHguNqj8th5I'], ['זוגות', 'https://www.youtube.com/playlist?list=PLNa5Wx1atpGg']] },
        { dow: 2, day: 'שלישי', short: 'כפר המכביה', time: '19:30', durationMin: 120, place: 'מרכז הספורט, כפר המכביה', parking: 'חניה חינם בחניון מרכז הספורט ובחניון המלון · יש להביא את פתק החניה לקופה', price: '40 ₪ למפגש',
          wa: 'https://chat.whatsapp.com/JaqRFRweupeDl6DxsIDOIM', waze: 'https://waze.com/ul/hsv8y2e8ku',
          videos: [['מעגלים', 'https://www.youtube.com/playlist?list=PLIe-g7A2kppc'], ['זוגות', 'https://www.youtube.com/playlist?list=PLIfaHwHMAGuw']] },
        { dow: 4, day: 'חמישי', short: 'אונ׳ ת״א', time: '20:00', durationMin: 120, place: 'מרכז הספורט, אוניברסיטת תל אביב', parking: 'חניה חינם · חניון חיצוני שער 9 | חניון פנימי דרך שער 4', price: '40 ₪ למפגש',
          wa: 'https://chat.whatsapp.com/HavD03JZoxA72E73dVvhkr', waze: 'https://ul.waze.com/ul?ll=32.11526595%2C34.80205446&navigate=yes&zoom=17',
          videos: [['מעגלים ושורות', 'https://www.youtube.com/playlist?list=PLVDr3pj_60jI']] }
    ];
    // Start on the group that meets next
    let bgDow = (() => { const d = new Date().getDay(); const g = BEGINNERS.find(x => x.dow >= d); return (g || BEGINNERS[0]).dow; })();
    // YouTube playlist thumbnail + title (oEmbed), cached; the card works without it too
    const _yt = {};
    function loadThumbs() {
        document.querySelectorAll('#bg-detail .vid[data-yt]').forEach(a => {
            const url = a.dataset.yt;
            const apply = d => { if (!d || !a.isConnected) return; if (d.thumb) a.querySelector('.vid-thumb').style.backgroundImage = 'url("' + d.thumb + '")'; if (d.title) a.title = d.title; };
            if (_yt[url]) { _yt[url].then(apply); return; }
            _yt[url] = fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url))
                .then(r => r.ok ? r.json() : null)
                .then(j => j && /^https:\/\/i\.ytimg\.com\//.test(j.thumbnail_url) ? { thumb: j.thumbnail_url, title: j.title } : null)
                .catch(() => null);
            _yt[url].then(apply);
        });
    }
    function renderBeginners() {
        $('bg-tabs').innerHTML = BEGINNERS.map(g =>
            '<button class="bg-tab' + (g.dow === bgDow ? ' on' : '') + '" role="tab" aria-selected="' + (g.dow === bgDow) + '" data-dow="' + g.dow + '"><b>' + g.day + '</b><small>' + esc(g.short) + '</small></button>').join('');
        const g = BEGINNERS.find(x => x.dow === bgDow);
        const next = upcoming().find(x => x.dow === g.dow);
        const d = new Date(); d.setDate(d.getDate() + ((g.dow - d.getDay() + 7) % 7));
        const cal = calLink('חוג ריקודי עם למתחילים — יום ' + g.day, g, d);
        $('bg-detail').innerHTML =
            '<div class="ev-info">' +
            '<div><span>מתי</span><b>כל יום ' + g.day + ' בשעה ' + g.time + '</b></div>' +
            '<div><span>איפה</span><b>' + esc(g.place) + '</b></div>' +
            '<div><span>חניה</span><b>' + esc(g.parking) + '</b></div>' +
            '<div><span>עלות</span><b>' + esc(g.price) + ' · אשראי או מזומן</b></div>' +
            '</div><p class="days-hint" style="text-align:right;margin:8px 4px 0">החוג כבר פעיל — מצטרפים בכל שבוע' + (next ? ' · המפגש הקרוב: ' + next.date.getDate() + '.' + (next.date.getMonth() + 1) : '') + '</p>' +
            '<div class="ev-links">' +
            '<a class="ev-btn wa" href="' + esc(g.wa) + '" target="_blank" rel="noopener">הצטרפות לקבוצת הוואטסאפ של החוג</a>' +
            '<a class="ev-btn" href="' + esc(g.waze) + '" target="_blank" rel="noopener">' + ICO.nav + 'ניווט בוויז</a>' +
            '<a class="ev-btn" href="' + esc(cal) + '" target="_blank" rel="noopener">' + ICO.cal + 'הוספה ליומן</a>' +
            '</div>' +
            (g.videos && g.videos.length ? '<h2 class="bg-h">🎬 ריקודים שנלמדו בחוג</h2><p class="days-hint" style="text-align:right;margin:-4px 4px 10px">כל הריקודים שלמדנו, לתרגול בבית</p><div class="vid-grid">' +
                g.videos.map(v => '<a class="vid" href="' + esc(v[1]) + '" target="_blank" rel="noopener" data-yt="' + esc(v[1]) + '"><span class="vid-thumb"><i>▶</i></span><b>' + esc(v[0]) + '</b><small>פלייליסט ביוטיוב</small></a>').join('') + '</div>' : '');
        loadThumbs();
    }
    $('bg-tabs').addEventListener('click', e => {
        const b = e.target.closest('.bg-tab'); if (!b) return;
        bgDow = Number(b.dataset.dow);
        renderBeginners();
    });
    renderBeginners();

    // ---------- "הריקודים שלי": catalog from dance.gadibitton.co.il/data/dances.json ----------
    const DANCE_SITE = 'https://dance.gadibitton.co.il/';
    let _dances = null, dnForm = '', dnOpen = null;
    // English view: the catalog has English names/credits (nameEn, performerEn, ...)
    const DN_EN = !!(window.I18N && window.I18N.en);
    const dnName = d => (DN_EN && d.nameEn) || d.nameHe;
    const dnF = (d, k) => (DN_EN && d[k + 'En']) || d[k];
    const DN_FORM_EN = { 'מעגלים': 'Circles', 'זוגות': 'Couples', 'שורות': 'Lines' };
    const dnForm_ = d => (DN_EN && DN_FORM_EN[d.form]) || d.form;
    async function fetchDancesFirestore() {
        // Through our server, which remembers the list; straight from the database only if it doesn't answer
        const own = 'https://club-contest-api.contest-api.workers.dev/api/dances?page=';
        const base = 'https://firestore.googleapis.com/v1/projects/club-app-8f954/databases/(default)/documents/dances?pageSize=300&pageToken=';
        const get = async u => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return r.json(); };
        const out = [];
        let token = '';
        for (let i = 0; i < 10; i++) {
            const t = encodeURIComponent(token), j = await get(own + t).catch(() => get(base + t));
            (j.documents || []).forEach(doc => {
                if (doc.fields && doc.fields.hidden && doc.fields.hidden.booleanValue === true) return;   // hidden in the back office
                const o = {};
                Object.entries(doc.fields || {}).forEach(([k, v]) => { if (v && 'stringValue' in v) o[k] = v.stringValue; });
                out.push(o);
            });
            token = j.nextPageToken || '';
            if (!token) break;
        }
        return out;
    }
    async function loadDances() {
        if (_dances) { renderDances(); return; }
        try {
            // The catalog is edited in the back office (office.html → Firestore dances/*);
            // the site's JSON file is only the fallback until it was imported.
            let a = await fetchDancesFirestore().catch(() => []);
            if (!a.length) a = await (await fetch(DANCE_SITE + 'data/dances.json', { cache: 'no-cache' })).json();
            _dances = (Array.isArray(a) ? a : []).filter(d => d && d.nameHe)
                // Gadi's newest dance first: year composed (newest first), then catalog number (higher = later)
                .sort((x, y) => (Number(y.year) || 0) - (Number(x.year) || 0) || (Number(y.id) || 0) - (Number(x.id) || 0));
            $('dn-count').textContent = _dances.length + ' ריקודי עם שחיבר גדי ביטון';
            renderDances();
        } catch (e) {
            $('dn-list').innerHTML = '<div class="empty">לא ניתן לטעון את הריקודים כרגע.<br><a href="' + DANCE_SITE + 'dances.html" target="_blank" rel="noopener">לקטלוג באתר</a></div>';
        }
    }
    // A video that was deleted, made private or blocked from other sites only shows an error box: leave it out.
    // YouTube's oEmbed answers 200 only for a video that plays here; no answer at all (offline) keeps the video.
    const _ytOk = {};
    const ytPlays = id => _ytOk[id] || (_ytOk[id] = fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))
        .then(r => r.ok || r.status >= 500).catch(() => true));
    function hideDeadVideos(el) {
        el.querySelectorAll('.dn-vid[data-yt]').forEach(v => ytPlays(v.dataset.yt).then(ok => {
            if (ok) return;
            const box = v.parentNode; v.remove();
            if (box && !box.children.length) box.remove();
        }));
    }
    const ytId = v => (/^[A-Za-z0-9_-]{6,20}$/.test(String(v || '')) ? String(v) : '');
    function renderDances() {
        if (!_dances) return;
        // quote marks and hyphens do not matter: ג'ירפה = ג׳ירפה
        const plain = v => String(v || '').toLowerCase().replace(/["'`´‘’“”׳״]/g, '').replace(/[-־–—\s]+/g, ' ').trim();
        const q = plain($('dn-q').value);
        const list = _dances.filter(d => (!dnForm || String(d.form || '').includes(dnForm)) &&
            (!q || [d.nameHe, d.nameEn, d.performer, d.performerEn, d.year, d.lyricist, d.composer].some(v => plain(v).includes(q))));
        const meta = (label, v) => v ? '<div><span>' + label + '</span><b>' + esc(v) + '</b></div>' : '';
        $('dn-list').innerHTML = (list.length ? '<p class="days-hint" style="text-align:right;margin:0 4px 4px">' + (list.length === 1 ? 'ריקוד אחד' : list.length + ' ריקודים') + '</p>' : '') + list.map(d => {
            const id = String(d.id || '');
            // a photo uploaded in the back office (data URL) wins over the site's image file
            const photo = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/]+=*$/.test(String(d.photoData || '')) ? d.photoData
                : /^images\/dances\/[A-Za-z0-9_-]+\.(jpe?g|png|webp)$/.test(String(d.photo || '')) ? DANCE_SITE + d.photo : '';
            const open = dnOpen === id;
            const v = ytId(d.videoYoutube), tv = ytId(d.teachYoutube), c = ytId(d.clipYoutube);
            const pic = c ? 'https://i.ytimg.com/vi/' + c + '/mqdefault.jpg' : photo;   // the clip's picture; the dance photo when there is no clip
            const yt = (vid, label) => '<div class="dn-vid" data-yt="' + vid + '"><iframe src="https://www.youtube-nocookie.com/embed/' + vid + '" title="' + label + '" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe><small>' + label + '</small></div>';
            return '<div class="dn' + (open ? ' open' : '') + '"><button class="dn-row" data-id="' + esc(id) + '" aria-expanded="' + open + '">' +
                (pic ? '<img src="' + esc(pic) + '" alt="" loading="lazy">' : '<span class="dn-ph"></span>') +
                '<span><b>' + esc(dnName(d)) + '</b><small>' + esc([dnForm_(d), d.year, dnF(d, 'performer')].filter(Boolean).join(' · ')) + '</small></span><i class="dn-chev">⌄</i></button>' +
                (open ? '<div class="dn-more">' +
                    (DN_EN ? '<div class="dn-en" dir="rtl" lang="he" data-no-i18n>' + esc(d.nameHe) + '</div>' : d.nameEn ? '<div class="dn-en" dir="ltr" lang="en">' + esc(d.nameEn) + '</div>' : '') +
                    '<div class="dn-meta">' + meta('כוריאוגרף', dnF(d, 'choreographer')) + meta('צורת הריקוד', d.form) + meta('שנת חיבור', d.year) +
                        meta('מבצע השיר', dnF(d, 'performer')) + meta('משורר', dnF(d, 'lyricist')) + meta('לחן', dnF(d, 'composer')) + '</div>' +
                    (v || tv || c ? '<div class="dn-vids">' + (v ? yt(v, 'הריקוד') : '') + (tv ? yt(tv, 'הלימוד') : '') + (c ? yt(c, 'הקליפ') : '') + '</div>' : '') +
                    '</div>' : '') +
                '</div>';
        }).join('') + (list.length ? '' : '<div class="empty">לא נמצאו ריקודים</div>');
        if (dnOpen) { const el = $('dn-list').querySelector('.dn.open'); if (el) { el.scrollIntoView({ block: 'nearest' }); hideDeadVideos(el); } }
    }
    $('dn-q').addEventListener('input', renderDances);
    $('dn-forms').addEventListener('click', e => {
        const b = e.target.closest('.bg-tab'); if (!b) return;
        dnForm = b.dataset.form;
        $('dn-forms').querySelectorAll('.bg-tab').forEach(x => x.classList.toggle('on', x === b));
        renderDances();
    });
    // A deleted video's picture is YouTube's small grey stand-in (120 wide) or does not load: show the note instead
    const deadPic = e => { const i = e.target; if (i.tagName !== 'IMG' || !i.closest('.dn-row') || (e.type === 'load' && !(/ytimg/.test(i.src) && i.naturalWidth <= 120))) return;
        const s = document.createElement('span'); s.className = 'dn-ph'; i.replaceWith(s); };
    $('dn-list').addEventListener('error', deadPic, true);
    $('dn-list').addEventListener('load', deadPic, true);
    $('dn-list').addEventListener('click', e => {
        const more = e.target.closest('.dn-more-lyrics');
        if (more) { more.previousElementSibling.classList.remove('clip'); more.remove(); return; }
        const b = e.target.closest('.dn-row'); if (!b) return;
        dnOpen = dnOpen === b.dataset.id ? null : b.dataset.id;
        renderDances();
    });
    ON_SHOW.dances = loadDances;

    // ---------- "לוח": yearly calendar (dance nights, events, Jewish holidays) ----------
    // Events with fixed dates; add new ones here (later: from the back office).
    const CAL_EVENTS = [
        { from: '2027-07-06', to: '2027-07-08', title: 'פסטיבל כרמיאל 2027', note: 'כרמיאל', screen: 'karmiel' },
        { from: '2027-09-22', to: '2027-09-25', title: 'קמפ בתנועה 2027', note: 'קלאב הוטל אילת', screen: 'camp' }
    ];
    // Holidays by Hebrew date (Intl's Hebrew calendar): month, first day, name, number of days (1 if missing), note.
    // Every eve has its own line, so the calendar shows exactly which day is the eve and which days are the holiday.
    const PURIM = m => [[m, 13, 'ערב פורים'], [m, 14, 'פורים']];
    const HOLIDAYS = [
        ['Elul', 29, 'ערב ראש השנה'], ['Tishri', 1, 'ראש השנה', 2, 'יומיים'],
        ['Tishri', 9, 'ערב יום כיפור'], ['Tishri', 10, 'יום כיפור'],
        ['Tishri', 14, 'ערב סוכות'], ['Tishri', 15, 'סוכות'], ['Tishri', 16, 'חול המועד סוכות', 6, '6 ימים'],
        ['Tishri', 21, 'ערב שמחת תורה'], ['Tishri', 22, 'שמחת תורה'],
        ['Kislev', 24, 'ערב חנוכה', 1, 'נר ראשון'], ['Kislev', 25, 'חנוכה', 8, '8 ימים'],
        ['Shevat', 15, 'ט״ו בשבט'], ...PURIM('Adar'), ...PURIM('Adar II'),
        ['Nisan', 14, 'ערב פסח', 1, 'ליל הסדר'], ['Nisan', 15, 'פסח'], ['Nisan', 16, 'חול המועד פסח', 5, '5 ימים'],
        ['Nisan', 20, 'ערב שביעי של פסח'], ['Nisan', 21, 'שביעי של פסח'],
        ['Iyar', 17, 'ערב ל״ג בעומר'], ['Iyar', 18, 'ל״ג בעומר'], ['Iyar', 28, 'יום ירושלים'],
        ['Sivan', 5, 'ערב שבועות'], ['Sivan', 6, 'שבועות'], ['Av', 15, 'ט״ו באב — חג האהבה']
    ];
    const hebFmt = (() => { try { return new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long' }); } catch (e) { return null; } })();
    function hebDate(d) {
        if (!hebFmt) return null;
        const p = hebFmt.formatToParts(d);
        return { m: (p.find(x => x.type === 'month') || {}).value, d: Number((p.find(x => x.type === 'day') || {}).value) };
    }
    // Yom HaAtzmaut: 5 Iyar, moved so it never touches Shabbat (Fri→Thu, Sat→Thu, Mon→Tue)
    function atzmautShift(day, h) {
        if (!h || h.m !== 'Iyar') return false;
        const wd = day.getDay();
        return (h.d === 5 && [0, 2, 3, 4].includes(wd)) || (h.d === 4 && wd === 4) || (h.d === 3 && wd === 4) || (h.d === 6 && wd === 2);
    }
    // Memorial days and Tisha B'Av, with the rules that move them off Shabbat (no dance night on these, and from the evening before).
    // Yom HaShoah: 27 Nisan (Fri→Thu, Sun→Mon). Yom HaZikaron: the day before Yom HaAtzmaut. Tisha B'Av: 9 Av (Shabbat→Sunday).
    const nextDay = d => { const x = new Date(d); x.setDate(x.getDate() + 1); return x; };
    function shoahDay(day, h) {
        if (!h || h.m !== 'Nisan') return false;
        const wd = day.getDay();
        return (h.d === 27 && wd !== 5 && wd !== 0) || (h.d === 26 && wd === 4) || (h.d === 28 && wd === 1);
    }
    const zikaronDay = day => { const t = nextDay(day); return atzmautShift(t, hebDate(t)); };
    function tishaBeavDay(day, h) { return !!h && h.m === 'Av' && ((h.d === 9 && day.getDay() !== 6) || (h.d === 10 && day.getDay() === 0)); }
    const MEMORIAL = [[shoahDay, 'יום הזיכרון לשואה ולגבורה'], [(d, h) => zikaronDay(d), 'יום הזיכרון לחללי מערכות ישראל'], [tishaBeavDay, 'תשעה באב']];
    const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
    const WD = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
    // "Add to calendar": iPhone → .ics (opens the Calendar app), others → Google Calendar
    let CAL_ADD = [];
    const IS_IOS_DEV = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    function addToCalendar(c) {
        const dd = s => s.replace(/-/g, '');
        let start, end, allDay = !c.time;
        if (allDay) { const e = new Date(c.to + 'T12:00:00'); e.setDate(e.getDate() + 1); start = dd(c.from); end = isoDay(e).replace(/-/g, ''); }
        else {
            const [hh, mm] = c.time.split(':').map(Number), b = new Date(c.date + 'T00:00:00'); b.setHours(hh, mm);
            const e = new Date(b.getTime() + (c.mins || 180) * 60000), t = x => isoDay(x).replace(/-/g, '') + 'T' + pad(x.getHours()) + pad(x.getMinutes()) + '00';
            start = t(b); end = t(e);
        }
        const title = c.title + ' · מחול ישראלי';
        if (IS_IOS_DEV) {
            location.href = 'https://club-contest-api.contest-api.workers.dev/api/ics?t=' + encodeURIComponent(title) + '&s=' + start + '&e=' + end + '&p=' + encodeURIComponent(c.place || '');
            return;
        }
        const u = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) + '&dates=' + start + '/' + end +
            (allDay ? '' : '&ctz=Asia/Jerusalem') + '&location=' + encodeURIComponent(c.place || '') + '&details=' + encodeURIComponent('https://club.gadibitton.co.il/');
        window.open(u, '_blank', 'noopener');
    }
    function renderCalendar() {
        CAL_ADD = [];
        const now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), 1);
        const months = [];
        for (let i = 0; i < 12; i++) months.push({ y: start.getFullYear(), m: (start.getMonth() + i) % 12, yy: start.getFullYear() + Math.floor((start.getMonth() + i) / 12), items: [] });
        const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
        const end = new Date(start.getFullYear(), start.getMonth() + 12, 1);
        const addHoliday = (mo, d, title, days, note) => {
            const last = new Date(d); last.setDate(last.getDate() + days - 1);
            mo.items.push({ k: 'hol', day: new Date(d), last: days > 1 ? last : null, title, note });
        };
        // a holiday that began last month and is still on (Hanukkah) opens the first month
        for (let back = 7; back > 0; back--) {
            const d = new Date(start); d.setDate(d.getDate() - back);
            const h = hebDate(d);
            HOLIDAYS.forEach(([hm, hd, name, days, note]) => { if (h && h.m === hm && h.d === hd && days > back) addHoliday(months[0], d, name, days, note); });
        }
        for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) {
            const mo = months.find(x => x.yy === d.getFullYear() && x.m === d.getMonth());
            const h = hebDate(d);
            HOLIDAYS.forEach(([hm, hd, name, days, note]) => {
                if (h && h.m === hm && h.d === hd) addHoliday(mo, d, name, days || 1, note);
            });
            if (atzmautShift(d, h)) mo.items.push({ k: 'hol', day: new Date(d), title: 'יום העצמאות' });
            const t = nextDay(d), th = hebDate(t);
            MEMORIAL.forEach(([is, name]) => {
                if (is(d, h)) mo.items.push({ k: 'hol', day: new Date(d), title: name });
                else if (is(t, th)) mo.items.push({ k: 'hol', day: new Date(d), title: 'ערב ' + name });
            });
            if (atzmautShift(t, th)) mo.items.push({ k: 'hol', day: new Date(d), title: 'ערב יום העצמאות' });
            CAL_EVENTS.forEach(ev => { if (ev.from === ymd(d)) mo.items.push({ k: 'event', day: new Date(d), until: new Date(ev.to + 'T00:00:00'), title: ev.title, note: ev.note + ' · ' + Number(ev.from.slice(8)) + '-' + Number(ev.to.slice(8)) + '.' + Number(ev.to.slice(5, 7)) + '.' + ev.to.slice(0, 4), screen: ev.screen,
                cal: { title: ev.title, from: ev.from, to: ev.to, place: ev.note } }); });
            SPECIALS.forEach(x => {
                if (x.date !== ymd(d)) return;
                const s = SESSIONS.find(z => z.dow === d.getDay());   // our dance night that day → its time and hall
                mo.items.push({ k: 'event', day: new Date(d), title: x.ico + ' ' + x.title, note: x.url ? (s ? s.short + ' · ' + s.time : '') : x.place + (s ? ' · ' + s.time : ''), url: x.url, pic: x.url ? '' : x.pic,
                    cal: s ? { title: x.title, date: x.date, time: s.time, mins: s.durationMin, place: s.place } : { title: x.title, from: x.date, to: x.date, place: x.place } });
            });
        }
        // only from today on: a day that has passed comes off; something of several days stays until its last day
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        months.forEach(mo => { mo.items = mo.items.filter(it => (it.until || it.last || it.day) >= today); });
        const dayText = d => WD[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1);
        const sNames = SESSIONS.map(s => s.day + ' ' + s.short).join(' · ');
        $('cal-list').innerHTML = '<div class="cal-box" style="margin-top:12px"><div class="cal-ev"><span class="cd"><i class="k-dance"></i>כל שבוע</span><span><b>הרקדות קבועות</b><small>' + esc(sNames) + '</small></span></div></div>' + months.map(mo => {
            mo.items.sort((a, b) => a.day - b.day);
            if (!mo.items.length) return '';
            return '<section class="cal-month"><h2>' + MONTHS[mo.m] + ' ' + mo.yy + '</h2><div class="cal-box">' +
                mo.items.map(it => { if (it.cal) CAL_ADD.push(it.cal); return '<div class="cal-ev' + (it.k === 'event' ? ' cal-gold' : '') + ((it.screen || it.url || it.pic) ? ' cal-link' : '') + '"' + (it.screen ? ' data-cal-screen="' + it.screen + '"' : '') + (it.url ? ' data-cal-url="' + esc(it.url) + '"' : '') + (it.pic ? ' data-cal-pic="' + it.pic + '"' : '') + '>' +
                    '<span class="cd"><i class="k-' + it.k + '"></i>' + dayText(it.day) + (it.last ? ' –<span class="cd2">' + dayText(it.last) + '</span>' : '') + '</span>' +
                    '<span class="cal-txt"><b>' + esc(it.title) + ((it.screen || it.url || it.pic) ? ' <span class="cal-more">←</span>' : '') + '</b>' + (it.note ? '<small>' + esc(it.note) + '</small>' : '') + '</span>' +
                    (it.cal ? '<button type="button" class="cal-add" data-cal-add="' + (CAL_ADD.length - 1) + '" aria-label="הוספה ליומן: ' + esc(it.title) + '">📅 ליומן</button>' : '') + '</div>'; }).join('') +
                '</div></section>';
        }).join('');
    }
    $('cal-list').addEventListener('click', e => {
        const a = e.target.closest('[data-cal-add]');
        if (a) { addToCalendar(CAL_ADD[Number(a.dataset.calAdd)]); return; }
        const r = e.target.closest('[data-cal-screen]');
        if (r) { show(r.dataset.calScreen); return; }
        const p = e.target.closest('[data-cal-pic]');
        if (p) { openPic(p.dataset.calPic, p.querySelector('b').textContent.replace('←', '').trim()); return; }
        const u = e.target.closest('[data-cal-url]');
        if (u) location.href = u.dataset.calUrl;
    });
    ON_SHOW.calendar = renderCalendar;

    // ---------- live details from the dance site's editor (sitePages, public read over REST) ----------
    const SITE_PAGES = 'https://firestore.googleapis.com/v1/projects/club-app-8f954/databases/(default)/documents/sitePages/';
    async function sitePage(id) {
        const r = await fetch(SITE_PAGES + id, { cache: 'no-store' });
        if (!r.ok) return null;
        const j = await r.json();
        return JSON.parse((j.fields && j.fields.data && j.fields.data.stringValue) || 'null');
    }
    const str = v => (typeof v === 'string' ? v.trim() : '');
    // What the last visit showed, kept on this phone only: the next opening starts with it, so the page does not jump while the server answers.
    // It goes through the same checks and drawing as a fresh answer.
    const LAST = { home: 'club_last_home', dances: 'club_last_dances', me: 'club_last_me' };
    function last(k) { try { return JSON.parse(localStorage.getItem(LAST[k])); } catch (e) { return null; } }
    function keepLast(k, v) { try { if (v) localStorage.setItem(LAST[k], JSON.stringify(v)); else localStorage.removeItem(LAST[k]); } catch (e) { try { localStorage.removeItem(LAST[k]); } catch (e2) { /* private mode */ } } }
    const live = [];   // the server's answers this opening waits for, if the phone remembers nothing
    // Copy the non-empty site values onto the built-in group of the same weekday
    function mergeGroups(list, groups, isBeginners) {
        (groups || []).forEach(g => {
            const t = list.find(x => x.dow === DAY_DOW[str(g.day)]);
            if (!t) return;
            if (/^\d{1,2}:\d{2}$/.test(str(g.time))) t.time = str(g.time);
            if (Number(g.durationMin) > 0) t.durationMin = Number(g.durationMin);
            if (str(g.place)) t.short = str(g.place);
            if (str(g.where)) t.place = str(g.where);
            if (str(g.parking)) t.parking = str(g.parking);
            if (str(g.price)) t.price = str(g.price);
            if (/^https:\/\//.test(str(g.waze))) t.waze = str(g.waze);
            if (/^https:\/\//.test(str(g.whatsapp))) { if (isBeginners) t.wa = str(g.whatsapp); else t.whatsapp = str(g.whatsapp); }
            if (!isBeginners) {
                if (/^https:\/\//.test(str(g.partnerLink))) t.partner = str(g.partnerLink);
                if ('team' in g) t.team = str(g.team);
                if (Array.isArray(g.halls)) t.halls = g.halls;
            } else {
                const v = /^https:\/\//.test(str(g.ytAll)) ? [['מעגלים ושורות', str(g.ytAll)]]
                    : [['מעגלים', str(g.ytCircles)], ['זוגות', str(g.ytCouples)]].filter(x => /^https:\/\//.test(x[1]));
                if (v.length) t.videos = v;
            }
        });
    }
    // App content edited in the back office (office.html → appConfig/home): contest banner + events.
    const KIND_LOOK = { dance: ['hanuka', '🕎'], artists: ['artists', '🎤'], contest: ['contest', '🏆'], event: ['guests', '⭐'] };
    // The contest banner title stays on one line: the letters get smaller until it fits (also in English)
    (function fitBannerTitle() {
        const b = document.querySelector('#btn-contest .cb-text b');
        if (!b) return;
        const fit = () => {
            b.style.fontSize = '';
            for (let px = parseFloat(getComputedStyle(b).fontSize); b.scrollWidth > b.clientWidth && px > 12; px -= 0.5) b.style.fontSize = px + 'px';
        };
        new MutationObserver(fit).observe(b, { childList: true, characterData: true, subtree: true });
        addEventListener('resize', fit);
        fit();
    })();
    // The voting is closed (contestConfig/vote, set in the back office) → the parade evening takes the red strip's place by itself,
    // until the day after. The date and the big picture come from the contest line in the back office's upcoming events.
    // The last answer stays on the phone, so the old strip does not flash on every opening.
    const PARADE_AT = 'מרכז הספורט, אוניברסיטת ת״א';
    let voteClosed = false, bannerOn = true;
    try { voteClosed = localStorage.getItem('club_vote_closed') === '1'; } catch (e) { /* private mode */ }
    function showParade() {
        const strip = $('btn-contest'), box = $('parade'), today = isoDay(new Date());
        const ours = voteClosed && /^vote\.html/.test(strip.getAttribute('href'));   // another strip written in the back office stays
        // The contest line = its kind, or its link to the voting: the kind may be changed in the back office (for the badge on the day), and the banner stays
        SPECIALS.forEach(s => { if (s.kind === 'contest' || /^vote\.html/.test(s.url || '')) s.contest = true; });
        if (voteClosed) SPECIALS.forEach(s => { if (s.contest && /^vote\.html/.test(s.url || '')) { s.url = undefined; s.place = PARADE_AT; } });
        renderStrip();
        const x = SPECIALS.filter(s => s.contest && s.date >= today).sort((a, b) => a.date < b.date ? -1 : 1)[0];
        strip.hidden = !bannerOn || ours;
        box.hidden = !(bannerOn && ours && x);
        if (box.hidden) return;
        const T = (he, en) => (window.I18N && window.I18N.en ? en : he);
        const d = new Date(x.date + 'T12:00:00'), left = Math.round((d - new Date(today + 'T12:00:00')) / 864e5);
        const day = T('יום ' + ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][d.getDay()], d.toLocaleDateString('en', { weekday: 'long' }));
        const s = SESSIONS.find(y => y.dow === 4);
        box.innerHTML = '<button type="button" class="pr-main"><img src="contest-logo-2026.webp" alt=""><span class="pr-text"><b>' + T('מצעד ריקודי העם הארצי', 'The Annual Dance Contest Night') + '</b>' +
            '<span class="pr-date">' + day + ' · ' + d.getDate() + '.' + (d.getMonth() + 1) + ' · 20:00</span>' +
            '<span class="pr-place">' + T(PARADE_AT, 'Sports Center, Tel Aviv University') + '</span>' +
            '<span class="pr-left">' + (left === 0 ? T('הערב!', 'Tonight!') : left === 1 ? T('מחר!', 'Tomorrow!') : left === 2 ? T('עוד יומיים', 'In 2 days') : T('עוד ' + left + ' ימים', 'In ' + left + ' days')) + '</span></span></button>' +
            '<div class="pr-btns"><button type="button" class="pr-cal">' + ICO.cal + T('ליומן', 'Add to calendar') + '</button>' +
            '<a href="' + esc(s.waze) + '" target="_blank" rel="noopener">' + ICO.nav + 'Waze</a></div>';
        box.querySelector('.pr-main').onclick = () => { if (x.pic) openPic(x.pic, x.title, x.image); else show('calendar'); };
        box.querySelector('.pr-cal').onclick = () => addToCalendar({ date: x.date, time: '20:00', mins: 315, title: T('מצעד ריקודי העם הארצי', 'The Annual Dance Contest Night'), place: PARADE_AT });
    }
    showParade();
    live.push((async () => {
        try {
            const r = await fetch('https://firestore.googleapis.com/v1/projects/club-app-8f954/databases/(default)/documents/contestConfig/vote?mask.fieldPaths=open', { cache: 'no-store' });
            if (!r.ok) return;
            const o = ((await r.json()).fields || {}).open, was = voteClosed;
            voteClosed = !!o && o.booleanValue === false;
            try { if (voteClosed) localStorage.setItem('club_vote_closed', '1'); else localStorage.removeItem('club_vote_closed'); } catch (e) { /* private mode */ }
            if (voteClosed !== was) showParade();
        } catch (e) { /* keep the last answer */ }
    })());
    function applyAppConfig(c) {
        if (!c) return;
        const bn = c.banner;
        if (bn && typeof bn === 'object') {
            const el = $('btn-contest');
            bannerOn = bn.show !== false;
            // English view: the English lines from the back office; empty = the Hebrew line (translated if known)
            const en = !!(window.I18N && window.I18N.en);
            const title = (en && str(bn.titleEn)) || str(bn.title), sub = (en && str(bn.subEn)) || str(bn.sub);
            if (title) el.querySelector('.cb-text b').textContent = title;
            el.querySelector('.cb-text small').textContent = sub;
            if (/^(https:\/\/|[a-z0-9-]+\.html)/i.test(str(bn.url))) el.setAttribute('href', str(bn.url));
        }
        if (Array.isArray(c.specials)) {
            const list = c.specials.filter(x => x && /^\d{4}-\d{2}-\d{2}$/.test(str(x.date)) && str(x.title)).map(x => {
                const look = KIND_LOOK[x.kind] || KIND_LOOK.event;
                const wd = new Date(str(x.date) + 'T12:00:00').getDay();
                const onDanceNight = (x.kind === 'dance' || x.kind === 'artists') && SESSIONS.some(s => s.dow === wd);
                const url = /^(https:\/\/|[a-z0-9-]+\.html)/i.test(str(x.url)) ? str(x.url) : '';
                const image = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+\/]+=*$/.test(str(x.image)) ? str(x.image) : undefined;
                return { date: str(x.date), title: str(x.title), place: str(x.place), kind: look[0], ico: look[1], dow: onDanceNight ? wd : undefined, url: url || undefined, image, pic: /^[a-z0-9]{4,40}$/.test(str(x.pic)) ? str(x.pic) : undefined };
            });
            SPECIALS.splice(0, SPECIALS.length, ...list);
            renderDays();
        }
        showParade();
    }
    const lastHome = last('home'), lastDances = last('dances');
    try { applyAppConfig(lastHome); } catch (e) { keepLast('home', null); }
    live.push((async () => {
        try {
            const r = await fetch('https://firestore.googleapis.com/v1/projects/club-app-8f954/databases/(default)/documents/appConfig/home', { cache: 'no-store' });
            if (r.ok) {
                const j = await r.json();
                const v = f => f == null ? undefined : 'stringValue' in f ? f.stringValue : 'booleanValue' in f ? f.booleanValue
                    : 'mapValue' in f ? Object.fromEntries(Object.entries(f.mapValue.fields || {}).map(([k, x]) => [k, v(x)]))
                    : 'arrayValue' in f ? (f.arrayValue.values || []).map(v) : undefined;
                const c = Object.fromEntries(Object.entries(j.fields || {}).map(([k, x]) => [k, v(x)]));
                if (JSON.stringify(c) !== JSON.stringify(lastHome)) { applyAppConfig(c); keepLast('home', c); }
            }
        } catch (e) { /* keep the built-in content */ }
    })());
    function applyDances(h) {
        mergeGroups(SESSIONS, h.groups, false);
        const items = h.perks && Array.isArray(h.perks.items) ? h.perks.items.filter(p => str(p.text)) : [];
        if (items.length) PERKS = items.map(p => ({ icon: str(p.icon), text: str(p.text) }));
        renderDays();
    }
    try { if (lastDances) applyDances(lastDances); } catch (e) { keepLast('dances', null); }
    live.push((async () => {
        try {
            const [h, b] = await Promise.all([sitePage('harkadot').catch(() => null), sitePage('beginners').catch(() => null)]);
            const d = h && { groups: h.groups, perks: h.perks };
            if (d && JSON.stringify(d) !== JSON.stringify(lastDances)) { applyDances(d); keepLast('dances', d); }
            if (b) { mergeGroups(BEGINNERS, b.groups, true); renderBeginners(); }
        } catch (e) { /* keep the built-in copy */ }
    })());

    // ---------- home: greeting + punch-card widget for an identified member ----------
    function greeting() {
        const h = new Date().getHours();
        return h < 5 ? 'לילה טוב,' : h < 12 ? 'בוקר טוב,' : h < 17 ? 'צהריים טובים,' : 'ערב טוב,';
    }
    // The member's part of the page: name, photo, punch card. m = {id, name, photo, bal, vip, marathon}
    function showMember(m) {
        const first = String(m.name || '').trim().split(/\s+/)[0];
        if (first) { $('greet-small').textContent = greeting(); $('greet-name').textContent = first; }
        // member photo (only a real image data URL, like user.html checks)
        const photo = typeof m.photo === 'string' && /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(m.photo);
        if (photo && $('greet-photo').getAttribute('src') !== m.photo) $('greet-photo').src = m.photo;
        $('greet-photo').hidden = !photo;
        if (!CARDS_LIVE) { $('btn-card').hidden = true; return; }   // no punch cards yet: only the greeting with their name
        const bal = Number(m.bal) || 0, vip = Number(m.vip) || 0;
        // 'Entry' only for someone who can get in with it (same rule as the card page, user.html)
        const canEnter = bal > 0 || vip > 0 || Number(m.marathon) > 0;
        $('btn-card').hidden = !canEnter;   // no punch card: only the greeting with their name
        document.querySelector('.h-bar-enter').hidden = !canEnter;   // and no 'entry' in the bar that shows on scrolling
        $('cw-label').textContent = 'הכרטיסייה שלי';
        $('cw-dots').innerHTML = '';
        if (vip > 0) { $('cw-main').textContent = '⭐ כניסה חופשית'; return; }
        $('cw-main').textContent = bal <= 0 ? 'אין כרטיסייה' : bal === 1 ? 'נשארה כניסה אחת' : 'נשארו ' + bal + ' כניסות';
        const n = Math.max(10, Math.min(bal, 20));
        $('cw-dots').innerHTML = bal > 0 ? Array.from({ length: n }, (_, i) => '<i class="' + (i < bal ? 'on' : '') + '"></i>').join('') : '';
    }
    async function loadMember() {
        const id = getStored();
        if (!id) return;
        if (!CARDS_LIVE) $('btn-card').hidden = true;   // not even while loading
        if (!lastMe) { $('cw-label').textContent = 'הכרטיסייה שלי'; $('cw-main').textContent = 'טוען...'; }
        $('club-chip').style.display = 'none';   // members already have "פרופיל" at the bottom
        try {
            const db = await getDb();
            const doc = await db.collection('members').doc(id).get();
            if (!doc.exists) { noSuchMember = true; showRadio(); keepLast('me', null); $('btn-card').hidden = false; document.querySelector('.h-bar-enter').hidden = !CARDS_LIVE; $('cw-label').textContent = 'כבר במועדון?'; $('cw-main').textContent = 'התחברות למועדון'; $('club-chip').style.display = ''; return; }
            const m = doc.data();
            let bal = Number(m.balance) || 0;
            if (m.sharedPair) {   // a shared punch card: our server gives the shared balance (never the other card's id)
                try {
                    const r = await fetch('https://club-contest-api.contest-api.workers.dev/api/club/shared', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memberId: id }) });
                    const j = r.ok ? await r.json() : null;
                    if (j && j.shared) bal = Number(j.balance) || 0;
                } catch (e) {}
            }
            const me = { id, name: str(m.name), photo: str(m.photo), bal, vip: Number(m.vipSlots) || 0, marathon: Number(m.marathonSlots) || 0 };
            showMember(me); keepLast('me', me);
        } catch (e) {
            if (!lastMe) $('cw-main').textContent = 'הכרטיסייה שלי';
        }
    }
    // Remembered only for the member this phone belongs to now; someone else, or nobody: forgotten
    let lastMe = last('me');
    if (!lastMe || !getStored() || lastMe.id !== getStored()) { lastMe = null; keepLast('me', null); }
    if (lastMe) { $('club-chip').style.display = 'none'; showMember(lastMe); }
    live.push(new Promise(r => setTimeout(() => loadMember().then(r, r), 0))); // after getDb's state below is initialised
    // Everything is drawn once: at once if the phone remembers the page, otherwise when the server has answered (2.5 seconds at most)
    const drawn = () => $('screen-menu').classList.remove('wait');
    if (lastHome && lastDances && (lastMe || !getStored())) drawn();
    else { Promise.allSettled(live).then(drawn); setTimeout(drawn, 2500); }

    // ---------- notifications (the bell) ----------
    // The subscription itself lives in push-client.js (shared with the profile page).
    const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    const inNativeApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    const pushSupported = ClubPush.supported;
    function notifStatus(msg, isErr) { $('notif-status').textContent = msg || ''; $('notif-status').classList.toggle('err', !!isErr); }
    async function refreshNotif() {
        const on = await ClubPush.isOn(getDb, getStored());
        $('btn-bell').classList.toggle('on', on);
        $('notif-on').hidden = on;
        $('notif-off').hidden = !on;
        $('notif-text').textContent = on
            ? 'ההתראות פעילות ✓ נעדכן אותך על הרקדות מיוחדות, שינויים ומבצעים.'
            : 'הודעות על הרקדות מיוחדות, שינויים ומבצעים — ישר לטלפון.';
        return on;
    }
    async function openNotif() {
        notifStatus('');
        $('notif').classList.add('open');
        if (!pushSupported) {
            $('notif-on').hidden = true; $('notif-off').hidden = true;
            if (isIos && !isStandalone && !inNativeApp) $('notif-text').textContent = 'באייפון, התראות עובדות רק כשהאתר מותקן במסך הבית: יש ללחוץ על כפתור השיתוף ⬆️, לבחור "הוספה למסך הבית", לפתוח משם וללחוץ שוב על הפעמון.';
            else if (inNativeApp) $('notif-text').textContent = 'התראות באפליקציה יגיעו בעדכון הקרוב. בינתיים אפשר להצטרף לקבוצת ההודעות בוואטסאפ.';
            else $('notif-text').textContent = 'הדפדפן הזה לא תומך בהתראות. אפשר להצטרף לקבוצת ההודעות בוואטסאפ.';
            return;
        }
        await refreshNotif();
    }
    $('notif-on').addEventListener('click', async () => {
        notifStatus('רגע...');
        try {
            if (!(await ClubPush.enable(getDb, getStored()))) { notifStatus(inNativeApp ? 'ההתראות לא אושרו. אפשר לאשר אותן בהגדרות הטלפון.' : 'ההתראות לא אושרו. אפשר לאשר אותן בהגדרות האתר בדפדפן.', true); return; }
            await refreshNotif();
            notifStatus('מעולה! ההתראות הופעלו 🎉');
        } catch (e) {
            notifStatus('לא הצלחנו להפעיל התראות. נא לנסות שוב מאוחר יותר.', true);
        }
    });
    $('notif-off').addEventListener('click', async () => {
        try {
            await ClubPush.disable(getDb);
            await refreshNotif();
            notifStatus('ההתראות הושתקו.');
        } catch (e) { notifStatus('שגיאה — נא לנסות שוב.', true); }
    });
    $('notif-close').addEventListener('click', () => $('notif').classList.remove('open'));
    $('notif').addEventListener('click', e => { if (e.target === $('notif')) $('notif').classList.remove('open'); });
    if (pushSupported) setTimeout(refreshNotif, 0);

    // ---------- identify (phone + SMS code / NFC card) ----------
    let nfcAbort = null;

    function status(msg, isErr) {
        const el = $('identify-status');
        el.textContent = msg || '';
        el.classList.toggle('err', !!isErr);
    }
    let idForEntry = false;   // opened from "כניסה להרקדה": continue to the entry QR
    function openIdentify(entry) { idForEntry = entry === true; idStep(false); $('identify').classList.add('open'); }
    function closeIdentify() { stopNfc(); $('identify').classList.remove('open'); }
    $('btn-close-identify').addEventListener('click', closeIdentify);

    // Phone → SMS code → the member's card (Worker club/login)
    let idPhone = '';   // set = waiting for the code
    function idStep(code) {
        if (!code) idPhone = '';
        status('');
        $('id-phone').hidden = code; $('id-code').hidden = !code; $('btn-nfc').hidden = code;
        $('id-code').value = '';
        $('id-btn').textContent = code ? 'כניסה' : 'שליחת קוד';
        $('id-text').textContent = code ? 'שלחנו לך קוד ב-SMS' : 'פעם אחת, והטלפון זוכר אותך. נשלח לך קוד ב-SMS.';
        if (code) $('id-code').focus();
    }
    async function idCall(path, data) {
        let r;
        try { r = await fetch('https://club-contest-api.contest-api.workers.dev/api/club/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); }
        catch (e) { throw new Error('שגיאת חיבור — נא לנסות שוב.'); }
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(new Error(j.error || 'שגיאה — נא לנסות שוב.'), { status: r.status, known: !!j.error });
        return j;
    }
    $('id-form').addEventListener('submit', async e => {
        e.preventDefault();
        if ($('id-btn').disabled) return;
        stopNfc(); status(''); $('id-btn').disabled = true;
        const keyboardReady = idPhone ? () => {} : keepKeyboard();
        try {
            if (!idPhone) {
                const phone = $('id-phone').value;
                if (/^\s*(\+|00)(?!972)/.test(phone)) {   // from abroad: no SMS, the registration page lets them in
                    try { sessionStorage.setItem('club_new_phone', phone); } catch (e) { /* private mode */ }
                    location.href = 'register.html?v=69';
                    return;
                }
                const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
                await idCall('login-otp', { phone, ios });
                idPhone = phone; idStep(true);
                // Android reads the code from the SMS by itself
                if ('OTPCredential' in window) navigator.credentials.get({ otp: { transport: ['sms'] }, signal: AbortSignal.timeout(120000) })
                    .then(c => { if (idPhone && c) { $('id-code').value = c.code; $('id-btn').click(); } }).catch(() => {});
            } else {
                const j = await idCall('login', { phone: idPhone, code: $('id-code').value });
                if (j.staff) { await getDb().catch(() => {}); await staffSignIn(j.staff); }
                await acceptId(j.id, true);
            }
        } catch (err) {
            // Not a member yet: the registration page opens with this as its title and the number filled in
            if (err.status === 404 && err.known && !idPhone) {
                try { sessionStorage.setItem('club_new_phone', $('id-phone').value); } catch (e) { /* private mode */ }
                location.href = 'register.html?v=69';
                return;
            }
            status(err.message + (err.status === 400 && !idPhone ? '. מספר מחו"ל? יש להקליד עם + וקידומת המדינה' : ''), true);
        }
        finally { $('id-btn').disabled = false; keyboardReady(); }
    });
    $('id-code').addEventListener('input', () => { if ($('id-code').value.replace(/\D/g, '').length === 6) $('id-btn').click(); });

    // The personal QR and the NFC card both hold the member's card link (…user.html?id=<id>).
    function idFromText(text) {
        const m = /[?&]id=([A-Za-z0-9]{6,80})(?:[&#]|$)/.exec(String(text || ''));
        return m ? m[1] : null;
    }
    const cardNo = text => (/[?&]c=([A-Za-z0-9_-]{1,80})(?:[&#]|$)/.exec(String(text || '')) || [])[1] || '';

    // Only trust an id once the member document really exists. Only the SMS code sets who this phone belongs to;
    // a card or a link just opens the card page (which remembers the member only on a phone that belongs to nobody).
    async function acceptId(id, bySms, c) {
        try {
            const db = await getDb();
            const doc = await db.collection('members').doc(id).get();
            if (!doc.exists) { status('הכרטיס לא זוהה. יש לוודא שזה הכרטיס האישי שלך.', true); return false; }
        } catch (e) {
            status('שגיאת חיבור — נא לנסות שוב.', true);
            return false;
        }
        if (bySms) setStored(id);
        closeIdentify();
        if (!bySms) goCard(id, c);
        else if (idForEntry && CARDS_LIVE) openEntry();
        else location.reload();   // back to the home page, now with the name and photo
        return true;
    }

    // iPhone XS+: tapping the card on the home screen / in the app makes iOS open the app with the
    // card's link. With the Capacitor "App" plugin (build 1.1) we get that link and open the card.
    (function () {
        const c = window.Capacitor;
        const app = c && c.Plugins && c.Plugins.App;
        if (!app || typeof app.addListener !== 'function') return;
        // The Android app catches every club link, so a link to one of these pages must open that page
        // and not the home page. Only this fixed list, and only on our own address.
        const PAGES = ['vote.html', 'contest.html', 'contest-rules.html', 'draw-demo.html', 'register.html', 'beginners.html', 'harkadot.html', 'join.html', 'privacy.html', 'accessibility.html'];
        function pageFromLink(text) {
            let u; try { u = new URL(String(text || '')); } catch (e) { return null; }
            if (u.protocol !== 'https:' || u.host !== 'club.gadibitton.co.il') return null;
            const name = u.pathname.slice(1).replace(/\.html$/, '') + '.html';
            return PAGES.includes(name) ? name + u.search + u.hash : null;
        }
        const handle = u => {
            const page = pageFromLink(u);
            if (page) { location.href = page; return; }
            const id = idFromText(u); if (id) acceptId(id, false, cardNo(u));
        };
        try { app.addListener('appUrlOpen', e => handle(e && e.url)); } catch (e) { /* ignore */ }
        // The launch link stays the same for the app's whole run, so handle it only once —
        // otherwise every return to this page jumps back to the card that opened the app
        // (even after that card was wiped or unlinked).
        try {
            if (app.getLaunchUrl) app.getLaunchUrl().then(r => {
                const u = r && r.url;
                if (!u) return;
                try { if (sessionStorage.getItem('club_launch_url_done') === u) return; sessionStorage.setItem('club_launch_url_done', u); } catch (e) { /* ignore */ }
                handle(u);
            }).catch(() => {});
        } catch (e) { /* ignore */ }
    })();

    // ---- Native NFC read inside the iOS app (Capacitor plugin @capgo/capacitor-nfc, present from build 1.1) ----
    function nativeNfcPlugin() {
        const c = window.Capacitor;
        return (c && typeof c.isNativePlatform === 'function' && c.isNativePlatform() && c.Plugins && c.Plugins.CapacitorNfc) || null;
    }
    // Text of an NDEF record (URI 'U' with its prefix byte, or text 'T'), from the plugin's byte arrays
    function recordText(r) {
        const bytes = Array.from((r && r.payload) || []);
        const dec = a => new TextDecoder('utf-8').decode(new Uint8Array(a));
        const t = Array.isArray(r && r.type) ? r.type[0] : (typeof (r && r.type) === 'string' ? r.type.charCodeAt(0) : null);
        if (t === 0x55) {
            const prefixes = ['', 'http://www.', 'https://www.', 'http://', 'https://'];
            return (prefixes[bytes[0]] || '') + dec(bytes.slice(1));
        }
        if (t === 0x54) return dec(bytes.slice(1 + (bytes[0] & 0x3f)));
        return dec(bytes);
    }
    let nativeNfcOn = false, nativeNfcListener = null;
    setTimeout(() => { const n = nativeNfcPlugin(); if (n && !nativeNfcOn) n.stopScanning().catch(() => {}); }, 2500);
    async function stopNativeNfc() {
        const n = nativeNfcPlugin();
        if (!nativeNfcOn || !n) return;
        nativeNfcOn = false;
        try { if (nativeNfcListener) await nativeNfcListener.remove(); } catch (e) { /* ignore */ }
        nativeNfcListener = null;
        try { await n.stopScanning(); } catch (e) { /* ignore */ }
    }
    async function readNativeNfc(n) {
        stopNfc();
        try {
            nativeNfcOn = true;
            await n.startScanning({
                iosSessionType: 'ndef',
                invalidateAfterFirstRead: true,
                alertMessage: 'יש להצמיד את הכרטיס לחלק העליון של גב הטלפון'
            });
            nativeNfcListener = await n.addListener('nfcEvent', async ev => {
                const recs = (ev && ev.tag && ev.tag.ndefMessage) || [];
                let id = null, c = '';
                for (const r of recs) { id = idFromText(recordText(r)); if (id) { c = cardNo(recordText(r)); break; } }
                // Android: stopping now would hand the card (still on the phone) to the system, which
                // opens its link in Chrome. Keep the reader on; the card page turns it off a moment later.
                const android = window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'android';
                if (id && android) {
                    nativeNfcOn = false;
                    try { if (nativeNfcListener) await nativeNfcListener.remove(); } catch (e) { /* ignore */ }
                    nativeNfcListener = null;
                } else {
                    await stopNativeNfc();
                }
                if (id) acceptId(id, false, c);
                else status('הכרטיס לא משויך לכרטיסייה. אפשר לפנות אלינו לשיוך.', true);
            });
            status('יש להצמיד את הכרטיס לחלק העליון של גב הטלפון...');
        } catch (e) {
            nativeNfcOn = false;
            status('לא ניתן להפעיל NFC כרגע. אפשר להתחבר עם מספר הטלפון.', true);
        }
    }

    function stopNfc() { if (nfcAbort) { nfcAbort.abort(); nfcAbort = null; } stopNativeNfc(); }
    $('btn-nfc').addEventListener('click', async () => {
        const nativeNfc = nativeNfcPlugin();
        if (nativeNfc) { await readNativeNfc(nativeNfc); return; }
        if (!('NDEFReader' in window)) {
            // iOS never exposes NFC to web pages. iPhone XS and later still read a card natively:
            // tap it to the top back of the phone (screen on, outside this screen) and the card page opens.
            if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
                status('באייפון מצמידים את הכרטיס לחלק העליון של גב הטלפון (בזמן שהמסך דלוק, מחוץ למסך הזה) והכרטיסייה נפתחת.', false);
            } else {
                status('NFC לא נתמך במכשיר זה. אפשר להתחבר עם מספר הטלפון.', true);
            }
            return;
        }
        stopNfc();
        try {
            nfcAbort = new AbortController();
            const ndef = new NDEFReader();
            await ndef.scan({ signal: nfcAbort.signal });
            status('יש להצמיד את הכרטיס לגב הטלפון...');
            ndef.onreading = ev => {
                let id = null, c = '';
                for (const r of ev.message.records) {
                    if (r.recordType === 'url' || r.recordType === 'text') {
                        const text = new TextDecoder(r.encoding || 'utf-8').decode(r.data);
                        id = idFromText(text);
                        if (id) { c = cardNo(text); break; }
                    }
                }
                if (id) acceptId(id, false, c);
                else status('הכרטיס לא משויך לכרטיסייה. אפשר לפנות אלינו לשיוך.', true);
            };
            ndef.onreadingerror = () => status('שגיאה בקריאת הכרטיס — נא לנסות שוב.', true);
        } catch (e) {
            status('לא ניתן להפעיל NFC. יש לוודא שהוא פעיל בהגדרות הטלפון ושנתת הרשאה.', true);
        }
    });

    // A saved member id that no longer exists (deleted member) must not trap the user.
    // user.html shows "not found"; forget the id so the next tap re-identifies.
    if (getStored() && !/^[A-Za-z0-9]{6,80}$/.test(getStored())) clearStored();

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
    }

    // A phone keeps the app alive in the background for days. When it comes back to the front,
    // check whether a newer version was published (home.js?v=N in index.html) and reload into it.
    const myVer = (/home\.js\?v=(\d+)/.exec((document.querySelector('script[src*="home.js"]') || {}).src || '') || [])[1];
    let lastCheck = Date.now();
    document.addEventListener('visibilitychange', async () => {
        if (document.visibilityState !== 'visible' || !myVer || Date.now() - lastCheck < 20000) return;
        lastCheck = Date.now();
        try {
            const html = await (await fetch('index.html', { cache: 'no-store' })).text();
            const v = (/home\.js\?v=(\d+)/.exec(html) || [])[1];
            if (v && v !== myVer && !(window.clubRadio && clubRadio.playing())) location.reload();   // not in the middle of the radio
        } catch (e) { /* offline — keep the current version */ }
    });
})();
