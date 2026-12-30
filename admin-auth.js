// Another site may not show this page inside its own (a trick to make people press buttons they don't see)
if (window.top !== window.self) { let same = false; try { same = window.top.location.origin === location.origin; } catch (e) { /* another site */ } if (!same) { document.documentElement.style.display = 'none'; try { window.top.location = location.href; } catch (e) { /* stays hidden */ } } }

// Admin sign-in gate, shared by index.html and guest.html.
// Uses its own named Firebase app ("admin") so the admin session is kept
// separate from the anonymous session that the public pages (user.html,
// register.html) use on the same browser — opening a member's page must
// not sign the admin out.
const _ADMIN_FIREBASE_CONFIG = {
    apiKey: "AIzaSyCOBQNSRju9Fgxy3_DZAWapzuyv0DoUUCo",
    projectId: "club-app-8f954",
    appId: "1:181296970595:web:6cd7578d10d563f3c73156"
};

function _adminApp() {
    try { return firebase.app('admin'); }
    catch (e) { return firebase.initializeApp(_ADMIN_FIREBASE_CONFIG, 'admin'); }
}

// Admins can sign in with an email OR an Israeli mobile number. A phone number is
// mapped to a fixed internal email (no SMS involved); the same mapping is used
// when creating the user in the Firebase console and in firestore.rules.
function adminLoginEmail(input) {
    const v = String(input || '').trim();
    if (v.includes('@')) return v.toLowerCase();
    let d = v.replace(/\D/g, '');
    if (d.startsWith('972')) d = '0' + d.slice(3);
    return d ? d + '@club-admin.local' : '';
}

// The only password logins still allowed (same UIDs as isAdmin() in firestore.rules): the owner's, for an
// emergency. Everyone else signs in with an SMS code.
const _PASSWORD_UIDS = ['EhAQXpFKXgaf9HDeKlyy5BbPgym1'];

// What an SMS staff member may open (firestore.rules enforces the data itself)
let staffOwner = false;  // may delete sales and entries for good (staffOwner() in firestore.rules)
let staffMailing = false;   // content staff who may also open the mailing lists (mailingStaff() in firestore.rules)
let staffTeam = false;   // may see the staff list (staffViewer() in firestore.rules)
const _TEAM_UIDS = ['EhAQXpFKXgaf9HDeKlyy5BbPgym1'];
let staffRole = 'admin', staffLanding = 'home';   // landing: the page office.html opens on
const _ROLE_PAGES = { desk: /\/desk\.html$/, deskscan: /\/desk\.html$/, deskguests: /\/desk\.html$/, door: /\/(office|admin)\.html$/,guests: /guest\.html$/, club: /\/(office|admin|guest|desk)\.html$/, content: /\/(office|contest-admin)\.html$/ };

// Who is signed in, for display: the phone (SMS users are s<phone>-xxxx@club-staff.local) or the email
function adminWho(user) {
    const e = String(user && user.email || '').toLowerCase();
    const m = /^s?(05\d{8})(?:-[a-z0-9]+)?@club-(?:staff|admin)\.local$/.exec(e);
    return m ? m[1] : e.replace('@club-admin.local', '');
}

// Staff login by SMS (contest-api Worker): the phone must be on the staff list (office.html → צוות)
const _STAFF_API = 'https://club-contest-api.contest-api.workers.dev/api/staff';
async function _staffCall(path, data) {
    let r;
    try { r = await fetch(_STAFF_API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); }
    catch (e) { throw new Error('אין חיבור לשרת — נסו שוב, או היכנסו עם סיסמה'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'שגיאה — נסו שוב');
    return j;
}

// Routing hint only (NOT a permission): once an admin has signed in on this device, the
// front-office "כניסה" button (home.js) sends straight to admin.html. Real protection is
// still the Firebase login + firestore.rules; if the session expired admin.html shows the login.
const _ADMIN_DEVICE_KEY = 'club_admin_device';
function _setAdminDevice(on) {
    try { on ? localStorage.setItem(_ADMIN_DEVICE_KEY, '1') : localStorage.removeItem(_ADMIN_DEVICE_KEY); } catch (e) { /* private mode */ }
}

function adminSignOut() {
    _setAdminDevice(false);
    _adminApp().auth().signOut().then(() => location.reload());
}

// Calls onReady(db) once, after an email/password (non-anonymous) admin is signed in.
function requireAdmin(onReady) {
    const app = _adminApp();
    const auth = app.auth();

    const overlay = document.createElement('div');
    // One login for the whole back office (office.html and the pages inside it): phone + password
    overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#f5f1ea;display:flex;align-items:center;justify-content:center;padding:20px;direction:rtl;font-family:Assistant,Heebo,Arial,sans-serif';
    const inp = 'width:100%;box-sizing:border-box;padding:13px 14px;margin-bottom:10px;border:1.5px solid #ebe4d8;border-radius:12px;background:#fbf9f5;font-size:16px;font-family:inherit;';
    const err = id => '<div id="' + id + '" role="alert" style="color:#c8202f;font-size:14px;font-weight:700;min-height:20px;margin-bottom:8px"></div>';
    const red = 'width:100%;padding:13px;border:none;border-radius:12px;background:#c8202f;color:#fff;font-size:17px;font-weight:700;font-family:inherit;cursor:pointer';
    const link = 'display:block;width:100%;text-align:center;margin-top:14px;color:#6b655c;background:none;border:none;font:inherit;font-weight:600;text-decoration:none;cursor:pointer';
    overlay.innerHTML =
        '<form id="admin-login-form" style="background:#fff;padding:28px 24px;border-radius:22px;box-shadow:0 10px 30px rgba(0,0,0,.08);width:100%;max-width:360px">' +
        '<img src="LOGO.jpg" alt="" style="display:block;width:64px;height:64px;border-radius:50%;margin:0 auto 10px;box-shadow:0 0 0 2px #c9a24a">' +
        '<h2 style="margin:0 0 6px;color:#141414;text-align:center;font-size:1.5rem">כניסה למשרד האחורי</h2>' +
        '<p id="admin-login-sub" style="margin:0 0 18px;color:#6b655c;font-size:15px;text-align:center"></p>' +
        '<input id="admin-email" type="text" inputmode="tel" autocomplete="username" placeholder="מספר טלפון" aria-label="מספר טלפון" style="' + inp + 'direction:ltr;text-align:right">' +
        '<input id="admin-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 ספרות" aria-label="הקוד מה-SMS" style="' + inp + 'direction:ltr;text-align:center">' +
        '<input id="admin-password" type="password" autocomplete="current-password" placeholder="סיסמה" aria-label="סיסמה" style="' + inp + 'direction:ltr;text-align:right">' +
        err('admin-login-error') +
        '<button id="admin-login-btn" type="submit" style="' + red + '"></button>' +
        '<button id="admin-login-alt" type="button" style="' + link + '"></button>' +
        '<a href="index.html" target="_top" style="' + link + '">→ חזרה לאפליקציה</a>' +
        '</form>';
    document.body.appendChild(overlay);

    const form = overlay.querySelector('#admin-login-form');
    form.style.visibility = 'hidden';   // until we know nobody is signed in
    const errEl = overlay.querySelector('#admin-login-error');
    const btn = overlay.querySelector('#admin-login-btn');
    const alt = overlay.querySelector('#admin-login-alt');
    const phoneEl = overlay.querySelector('#admin-email'), codeEl = overlay.querySelector('#admin-code'), passEl = overlay.querySelector('#admin-password');

    // Three steps on one form: phone → SMS code, or phone + password
    let mode = '';
    function setMode(m) {
        mode = m;
        errEl.textContent = '';
        phoneEl.style.display = m === 'code' ? 'none' : '';
        codeEl.style.display = m === 'code' ? '' : 'none';
        passEl.style.display = m === 'pass' ? '' : 'none';
        overlay.querySelector('#admin-login-sub').textContent = m === 'code' ? 'שלחנו קוד ב-SMS למספר ' + phoneEl.value
            : m === 'pass' ? 'מספר הטלפון והסיסמה שלך' : 'נשלח לך קוד ב-SMS, פעם אחת בכל מכשיר';
        btn.textContent = m === 'phone' ? 'שליחת קוד' : 'כניסה';
        alt.textContent = m === 'phone' ? 'כניסה עם סיסמה' : m === 'code' ? 'שליחת קוד חדש' : 'כניסה עם קוד ב-SMS';
        if (m === 'code') { codeEl.value = ''; codeEl.focus(); }
    }
    setMode('phone');
    alt.addEventListener('click', () => setMode(mode === 'phone' ? 'pass' : 'phone'));
    codeEl.addEventListener('input', () => { if (codeEl.value.replace(/\D/g, '').length === 6 && !btn.disabled) form.requestSubmit(); });

    form.addEventListener('submit', async e => {
        e.preventDefault();
        errEl.textContent = '';
        btn.disabled = true;
        const keyboardReady = mode === 'phone' ? keepKeyboard() : () => {};
        try {
            if (mode === 'phone') {
                const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
                await _staffCall('/send-otp', { phone: phoneEl.value, ios });
                setMode('code');
                // Android reads the code from the SMS by itself
                if ('OTPCredential' in window) navigator.credentials.get({ otp: { transport: ['sms'] }, signal: AbortSignal.timeout(120000) })
                    .then(c => { if (mode === 'code' && c) { codeEl.value = c.code; form.requestSubmit(); } }).catch(() => {});
            } else if (mode === 'code') {
                const c = await _staffCall('/verify', { phone: phoneEl.value, code: codeEl.value });
                await auth.signInWithEmailAndPassword(c.email, c.password);
            } else {
                await auth.signInWithEmailAndPassword(adminLoginEmail(phoneEl.value), passEl.value);
            }
        } catch (err) {
            const bad = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email', 'auth/missing-password', 'auth/invalid-login-credentials'];
            errEl.textContent = !err.code ? err.message
                : bad.includes(err.code) ? 'מספר הטלפון או הסיסמה שגויים'
                : err.code === 'auth/too-many-requests' ? 'יותר מדי ניסיונות, נסה שוב מאוחר יותר'
                : 'שגיאת התחברות — נסה שוב';
        } finally { btn.disabled = false; keyboardReady(); }
    });

    // A club member on this device: fill in their phone
    function prefill() {
        let id = null;
        try { id = localStorage.getItem('club_member_id'); } catch (e) { /* private mode */ }
        if (id && !phoneEl.value) _staffCall('/check', { memberId: id }).then(r => { if (r.staff && !phoneEl.value) phoneEl.value = r.phone; }).catch(() => {});
    }

    let started = false;
    auth.onAuthStateChanged(async user => {
        if (user && !user.isAnonymous) {
            staffTeam = staffOwner = _TEAM_UIDS.includes(user.uid);
            // SMS staff: their entry on the staff list decides what they may open
            if (/@club-staff\.local$/i.test(user.email || '')) {
                let st = null;
                // REST, not the SDK: a read here would start Firestore before app.js turns on its offline cache, and that throws
                try {
                    const r = await fetch('https://firestore.googleapis.com/v1/projects/' + _ADMIN_FIREBASE_CONFIG.projectId + '/databases/(default)/documents/staff/' + adminWho(user),
                        { headers: { Authorization: 'Bearer ' + await user.getIdToken() } });
                    const f = r.ok ? (await r.json()).fields || {} : {};
                    if (r.ok || r.status === 403 || r.status === 404) st = { name: (f.name || {}).stringValue, role: (f.role || {}).stringValue, landing: (f.landing || {}).stringValue, owner: !!(f.owner || {}).booleanValue, mailing: !!(f.mailing || {}).booleanValue,
                        team: !!((f.team || {}).booleanValue || (f.owner || {}).booleanValue),
                        activeUntil: Date.parse((f.activeUntil || {}).timestampValue || '') || 0 };
                } catch (e) { /* offline: the rules still protect the data */ }
                if (auth.currentUser !== user) return;
                if (st && !st.name) { _setAdminDevice(false); await auth.signOut(); errEl.textContent = 'המספר הזה כבר לא ברשימת הצוות'; return; }
                staffRole = (st && st.role) || 'admin';
                staffTeam = !!(st && st.team) && staffRole === 'admin';
                staffOwner = !!(st && st.owner) && staffRole === 'admin';
                staffMailing = !!(st && st.mailing) && staffRole === 'content';
                staffLanding = (st && st.landing) || 'home';
                // A scanner or temporary staff works only while switched on in the staff list (the rules check the same time)
                if (['door', 'desk', 'deskscan', 'deskguests'].includes(staffRole)) {
                    const left = (st && st.activeUntil || 0) - Date.now();
                    // Switched off: they stay signed in (no new SMS next time) but see only this screen;
                    // the rules lock the data anyway. It checks again every minute.
                    if (left <= 0) {
                        overlay.hidden = true; overlay.style.display = 'none';
                        const lock = document.createElement('div');
                        lock.setAttribute('role', 'alert');
                        lock.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font-family:inherit;direction:rtl';
                        lock.innerHTML = '<div style="font-size:3rem">⏸</div><b style="font-size:1.3rem">הגישה כבויה כרגע</b><p style="margin:0;color:#636e72">כשהאחראי יסמן ✓ ברשימת הצוות, המסך ייפתח לבד.</p>' +
                            '<button type="button" style="padding:12px 26px;font-size:1.05rem;border-radius:12px;border:0;background:#6c5ce7;color:#fff">בדיקה שוב</button><a href="index.html" style="color:#636e72">חזרה לאפליקציה</a>';
                        lock.querySelector('button').addEventListener('click', () => location.reload());
                        document.body.appendChild(lock);
                        setTimeout(() => location.reload(), 60000);
                        return;
                    }
                    setTimeout(() => location.reload(), Math.min(left + 1000, 2e9));   // time is up: back to the screen above
                }
                const pages = _ROLE_PAGES[staffRole];
                if (pages && !pages.test(location.pathname) && !(staffMailing && /\/mailing\.html$/.test(location.pathname))) { location.replace(staffRole === 'guests' ? 'guest.html' : staffRole.startsWith('desk') ? 'desk.html' : 'office.html'); return; }
                document.documentElement.classList.toggle('guests-only', staffRole === 'guests');
                document.documentElement.classList.toggle('club-staff', staffRole === 'club' || staffRole === 'admin');   // shows the way to the quick entry screen
                document.documentElement.classList.toggle('door-only', staffRole === 'door');
            }
            else if (!_PASSWORD_UIDS.includes(user.uid)) {   // an old password login, possibly still open on this device
                _setAdminDevice(false); await auth.signOut();
                errEl.textContent = 'הכניסה עם סיסמה בוטלה. היכנסו עם קוד SMS.'; return;
            }
            _setAdminDevice(true);
            overlay.hidden = true;
            overlay.style.display = 'none';
            if (!started) { started = true; onReady(app.firestore()); }
        } else {
            overlay.hidden = false;
            overlay.style.display = 'flex';
            form.style.visibility = 'visible';
            prefill();
        }
    });
}
