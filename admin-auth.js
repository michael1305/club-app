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

// Admins whose login should land on a specific page instead of the main back office.
// (Only applied when they sign in on admin.html; guest.html itself is unaffected.)
const _ADMIN_LANDING = {
    '0528588408@club-admin.local': 'guest.html'   // guest entry
};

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
    overlay.innerHTML =
        '<form id="admin-login-form" style="background:#fff;padding:28px 24px;border-radius:22px;box-shadow:0 10px 30px rgba(0,0,0,.08);width:100%;max-width:360px">' +
        '<img src="LOGO.jpg" alt="" style="display:block;width:64px;height:64px;border-radius:50%;margin:0 auto 10px;box-shadow:0 0 0 2px #c9a24a">' +
        '<h2 style="margin:0 0 6px;color:#141414;text-align:center;font-size:1.5rem">כניסה למשרד האחורי</h2>' +
        '<p style="margin:0 0 18px;color:#6b655c;font-size:15px;text-align:center">מספר הטלפון והסיסמה שקיבלת מגדי</p>' +
        '<input id="admin-email" type="text" inputmode="tel" autocomplete="username" placeholder="מספר טלפון" aria-label="מספר טלפון" required style="' + inp + 'direction:ltr;text-align:right">' +
        '<input id="admin-password" type="password" autocomplete="current-password" placeholder="סיסמה" aria-label="סיסמה" required style="' + inp + 'direction:ltr;text-align:right">' +
        '<div id="admin-login-error" role="alert" style="color:#c8202f;font-size:14px;font-weight:700;min-height:20px;margin-bottom:8px"></div>' +
        '<button id="admin-login-btn" type="submit" style="width:100%;padding:13px;border:none;border-radius:12px;background:#c8202f;color:#fff;font-size:17px;font-weight:700;font-family:inherit;cursor:pointer">כניסה</button>' +
        '<a href="index.html" target="_top" style="display:block;text-align:center;margin-top:14px;color:#6b655c;text-decoration:none;font-weight:600">→ חזרה לאפליקציה</a>' +
        '</form>';
    document.body.appendChild(overlay);
    overlay.hidden = true;

    const form = overlay.querySelector('#admin-login-form');
    const errEl = overlay.querySelector('#admin-login-error');
    const btn = overlay.querySelector('#admin-login-btn');

    form.addEventListener('submit', e => {
        e.preventDefault();
        errEl.textContent = '';
        btn.disabled = true;
        auth.signInWithEmailAndPassword(
            adminLoginEmail(overlay.querySelector('#admin-email').value),
            overlay.querySelector('#admin-password').value
        ).catch(err => {
            const bad = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'];
            errEl.textContent = bad.includes(err.code) ? 'אימייל או סיסמה שגויים'
                : err.code === 'auth/too-many-requests' ? 'יותר מדי ניסיונות, נסה שוב מאוחר יותר'
                : 'שגיאת התחברות — נסה שוב';
        }).finally(() => { btn.disabled = false; });
    });

    let started = false;
    auth.onAuthStateChanged(user => {
        if (user && !user.isAnonymous) {
            _setAdminDevice(true);
            const landing = _ADMIN_LANDING[(user.email || '').toLowerCase()];
            const skipLanding = /[?&]full=1(&|$)/.test(location.search);
            if (landing && !skipLanding && /admin\.html$/.test(location.pathname)) { location.replace(landing); return; }
            overlay.hidden = true;
            overlay.style.display = 'none';
            if (!started) { started = true; onReady(app.firestore()); }
        } else {
            overlay.hidden = false;
            overlay.style.display = 'flex';
        }
    });
}
