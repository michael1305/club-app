// ===== FIREBASE CONFIG & DATA LAYER =====
const _firebaseConfig = {
    apiKey: "AIzaSyCOBQNSRju9Fgxy3_DZAWapzuyv0DoUUCo",
    projectId: "club-app-8f954",
    appId: "1:181296970595:web:6cd7578d10d563f3c73156"
};

let _db = null;
let _members = [];
let _payments = [];
let _checkins = [];
let _guests = [];
let _guestCheckins = [];
let _memberLog = [];
let _cloudSettings = {};

// Shared settings (eventName, singlePrice, couplePrice, activeDays) live in Firestore.
// terminalName stays in localStorage — it's per-device.
const CLOUD_SETTING_KEYS = ['eventName', 'singlePrice', 'couplePrice', 'activeDays'];
const DB = {
    getSetting(key, fallback = '') {
        if (CLOUD_SETTING_KEYS.includes(key)) return _cloudSettings[key] || fallback;
        return localStorage.getItem('club_setting_' + key) || fallback;
    },
    setSetting(key, val) {
        if (CLOUD_SETTING_KEYS.includes(key)) {
            _cloudSettings[key] = val;
            if (_db) _db.collection('settings').doc('main').set(_cloudSettings, { merge: true });
        } else {
            localStorage.setItem('club_setting_' + key, val);
        }
    }
};

function _initFirebase() {
    if (typeof firebase === 'undefined') return;
    // Admin must sign in with email/password (see admin-auth.js); the listeners
    // below only start once that succeeds.
    requireAdmin(db => {
        _db = db;
        _db.enablePersistence().catch(() => {});
        if (_isDoor()) { _startDoor(); return; }
        _db.collection('settings').doc('main').onSnapshot(snap => {
            if (snap.exists) {
                _cloudSettings = snap.data();
                loadSettings();
            } else {
                // First time — migrate from localStorage
                const migrated = {};
                CLOUD_SETTING_KEYS.forEach(k => {
                    const v = localStorage.getItem('club_setting_' + k);
                    if (v) migrated[k] = v;
                });
                if (Object.keys(migrated).length) {
                    _cloudSettings = migrated;
                    _db.collection('settings').doc('main').set(migrated);
                }
                loadSettings();
            }
        }, () => {});

        _db.collection('members').onSnapshot(snap => {
            _members = _safeDocs(snap);
            _indexDoorCodes().then(_saveDoorKeys);
            _onDataChange();
        }, () => {});

        _db.collection('payments').onSnapshot(snap => {
            _payments = _safeDocs(snap);
            _onDataChange();
        }, () => {});

        _db.collection('checkins').onSnapshot(snap => {
            _checkins = _safeDocs(snap);
            _onDataChange();
        }, () => {});

        _db.collection('guests').onSnapshot(snap => {
            _guests = _safeDocs(snap);
            _onDataChange();
        }, () => {});

        _db.collection('guestcheckins').onSnapshot(snap => {
            _guestCheckins = _safeDocs(snap);
            _onDataChange();
        }, () => {});

        _db.collection('memberLog').onSnapshot(snap => {
            _memberLog = _safeDocs(snap);
            _onDataChange();
        }, () => {});

        _migrateFromLocalStorage();
        _backfillPublicIndexes();
        if (typeof _startPromotions === 'function') _startPromotions();
        if (typeof _startPush === 'function') _startPush();
        if (typeof _startDeletionRequests === 'function') _startDeletionRequests();
    });
}

// Door scanner: only what the scan needs (the rules allow it nothing more)
function _startDoor() {
    _db.collection('settings').doc('main').onSnapshot(snap => { if (snap.exists) { _cloudSettings = snap.data(); loadSettings(); } }, () => {});
    _db.collection('members').onSnapshot(snap => { _members = _safeDocs(snap); _indexDoorCodes(); _onDataChange(); }, () => {});
    _db.collection('checkins').onSnapshot(snap => { _checkins = _safeDocs(snap); _onDataChange(); }, () => {});
    _db.collection('guestcheckins').onSnapshot(snap => { _guestCheckins = _safeDocs(snap); _onDataChange(); }, () => {});
    showPage('checkin');
}

// One-time (per device) fill of the public indexes for data that existed before them.
async function _backfillPublicIndexes() {
    if (localStorage.getItem('club_public_index_v2')) return;
    try {
        const [mem, chk] = await Promise.all([_db.collection('members').get(), _db.collection('checkins').get()]);
        const ops = [];
        mem.docs.forEach(d => {
            const m = d.data(), k = _phoneKey(m.phone);
            if (k) ops.push(b => b.set(_db.collection('phones').doc(k), { createdAt: new Date().toISOString() }));
        });
        chk.docs.forEach(d => {
            const c = d.data();
            if (c.memberId) ops.push(b => b.set(_db.collection('members').doc(c.memberId).collection('checkins').doc(c.id), c));
        });
        for (let i = 0; i < ops.length; i += 400) {
            const b = _db.batch();
            ops.slice(i, i + 400).forEach(f => f(b));
            await b.commit();
        }
        localStorage.setItem('club_public_index_v2', '1');
    } catch (e) { /* retried on next start */ }
}

function _onDataChange() {
    if (!document.getElementById('members-list')) return;
    const activePage = document.querySelector('.page.active')?.id;
    if (activePage === 'page-members') renderMembers();
    else if (activePage === 'page-payments') renderPayments();
    else if (activePage === 'page-reports') renderReports();
    else if (activePage === 'page-checkin') renderCheckinMembers();
    else if (activePage === 'page-guestlist') renderGuestList();
}

// One-time migration of existing localStorage data to Firestore
function _migrateFromLocalStorage() {
    if (localStorage.getItem('club_firebase_migrated_v1')) return;
    const parse = key => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
    const members  = parse('club_members');
    const payments = parse('club_payments');
    const checkins = parse('club_checkins');
    if (!members.length && !payments.length && !checkins.length) {
        localStorage.setItem('club_firebase_migrated_v1', '1');
        return;
    }
    const batch = _db.batch();
    members.forEach(m  => batch.set(_db.collection('members').doc(m.id),  m));
    payments.forEach(p => batch.set(_db.collection('payments').doc(p.id), p));
    checkins.forEach(c => batch.set(_db.collection('checkins').doc(c.id), c));
    batch.commit().then(() => {
        localStorage.setItem('club_firebase_migrated_v1', '1');
        showToast('נתוני המערכת הועברו לענן ✓');
    }).catch(() => {});
}

// Sync reads (from in-memory cache kept up-to-date by onSnapshot)
function getMembers()       { return _members; }
// A cancelled sale / entry stays in the database (canceledAt) but is not counted or shown anywhere
function getPayments()      { return _payments.filter(p => !p.canceledAt); }
function getCheckins()      { return _checkins.filter(c => !c.canceledAt); }
function getGuests()        { return _guests; }
function getGuestCheckins() { return _guestCheckins; }
function getMemberLog()     { return _memberLog; }

// Targeted async writes to Firestore
// Public pages can no longer read the members/checkins collections (only the admin
// can), so two small public indexes are kept in sync here:
//   phones/{normalizedPhone}            -> lets register.html detect duplicate phones
//   members/{id}/checkins/{checkinId}   -> lets a member see their own history (user.html)
function _phoneKey(p) { const k = normalizePhone(p); return k && k.length <= 20 ? k : null; }
function _setPhoneIndex(phone, memberId) {
    const k = _phoneKey(phone);
    if (_db && k) _db.collection('phones').doc(k).set({ createdAt: new Date().toISOString() }); // existence only - never link a phone to a member id
}
function _clearPhoneIndex(phone, memberId) {
    const k = _phoneKey(phone);
    if (_db && k) _db.collection('phones').doc(k).delete().catch(() => {});
}
function _saveMember(member)              { if (_db) { _db.collection('members').doc(member.id).set(member); _setPhoneIndex(member.phone, member.id); } }
// Every save goes through here: staff must know when the server refused it, not see only the "✓"
function _saved(promise, what) {
    if (promise && promise.catch) promise.catch(e => {
        console.error('save failed', what, e && e.code);
        tellUser('⚠️ השמירה לא הצליחה: ' + (what || 'הפעולה') + '.\n\nיש לבדוק את היתרה בכרטיס ולנסות שוב.');
    });
}
// Balance changes are sent as "+11" / "-1", never as a final number: two phones (or one that was offline)
// can then update the same member without erasing each other. Everything in one batch is saved together or not at all.
function _changeBalance(member, delta, fields, what, more, cardId) {
    if (!_db) return;
    // A shared punch card (two members, one balance): the entries are on the holder's card, the rest stays on this member.
    // cardId: the card a past sale or entry was on (cancelling it after the sharing ended)
    const card = (cardId && getMembers().find(x => x.id === cardId)) || _cardOf(member), inc = delta ? { balance: firebase.firestore.FieldValue.increment(delta) } : {};
    const b = _db.batch(), ref = _db.collection('members').doc(member.id);
    if (card.id === member.id) { if (delta || Object.keys(fields).length) b.update(ref, { ...fields, ...inc }); }
    else {
        if (Object.keys(fields).length) b.update(ref, fields);
        if (delta) b.update(_db.collection('members').doc(card.id), inc);
    }
    if (more) more(b, ref);
    _saved(b.commit(), what);
    const local = _members.find(m => m.id === member.id), localCard = _members.find(m => m.id === card.id);
    if (local) Object.assign(local, fields);
    if (localCard) localCard.balance = num(localCard.balance) + delta;
}
// ---- shared punch card: both members hold the same random sharedPair; the one with sharedHolder keeps the entries ----
// Neither card holds the other's id (a card id opens the card). Exactly two cards, exactly one holder, or it is not shared.
function _partnerOf(m) {
    if (!m || !m.sharedPair) return null;
    const o = getMembers().filter(x => x.id !== m.id && x.sharedPair === m.sharedPair);
    return o.length === 1 && !!o[0].sharedHolder !== !!m.sharedHolder ? o[0] : null;
}
// The card whose balance this member uses
function _cardOf(m) { const p = _partnerOf(m); return p && p.sharedHolder ? p : m; }
function _balanceOf(m) { return num((_cardOf(m) || {}).balance); }
function _updateMember(id, fields) {
    if (!_db) return;
    _saved(_db.collection('members').doc(id).update(fields), 'עדכון פרטי המשתתף');
    if ('phone' in fields) {
        const old = getMembers().find(m => m.id === id);
        if (old && old.phone !== fields.phone) _clearPhoneIndex(old.phone, id);
        _setPhoneIndex(fields.phone, id);
    }
    // Apply to the local cache right away: screens opened right after (e.g. check-in after
    // writing an NFC card) must not show the old values while the snapshot is still on its way.
    const local = _members.find(m => m.id === id);
    if (local) Object.assign(local, fields);
}
// Before a card is deleted or its number changes: a refusal of SMS is written only on the card, so the number goes to "do not send"
// (smsBlocked: the number only). Also whoever asked to leave, unless another card uses the number. false = it failed, so do not go on.
async function _stopMarketingSms(m, leaving) {
    const p = String(m.phone || '').replace(/\D/g, '').replace(/^(00)?9720?/, '0').replace(/^5/, '05');
    const refused = m.mailSms === false || (m.marketingConsent !== true && !!m.consentAt);
    if (!/^05\d{8}$/.test(p) || !(refused || (leaving && !findMemberByPhone(m.phone, m.id)))) return true;
    try {
        const ref = _db.collection('smsBlocked').doc('972' + p.slice(1));
        if (!(await ref.get({ source: 'server' })).exists) await ref.set({ at: firebase.firestore.FieldValue.serverTimestamp(), why: 'manual' });
        return true;
    } catch (e) { await tellUser('הפעולה לא בוצעה: ' + m.name + ' ביקש/ה לא לקבל SMS, ולא הצלחנו לשמור את זה. צריך חיבור לאינטרנט, ולנסות שוב.'); return false; }
}
function _deleteMemberDoc(id) {
    if (!_db) return;
    const old = getMembers().find(m => m.id === id), pair = _partnerOf(old);
    if (pair) {   // the other card goes back to a card of its own (a deleted holder's entries go with the holder)
        const del = firebase.firestore.FieldValue.delete();
        _saved(_db.collection('members').doc(pair.id).update({ sharedPair: del, sharedHolder: del }), 'ביטול השיתוף');
        _logMemberAction(pair.id, '👫 ביטול כרטיסייה משותפת: ' + old.name + ' נמחק/ה');
        delete pair.sharedPair; delete pair.sharedHolder;
    }
    if (old && !findMemberByPhone(old.phone, id)) _clearPhoneIndex(old.phone, id);   // a second card with this number keeps it
    _db.collection('members').doc(id).collection('checkins').get()
        .then(snap => Promise.all(snap.docs.map(d => d.ref.delete()))).catch(() => {});
    _db.collection('usageMembers').doc(id).delete().catch(() => {});   // how often they opened the app
    _db.collection('whatsappInvites').doc(id).delete().catch(() => {});   // that they were invited to the community
    // then their history lines, which hold old names and details (firestore.rules: only once the card is gone)
    _db.collection('members').doc(id).delete().then(() => Promise.all(_memberLog.filter(e => e.memberId === id)
        .map(e => _db.collection('memberLog').doc(e.id).delete()))).catch(e => console.error('history delete', e && e.code));
}
function _saveCheckin(checkin) {
    if (!_db) return;
    _saved(_db.collection('checkins').doc(checkin.id).set(checkin), 'רישום הכניסה');
    if (checkin.memberId) _db.collection('members').doc(checkin.memberId).collection('checkins').doc(checkin.id).set(checkin);
}
function _saveGuest(g)                    { if (_db) _db.collection('guests').doc(g.id).set(g); }
function _deleteGuest(id)                 { if (_db) _db.collection('guests').doc(id).delete(); }
function _saveGuestCheckin(gc)            { if (_db) _saved(_db.collection('guestcheckins').doc(gc.id).set(gc), 'סימון ההגעה של ' + gc.name); }
function _deleteGuestCheckin(id)          { if (_db) _db.collection('guestcheckins').doc(id).delete(); }
// The history line for a details edit: each changed field, old ← new (the rules allow up to 300 characters)
const MEMBER_FIELDS = [['name', 'שם'], ['lastName', 'שם משפחה'], ['phone', 'טלפון'], ['email', 'מייל'], ['city', 'עיר'], ['country', 'ארץ'], ['birthDate', 'תאריך לידה']];
function memberChanges(before, after) {
    const v = x => String(x == null ? '' : x).replace(/\s+/g, ' ').trim(), cut = x => x.length > 40 ? x.slice(0, 39) + '…' : x;
    const parts = MEMBER_FIELDS.filter(([k]) => v(before[k]) !== v(after[k])).map(([k, t]) => t + ': ' + cut(v(before[k]) || '—') + ' ← ' + cut(v(after[k]) || '—'));
    if ((before.photo || null) !== (after.photo || null)) parts.push(after.photo ? (before.photo ? 'תמונה הוחלפה' : 'נוספה תמונה') : 'התמונה הוסרה');
    const line = '✏️ ' + (parts.length ? parts.join(' · ') : 'נשמרו פרטים בלי שינוי');
    return line.length > 290 ? line.slice(0, 289) + '…' : line;
}
// A change to a shared balance: on this member's history, and on the other card's with this member's name
function _logShared(member, label) {
    _logMemberAction(member.id, label);
    const p = _partnerOf(member);
    if (p) _logMemberAction(p.id, label + ' (בכרטיס של ' + member.name + ', יתרה משותפת)');
}
function _logMemberAction(memberId, label) {
    if (!_db) return;
    const id = generateId();
    _db.collection('memberLog').doc(id).set({
        id,
        memberId,
        label,
        terminal: DB.getSetting('terminalName', 'ראשי'),
        timestamp: new Date().toISOString()
    });
}

function getBaseUrl() {
    return location.href.replace(/(admin|index)\.html.*$/, '').replace(/\?.*$/, '').replace(/\/$/, '') + '/';
}

function getUserUrl(memberId) {
    return getBaseUrl() + 'user.html?id=' + memberId;
}

// The code a member shows at the door holds a fingerprint of their card number, not the number itself:
// a photo of it cannot open their card. Here we find whose fingerprint it is. (Same formula in user.html.)
const _doorCodes = {};   // fingerprint → member id
async function _indexDoorCodes() {
    const known = new Set(Object.values(_doorCodes));
    for (const m of _members) {
        if (known.has(m.id)) continue;
        try { _doorCodes[await doorCode(m.id)] = m.id; } catch (e) { return; }
    }
}
// The same fingerprint is saved on the member (doorKey), so the Worker can find whose code temporary staff scanned (desk.html).
// New members from the app get it from the Worker; this fills in everyone else, once.
const _doorKeyTried = new Set();
async function _saveDoorKeys() {
    const codes = Object.entries(_doorCodes).map(([code, id]) => [id, code]), byId = new Map(codes);
    const todo = _members.filter(m => byId.has(m.id) && m.doorKey !== byId.get(m.id) && !_doorKeyTried.has(m.id));
    todo.forEach(m => _doorKeyTried.add(m.id));
    for (let i = 0; i < todo.length; i += 400) {
        const b = _db.batch();
        todo.slice(i, i + 400).forEach(m => b.update(_db.collection('members').doc(m.id), { doorKey: byId.get(m.id) }));
        await b.commit().catch(e => console.error('door keys', e && e.code));   // tried again when the page is opened next time
    }
}
async function doorCode(id) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('door:' + id)));
    return [...h.slice(0, 12)].map(x => x.toString(16).padStart(2, '0')).join('');
}

function extractMemberIdFromText(text) {
    try {
        const url = new URL(text);
        const door = url.searchParams.get('d');
        if (door) return Object.prototype.hasOwnProperty.call(_doorCodes, door) ? _doorCodes[door] : null;
        const id = url.searchParams.get('id');
        if (id) return id;
    } catch {}
    try {
        const data = JSON.parse(text);
        if (data && data.id) return data.id;
    } catch {}
    return null;
}

// ===== NAVIGATION =====
// "סורק כניסות בלבד": the scan page only. The database rules are what limit them (take 1-2 entries
// off a card and record the entry); hiding the rest here only keeps the screen simple.
function _isDoor() { return typeof staffRole !== 'undefined' && staffRole === 'door'; }

function showPage(page) {
    if (_isDoor()) page = 'checkin';
    if (page !== 'checkin') {
        stopQrScanner();
    }
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.getElementById('page-' + page).classList.add('active');
    const navBtn = document.querySelector(`.nav-btn[data-page="${page}"]`);
    if (navBtn) navBtn.classList.add('active');

    if (page === 'members') renderMembers();
    if (page === 'payments') renderPayments();
    if (page === 'reports') renderReports();
    if (page === 'checkin') renderCheckinMembers();
    if (page === 'guestlist') renderGuestList();
    if (page === 'settings') loadSettings();
}

// ===== MEMBERS =====
// Search that ignores quote marks, hyphens and double spaces; a phone is found however it is typed
function plainText(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/["'`´‘’“”׳״]/g, '').replace(/[-־–—\s]+/g, ' ').trim();
}
function memberMatches(m, search) {
    const q = plainText(search);
    if (!q || plainText(m.name).includes(q)) return true;
    const digits = /^[\d\s()+.\-]+$/.test(String(search).trim()) ? normalizePhone(search) : '';
    return digits.length > 0 && normalizePhone(m.phone).includes(digits);
}
function entriesText(n) { n = num(n); return n === 1 ? 'כניסה אחת' : n + ' כניסות'; }

function renderMembers() {
    const members = getMembers();
    const search = document.getElementById('search-members').value;
    const filtered = members.filter(m => memberMatches(m, search));
    const list = document.getElementById('members-list');

    if (filtered.length === 0) {
        list.innerHTML = '<div style="text-align:center;padding:40px;color:#b2bec3;">אין חברי מועדון עדיין. לחץ "+ הוספה" כדי להתחיל</div>';
        return;
    }

    list.innerHTML = filtered.map(m => {
        const balance = _balanceOf(m);
        const vip = num(m.vipSlots);
        let badge;
        if (vip > 0) badge = `<span class="badge badge-warning">⭐ חופשי${vip > 1 ? ' ×2' : ''}</span>`;
        else if (balance <= 0) badge = `<span class="badge badge-danger">אין יתרה</span>`;
        else if (balance <= 2) badge = `<span class="badge badge-warning">${entriesText(balance)}</span>`;
        else badge = `<span class="badge badge-success">${balance} כניסות</span>`;
        return `
        <div class="card" onclick="showMemberDetails('${m.id}')">
            ${avatarHtml(m)}
            <div class="card-info">
                <h4>${escHtml(m.name)}</h4>
                <p>${escHtml(m.phone)}${m.marketingConsent === true ? ' · <span style="color:#1fa855;font-weight:700">📩 דיוור: ' + mailChannels(m) + '</span>' : ''}</p>
            </div>
            <div class="card-actions">
                ${badge}
                <button class="icon-btn" onclick="event.stopPropagation();showMemberQR('${m.id}')">🔳</button>
            </div>
        </div>`;
    }).join('');
}

// First and family name. Older cards hold only the full name: there the last word is the family name.
function nameParts(m) {
    const full = String(m.name || '').trim().replace(/\s+/g, ' ');
    const last = m.lastName && full.endsWith(' ' + m.lastName) ? m.lastName : full.includes(' ') ? full.slice(full.lastIndexOf(' ') + 1) : '';
    return { first: full.slice(0, full.length - last.length).trim(), last };
}
// The member form's city: empty, a town abroad as typed, or a town in Israel as it is on the official list (cities.js).
// null = empty in Israel (required), or typed something that is not a town on the list (a toast says so).
function readCity(inputId, countryId) {
    const el = document.getElementById(inputId), typed = el.value.trim(), israel = document.getElementById(countryId).value === 'ישראל';
    if (!typed && israel) { el.classList.add('error'); el.focus(); showToast('נא להזין עיר'); return null; }   // required, as in the registration
    if (!israel) return typed.slice(0, 60);
    const c = cityName(typed);
    if (!c) { el.classList.add('error'); el.focus(); showToast('לא מצאנו יישוב בשם הזה. הקלידו 2 אותיות ובחרו מהרשימה'); return null; }
    el.value = c;
    return c;
}
// The two name fields of a member form → what is saved on the card
function readName(prefix) {
    const v = id => document.getElementById(prefix + id).value.trim().replace(/\s+/g, ' ');
    const lastName = v('-last');
    return { name: (v('-first') + ' ' + lastName).trim(), lastName };
}

// Email counts only if the wording they agreed to names it (the profile once saved consents without it)
function mailsEmail(m) { return m.mailEmail !== false && /דוא|מייל/.test(m.consentText || ''); }
// Where a member agreed to get marketing messages (they change it in their profile)
function mailChannels(m) {
    return m.marketingConsent !== true ? '' : [m.mailWhatsapp !== false && 'וואטסאפ', m.mailSms !== false && 'SMS', mailsEmail(m) && 'מייל'].filter(Boolean).join(' + ');
}

function avatarHtml(member, size = 44) {
    if (isSafeImageDataUrl(member.photo)) {
        return `<img src="${escHtml(member.photo)}" class="avatar" style="width:${size}px;height:${size}px">`;
    }
    const initial = (member.name || '?').trim().charAt(0);
    return `<div class="avatar avatar-placeholder" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px">${escHtml(initial)}</div>`;
}

function filterMembers() { renderMembers(); }

let pendingPhotoData = null;

function resizeImageToBase64(file, maxSize, callback) {
    const reader = new FileReader();
    reader.onload = e => {
        const img = new Image();
        img.onload = () => {
            let { width, height } = img;
            if (width > height && width > maxSize) {
                height = Math.round(height * (maxSize / width));
                width = maxSize;
            } else if (height > maxSize) {
                width = Math.round(width * (maxSize / height));
                height = maxSize;
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            canvas.getContext('2d').drawImage(img, 0, 0, width, height);
            callback(canvas.toDataURL('image/jpeg', 0.75));
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function handlePhotoSelect(event, previewId) {
    const file = event.target.files[0];
    if (!file) return;
    resizeImageToBase64(file, 300, dataUrl => {
        pendingPhotoData = dataUrl;
        const preview = document.getElementById(previewId);
        if (preview) preview.innerHTML = `<img src="${dataUrl}" class="avatar" style="width:90px;height:90px">`;
    });
}

function photoFieldHtml(existingPhoto) {
    return `
        <div class="form-group">
            <label>תמונה (אופציונלי)</label>
            <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
                <div id="photo-preview">${isSafeImageDataUrl(existingPhoto) ? `<img src="${existingPhoto}" class="avatar" style="width:90px;height:90px">` : '<div class="avatar avatar-placeholder" style="width:90px;height:90px;font-size:36px">?</div>'}</div>
                <div style="display:flex;flex-direction:column;gap:8px">
                    <button type="button" class="btn btn-primary" onclick="openCameraCapture('photo-preview')">📷 צלם תמונה</button>
                    <button type="button" class="btn btn-secondary" onclick="document.getElementById('photo-file-input').click()">🖼️ בחר מהגלריה</button>
                </div>
                <input type="file" id="photo-file-input" accept="image/*" hidden onchange="handlePhotoSelect(event,'photo-preview')">
            </div>
        </div>`;
}

// ===== CAMERA PHOTO CAPTURE =====
let cameraStream = null;
let cameraFacingMode = 'environment';
let cameraTargetPreviewId = null;

function openCameraCapture(previewId) {
    cameraFacingMode = 'environment';
    cameraTargetPreviewId = previewId;
    document.getElementById('camera-error').textContent = '';
    document.getElementById('camera-overlay').classList.add('visible');
    startCameraStream();
}

function startCameraStream() {
    stopCameraStream();
    const video = document.getElementById('camera-video');
    const errorEl = document.getElementById('camera-error');
    if (!video) return;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: cameraFacingMode } })
        .then(stream => {
            cameraStream = stream;
            video.srcObject = stream;
        })
        .catch(() => {
            // Informational only — never asks the admin to reconsider a denied permission
            // (App Store guideline 5.1.1(iv)); the gallery-upload button remains available.
            if (errorEl) errorEl.textContent = 'לא ניתן לגשת למצלמה כרגע. אפשר לבחור תמונה מהגלריה במקום.';
        });
}

function stopCameraStream() {
    if (cameraStream) {
        cameraStream.getTracks().forEach(t => t.stop());
        cameraStream = null;
    }
}

function switchCameraFacing() {
    cameraFacingMode = cameraFacingMode === 'environment' ? 'user' : 'environment';
    startCameraStream();
}

function capturePhoto() {
    const video = document.getElementById('camera-video');
    const canvas = document.getElementById('camera-canvas');
    if (!video || !video.videoWidth) return;

    const maxSize = 300;
    let width = video.videoWidth;
    let height = video.videoHeight;
    if (width > height && width > maxSize) {
        height = Math.round(height * (maxSize / width));
        width = maxSize;
    } else if (height > maxSize) {
        width = Math.round(width * (maxSize / height));
        height = maxSize;
    }
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.75);

    pendingPhotoData = dataUrl;
    const preview = document.getElementById(cameraTargetPreviewId);
    if (preview) preview.innerHTML = `<img src="${dataUrl}" class="avatar" style="width:90px;height:90px">`;

    closeCameraCapture();
}

function closeCameraCapture() {
    stopCameraStream();
    document.getElementById('camera-overlay').classList.remove('visible');
}

function showAddMember() {
    pendingPhotoData = null;
    openModal('הוספת משתתף', `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div class="form-group" style="min-width:0">
                <label for="member-first">שם פרטי</label>
                <input type="text" id="member-first" maxlength="50">
            </div>
            <div class="form-group" style="min-width:0">
                <label for="member-last">שם משפחה</label>
                <input type="text" id="member-last" maxlength="50">
            </div>
        </div>
        <div class="form-group">
            <label>טלפון</label>
            <input type="tel" id="member-phone" placeholder="050-1234567">
        </div>
        <div class="form-group">
            <label>אימייל (אופציונלי)</label>
            <input type="email" id="member-email" placeholder="email@example.com">
        </div>
        <div class="form-group">
            <label>ארץ</label>
            <select id="member-country"></select>
        </div>
        <div class="form-group">
            <label>עיר</label>
            <input type="text" id="member-city" maxlength="60" placeholder="מקלידים 2 אותיות ובוחרים">
        </div>
        <div class="form-group">
            <label>תאריך לידה</label>
            <input type="date" id="member-birthdate">
        </div>
        ${photoFieldHtml(null)}
        <button class="btn btn-primary btn-block" onclick="addMember()">הוסף משתתף</button>
    `);
    cityField(document.getElementById('member-city'), document.getElementById('member-country'));
    dateField(document.getElementById('member-birthdate'));
    setTimeout(() => document.getElementById('member-first').focus(), 300);
}

function addMember() {
    const { name, lastName } = readName('member');
    const phone = document.getElementById('member-phone').value.trim();
    const email = document.getElementById('member-email').value.trim();
    const birthDate = document.getElementById('member-birthdate').value;

    if (!name) { showToast('נא להזין שם'); return; }
    if (!phone) { showToast('נא להזין טלפון'); return; }
    if (!birthDate) { showToast('נא להזין תאריך לידה'); return; }

    const dupPhone = findMemberByPhone(phone, null);
    if (dupPhone) { showToast(`מספר הטלפון כבר שייך ל${dupPhone.name}`); return; }

    const city = readCity('member-city', 'member-country');
    if (city === null) return;
    const member = {
        id: generateId(),
        name,
        lastName,
        phone,
        email,
        city,
        country: document.getElementById('member-country').value,
        birthDate,
        photo: pendingPhotoData,
        nfcTag: null,
        balance: 0,
        createdAt: new Date().toISOString()
    };
    _saveMember(member);
    if (!_members.find(m => m.id === member.id)) _members.unshift(member);
    pendingPhotoData = null;
    closeModal();
    showMemberDetails(member.id);
}

function showMemberDetails(id) {
    if (_isDoor()) return;
    const member = getMembers().find(m => m.id === id);
    if (!member) return;

    const payments = getPayments().filter(p => p.memberId === id);
    const partner = _partnerOf(member);
    const checkins = getCheckins().filter(c => c.memberId === id || (partner && c.memberId === partner.id && !/^(vip|birthday)/.test(c.entryType)));
    const vipCheckins = getGuestCheckins().filter(gc => gc.type === 'vip' && gc.refId === id);
    const allCheckins = [
        // free entries are listed from the guest list below; a shared card also lists the partner's paid entries
        ...checkins.filter(c => !/^vip/.test(c.entryType)).map(c => ({ id: c.id, ts: c.timestamp, own: c.memberId === id, label: (c.entryType === 'birthday' ? '🎂 כניסת יום הולדת (חינם)' : c.entryType === 'couple' ? 'זוגית (-2)' : 'בודדת (-1)') + (c.memberId !== id ? ' · ' + partner.name : '') })),
        ...vipCheckins.map(c => ({ ts: c.timestamp, label: `⭐ כניסה חופשית (${num(c.count)})` }))
    ].sort((a, b) => new Date(a.ts) - new Date(b.ts));
    const totalPaid = Math.round(payments.reduce((sum, p) => sum + num(p.amount), 0) * 100) / 100;
    const balance = _balanceOf(member);
    const memberLog = getMemberLog().filter(e => e.memberId === id);

    const allActivity = [
        ...payments.map(p => ({ ts: p.date, label: `💳 רכישה — ${p.quantity ? num(p.quantity) + ' כניסות' : ''} ₪${num(p.amount)}` })),
        ...allCheckins.map(c => ({ ts: c.ts, label: `🚪 כניסה — ${c.label}` })),
        ...memberLog.map(e => ({ ts: e.timestamp, label: e.label }))
    ].sort((a, b) => new Date(b.ts) - new Date(a.ts));

    let balanceBadge;
    if (balance <= 0) balanceBadge = `<span class="badge badge-danger">אין יתרה - יש להוסיף כניסות</span>`;
    else if (balance <= 2) balanceBadge = `<span class="badge badge-warning">${balance === 1 ? 'נותרה כניסה אחת' : balance + ' כניסות נותרו'}</span>`;
    else balanceBadge = `<span class="badge badge-success">${balance} כניסות נותרו</span>`;

    openModal(member.name, `
        <div style="display:flex;gap:8px;margin-bottom:16px">
            <button class="tab-btn active" id="md-tab-info" onclick="switchMemberDetailsTab('info')">פרטים ופעולות</button>
            <button class="tab-btn" id="md-tab-history" onclick="switchMemberDetailsTab('history')">כניסות ורכישות</button>
        </div>
        <div id="md-panel-info" class="checkin-tab-content active">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">
                ${avatarHtml(member, 64)}
                <div>
                    <div style="font-size:1.25rem;font-weight:700;margin-bottom:4px">${escHtml(member.name)}</div>
                    <div style="margin-bottom:4px">יתרה: ${balanceBadge}</div>
                    <div style="font-size:0.85rem;color:var(--text-light)">📱 NFC: ${member.nfcTag ? 'משויך ✓' : 'לא משויך'}</div>
                    ${partner ? `<div style="font-size:0.9rem;font-weight:700;margin-top:4px">👫 כרטיסייה משותפת עם ${escHtml(partner.name)}${partner.sharedHolder ? ' (רשומה עליו/ה)' : ''}</div>` : ''}
                </div>
            </div>
            <button class="btn btn-success btn-block" style="padding:16px;font-size:1.1rem;margin-bottom:10px" onclick="closeModal();doCheckin('${id}',true)">✓ בצע כניסה (אין כרטיס ביד)</button>
            <div class="btn-group-title">🎟️ כניסות ויתרה</div>
            <div class="btn-pairs">
                <button class="btn btn-primary" style="padding:14px" onclick="closeModal();showAddEntriesFor('${id}')">➕ הוספת כניסות</button>
                <button class="btn btn-secondary" onclick="showEditBalance('${id}')">✏️ עריכת יתרה</button>
                ${member.nfcTag ? '' : `<button class="btn btn-warning" onclick="showPunchCardSwap('${id}')">🎟️ החלפת כרטיסייה</button>`}
                <button class="btn btn-secondary" onclick="showVipSettings('${id}')">⭐ כניסה חופשית</button>
                ${partner ? `<button class="btn btn-secondary" onclick="unshareCard('${id}')">👫 ביטול שיתוף</button>`
                    : num(member.vipSlots) > 0 ? '' : `<button class="btn btn-secondary" onclick="showShareCard('${id}')">👫 כרטיסייה משותפת</button>`}
            </div>
            <div class="btn-group-title">📱 כרטיס NFC</div>
            <div class="btn-pairs">
                <button class="btn btn-primary" style="padding:14px" onclick="assignNfc('${id}', () => { _lastCheckinMemberId = null; doCheckin('${id}'); })">📱 ${member.nfcTag ? 'שיוך כרטיס חדש' : 'שיוך NFC'}</button>
                ${member.nfcTag
                    ? `<button class="btn btn-secondary" onclick="removeNfc('${id}')">🚫 ביטול שיוך</button>`
                    : `<button class="btn btn-secondary" onclick="assignNfc('${id}', null, true)">📵 מחיקת כרטיס ישן</button>`}
            </div>
            <div class="btn-group-title">📤 שליחת הכרטיס לחבר</div>
            <div class="btn-pairs btn-threes">
                <button class="btn btn-secondary" onclick="showMemberQR('${id}')">🔳 QR</button>
                <button class="btn btn-secondary" onclick="sendMemberLink('${id}')">💬 וואטסאפ</button>
                <button class="btn btn-secondary" onclick="sendMemberSms('${id}')">✉️ SMS</button>
            </div>
            <div class="btn-group-title">👤 פרטים</div>
            <div class="btn-pairs" style="margin-bottom:18px">
                <button class="btn btn-secondary" onclick="closeModal();showEditMember('${id}')">✏️ עריכת פרטים</button>
                <button class="btn btn-danger" onclick="deleteMember('${id}')">🗑️ מחיקה</button>
            </div>
            <div style="border-top:1px solid #eee;padding-top:12px;line-height:1.9">
                ${(() => { const np = nameParts(member); return np.last ? `<p>👤 שם פרטי: ${escHtml(np.first)} · משפחה: ${escHtml(np.last)}</p>` : ''; })()}
                <p>📞 ${escHtml(member.phone)}${member.phoneVerifiedAt ? ' <span class="badge badge-success">אומת ב-SMS</span>' : ''}</p>
                ${member.email ? `<p>📧 ${escHtml(member.email)}${member.emailVerifiedAt ? ' <span class="badge badge-success">אומת</span>' : ''}</p>` : ''}
                ${member.city || member.country ? `<p>🏠 ${escHtml([member.city, member.country !== 'ישראל' && member.country].filter(Boolean).join(', '))}</p>` : ''}
                <p>💃 ימי ריקוד מועדפים: ${_danceDays(member) || '<span style="color:var(--text-light)">לא צוין</span>'}</p>
                ${member.birthDate ? `<p>🎂 תאריך לידה: ${formatDate(new Date(member.birthDate + 'T00:00:00'))}${_ageFrom(member.birthDate) !== null ? ` (גיל ${_ageFrom(member.birthDate)})` : ''}</p>` : ''}
                <p>📅 הצטרף: ${formatDate(new Date(member.createdAt))}${member.registeredSelf ? ' · נרשם באפליקציה' : ''}</p>
                ${member.termsAt ? `<p>📜 אישר תנאים: ${formatDate(new Date(member.termsAt))}${member.termsVote ? ' (כולל הצבעה)' : ''}</p>` : ''}
                ${(() => {
                    const ch = member.marketingConsent === true ? [member.mailSms !== false && 'SMS', member.mailWhatsapp !== false && 'וואטסאפ', mailsEmail(member) && 'מייל'].filter(Boolean) : [];
                    return `<p>📣 דיוור: ${ch.length ? ch.join(' + ') + (member.consentAt ? ` (אישר ב-${formatDate(new Date(member.consentAt))})` : '') : 'לא אישר'}</p>`;
                })()}
                <p>💰 שילם סה"כ: ₪${totalPaid}</p>
                <p>🚪 כניסות בפועל: ${allCheckins.filter(c => c.own !== false).length}</p>
                <p>⭐ כניסה חופשית: ${num(member.vipSlots) > 0 ? `<span class="badge badge-warning">${num(member.vipSlots)} ${member.vipSlots>1?'אנשים':'אדם'}</span>` : 'לא'}</p>
            </div>
        </div>
        <div id="md-panel-history" class="checkin-tab-content">
            <div style="display:flex;gap:8px;margin-bottom:16px">
                <button class="tab-btn active" id="mh-tab-list" onclick="switchMemberHistoryTab('list')">כניסות ורכישות</button>
                <button class="tab-btn" id="mh-tab-all" onclick="switchMemberHistoryTab('all')">כל הפעולות</button>
            </div>
            <div id="mh-panel-list" class="checkin-tab-content active">
                ${payments.length > 0 ? `
                <h4 style="margin-top:16px;margin-bottom:10px">היסטוריית רכישות</h4>
                ${payments.slice(-5).reverse().map(p => `
                    <div class="recent-item">
                        <span>${formatDate(new Date(p.date))}</span>
                        <span>${p.quantity ? num(p.quantity) + ' כניסות' : ''}</span>
                        <span>₪${num(p.amount)}${p.wantsInvoice ? ' 🧾' : ''}</span>
                        <button class="btn btn-secondary" style="padding:5px 10px;font-size:0.82rem" onclick="cancelPayment('${escHtml(p.id)}')">ביטול</button>
                    </div>
                `).join('')}` : ''}
                ${allCheckins.length > 0 ? `
                <h4 style="margin-top:16px;margin-bottom:10px">כניסות אחרונות</h4>
                ${allCheckins.slice(-5).reverse().map(c => `
                    <div class="recent-item">
                        <span>${formatDateTime(new Date(c.ts))}</span>
                        <span>${escHtml(c.label)}</span>
                        ${c.id ? `<button class="btn btn-secondary" style="padding:5px 10px;font-size:0.82rem" onclick="cancelCheckin('${escHtml(c.id)}')">ביטול</button>` : ''}
                    </div>
                `).join('')}` : ''}
                ${payments.length === 0 && allCheckins.length === 0 ? '<p style="color:#b2bec3;text-align:center;padding:20px">אין פעילות עדיין</p>' : ''}
            </div>
            <div id="mh-panel-all" class="checkin-tab-content">
                ${allActivity.length > 0 ? allActivity.slice(0, 20).map(a => `
                    <div class="recent-item">
                        <span>${formatDateTime(new Date(a.ts))}</span>
                        <span>${escHtml(a.label)}</span>
                    </div>
                `).join('') : '<p style="color:#b2bec3;text-align:center;padding:20px">אין פעילות עדיין</p>'}
            </div>
        </div>
    `);
}

function switchMemberDetailsTab(tab) {
    ['info', 'history'].forEach(t => {
        document.getElementById('md-tab-' + t).classList.toggle('active', t === tab);
        document.getElementById('md-panel-' + t).classList.toggle('active', t === tab);
    });
}

function switchMemberHistoryTab(tab) {
    ['list', 'all'].forEach(t => {
        document.getElementById('mh-tab-' + t).classList.toggle('active', t === tab);
        document.getElementById('mh-panel-' + t).classList.toggle('active', t === tab);
    });
}

function showEditMember(id) {
    const member = getMembers().find(m => m.id === id);
    if (!member) return;

    pendingPhotoData = member.photo || null;
    openModal('עריכת משתתף', `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div class="form-group" style="min-width:0">
                <label for="edit-first">שם פרטי</label>
                <input type="text" id="edit-first" maxlength="50" value="${escHtml(nameParts(member).first)}">
            </div>
            <div class="form-group" style="min-width:0">
                <label for="edit-last">שם משפחה</label>
                <input type="text" id="edit-last" maxlength="50" value="${escHtml(nameParts(member).last)}">
            </div>
        </div>
        <div class="form-group">
            <label>טלפון</label>
            <input type="tel" id="edit-phone" value="${escHtml(member.phone)}">
        </div>
        <div class="form-group">
            <label>אימייל</label>
            <input type="email" id="edit-email" value="${escHtml(member.email || '')}">
        </div>
        <div class="form-group">
            <label>ארץ</label>
            <select id="edit-country"></select>
        </div>
        <div class="form-group">
            <label>עיר</label>
            <input type="text" id="edit-city" maxlength="60" placeholder="מקלידים 2 אותיות ובוחרים" value="${escHtml(member.city || '')}">
        </div>
        <div class="form-group">
            <label>תאריך לידה</label>
            <input type="date" id="edit-birthdate" value="${escHtml(member.birthDate || '')}">
        </div>
        ${photoFieldHtml(member.photo)}
        ${member.photo ? `<button class="btn btn-secondary" onclick="document.getElementById('photo-preview').innerHTML='<div class=&quot;avatar avatar-placeholder&quot; style=&quot;width:90px;height:90px;font-size:36px&quot;>?</div>';pendingPhotoData=null">הסר תמונה</button>` : ''}
        <button class="btn btn-primary btn-block" onclick="updateMember('${id}')" style="margin-top:12px">שמור שינויים</button>
    `);
    cityField(document.getElementById('edit-city'), document.getElementById('edit-country'), member.country);
    dateField(document.getElementById('edit-birthdate'));
}

let _savingMember = false;   // a second tap while the first one still waits for the network
async function updateMember(id) {
    let member = getMembers().find(m => m.id === id);
    if (!member) return;

    const { name, lastName } = readName('edit');
    const phone = document.getElementById('edit-phone').value.trim();
    const birthDate = document.getElementById('edit-birthdate').value;

    if (!name) { showToast('נא להזין שם'); return; }
    if (!phone) { showToast('נא להזין טלפון'); return; }
    if (!birthDate) { showToast('נא להזין תאריך לידה'); return; }

    const dupPhone = findMemberByPhone(phone, id);
    if (dupPhone) { showToast(`מספר הטלפון כבר שייך ל${dupPhone.name}`); return; }

    const city = readCity('edit-city', 'edit-country');
    if (city === null) return;
    const email = document.getElementById('edit-email').value.trim(), country = document.getElementById('edit-country').value, photo = pendingPhotoData;
    if (phone !== member.phone) {
        if (_savingMember) return;
        _savingMember = true;
        const ok = await _stopMarketingSms(member);
        _savingMember = false;
        if (!ok) return;
        member = getMembers().find(m => m.id === id);   // the balance may have changed meanwhile
        if (!member) return;
    }
    const updated = {
        ...member,
        name,
        lastName,
        phone,
        email,
        city,
        country,
        birthDate,
        photo
    };
    _saveMember(updated);
    _logMemberAction(id, memberChanges(member, updated));
    pendingPhotoData = null;
    closeModal();
    showToast('עודכן בהצלחה ✓');
}

async function deleteMember(id) {
    const m = getMembers().find(x => x.id === id);
    const bal = num(m?.balance), pair = _partnerOf(m);
    if (!(await askYes('למחוק את ' + (m ? m.name : 'המשתתף') + '?' + (bal > 0 ? '\n\n⚠️ נשארו בכרטיס ' + bal + ' כניסות, והן יימחקו יחד איתו.' + (pair ? ' גם ל' + pair.name + ', שמשתף איתו את הכרטיסייה, לא יישארו כניסות.' : '') : '') + (pair && !bal ? '\n\nהכרטיסייה המשותפת עם ' + pair.name + ' תבוטל.' : '') + '\n\nהפעולה לא ניתנת לביטול.', 'מחיקה'))) return;
    if (m && !(await _stopMarketingSms(m, _delRequests.some(r => r.memberId === id)))) return;
    _deleteMemberDoc(id);
    closeModal();
    showToast('משתתף נמחק');
}

// ---- shared punch card (two members, one balance) ----
// The card opened here keeps the balance; the other member's entries (if any) move onto it.
function showShareCard(id) {
    const m = getMembers().find(x => x.id === id);
    if (!m || _partnerOf(m) || num(m.vipSlots) > 0) return;
    openModal('👫 כרטיסייה משותפת - ' + m.name, `
        <p style="color:var(--text-light);margin-bottom:12px">עם מי ${escHtml(m.name)} משתף/ת את הכרטיסייה? היתרה תהיה אחת לשניהם, וכל אחד נכנס עם הכרטיס או האפליקציה שלו.</p>
        <input type="text" id="share-q" placeholder="🔍 שם או טלפון" oninput="renderSharePick('${id}')" style="width:100%;padding:12px;border-radius:10px;border:1px solid #ddd;font-size:1rem;margin-bottom:10px">
        <div id="share-list"></div>`);
    renderSharePick(id);
    setTimeout(() => document.getElementById('share-q')?.focus(), 300);
}
function renderSharePick(id) {
    const q = (document.getElementById('share-q')?.value || '').trim().toLowerCase(), qd = q.replace(/\D/g, '');
    const list = document.getElementById('share-list');
    if (!list) return;
    if (q.length < 2) { list.innerHTML = '<p style="color:var(--text-light)">הקלידו לפחות 2 אותיות או ספרות</p>'; return; }
    const found = getMembers().filter(x => x.id !== id && !_partnerOf(x) && !(num(x.vipSlots) > 0)
        && (String(x.name || '').toLowerCase().includes(q) || (qd.length >= 3 && String(x.phone || '').replace(/\D/g, '').includes(qd)))).slice(0, 15);
    list.innerHTML = found.length ? found.map(x => `<button class="btn btn-secondary btn-block" style="margin-bottom:6px;text-align:right" onclick="shareCard('${id}', '${escJsAttr(x.id)}')">${escHtml(x.name)} · ${escHtml(x.phone || '')}${num(x.balance) ? ' · ' + entriesText(num(x.balance)) : ''}</button>`).join('')
        : '<p style="color:var(--text-light)">לא נמצא. חבר שכבר משתף כרטיסייה, או שיש לו כניסה חופשית, לא מופיע כאן.</p>';
}
async function shareCard(holderId, partnerId) {
    const h = getMembers().find(x => x.id === holderId), p = getMembers().find(x => x.id === partnerId);
    if (!h || !p || h.id === p.id || _partnerOf(h) || _partnerOf(p) || num(h.vipSlots) > 0 || num(p.vipSlots) > 0) { showToast('אי אפשר לשתף את הכרטיסייה הזו'); return; }
    const moved = num(p.balance);
    if (!(await askYes(`לשתף את הכרטיסייה של ${h.name} עם ${p.name}?\n\nהיתרה תהיה אחת לשניהם: ${entriesText(num(h.balance) + moved)}.` + (moved ? `\n${entriesText(moved)} של ${p.name} יעברו לכרטיסייה המשותפת.` : ''), 'שיתוף'))) return;
    const pair = generateId(), hRef = _db.collection('members').doc(h.id), pRef = _db.collection('members').doc(p.id);
    let took = moved;
    try {
        await _db.runTransaction(async tx => {   // the partner's entries as they are now (a door scan may have just taken one)
            const pd = await tx.get(pRef);
            took = Math.max(0, num(pd.exists && pd.data().balance));
            tx.update(hRef, { sharedPair: pair, sharedHolder: true, ...(took ? { balance: firebase.firestore.FieldValue.increment(took) } : {}) });
            tx.update(pRef, { sharedPair: pair, sharedHolder: firebase.firestore.FieldValue.delete(), balance: 0 });
        });
    } catch (e) { console.error('share', e && e.code); tellUser('⚠️ השיתוף לא נשמר. אפשר לנסות שוב.'); return; }
    Object.assign(h, { sharedPair: pair, sharedHolder: true, balance: num(h.balance) + took });
    Object.assign(p, { sharedPair: pair, balance: 0 }); delete p.sharedHolder;
    _logMemberAction(h.id, `👫 כרטיסייה משותפת עם ${p.name}` + (took ? ` (עברו אליה ${entriesText(took)} שלו/ה)` : ''));
    _logMemberAction(p.id, `👫 כרטיסייה משותפת עם ${h.name}, רשומה עליו/ה` + (took ? ` (${entriesText(took)} עברו אליה)` : ''));
    showToast('הכרטיסייה משותפת ✓');
    showMemberDetails(holderId);
}
async function unshareCard(id) {
    const m = getMembers().find(x => x.id === id), p = _partnerOf(m);
    if (!m || !p) return;
    const h = m.sharedHolder ? m : p, o = h === m ? p : m;
    if (!(await askYes(`לבטל את הכרטיסייה המשותפת של ${h.name} ו${o.name}?\n\nהיתרה (${entriesText(num(h.balance))}) נשארת אצל ${h.name}, ול${o.name} לא תהיה יתרה.`, 'ביטול השיתוף', 'חזרה'))) return;
    const del = firebase.firestore.FieldValue.delete(), b = _db.batch();
    b.update(_db.collection('members').doc(h.id), { sharedPair: del, sharedHolder: del });
    b.update(_db.collection('members').doc(o.id), { sharedPair: del, sharedHolder: del });
    _saved(b.commit(), 'ביטול השיתוף');
    for (const x of [h, o]) { delete x.sharedPair; delete x.sharedHolder; }
    _logMemberAction(h.id, `👫 ביטול כרטיסייה משותפת עם ${o.name} (היתרה נשארה כאן)`);
    _logMemberAction(o.id, `👫 ביטול כרטיסייה משותפת עם ${h.name} (היתרה נשארה אצלו/ה)`);
    showToast('השיתוף בוטל ✓');
    showMemberDetails(id);
}

function showEditBalance(id) {
    const member = getMembers().find(m => m.id === id);
    if (!member) return;
    openModal('עריכת יתרת כניסות - ' + member.name, `
        <p style="color:var(--text-light);margin-bottom:16px">יתרה נוכחית: <strong>${_balanceOf(member)} כניסות</strong>${_partnerOf(member) ? ' (משותפת עם ' + escHtml(_partnerOf(member).name) + ')' : ''}</p>
        <div class="form-group">
            <label>יתרה חדשה</label>
            <input type="number" id="edit-balance-val" value="${_balanceOf(member)}" min="0">
        </div>
        <button class="btn btn-primary btn-block" onclick="saveEditedBalance('${id}')">שמור</button>
    `);
    setTimeout(() => document.getElementById('edit-balance-val')?.select(), 200);
}

function saveEditedBalance(id) {
    const val = parseInt(document.getElementById('edit-balance-val').value, 10);
    if (isNaN(val) || val < 0) { showToast('יתרה לא תקינה'); return; }
    const member = getMembers().find(m => m.id === id);
    if (!member) return;
    const oldVal = _balanceOf(member);
    if (val !== oldVal) {
        _changeBalance(member, val - oldVal, {}, 'עדכון היתרה של ' + member.name);
        _logShared(member, `✏️ עריכת יתרה במשרד: ${oldVal} ← ${val}`);
    }
    closeModal();
    showToast('יתרה עודכנה ✓');
}

// The card link by SMS from the club's Micropay sender (the Worker reads the phone; the staff member's own number never shows)
async function sendMemberSms(id) {
    const member = getMembers().find(m => m.id === id);
    if (!member) return;
    if (!member.phone) { showToast('לא קיים מספר טלפון למשתתף זה'); return; }
    if (!(await askYes('לשלוח ל' + member.name + ' SMS עם הקישור לכרטיסייה?\n\nההודעה יוצאת ממיקרופיי בשם המועדון, בלי המספר שלך.', 'שליחה'))) return;
    try {
        const user = _adminApp().auth().currentUser;
        if (!user) throw new Error('צריך להתחבר מחדש');
        const r = await fetch('https://club-contest-api.contest-api.workers.dev/api/club/card-sms', { method: 'POST', cache: 'no-store',
            headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ memberId: id }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'השליחה נכשלה');
        _logMemberAction(id, '✉️ נשלח קישור לכרטיסייה ב-SMS');
        showToast('ה-SMS נשלח ✓');
    } catch (e) { tellUser('⚠️ ' + (e.message || 'השליחה נכשלה')); }
}

function sendMemberLink(id) {
    const member = getMembers().find(m => m.id === id);
    if (!member) return;
    const url = getUserUrl(id);
    const digits = (member.phone || '').replace(/\D/g, '');
    const intlPhone = digits.replace(/^0/, '972');
    if (!intlPhone) { showToast('לא קיים מספר טלפון למשתתף זה'); return; }
    const text = encodeURIComponent(`שלום ${member.name}, הנה הקישור לכרטיסייה האישית שלך במועדון:\n${url}\n\nאפשר להוסיף אותו למסך הבית בטלפון לגישה מהירה.`);
    window.open(`https://wa.me/${intlPhone}?text=${text}`, '_blank');
}

function showMemberQR(id) {
    const member = getMembers().find(m => m.id === id);
    if (!member) return;

    const url = getUserUrl(member.id);
    openModal('QR - ' + member.name, `
        <div class="qr-display">
            <div id="qr-canvas-display" style="display:flex;justify-content:center"></div>
            <p style="margin-top:10px;color:var(--text-light)">סרוק כדי לבצע צ'ק-אין, או לצפייה ביתרה האישית</p>
        </div>
    `);

    setTimeout(() => {
        generateQRCode('qr-canvas-display', url);
    }, 100);
}

// ===== PAYMENTS =====
function renderPayments() {
    const payments = getPayments();
    const members = getMembers();
    const search = plainText(document.getElementById('search-payments').value);

    let filtered = payments.map(p => {
        const member = members.find(m => m.id === p.memberId);
        return { ...p, memberName: member ? member.name : 'לא ידוע' };
    });

    if (search) {
        filtered = filtered.filter(p => plainText(p.memberName).includes(search));
    }

    filtered.sort((a, b) => new Date(b.date) - new Date(a.date));

    const list = document.getElementById('payments-list');
    if (filtered.length === 0) {
        list.innerHTML = '<div style="text-align:center;padding:40px;color:#b2bec3;">אין רכישות כניסות עדיין</div>';
        return;
    }

    list.innerHTML = filtered.map(p => `
        <div class="card">
            <div class="card-info">
                <h4>${escHtml(p.memberName)}</h4>
                <p>${formatDate(new Date(p.date))} · ${num(p.quantity)} כניסות${p.wantsInvoice ? ' · <span class="badge badge-warning">🧾 חשבונית</span>' : ''}</p>
            </div>
            <div class="card-actions">
                <span style="font-weight:700;font-size:1.1rem;color:var(--success)">₪${num(p.amount)}</span>
                <button class="btn btn-secondary" style="padding:6px 10px;font-size:0.85rem" onclick="cancelPayment('${escHtml(p.id)}')">ביטול</button>
            </div>
        </div>
    `).join('');
}

function filterPayments() { renderPayments(); }

function showAddPayment() {
    const members = getMembers();
    if (members.length === 0) {
        showToast('הוסף חברי מועדון קודם');
        return;
    }

    const bookletPrice = parseFloat(DB.getSetting('singlePrice', '0')) || 0;
    openModal('הוספת כניסות', `
        <div class="form-group">
            <label>משתתף</label>
            <select id="pay-member" onchange="updatePayCalc()">
                <option value="">בחר משתתף</option>
                ${members.map(m => `<option value="${escHtml(m.id)}">${escHtml(m.name)} (${_balanceOf(m)} כניסות${_partnerOf(m) ? ', משותפת' : ''})</option>`).join('')}
            </select>
        </div>
        <div class="form-group">
            <label>כמות כניסות</label>
            <input type="number" id="pay-quantity" value="11" min="1" max="100" oninput="updatePayCalc()">
        </div>
        <div class="form-group">
            <label>אמצעי תשלום</label>
            <div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:6px">
                <label style="display:flex;align-items:center;gap:6px;font-weight:400;cursor:pointer">
                    <input type="radio" name="pay-method" value="cash" checked onchange="onPayMethodChange()"> 💵 מזומן
                </label>
                <label style="display:flex;align-items:center;gap:6px;font-weight:400;cursor:pointer">
                    <input type="radio" name="pay-method" value="credit" onchange="onPayMethodChange()"> 💳 אשראי
                </label>
                <label style="display:flex;align-items:center;gap:6px;font-weight:400;cursor:pointer">
                    <input type="radio" name="pay-method" value="punchcard" onchange="onPayMethodChange()"> 🎟️ מכרטיסייה ישנה
                </label>
            </div>
            <label id="pay-invoice-row" style="display:flex;align-items:center;gap:6px;font-weight:400;cursor:pointer;margin-top:10px">
                <input type="checkbox" id="pay-invoice"> 🧾 מעוניין בחשבונית
            </label>
        </div>
        <div id="pay-calc-display" style="background:#f0eeff;border-radius:10px;padding:10px 14px;margin-bottom:12px;font-weight:600;color:var(--primary)">
            ${bookletPrice > 0 ? `סה"כ לתשלום: ₪${bookletPrice}` : 'הגדר מחיר כרטיסייה בהגדרות'}
        </div>
        <div class="form-group">
            <label>הערה (אופציונלי)</label>
            <input type="text" id="pay-note" maxlength="300" placeholder="לדוגמה: הועבר בבנק דיסקונט">
        </div>
        <button class="btn btn-success btn-block" onclick="addPayment()">אישור והוספת כניסות</button>
    `);
}

// Old punch card: clear the quantity so staff types what's left on the paper card;
// back to cash/credit: refill the usual 11 if the field was left empty.
function onPayMethodChange() {
    const isPunch = document.querySelector('input[name="pay-method"]:checked')?.value === 'punchcard';
    const q = document.getElementById('pay-quantity');
    if (q) {
        if (isPunch) { q.value = ''; q.focus(); }
        else if (!q.value) q.value = '11';
    }
    updatePayCalc();
}

function updatePayCalc() {
    const qty = parseInt(document.getElementById('pay-quantity')?.value || '11', 10);
    const bookletPrice = parseFloat(DB.getSetting('singlePrice', '0')) || 0;
    const amount = bookletPrice; // fixed card price, whatever the number of entries
    const display = document.getElementById('pay-calc-display');
    const isPunch = document.querySelector('input[name="pay-method"]:checked')?.value === 'punchcard';
    const invRow = document.getElementById('pay-invoice-row');
    if (invRow) invRow.style.display = isPunch ? 'none' : 'flex';
    if (display && isPunch) {
        const m = getMembers().find(x => x.id === document.getElementById('pay-member')?.value);
        display.textContent = '🎟️ העברה מכרטיסייה ישנה — ללא תשלום (הזן כמה כניסות נשארו בכרטיסייה)'
            + (m && m.punchCardMigrated != null ? ` ⚠ למשתתף זה כבר הועברה כרטיסייה (${num(m.punchCardMigrated)} כניסות)` : '');
    } else if (display) {
        display.textContent = bookletPrice > 0
            ? `סה"כ לתשלום: ₪${amount}`
            : 'הגדר מחיר כרטיסייה בהגדרות';
    }
}

function showAddPaymentFor(memberId) {
    showAddPayment();
    setTimeout(() => {
        const sel = document.getElementById('pay-member');
        if (sel) sel.value = memberId;
    }, 100);
}

function showAddEntriesFor(memberId) { showAddPaymentFor(memberId); }

let _paying = false;   // a second tap while a question is open must not sell twice
async function addPayment() {
    if (_paying) return;
    _paying = true;
    try { await _addPayment(); } finally { _paying = false; }
}
async function _addPayment() {
    const memberId = document.getElementById('pay-member').value;
    const quantity = parseInt(document.getElementById('pay-quantity').value, 10);
    const note = document.getElementById('pay-note').value.trim();
    const paymentMethod = document.querySelector('input[name="pay-method"]:checked')?.value || 'cash';
    const wantsInvoice = !!document.getElementById('pay-invoice')?.checked;

    if (!memberId) { showToast('בחר משתתף'); return; }
    if (!quantity || quantity < 1 || quantity > 100) { showToast('נא להזין מספר כניסות (1–100)'); return; }

    if (paymentMethod === 'punchcard') {
        // Transfer from an old paper punch card: no payment, same record as the scan-screen swap.
        let m = getMembers().find(x => x.id === memberId);
        if (!m) return;
        if (m.punchCardMigrated != null && !(await askYes(`למשתתף זה כבר הועברה כרטיסייה (${num(m.punchCardMigrated)} כניסות). להוסיף שוב?`))) return;
        _changeBalance(m, quantity, { punchCardMigrated: quantity, punchCardMigratedAt: new Date().toISOString() }, 'העברת הכניסות של ' + m.name);
        _logShared(m, `🎟️ העברה מכרטיסייה: ${quantity} כניסות`);
        // Open the member's card (NFC assign is there; X returns to the main screen).
        showToast(`הועברו ${quantity} כניסות מכרטיסייה ישנה ✓`);
        showMemberDetails(memberId);
        return;
    }

    const bookletPrice = parseFloat(DB.getSetting('singlePrice', '0')) || 0;
    const amount = bookletPrice; // fixed card price, whatever the number of entries
    const member = getMembers().find(m => m.id === memberId);
    if (!member) { showToast('משתתף לא נמצא'); return; }
    if (!(amount > 0) && !(await askYes('לא הוגדר מחיר לכרטיסייה בהגדרות.\nלרשום את המכירה ב-0 ₪?', 'לרשום ב-0 ₪'))) return;

    const payment = {
        id: generateId(),
        memberId,
        quantity,
        amount,
        paymentMethod,
        note,
        terminal: DB.getSetting('terminalName', 'ראשי'),
        date: new Date().toISOString()
    };
    if (wantsInvoice) payment.wantsInvoice = true;
    if (_cardOf(member).id !== member.id) payment.card = _cardOf(member).id;   // a shared punch card: whose entries these are
    _changeBalance(member, quantity, {}, 'המכירה של ' + member.name, b => b.set(_db.collection('payments').doc(payment.id), payment));
    const partner = _partnerOf(member);
    if (partner) _logMemberAction(partner.id, `💳 רכישה בכרטיס של ${member.name}: ${entriesText(quantity)} (יתרה משותפת)`);

    closeModal();
    showToast(`נוספו ${quantity} כניסות ✓`);
}

// A sale or an entry recorded by mistake. The record is kept, marked canceledAt (the rules refuse a second cancel).
async function cancelPayment(id) {
    const p = getPayments().find(x => x.id === id);
    const m = p && getMembers().find(x => x.id === p.memberId);
    if (!p) return;
    const paidCard = p && p.card && getMembers().find(x => x.id === p.card);
    const back = m ? Math.min(num((paidCard || _cardOf(m)).balance), num(p.quantity)) : 0;
    if (!(await askYes(`לבטל את המכירה${m ? ' של ' + m.name : ''}?\n${entriesText(p.quantity)} · ₪${num(p.amount)}\n\n`
        + (m ? `מהיתרה יירדו ${entriesText(back)}.${back < num(p.quantity) ? ' (השאר כבר נוצלו)' : ''}` : 'המשתתף כבר נמחק.'), 'ביטול המכירה', 'חזרה'))) return;
    const now = new Date().toISOString(), ref = _db.collection('payments').doc(id);
    if (m) {
        _changeBalance(m, -back, {}, 'ביטול המכירה של ' + m.name, b => b.update(ref, { canceledAt: now }), p.card);
        _logShared(m, `↩️ ביטול מכירה: ${entriesText(p.quantity)} · ₪${num(p.amount)}`);
    } else _saved(ref.update({ canceledAt: now }), 'ביטול המכירה');
    _afterCancel(m, 'המכירה בוטלה ✓');
}
async function cancelCheckin(id) {
    const c = getCheckins().find(x => x.id === id);
    const m = c && getMembers().find(x => x.id === c.memberId);
    if (!m) return;
    const back = c.entryType === 'couple' ? 2 : c.entryType === 'single' ? 1 : 0;
    if (!(await askYes(`לבטל את הכניסה של ${m.name}?\n${formatDateTime(new Date(c.timestamp))}\n\n`
        + (back ? `ליתרה יחזרו ${entriesText(back)}.` : 'כניסת יום ההולדת תחזור להיות זמינה.'), 'ביטול הכניסה', 'חזרה'))) return;
    _changeBalance(m, back, c.entryType === 'birthday' ? { lastBirthdayCheckinWeek: '' } : {}, 'ביטול הכניסה של ' + m.name, (b, ref) => {
        b.update(_db.collection('checkins').doc(id), { canceledAt: new Date().toISOString() });
        b.delete(ref.collection('checkins').doc(id));
    }, c.card);
    _logShared(m, '↩️ ביטול כניסה' + (back ? `: הוחזרו ${entriesText(back)}` : ''));
    _afterCancel(m, 'הכניסה בוטלה ✓');
}
function _afterCancel(m, msg) {
    showToast(msg);
    _lastCheckinMemberId = null;
    if (document.getElementById('checkin-overlay')?.style.display === 'block') hideCheckinOverlay();
    if (m && document.getElementById('modal-overlay').classList.contains('visible')) setTimeout(() => { showMemberDetails(m.id); switchMemberDetailsTab('history'); }, 300);
    setTimeout(_onDataChange, 300);
}
// This member's latest entry tonight (the last 10 hours), or undefined
function _tonight(memberId) {
    const from = Date.now() - 10 * 3600e3;
    return getCheckins().filter(c => c.memberId === memberId && new Date(c.timestamp).getTime() > from)
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
}
const _hhmm = t => new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });

// ===== CHECK-IN =====
function switchCheckinTab(tab) {
    document.querySelectorAll('.checkin-tabs .tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.checkin-tab-content').forEach(c => c.classList.remove('active'));
    document.querySelector(`.checkin-tabs .tab-btn:nth-child(${tab === 'qr' ? 1 : tab === 'nfc' ? 2 : 3})`).classList.add('active');
    document.getElementById('checkin-' + tab).classList.add('active');
    hideCheckinResult();

    if (tab !== 'qr') stopQrScanner();
    if (tab !== 'nfc') stopNfc();
    if (tab === 'manual') renderCheckinMembers();
}

function renderCheckinMembers() {
    const members = getMembers();
    const search = document.getElementById('manual-checkin-search')?.value || '';
    const filtered = members.filter(m => memberMatches(m, search));
    const list = document.getElementById('checkin-members-list');

    list.innerHTML = filtered.map(m => `
        <div class="card">
            <div style="display:flex;align-items:center;gap:12px;flex:1;cursor:pointer" onclick="showMemberDetails('${m.id}')">
                ${avatarHtml(m)}
                <div class="card-info">
                    <h4>${escHtml(m.name)}</h4>
                    <p>${escHtml(m.phone)}</p>
                </div>
            </div>
            <div class="card-actions">
                <button class="btn btn-success" onclick="doCheckin('${m.id}',true)">✓ כניסה</button>
            </div>
        </div>
    `).join('');
}

function filterCheckinMembers() { renderCheckinMembers(); }

let _checkinOverlayMemberId = null;
let _lastCheckinMemberId = null;
let _lastCheckinMemberTs = 0;

// The free birthday entry is turned off for now (owner, 2026-12-05). true turns it back on.
const BIRTHDAY_ENTRY = false;

function getBirthdayWeekStart(member) {
    if (!BIRTHDAY_ENTRY || !member.birthDate) return null;
    const [, bm, bd] = member.birthDate.split('-').map(Number);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // Check the birthday occurrence in the previous/current/next calendar year,
    // since a birthday week can straddle Dec 31 / Jan 1.
    for (const yearOffset of [-1, 0, 1]) {
        const bday = new Date(today.getFullYear() + yearOffset, bm - 1, bd);
        const weekStart = new Date(bday);
        weekStart.setDate(bday.getDate() - ((bday.getDay() + 1) % 7));
        weekStart.setHours(0, 0, 0, 0);
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekStart.getDate() + 6);
        weekEnd.setHours(23, 59, 59, 999);
        if (today >= weekStart && today <= weekEnd) return formatDateFile(weekStart);
    }
    return null;
}

function performBirthdayCheckin(memberId) {
    hideCheckinOverlay();
    const member = getMembers().find(m => m.id === memberId);
    if (!member) { showCheckinResult('משתתף לא נמצא', false); restartQrScannerIfActive(); return; }

    const weekStart = getBirthdayWeekStart(member);
    if (!weekStart || member.lastBirthdayCheckinWeek === weekStart) {
        showCheckinResult('כניסת יום ההולדת כבר נוצלה השנה', false);
        restartQrScannerIfActive();
        return;
    }

    const checkin = {
        id: generateId(),
        memberId,
        entryType: 'birthday',
        terminal: DB.getSetting('terminalName', 'ראשי'),
        timestamp: new Date().toISOString()
    };
    _saveEntry(member, 0, { lastBirthdayCheckinWeek: weekStart }, checkin);
    _logMemberAction(memberId, '🎂 כניסת יום הולדת חינם');

    showCheckinResult(`🎂 מזל טוב ${member.name}! כניסת יום הולדת חינם`, true);
    showToast('כניסת יום הולדת בוצעה ✓');

    if (document.getElementById('page-checkin').classList.contains('active')) {
        renderCheckinMembers();
    }

    if (_nfcAvailable()) setTimeout(startNfc, 300);
    restartQrScannerIfActive();
}

// byHand: a staff member tapped a button. Only a scan can repeat by itself, so only a scan waits 5 seconds.
function doCheckin(memberId, byHand) {
    if (_checkinOverlayMemberId) return;
    const now = Date.now();
    if (!byHand && memberId === _lastCheckinMemberId && now - _lastCheckinMemberTs < 5000) {
        // The same code again right away: not counted twice, and say so instead of looking frozen
        const just = _tonight(memberId);
        if (just && now - (_lastNfcDupToast || 0) > 2500) { _lastNfcDupToast = now; showToast('הכניסה כבר נרשמה ב-' + _hhmm(just.timestamp)); }
        restartQrScannerIfActive();
        return;
    }
    _lastCheckinMemberId = memberId;
    _lastCheckinMemberTs = now;
    const member = getMembers().find(m => m.id === memberId);
    if (!member) { showCheckinResult('משתתף לא נמצא', false); restartQrScannerIfActive(); return; }

    if ((member.vipSlots || 0) > 0) {
        doVipCheckin(member);
        return;
    }

    const balance = _balanceOf(member);
    const birthdayWeekStart = getBirthdayWeekStart(member);
    const birthdayAvailable = !!birthdayWeekStart && member.lastBirthdayCheckinWeek !== birthdayWeekStart;

    const overlay = document.getElementById('checkin-overlay');
    if (!overlay) {
        // fallback for cached old index.html
        if (balance <= 0 && birthdayAvailable) { performBirthdayCheckin(memberId); return; }
        showCheckinResult(balance <= 0 ? `✕ אין יתרה — יש להוסיף כניסות` : `✓ ${member.name}`, balance > 0);
        return;
    }

    _checkinOverlayMemberId = memberId;
    document.getElementById('co-avatar').innerHTML = avatarHtml(member, 120);
    document.getElementById('co-name').textContent = member.name;

    const birthdayEl = document.getElementById('co-birthday');
    if (birthdayWeekStart) {
        const [, bm, bd] = member.birthDate.split('-').map(Number);
        birthdayEl.style.display = 'block';
        birthdayEl.textContent = birthdayAvailable
            ? `🎂 יום ההולדת שלו/שלה ב-${bd}.${bm} — מגיעה כניסה חופשית!`
            : `🎂 יום ההולדת שלו/שלה ב-${bd}.${bm} (כניסת יום ההולדת כבר נוצלה השנה)`;
    } else {
        birthdayEl.style.display = 'none';
    }

    document.getElementById('co-balance').innerHTML = balance <= 0
        ? `<span style="color:var(--danger);font-weight:700">אין יתרת כניסות</span>`
        : `<span style="color:var(--text-light)">יתרה: </span><strong>${entriesText(balance)}</strong>`;
    const before = _tonight(memberId);
    if (before) {
        document.getElementById('co-balance').innerHTML = `<div role="alert" style="background:#c8202f;color:#fff;font-weight:700;border-radius:12px;padding:12px;margin-bottom:10px">⚠ כבר נכנס/ה בשעה ${_hhmm(before.timestamp)}${before.entryType === 'couple' ? ' (זוגית)' : ''}
            <button class="btn btn-secondary btn-block" style="margin-top:10px;padding:10px" onclick="cancelCheckin('${escHtml(before.id)}')">ביטול הכניסה הקודמת</button></div>` + document.getElementById('co-balance').innerHTML;
    }
    const marathon = num(member.marathonSlots), today = new Date().toISOString().split('T')[0];
    const ran = getGuestCheckins().find(gc => gc.refId === memberId && gc.date === today && gc.type === 'marathon');
    if (marathon > 0) document.getElementById('co-balance').innerHTML += `<div style="color:var(--success);font-weight:700;margin-top:6px">🏃 ברשימת המרתון (עד ${marathon})${ran ? ' · כבר סומנה הגעה: ' + num(ran.count) : ''}</div>`;
    if (typeof _delRequests !== 'undefined' && _delRequests.some(r => r.memberId === memberId)) {
        document.getElementById('co-balance').innerHTML += `<div style="color:var(--danger);font-weight:700;margin-top:6px">⚠ המשתתף ביקש למחוק את הכרטיס (ממתין לטיפול בהגדרות)</div>`;
    }

    document.getElementById('co-actions').innerHTML = `
        ${marathon > 0 && !ran ? [1, 2, 3].filter(n => n <= marathon).map(n => `<button class="btn btn-success btn-block" style="padding:18px;font-size:1.2rem" onclick="hideCheckinOverlay();markMarathonArrival('${memberId}',${n});restartQrScannerIfActive()">🏃 כניסת מרתון חינם (${n})</button>`).join('') : ''}
        ${!member.nfcTag ? `<button class="btn btn-warning btn-block" style="padding:18px;font-size:1.2rem" onclick="hideCheckinOverlay();showPunchCardSwap('${memberId}')">🎟️ החלפת כרטיסייה לכרטיס NFC</button>` : ''}
        ${birthdayAvailable ? `<button class="btn btn-warning btn-block" style="padding:18px;font-size:1.2rem" onclick="performBirthdayCheckin('${memberId}')">🎂 כניסת יום הולדת (חינם)</button>` : ''}
        ${balance > 0 ? `
        <button class="btn btn-primary btn-block" style="padding:18px;font-size:1.2rem" onclick="performCheckinFromOverlay('single')">כניסה בודדת (−1)</button>
        <button class="btn btn-secondary btn-block" style="padding:18px;font-size:1.2rem" onclick="performCheckinFromOverlay('couple')" ${balance < 2 ? 'disabled' : ''}>כניסה זוגית (−2)</button>
        ` : ''}
        <button class="btn btn-success btn-block" style="padding:14px;font-size:1rem" onclick="hideCheckinOverlay();showAddEntriesFor('${memberId}')">➕ הוספת כניסות</button>
        <button class="btn btn-secondary btn-block" style="padding:14px;font-size:1rem" onclick="hideCheckinOverlay();showMemberDetails('${memberId}')">👤 כרטיס המשתמש</button>
    `;

    overlay.style.display = 'block';
}

function hideCheckinOverlay() {
    document.getElementById('checkin-overlay').style.display = 'none';
    _lastCheckinMemberTs = Date.now();
    _lastNfcSerialTs = Date.now();
    _checkinOverlayMemberId = null;
}

function closeCheckinOverlay() {
    hideCheckinOverlay();
}

async function performCheckinFromOverlay(entryType) {
    const mid = _checkinOverlayMemberId, before = _tonight(mid);
    // A second entry the same evening (one card, two people) is allowed, but only after a clear yes
    if (before) {
        const m = getMembers().find(x => x.id === mid), cost = entryType === 'couple' ? 2 : 1;
        if (!(await askYes(`⚠️ ${m ? m.name : 'המשתתף'} כבר נכנס/ה הערב בשעה ${_hhmm(before.timestamp)} (${before.entryType === 'couple' ? 'זוגית' : 'בודדת'}).\n\nלאשר כניסה נוספת? ${cost === 2 ? 'יירדו עוד 2 כניסות' : 'תרד עוד כניסה אחת'} מהיתרה.`, 'כניסה נוספת', 'ביטול'))) return;
        if (_checkinOverlayMemberId !== mid) return;
    }
    hideCheckinOverlay();
    performCheckin(mid, entryType);
}

// The entry and what it costs are saved together
function _saveEntry(member, delta, fields, checkin) {
    _changeBalance(member, delta, fields, 'הכניסה של ' + member.name, (b, ref) => {
        b.set(_db.collection('checkins').doc(checkin.id), checkin);
        b.set(ref.collection('checkins').doc(checkin.id), checkin);
    });
}

function performCheckin(memberId, entryType) {
    const member = getMembers().find(m => m.id === memberId);
    if (!member) {
        closeModal();
        showCheckinResult('משתתף לא נמצא', false);
        restartQrScannerIfActive();
        return;
    }

    const cost = entryType === 'couple' ? 2 : 1;
    const balance = _balanceOf(member);

    if (balance < cost) {
        showCheckinResult(`✕ אין מספיק יתרה (נדרש ${cost}, יש ${balance})`, false);
        restartQrScannerIfActive();
        return;
    }

    const newBalance = balance - cost;

    const checkin = {
        id: generateId(),
        memberId,
        entryType,
        terminal: DB.getSetting('terminalName', 'ראשי'),
        timestamp: new Date().toISOString()
    };
    if (_cardOf(member).id !== member.id) checkin.card = _cardOf(member).id;   // taken from a shared punch card
    _saveEntry(member, -cost, {}, checkin);

    let msg = `✓ ${member.name} נכנס/ה בהצלחה! (${entryType === 'couple' ? 'זוגית' : 'בודדת'})\n${newBalance === 1 ? 'נותרה כניסה אחת' : 'נותרו ' + newBalance + ' כניסות'}`;
    if (newBalance <= 0) msg += '\n⚠ זו הכניסה האחרונה - יש להוסיף כניסות';
    else if (newBalance <= 2) msg += '\n⚠ יתרה נמוכה';

    showCheckinResult(msg, true);
    showToast('צ\'ק-אין בוצע ✓');

    if (document.getElementById('page-checkin').classList.contains('active')) {
        renderCheckinMembers();
    }

    // Restart NFC automatically for the next person
    if (_nfcAvailable()) setTimeout(startNfc, 300);
    restartQrScannerIfActive();
}

let _checkinResultTimer = null, _scanProblemOpen = false;
function showCheckinResult(msg, success) {
    // The line below is on the check-in page only. Cards are read on every page, so elsewhere a problem gets a box of its own
    if (!success && !document.getElementById('page-checkin').classList.contains('active')) {
        if (_scanProblemOpen) return;
        _scanProblemOpen = true;
        tellUser(msg).then(() => { _scanProblemOpen = false; _lastNfcSerialTs = Date.now(); });
        return;
    }
    const el = document.getElementById('checkin-result');
    el.hidden = false;
    el.className = 'checkin-result ' + (success ? 'success' : 'error');
    el.textContent = msg;
    clearTimeout(_checkinResultTimer);
    _checkinResultTimer = setTimeout(hideCheckinResult, 4000);
}

function hideCheckinResult() {
    document.getElementById('checkin-result').hidden = true;
}

// ===== QR SCANNER =====
let qrStream = null;
let _lastBadQr = 0;

function startQrScanner() {
    const video = document.getElementById('qr-video');
    const readerBox = document.getElementById('qr-reader');

    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        .then(stream => {
            qrStream = stream;
            video.srcObject = stream;
            video.style.display = 'block';
            readerBox.style.display = 'none';
            video.play();
            scanQrFrame();
        })
        .catch(() => {
            showToast('לא ניתן לגשת למצלמה');
        });
}

function scanQrFrame() {
    if (!qrStream) return;
    const video = document.getElementById('qr-video');
    const canvas = document.getElementById('qr-canvas');
    const ctx = canvas.getContext('2d');

    if (video.readyState === video.HAVE_ENOUGH_DATA) {
        const k = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));   // a big picture makes the whole phone slow
        canvas.width = Math.round(video.videoWidth * k);
        canvas.height = Math.round(video.videoHeight * k);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

        if (typeof jsQR !== 'undefined') {
            const code = jsQR(imageData.data, imageData.width, imageData.height);
            if (code) {
                const memberId = extractMemberIdFromText(code.data);
                if (memberId) {
                    stopQrScanner();
                    doCheckin(memberId);
                    return;
                }
                if (Date.now() - _lastBadQr > 4000) { _lastBadQr = Date.now(); showCheckinResult('✕ זה לא קוד כניסה של המועדון', false); }
            }
        }
    }
    setTimeout(scanQrFrame, 120);   // leaves the phone free for taps between two looks
}

function stopQrScanner() {
    if (qrStream) {
        qrStream.getTracks().forEach(t => t.stop());
        qrStream = null;
    }
    const video = document.getElementById('qr-video');
    video.style.display = 'none';
    document.getElementById('qr-reader').style.display = 'block';
}

// Resume scanning for the next person after a QR-triggered check-in finishes
function restartQrScannerIfActive() {
    if (!qrStream && document.getElementById('checkin-qr')?.classList.contains('active')) {
        setTimeout(startQrScanner, 300);
    }
}

// ===== NFC =====
let nfcAbortController = null;
let _lastNfcSerial = null;
let _lastNfcSerialTs = 0;
let _lastNfcDupToast = 0;
let _lastNfcBad = false;   // the last card was refused (cancelled, replaced, unknown): no entry to protect, so its reason shows again, not "wait"

// The same card again within 5 s of the last read (or of closing the member): not counted twice. true = skip this read
function _nfcRepeat(serial) {
    const now = Date.now();
    if (_scanProblemOpen) return true;
    if (serial != null && serial === _lastNfcSerial && now - _lastNfcSerialTs < (_lastNfcBad ? 2000 : 5000)) {
        // say so instead of looking frozen
        if (!_lastNfcBad && now - _lastNfcDupToast > 2500) { _lastNfcDupToast = now; showToast('הכרטיס הזה נסרק לפני רגע - המתן כמה שניות לסריקה חוזרת'); }
        return true;
    }
    _lastNfcSerial = serial;
    _lastNfcSerialTs = now;
    _lastNfcBad = false;
    return false;
}

function _nfcMessageTexts(message) {
    const out = [];
    for (const record of message.records) {
        if (record.recordType === 'url' || record.recordType === 'text') {
            try { out.push(new TextDecoder(record.encoding || 'utf-8').decode(record.data)); } catch {}
        }
    }
    return out;
}

// Each written card carries a random token (&c=...) that is also saved in member.nfcTag.
// A card is accepted at the door only while it is still linked: unlinking (nfcTag=null)
// or writing a new card (new token) makes the old card stop working.
// Returns a member id, null (unknown card) or { blocked: message }.
function _nfcCardCheck(texts, serial) {
    for (const text of texts) {
        const id = extractMemberIdFromText(text);
        if (!id) continue;
        const member = getMembers().find(m => m.id === id);
        if (!member) return id;
        if (!member.nfcTag) return { blocked: `הכרטיס של ${member.name} בוטל (לא משויך). יש לשייך כרטיס מחדש.` };
        const want = _nfcToken(member.nfcTag);
        if (want && _nfcToken(text) !== want) return { blocked: `זה כרטיס ישן של ${member.name} שהוחלף בכרטיס חדש. הכרטיס לא בתוקף.` };
        return id;
    }
    if (serial) return getMembers().find(m => m.nfcTag === serial)?.id || null;
    return null;
}

function _nfcToken(text) {
    try { return new URL(text).searchParams.get('c') || null; } catch { return null; }
}

function _newNfcCardUrl(memberId) {
    const token = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    return getUserUrl(memberId) + '&c=' + token;
}

// Shared by the Web NFC and native check-in readers
function _nfcHandleCard(result) {
    _lastNfcBad = !result || !!result.blocked || !getMembers().some(m => m.id === result);
    if (result && result.blocked) {
        showCheckinResult(result.blocked, false);
        if (_nfcAvailable()) setTimeout(startNfc, 300);
    } else if (result) {
        doCheckin(result);
    } else {
        showCheckinResult('כרטיס NFC לא מזוהה. יש לשייך אותו למשתתף תחילה.', false);
        if (_nfcAvailable()) setTimeout(startNfc, 300);
    }
}

function toggleNfc() {
    if (nfcAbortController) {
        stopNfc();
    } else {
        startNfc();
    }
}

function _setNfcUi(active) {
    const topBtn = document.getElementById('top-nfc-btn');
    const btn = document.getElementById('nfc-btn');
    const statusEl = document.getElementById('nfc-status');
    if (topBtn) {
        topBtn.textContent = active ? '📡' : '📵';
        topBtn.classList.toggle('nfc-active', active);
    }
    if (btn) btn.textContent = active ? 'עצור NFC' : 'הפעל NFC';
    if (statusEl) { statusEl.textContent = active ? 'NFC פעיל - קרב כרטיס' : ''; statusEl.style.color = 'var(--success)'; }
}

function startNfc() {
    const statusEl = document.getElementById('nfc-status');

    // Native app: Android scans continuously; iPhone reads one card per tap of the button
    // (iOS shows its own NFC sheet for each scan, so it is never started automatically).
    const nativeNfc = _nativeNfc();
    if (nativeNfc) { _startNfcNative(nativeNfc); return; }

    if (!('NDEFReader' in window)) {
        const inApp = !!(_cap() && typeof _cap().isNativePlatform === 'function' && _cap().isNativePlatform());
        showToast(inApp
            ? 'NFC: רכיב ה-NFC חסר בגרסה הזו של האפליקציה (קוד N2)'
            : /iPhone|iPad|iPod/i.test(navigator.userAgent)
            ? 'NFC באייפון עובד רק באפליקציה "מחול ישראלי" מה-App Store (קוד N1)'
            : 'NFC לא נתמך — נדרש Chrome באנדרואיד');
        return;
    }

    // The old reader is turned off only when the new one is on: in a gap the phone itself takes a card that is still on it and opens its page
    const old = nfcAbortController, ac = new AbortController();
    nfcAbortController = ac;
    if (old) ac.signal.addEventListener('abort', () => old.abort());
    const ndef = new NDEFReader();
    ndef.scan({ signal: ac.signal }).then(() => {
        if (old) old.abort();
        if (nfcAbortController !== ac) return;
        _setNfcUi(true);

        ndef.onreading = event => {
            if (ac.signal.aborted) return;
            const serial = event.serialNumber;
            if (_nfcRepeat(serial)) return;

            _nfcHandleCard(_nfcCardCheck(_nfcMessageTexts(event.message), serial));
        };

        ndef.onreadingerror = () => {
            showToast('הכרטיס לא נקרא. צריך להצמיד שוב.');
        };
    }).catch(err => {
        if (old) old.abort();
        if (nfcAbortController && nfcAbortController !== ac) return;   // a newer reader took over
        const wasIntentional = nfcAbortController === null; // stopNfc() already nulled it
        nfcAbortController = null;
        if (err.name === 'AbortError' && !wasIntentional) {
            // Browser killed NFC externally (screen off, background) — restart automatically
            setTimeout(startNfc, 1500);
        } else {
            _setNfcUi(false);
            if (err.name !== 'AbortError') {
                showToast('שגיאת NFC: ' + (err.message || 'נסה שוב'));
            }
        }
    });
}

function stopNfc() {
    if (nfcAbortController) {
        nfcAbortController.abort();
        nfcAbortController = null;
    }
    _setNfcUi(false);
    const statusEl = document.getElementById('nfc-status');
    if (statusEl) statusEl.textContent = '';
}

let _assignNfcAbort = null;

function cancelAssignNfc() {
    if (_assignNfcAbort) _assignNfcAbort.abort();
    closeModal();
}

// ---- Native NFC inside the iOS app (Capacitor plugin @capgo/capacitor-nfc) ----
// Only active when the app runs natively AND the plugin was added to the iOS project;
// in Chrome / the Android app / any browser this returns null and the Web NFC path is used.
// The native bridge exists only in the app's top window; admin.html usually runs inside the
// office.html iframe, so borrow the parent's (same origin).
function _cap() {
    if (window.Capacitor) return window.Capacitor;
    try { return window.parent !== window ? window.parent.Capacitor || null : null; } catch (e) { return null; }
}

function _nativeNfc() {
    const cap = _cap();
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() && cap.Plugins && cap.Plugins.CapacitorNfc) {
        return cap.Plugins.CapacitorNfc;
    }
    return null;
}

// Continuous check-in scanning with the native plugin: Android app only (on iOS every scan
// would pop the system NFC sheet, so the iPhone keeps relying on the card link).
function _nativeNfcCheckin() {
    const nfc = _nativeNfc();
    const cap = _cap();
    return nfc && cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'android' ? nfc : null;
}

function _nfcAvailable() {
    return ('NDEFReader' in window) || !!_nativeNfcCheckin();
}

// Native start/stop calls run one after another, so a late stop never cancels a newer start.
let _nativeNfcQueue = Promise.resolve();
function _nfcQueue(fn) {
    const p = _nativeNfcQueue.then(fn, fn);
    _nativeNfcQueue = p.catch(() => {});
    return p;
}

// Same "04:a1:b2:..." format as Web NFC's serialNumber, so cards matched by serial keep working
function _nfcSerial(idBytes) {
    if (!Array.isArray(idBytes) || !idBytes.length) return null;
    return idBytes.map(b => (b & 0xff).toString(16).padStart(2, '0')).join(':');
}

function _nfcRecordText(r) {
    const bytes = Array.from((r && r.payload) || []).map(b => b & 0xff);
    const dec = a => new TextDecoder('utf-8').decode(new Uint8Array(a));
    const t = Array.isArray(r && r.type) ? (r.type[0] & 0xff) : null;
    if (t === 0x55) {
        const prefixes = ['', 'http://www.', 'https://www.', 'http://', 'https://'];
        return (prefixes[bytes[0]] || '') + dec(bytes.slice(1));
    }
    if (t === 0x54) return dec(bytes.slice(1 + (bytes[0] & 0x3f)));
    return dec(bytes);
}

function _startNfcNative(nfc) {
    stopNfc();
    const ac = new AbortController();
    nfcAbortController = ac;
    const cap = _cap();
    const isIos = !!(cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'ios');
    // iOS closes its NFC sheet after one card (or ~60s); reflect that in our button
    const endIos = () => { if (nfcAbortController === ac) stopNfc(); };
    if (isIos) setTimeout(endIos, 60000);
    let listener = null;
    const teardown = () => _nfcQueue(async () => {
        try { if (listener) await listener.remove(); } catch (e) { /* ignore */ }
        listener = null;
        try { await nfc.stopScanning(); } catch (e) { /* ignore */ }
    });
    ac.signal.addEventListener('abort', teardown);

    _nfcQueue(async () => {
        if (ac.signal.aborted) return;
        listener = await nfc.addListener('nfcEvent', ev => {
            if (ac.signal.aborted) return;
            const tag = (ev && ev.tag) || {};
            const serial = _nfcSerial(tag.id);
            if (_nfcRepeat(serial)) return;

            const texts = [];
            for (const r of (tag.ndefMessage || [])) {
                try { texts.push(_nfcRecordText(r)); } catch (e) { /* ignore */ }
            }
            if (isIos) endIos();
            _nfcHandleCard(_nfcCardCheck(texts, serial));
        });
        await nfc.startScanning(isIos ? { invalidateAfterFirstRead: true, alertMessage: 'קרבו את כרטיס המועדון לחלק העליון של האייפון' } : { invalidateAfterFirstRead: false });
    }).then(() => {
        if (!ac.signal.aborted) _setNfcUi(true);
    }).catch(err => {
        if (nfcAbortController === ac) nfcAbortController = null;
        teardown();
        _setNfcUi(false);
        showToast('לא ניתן להפעיל NFC: ' + ((err && err.message) || 'ודא ש-NFC פעיל בהגדרות הטלפון'));
    });
}

// NFC Forum URI record (well-known type 'U'); prefix byte 0x04 = "https://", 0x03 = "http://"
function _uriRecord(url) {
    let code = 0x00, rest = url;
    if (url.startsWith('https://')) { code = 0x04; rest = url.slice(8); }
    else if (url.startsWith('http://')) { code = 0x03; rest = url.slice(7); }
    return { tnf: 0x01, type: [0x55], id: [], payload: [code, ...Array.from(new TextEncoder().encode(rest))] };
}

function _assignNfcNative(nfc, memberId, member, url, onDone, wipe) {
    const ac = new AbortController();
    _assignNfcAbort = ac;
    let listener = null, writing = false, ended = false, timedOut = false, timer = null, failures = 0;
    const isAndroid = !!(_cap() && typeof _cap().getPlatform === 'function' && _cap().getPlatform() === 'android');
    const wasScanning = !!nfcAbortController;
    if (wasScanning) stopNfc();
    // holdMs: keep the reader on a moment after a successful write on Android, so the card still
    // held to the phone is not re-read by the system and opened in Chrome
    const end = async (holdMs) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        _assignNfcAbort = null;
        if (holdMs) await new Promise(r => setTimeout(r, holdMs));
        await _nfcQueue(async () => {
            try { if (listener) await listener.remove(); } catch (e) { /* ignore */ }
            try { await nfc.stopScanning(); } catch (e) { /* ignore */ }
        });
        if (wasScanning) setTimeout(startNfc, 500);
    };
    timer = setTimeout(() => { timedOut = true; ac.abort(); }, 30000);
    ac.signal.addEventListener('abort', async () => {
        await end();
        closeModal();
        if (timedOut) showToast('לא זוהה כרטיס תוך 30 שניות. הצמד את הכרטיס לחלק העליון של גב הטלפון ונסה שוב.');
    });

    openModal((wipe ? 'מחיקת כרטיס NFC - ' : 'שיוך כרטיס NFC - ') + member.name, `
        <div style="text-align:center">
            <p style="font-size:2.4rem;margin:0 0 8px">📱</p>
            <p style="font-weight:700;margin-bottom:6px">${isAndroid ? 'הצמד את הכרטיס לגב הטלפון והחזק' : 'הצמד את הכרטיס לחלק העליון של גב האייפון'}</p>
            <p id="nfc-write-status" style="color:var(--text-light);font-size:0.9rem;margin-bottom:16px">ממתין לכרטיס (עד 30 שניות). ${wipe ? 'הכרטיס יימחק ולא יפעל יותר.' : 'כרטיס שכבר שויך יידרס.'}</p>
            <button class="btn btn-secondary btn-block" onclick="cancelAssignNfc()">ביטול</button>
        </div>`);

    (async () => {
        try {
            await _nfcQueue(async () => {
                listener = await nfc.addListener('nfcEvent', onTag);
                await nfc.startScanning({
                    iosSessionType: 'ndef',
                    invalidateAfterFirstRead: false,   // keep the session open so we can write
                    alertMessage: 'הצמד את הכרטיס לחלק העליון של גב הטלפון'
                });
            });
            async function onTag() {
                if (writing || ended) return;
                writing = true;
                try {
                    await nfc.write({ allowFormat: true, records: [_uriRecord(url)] });
                    end(isAndroid ? 3000 : 0);
                    closeModal();
                    _nfcWritten(memberId, url, wipe);
                    if (onDone) onDone(url);
                } catch (err) {
                    // Keep the reader on: closing it while the card still touches the phone lets
                    // Android read the card itself and open the member's page. Let staff retry instead.
                    failures++;
                    const msg = (err && err.message) || 'ודא שהכרטיס ניתן לכתיבה';
                    if (failures >= 3) {
                        await end(isAndroid ? 4000 : 0);
                        closeModal();
                        tellUser('שגיאה בכתיבה לכרטיס: ' + msg);
                        return;
                    }
                    const st = document.getElementById('nfc-write-status');
                    if (st) st.innerHTML = `<span style="color:var(--danger);font-weight:700">הכתיבה לא הצליחה (${escHtml(msg)}).<br>הרחק את הכרטיס, ואז הצמד שוב והחזק בלי לזוז.</span>`;
                    clearTimeout(timer);
                    timer = setTimeout(() => { timedOut = true; ac.abort(); }, 30000);
                    setTimeout(() => { writing = false; }, 800);
                }
            }
        } catch (err) {
            await end();
            closeModal();
            tellUser('לא ניתן להפעיל NFC: ' + ((err && err.message) || 'נסה שוב'));
        }
    })();
}

// onDone (optional): called after the card was written successfully.
function assignNfc(memberId, onDone, wipe) {
    const nativeNfc = _nativeNfc();
    if (!nativeNfc && !('NDEFReader' in window)) {
        showToast(/iPhone|iPad|iPod/i.test(navigator.userAgent)
            ? 'שיוך כרטיסים באייפון יהיה זמין בגרסה הבאה. כרגע שייכו מטלפון אנדרואיד.'
            : 'NFC לא נתמך בדפדפן זה (נדרש Chrome באנדרואיד)');
        return;
    }

    const member = getMembers().find(m => m.id === memberId);
    if (!member) return;

    closeModal();

    if (nativeNfc) {
        _assignNfcNative(nativeNfc, memberId, member, wipe ? _wipeNfcUrl() : _newNfcCardUrl(memberId), onDone, wipe);
        return;
    }

    // A running check-in scan would grab the card instead of the write (and could even
    // register an entry for the member already stored on it) — pause it while writing.
    const wasScanning = !!nfcAbortController;
    stopNfc();

    const ac = new AbortController();
    _assignNfcAbort = ac;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ac.abort(); }, 20000);
    const finish = () => {
        clearTimeout(timer);
        _assignNfcAbort = null;
        if (wasScanning) setTimeout(startNfc, 500);
    };

    openModal((wipe ? 'מחיקת כרטיס NFC - ' : 'שיוך כרטיס NFC - ') + member.name, `
        <div style="text-align:center">
            <p style="font-size:2.4rem;margin:0 0 8px">📱</p>
            <p style="font-weight:700;margin-bottom:6px">הצמד את הכרטיס לגב הטלפון והחזק</p>
            <p style="color:var(--text-light);font-size:0.9rem;margin-bottom:16px">ממתין לכרטיס (עד 20 שניות). ${wipe ? 'הכרטיס יימחק ולא יפעל יותר.' : 'כרטיס שכבר שויך יידרס.'}</p>
            <button class="btn btn-secondary btn-block" onclick="cancelAssignNfc()">ביטול</button>
        </div>`);

    const ndef = new NDEFReader();
    const url = wipe ? _wipeNfcUrl() : _newNfcCardUrl(memberId);

    ndef.write({ records: [{ recordType: 'url', data: url }] }, { signal: ac.signal, overwrite: true }).then(() => {
        finish();
        closeModal();
        _nfcWritten(memberId, url, wipe);
        if (onDone) onDone(url);
    }).catch(err => {
        finish();
        closeModal();
        if (err.name === 'AbortError') {
            if (timedOut) showToast('לא זוהה כרטיס תוך 20 שניות. ודא ש-NFC פעיל, הצמד את הכרטיס לגב הטלפון ונסה שוב.');
            return;
        }
        tellUser('שגיאה בכתיבה לכרטיס: ' + (err.name ? err.name + ' - ' : '') + (err.message || 'ודא שהכרטיס ניתן לכתיבה'));
    });
}

// ===== PUNCH-CARD SWAP =====
// Moving a member from the old paper punch card to an NFC card: staff types the entries
// left on the paper card, they're credited (not as a payment), then the NFC write starts.
// No entry is deducted automatically — after the write the check-in screen opens so staff picks single / couple.
function showPunchCardSwap(memberId) {
    const member = getMembers().find(m => m.id === memberId);
    if (!member) return;
    const cur = _balanceOf(member);
    const warn = member.punchCardMigrated != null
        ? `<p style="color:var(--danger);font-weight:700;margin-bottom:12px">⚠ למשתתף זה כבר הועברה כרטיסייה (${num(member.punchCardMigrated)} כניסות)</p>` : '';
    openModal('🎟️ החלפת כרטיסייה - ' + member.name, `
        ${warn}
        ${cur > 0 ? `<p style="color:var(--text-light);margin-bottom:12px">יתרה נוכחית: <strong>${num(cur)}</strong> (הכניסות יתווספו אליה)</p>` : ''}
        <div class="form-group">
            <label>כמה כניסות נשארו בכרטיסייה הישנה?</label>
            <input type="number" id="swap-entries" inputmode="numeric" min="0" max="100" style="font-size:1.6rem;text-align:center">
        </div>
        <button class="btn btn-primary btn-block" style="padding:16px;font-size:1.1rem" onclick="savePunchCardSwap('${memberId}')">💾 שמור והצמד כרטיס NFC</button>
    `);
    setTimeout(() => document.getElementById('swap-entries')?.focus(), 300);
}

function savePunchCardSwap(memberId) {
    const raw = document.getElementById('swap-entries').value.trim();
    const n = parseInt(raw, 10);
    if (raw === '' || isNaN(n) || n < 0 || n > 100) { showToast('נא להזין מספר כניסות (0–100)'); return; }
    const member = getMembers().find(m => m.id === memberId);
    if (!member) return;
    _changeBalance(member, n, { punchCardMigrated: n, punchCardMigratedAt: new Date().toISOString() }, 'העברת הכניסות של ' + member.name);
    _logShared(member, `🎟️ העברה מכרטיסייה: ${n} כניסות`);
    showToast(`נוספו ${n} כניסות ✓ הצמד כרטיס NFC`);
    assignNfc(memberId, (url) => {
        // Card written — go straight to today's entry (single / couple) without a second tap.
        Object.assign(member, { nfcTag: url });
        _lastCheckinMemberId = null;
        doCheckin(memberId);
    });
}

// Unlinking: old cards hold only the member's personal link (same as their QR), so a card
// tapped on a phone still opens the member's page. Wiping the card itself is the only way
// to stop such a card; without the card in hand, the link is just removed in the system.
function removeNfc(memberId) {
    const member = getMembers().find(m => m.id === memberId);
    if (!member) return;
    openModal('ביטול שיוך כרטיס - ' + member.name, `
        <p style="margin-bottom:14px">הכרטיס בידך? מומלץ למחוק אותו - כך הוא לא יכניס ולא יפתח את הכרטיסייה של המשתתף.</p>
        <button class="btn btn-danger btn-block" style="padding:16px;margin-bottom:10px" onclick="assignNfc('${memberId}', null, true)">📱 מחיקת הכרטיס (הצמד לטלפון)</button>
        <button class="btn btn-secondary btn-block" onclick="_unlinkNfcOnly('${memberId}')">הכרטיס לא אצלי - בטל שיוך בלבד</button>`);
}

function _unlinkNfcOnly(memberId) {
    _updateMember(memberId, { nfcTag: null });
    _logMemberAction(memberId, '🚫 ביטול שיוך כרטיס NFC');
    closeModal();
    showToast('שיוך הכרטיס בוטל');
}

// A wiped card holds only the club's address: no member id, so the door says "unknown card"
function _wipeNfcUrl() { return getBaseUrl(); }

function _nfcWritten(memberId, url, wipe) {
    if (wipe) {
        _updateMember(memberId, { nfcTag: null });
        _logMemberAction(memberId, '🗑️ מחיקת כרטיס NFC וביטול שיוך');
        showToast('הכרטיס נמחק והשיוך בוטל ✓');
    } else {
        _updateMember(memberId, { nfcTag: url });
        _logMemberAction(memberId, '📱 שיוך כרטיס NFC');
        showToast('כרטיס NFC נכתב ושויך בהצלחה ✓');
    }
}

// ===== ALLOWED DAYS (guests & free-entry members) =====
// A guest / free-entry member can be limited to some of the club days.
// `days` = array of weekday numbers (0=Sunday); missing/empty = valid on every day.
const _CLUB_DAYS = [[0, 'ראשון'], [2, 'שלישי'], [4, 'חמישי']];

// The days the member said they dance on (registration form); nothing to do with `days` above
function _danceDays(m) {
    return _CLUB_DAYS.filter(([n]) => Array.isArray(m.danceDays) && m.danceDays.includes(n)).map(([, name]) => name).join(', ');
}

function _daysPickerHtml(prefix, selected) {
    const sel = Array.isArray(selected) && selected.length ? selected : _CLUB_DAYS.map(d => d[0]);
    return `<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:6px">` +
        _CLUB_DAYS.map(([n, name]) => `
            <label style="display:flex;align-items:center;gap:6px;font-weight:400;cursor:pointer">
                <input type="checkbox" name="${prefix}-day" value="${n}" ${sel.includes(n) ? 'checked' : ''}> ${name}
            </label>`).join('') + `</div>`;
}

function _readDays(prefix) {
    return [...document.querySelectorAll(`input[name="${prefix}-day"]:checked`)].map(i => Number(i.value));
}

function _validToday(x) {
    return !Array.isArray(x.days) || x.days.length === 0 || x.days.includes(new Date().getDay());
}

function _daysLabel(x) {
    if (!Array.isArray(x.days) || x.days.length === 0 || x.days.length >= _CLUB_DAYS.length) return '';
    return ' · ' + _CLUB_DAYS.filter(([n]) => x.days.includes(n)).map(([, name]) => name).join('/');
}

function _arrivalButtons(kind, id, slots) {
    const cls = { 1: 'btn-success', 2: 'btn-primary', 3: 'btn-primary' };
    let h = '';
    for (let n = 1; n <= 3; n++) {
        if (n === 1 || slots >= n) h += `<button class="btn ${cls[n]}" style="padding:5px 9px;font-size:0.82rem" onclick="mark${kind}Arrival('${id}',${n})">✓${n}</button>`;
    }
    return h;
}

// ===== VIP =====
function showVipSettings(id) {
    const member = getMembers().find(m => m.id === id);
    if (!member) return;
    const current = member.vipSlots || 0;
    openModal('כניסה חופשית - ' + member.name, `
        <p style="color:var(--text-light);margin-bottom:16px">הגדר כמה מקומות חופשיים לחבר זה</p>
        <div style="margin-bottom:16px">
            <label style="font-weight:600">ימים תקפים</label>
            ${_daysPickerHtml('vip', member.days)}
        </div>
        <div style="display:flex;flex-direction:column;gap:10px">
            <button class="btn ${current===0?'btn-primary':'btn-secondary'} btn-block" onclick="setMemberVip('${id}',0)">ביטול כניסה חופשית</button>
            <button class="btn ${current===1?'btn-primary':'btn-secondary'} btn-block" onclick="setMemberVip('${id}',1)">⭐ כניסה חופשית — 1 אדם</button>
            <button class="btn ${current===2?'btn-primary':'btn-secondary'} btn-block" onclick="setMemberVip('${id}',2)">⭐⭐ כניסה חופשית — 2 אנשים</button>
            <button class="btn ${current===3?'btn-primary':'btn-secondary'} btn-block" onclick="setMemberVip('${id}',3)">⭐⭐⭐ כניסה חופשית — 3 אנשים</button>
        </div>
    `);
}

function setMemberVip(id, slots) {
    const days = _readDays('vip');
    if (slots > 0 && days.length === 0) { showToast('יש לבחור לפחות יום אחד'); return; }
    _updateMember(id, { vipSlots: slots, days: days.length ? days : _CLUB_DAYS.map(d => d[0]) });
    _logMemberAction(id, slots > 0 ? `⭐ הגדרת כניסה חופשית: ${slots} ${slots>1?'אנשים':'אדם'}` : '⭐ ביטול כניסה חופשית');
    closeModal();
    showToast(slots > 0 ? `כניסה חופשית הוגדרה ל-${slots} ${slots>1?'אנשים':'אדם'} ✓` : 'כניסה חופשית בוטלה');
}

function doVipCheckin(member) {
    const today = new Date().toISOString().split('T')[0];
    const existing = getGuestCheckins().find(gc => gc.refId === member.id && gc.date === today && gc.type === 'vip');
    const okToday = _validToday(member);
    const labels = { 1: 'כניסה בודדת (1)', 2: 'כניסה זוגית (2)', 3: 'שלושה אנשים (3)' };
    let buttons = '';
    for (let n = 1; n <= 3; n++) {
        if (n === 1 || member.vipSlots >= n) buttons += `<button class="btn ${n === 1 ? 'btn-primary' : 'btn-secondary'} btn-block" style="padding:18px;font-size:1.2rem" onclick="performVipCheckin('${member.id}',${n})">${labels[n]}</button>`;
    }
    const cardBtn = `<button class="btn btn-secondary btn-block" style="padding:14px;font-size:1rem" onclick="hideCheckinOverlay();showMemberDetails('${member.id}')">👤 כרטיס המשתמש</button>`;
    const statusHtml = `
        <div style="color:var(--success);font-weight:700">⭐ כניסה חופשית (עד ${num(member.vipSlots)} ${member.vipSlots>1?'אנשים':'אדם'})${_daysLabel(member)}</div>
        ${okToday ? '' : '<div style="color:var(--danger);font-weight:700;margin-top:6px">⚠️ הכניסה החופשית אינה בתוקף ביום זה</div>'}
        ${existing ? `<div style="color:var(--warning);font-size:0.9rem;margin-top:6px">כבר בוצעה כניסה היום (${num(existing.count)} ${existing.count>1?'אנשים':'אדם'}) — בחרו כמה הגיעו בסך הכול</div>` : ''}`;

    const overlay = document.getElementById('checkin-overlay');
    if (!overlay) {
        // fallback for cached old admin.html
        openModal('כניסה חופשית — ' + member.name, `<div style="text-align:center;margin-bottom:16px">${avatarHtml(member, 80)}<p style="font-weight:700">${escHtml(member.name)}</p>${statusHtml}</div>
            <div style="display:flex;flex-direction:column;gap:10px">${okToday ? buttons : ''}</div>`);
        return;
    }
    _checkinOverlayMemberId = member.id;
    document.getElementById('co-avatar').innerHTML = avatarHtml(member, 120);
    document.getElementById('co-name').textContent = member.name;
    document.getElementById('co-birthday').style.display = 'none';
    document.getElementById('co-balance').innerHTML = statusHtml;
    document.getElementById('co-actions').innerHTML = (okToday ? buttons : '') + cardBtn;
    overlay.style.display = 'block';
}

function performVipCheckin(memberId, count) {
    const member = getMembers().find(m => m.id === memberId);
    if (!member) return;
    const today = new Date().toISOString().split('T')[0];
    const existing = getGuestCheckins().find(gc => gc.refId === memberId && gc.date === today && gc.type === 'vip');
    _saveGuestCheckin({
        id: existing?.id || generateId(),
        refId: memberId,
        name: member.name,
        type: 'vip',
        date: today,
        count,
        terminal: DB.getSetting('terminalName', 'ראשי'),
        timestamp: new Date().toISOString()
    });
    // Scanned again tonight: the count is the total that came, so tonight's entry is changed, not added
    const from = Date.now() - 10 * 3600e3;
    const prevEntry = getCheckins().find(c => c.memberId === memberId && /^vip/.test(c.entryType) && new Date(c.timestamp).getTime() > from);
    _saveCheckin({
        id: prevEntry?.id || generateId(),
        memberId,
        entryType: count === 3 ? 'vip-triple' : count === 2 ? 'vip-couple' : 'vip-single',
        terminal: DB.getSetting('terminalName', 'ראשי'),
        timestamp: prevEntry?.timestamp || new Date().toISOString()
    });
    closeModal();
    if (document.getElementById('checkin-overlay')) hideCheckinOverlay();
    showCheckinResult(`✓ ${member.name} — כניסה חופשית (${count} ${count>1?'אנשים':'אדם'})`, true);
    if (_nfcAvailable()) setTimeout(startNfc, 300);
    restartQrScannerIfActive();
}

// ===== GUEST LIST =====
let guestListTab = 'temp';

function switchGuestTab(tab) {
    guestListTab = tab;
    updateGuestTabVisibility();
}

function updateGuestTabVisibility() {
    const searching = document.getElementById('search-guests').value.trim().length > 0;
    ['temp', 'vip', 'marathon'].forEach(t => {
        document.getElementById('guest-tab-' + t).classList.toggle('active', t === guestListTab);
        document.getElementById('guest-panel-' + t).classList.toggle('active', searching || t === guestListTab);
    });
    document.getElementById('guestlist-vip-label').style.display = searching ? 'block' : 'none';
    document.getElementById('guestlist-temp-label').style.display = searching ? 'block' : 'none';
    document.getElementById('guestlist-marathon-label').style.display = searching ? 'block' : 'none';
}

function filterGuests() { renderGuestList(); }

function renderGuestList() {
    const today = new Date().toISOString().split('T')[0];
    const todayCheckins = getGuestCheckins().filter(gc => gc.date === today);
    const now = new Date();
    const search = plainText(document.getElementById('search-guests').value);

    updateGuestTabVisibility();

    const vipMembers = getMembers().filter(m => (m.vipSlots || 0) > 0 && _validToday(m) && plainText(m.name).includes(search)).sort((a, b) => a.name.localeCompare(b.name, 'he'));
    const activeGuests = getGuests().filter(g => new Date(g.expiresAt) > now && _validToday(g) && plainText(g.name).includes(search)).sort((a, b) => a.name.localeCompare(b.name, 'he'));
    const marathonMembers = getMembers().filter(m => (m.marathonSlots || 0) > 0 && plainText(m.name).includes(search)).sort((a, b) => a.name.localeCompare(b.name, 'he'));

    const vipHtml = vipMembers.length === 0
        ? '<p style="color:#b2bec3;text-align:center;padding:12px">אין חברים עם כניסה חופשית קבועה</p>'
        : vipMembers.map(m => {
            const checkin = todayCheckins.find(gc => gc.refId === m.id && gc.type === 'vip');
            return `<div class="recent-item" style="align-items:center;gap:8px">
                <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;cursor:pointer" onclick="showMemberDetails('${m.id}')">
                    ${avatarHtml(m, 36)}
                    <div>
                        <div style="font-weight:600">${escHtml(m.name)}</div>
                        <div style="font-size:0.78rem;color:var(--text-light)">⭐ עד ${num(m.vipSlots)} ${m.vipSlots>1?'אנשים':'אדם'}${_daysLabel(m)}</div>
                    </div>
                </div>
                <div style="display:flex;gap:5px;align-items:center;flex-shrink:0">
                    ${checkin ? `<span class="badge badge-success">הגיע (${num(checkin.count)})</span>` : ''}
                    ${_arrivalButtons('Vip', m.id, m.vipSlots)}
                </div>
            </div>`;
        }).join('');

    const marathonHtml = marathonMembers.length === 0
        ? '<p style="color:#b2bec3;text-align:center;padding:12px">אין רשומים למרתון כרגע</p>'
        : marathonMembers.map(m => {
            const checkin = todayCheckins.find(gc => gc.refId === m.id && gc.type === 'marathon');
            return `<div class="recent-item" style="align-items:center;gap:8px">
                <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;cursor:pointer" onclick="showMemberDetails('${m.id}')">
                    ${avatarHtml(m, 36)}
                    <div>
                        <div style="font-weight:600">${escHtml(m.name)}</div>
                        <div style="font-size:0.78rem;color:var(--text-light)">🏃 עד ${num(m.marathonSlots)} ${m.marathonSlots>1?'אנשים':'אדם'}</div>
                    </div>
                </div>
                <div style="display:flex;gap:5px;align-items:center;flex-shrink:0">
                    ${checkin ? `<span class="badge badge-success">הגיע (${num(checkin.count)})</span>` : ''}
                    ${_arrivalButtons('Marathon', m.id, m.marathonSlots)}
                </div>
            </div>`;
        }).join('');

    const tempHtml = activeGuests.length === 0
        ? '<p style="color:#b2bec3;text-align:center;padding:12px">אין אורחים זמניים פעילים</p>'
        : activeGuests.map(g => {
            const checkin = todayCheckins.find(gc => gc.refId === g.id);
            const hoursLeft = Math.round((new Date(g.expiresAt) - now) / 3600000);
            return `<div class="recent-item" style="align-items:center;gap:8px">
                <div style="flex:1;min-width:0">
                    <div style="font-weight:600">${escHtml(g.name)}</div>
                    <div style="font-size:0.78rem;color:var(--text-light)">פג תוקף בעוד ${hoursLeft}ש׳ · עד ${num(g.slots)} ${g.slots>1?'אנשים':'אדם'}${_daysLabel(g)}</div>
                </div>
                <div style="display:flex;gap:5px;align-items:center;flex-shrink:0">
                    ${checkin ? `<span class="badge badge-success">הגיע (${num(checkin.count)})</span>` : ''}
                    ${_arrivalButtons('Temp', g.id, g.slots)}
                    <button class="btn btn-danger" style="padding:5px 9px;font-size:0.82rem" onclick="deleteTempGuest('${g.id}')">✕</button>
                </div>
            </div>`;
        }).join('');

    const vipEl = document.getElementById('guestlist-vip');
    const tempEl = document.getElementById('guestlist-temp');
    const marathonEl = document.getElementById('guestlist-marathon');
    vipEl.innerHTML = vipHtml;
    tempEl.innerHTML = tempHtml;
    marathonEl.innerHTML = marathonHtml;
    vipEl.style.maxHeight = 'none';
    tempEl.style.maxHeight = 'none';
    marathonEl.style.maxHeight = 'none';
}

function markVipArrival(memberId, count) {
    const member = getMembers().find(m => m.id === memberId);
    if (!member) return;
    const today = new Date().toISOString().split('T')[0];
    const existing = getGuestCheckins().find(gc => gc.refId === memberId && gc.date === today && gc.type === 'vip');
    if (existing && existing.count === count) {
        _deleteGuestCheckin(existing.id);
        showToast(`${member.name} — סימון בוטל`);
        return;
    }
    _saveGuestCheckin({
        id: existing?.id || generateId(),
        refId: memberId,
        name: member.name,
        type: 'vip',
        date: today,
        count,
        terminal: DB.getSetting('terminalName', 'ראשי'),
        timestamp: new Date().toISOString()
    });
    showToast(`${member.name} סומן כהגיע (${count}) ✓`);
}

function markMarathonArrival(memberId, count) {
    const member = getMembers().find(m => m.id === memberId);
    if (!member) return;
    const today = new Date().toISOString().split('T')[0];
    const existing = getGuestCheckins().find(gc => gc.refId === memberId && gc.date === today && gc.type === 'marathon');
    if (existing && existing.count === count) {
        _deleteGuestCheckin(existing.id);
        showToast(`${member.name} — סימון בוטל`);
        return;
    }
    _saveGuestCheckin({
        id: existing?.id || generateId(),
        refId: memberId,
        name: member.name,
        type: 'marathon',
        date: today,
        count,
        terminal: DB.getSetting('terminalName', 'ראשי'),
        timestamp: new Date().toISOString()
    });
    showToast(`${member.name} סומן כהגיע (${count}) ✓`);
}

function markTempArrival(guestId, count) {
    const guest = getGuests().find(g => g.id === guestId);
    if (!guest) return;
    const today = new Date().toISOString().split('T')[0];
    const existing = getGuestCheckins().find(gc => gc.refId === guestId && gc.date === today);
    if (existing && existing.count === count) {
        _deleteGuestCheckin(existing.id);
        showToast(`${guest.name} — סימון בוטל`);
        return;
    }
    _saveGuestCheckin({
        id: existing?.id || generateId(),
        refId: guestId,
        name: guest.name,
        type: 'temp',
        date: today,
        count,
        terminal: DB.getSetting('terminalName', 'ראשי'),
        timestamp: new Date().toISOString()
    });
    showToast(`${guest.name} סומן כהגיע (${count}) ✓`);
}

function showAddTempGuest() {
    openModal('הוספת אורח זמני (עד ב׳/ד׳/ו׳ 06:00)', `
        <div class="form-group">
            <label>שם האורח</label>
            <input type="text" id="temp-guest-name" placeholder="שם מלא">
        </div>
        <div class="form-group">
            <label>כמות מקומות</label>
            <div style="display:flex;gap:16px;margin-top:6px">
                <label style="display:flex;align-items:center;gap:6px;font-weight:400;cursor:pointer">
                    <input type="radio" name="temp-slots" value="1" checked> 1 אדם
                </label>
                <label style="display:flex;align-items:center;gap:6px;font-weight:400;cursor:pointer">
                    <input type="radio" name="temp-slots" value="2"> 2 אנשים
                </label>
                <label style="display:flex;align-items:center;gap:6px;font-weight:400;cursor:pointer">
                    <input type="radio" name="temp-slots" value="3"> 3 אנשים
                </label>
            </div>
        </div>
        <div class="form-group">
            <label>ימים תקפים</label>
            ${_daysPickerHtml('tg', null)}
        </div>
        <button class="btn btn-primary btn-block" onclick="addTempGuest()">הוסף לרשימה</button>
    `);
    setTimeout(() => document.getElementById('temp-guest-name')?.focus(), 200);
}

// Temporary guests are removed from the list at the next Monday / Wednesday / Friday 06:00
// (local time) — i.e. the morning after each Sun / Tue / Thu event.
function nextGuestExpiry(from) {
    const d = new Date(from);
    for (let i = 0; i <= 7; i++) {
        const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, 6, 0, 0, 0);
        if ([1, 3, 5].includes(c.getDay()) && c > d) return c;
    }
}

function addTempGuest() {
    const name = document.getElementById('temp-guest-name').value.trim();
    const slots = parseInt(document.querySelector('input[name="temp-slots"]:checked')?.value || '1');
    if (!name) { showToast('נא להזין שם'); return; }
    const days = _readDays('tg');
    if (days.length === 0) { showToast('יש לבחור לפחות יום אחד'); return; }
    const now = new Date();
    _saveGuest({
        id: generateId(),
        name,
        slots,
        days,
        createdAt: now.toISOString(),
        expiresAt: nextGuestExpiry(now).toISOString()
    });
    closeModal();
    showToast(`${name} נוסף לרשימה עד הבוקר ✓`);
}

async function deleteTempGuest(id) {
    if (!(await askYes('להסיר אורח זה מהרשימה?', 'הסרה'))) return;
    _deleteGuest(id);
    showToast('הוסר מהרשימה');
}

// ===== REPORTS =====
function _getReportRange() {
    if (event?.target?.dataset?.period) {
        document.querySelectorAll('.period-selector .filter-btn').forEach(b => b.classList.remove('active'));
        event.target.classList.add('active');
    }
    if (event?.target?.dataset?.day !== undefined) {
        document.querySelectorAll('#report-day-filter .filter-btn').forEach(b => b.classList.remove('active'));
        event.target.classList.add('active');
    }
    const period = document.querySelector('.period-selector .filter-btn.active')?.dataset.period || 'week';
    const now = new Date();
    let startDate;
    if (period === 'day')        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    else if (period === 'week')  { startDate = new Date(now); startDate.setDate(startDate.getDate() - 7); }
    else if (period === 'month') startDate = new Date(now.getFullYear(), now.getMonth(), 1);
    else                         startDate = new Date(now.getFullYear(), 0, 1);
    return startDate;
}

function renderReports() {
    renderSignupDashboard();
    showReport();
}

// ===== Sign-up dashboard: who registered in the app, ages, where they live, how many are VIP =====
let _signupPeriod = 'all';
let _sdAllPlaces = false;
let _sdNoAgeIds = [];
// Who in the dashboard has no usable birth date: tap opens their cards so the team can fill it in
function showNoAgeMembers() {
    const members = getMembers();
    const rows = _sdNoAgeIds.map(id => members.find(m => m.id === id)).filter(Boolean).map(m => `
        <div class="card" style="cursor:pointer;margin-bottom:10px" onclick="showMemberDetails('${escHtml(m.id)}')">
            <div class="card-info">
                <h4>${escHtml([m.name, m.lastName].filter(Boolean).join(' ') || 'ללא שם')}</h4>
                ${m.phone ? `<p>📞 ${escHtml(m.phone)}</p>` : ''}
                ${m.birthDate ? `<p>תאריך לידה שגוי: ${escHtml(m.birthDate)}</p>` : ''}
            </div>
        </div>`).join('');
    openModal('נרשמים בלי תאריך לידה', rows || '<div style="text-align:center;padding:30px;color:#b2bec3">אין</div>');
}
function toggleSdPlaces() { _sdAllPlaces = !_sdAllPlaces; renderSignupDashboard(); }
if (document.documentElement.classList.contains('dash-only')) document.addEventListener('DOMContentLoaded', () => showPage('reports'));
// "today" and "last hour" move with the clock, not only when the data changes
setInterval(() => { if (document.getElementById('page-reports')?.classList.contains('active')) renderSignupDashboard(); }, 60000);
function setSignupPeriod(p) {
    _signupPeriod = p;
    document.querySelectorAll('#sd-period .filter-btn').forEach(b => b.classList.toggle('active', b.dataset.sd === p));
    renderSignupDashboard();
}
// Registered in the app: signed up there, or proved their phone / accepted the terms on an older card
const _isAppRegistered = m => !!(m.registeredSelf || m.phoneVerifiedAt || m.termsAt);
// When they joined the app: the newest of those dates (an older card that registers now counts now)
function _appJoinedAt(m) {
    const t = [m.phoneVerifiedAt, m.termsAt, m.registeredSelf ? m.createdAt : null].map(x => x ? new Date(x).getTime() : 0);
    return Math.max(...t.map(x => isNaN(x) ? 0 : x));
}
function _ageFrom(birthDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate || '')) return null;
    const [y, mo, d] = birthDate.split('-').map(Number), now = new Date();
    let a = now.getFullYear() - y;
    if (now.getMonth() + 1 < mo || (now.getMonth() + 1 === mo && now.getDate() < d)) a--;
    return a >= 0 && a < 120 ? a : null;
}
function _sdBars(rows, total) {
    const max = Math.max(1, ...rows.map(r => r[1]));
    return rows.map(([label, n]) => `
        <div style="display:flex;align-items:center;gap:8px;margin:5px 0;font-size:0.9rem">
            <div style="width:92px;flex-shrink:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(label)}</div>
            <div style="flex:1;background:var(--bg,#f1f2f6);border-radius:6px;height:18px;overflow:hidden">
                <div style="width:${Math.round(n / max * 100)}%;height:100%;background:var(--primary);border-radius:6px"></div>
            </div>
            <div style="width:62px;flex-shrink:0;text-align:left;direction:ltr;font-weight:600">${n}<span style="color:var(--text-light);font-weight:400;font-size:0.78rem"> ${total ? Math.round(n / total * 100) : 0}%</span></div>
        </div>`).join('');
}
function renderSignupDashboard() {
    const body = document.getElementById('sd-body');
    if (!body) return;
    const all = getMembers().filter(m => _isAppRegistered(m) && m.id !== 'demoreviewer1');   // the App Store reviewer's demo card is not a real sign-up
    const now = new Date(), midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const from = _signupPeriod === 'today' ? midnight : _signupPeriod === 'hour' ? now.getTime() - 3600e3 : 0;
    const list = from ? all.filter(m => _appJoinedAt(m) >= from) : all;
    const today = all.filter(m => _appJoinedAt(m) >= midnight).length;
    const lastHour = all.filter(m => _appJoinedAt(m) >= now.getTime() - 3600e3).length;
    const vipAll = getMembers().filter(m => num(m.vipSlots) > 0);
    const vipReg = list.filter(m => num(m.vipSlots) > 0).length;

    const buckets = [['עד 17', 0, 17], ['18–29', 18, 29], ['30–39', 30, 39], ['40–49', 40, 49], ['50–59', 50, 59], ['60–69', 60, 69], ['70+', 70, 200]];
    const ages = list.map(m => _ageFrom(m.birthDate)).filter(a => a !== null);
    const ageRows = buckets.map(([l, lo, hi]) => [l, ages.filter(a => a >= lo && a <= hi).length]);
    const noAge = list.length - ages.length;
    if (noAge) ageRows.push(['לא צוין', noAge]);
    _sdNoAgeIds = list.filter(m => _ageFrom(m.birthDate) === null).map(m => m.id);
    const noAgeBtn = noAge ? `<button type="button" class="filter-btn" style="margin-top:6px" onclick="showNoAgeMembers()">מי לא צוין? (${noAge})</button>` : '';
    const avgAge = ages.length ? Math.round(ages.reduce((s, a) => s + a, 0) / ages.length) : '—';

    const placeCount = {};
    list.forEach(m => {
        const abroad = m.country && m.country !== 'ישראל';
        const key = String(abroad ? '🌍 ' + m.country : (m.city || 'לא צוין')).trim();
        placeCount[key] = (placeCount[key] || 0) + 1;
    });
    const places = Object.entries(placeCount).sort((a, b) => b[1] - a[1]);
    const topPlaces = _sdAllPlaces ? places : places.slice(0, 12);
    const rest = places.slice(12).reduce((s, p) => s + p[1], 0);
    if (rest && !_sdAllPlaces) topPlaces.push([`עוד ${places.length - 12} יישובים`, rest]);
    const placesBtn = places.length > 12 ? `<button type="button" class="filter-btn" style="margin-top:6px" onclick="toggleSdPlaces()">${_sdAllPlaces ? 'הצג רק את 12 הגדולים' : `הצג את כל ${places.length} היישובים`}</button>` : '';

    const tile = (v, l, sub) => `<div class="stat"><span class="stat-value">${v}</span><span class="stat-label">${l}</span>${sub ? `<span style="font-size:0.7rem;color:var(--text-light);display:block;margin-top:2px">${sub}</span>` : ''}</div>`;
    body.innerHTML = `
        <div class="stats-grid">
            ${tile(list.length, _signupPeriod === 'all' ? 'נרשמו לאפליקציה' : _signupPeriod === 'today' ? 'נרשמו היום' : 'נרשמו בשעה האחרונה')}
            ${tile(today, 'היום', `שעה אחרונה: ${lastHour}`)}
            ${tile(vipReg, '⭐ מרשימת ה-VIP', `מתוך ${vipAll.length} ב-VIP`)}
            ${tile(avgAge, 'גיל ממוצע')}
        </div>
        ${list.length ? `
        <h4 style="margin:16px 0 6px">גילאים</h4>${_sdBars(ageRows, list.length)}${noAgeBtn}
        <h4 style="margin:16px 0 6px">מקום מגורים</h4>${_sdBars(topPlaces, list.length)}${placesBtn}` : '<p style="color:var(--text-light);text-align:center;padding:12px">עוד אין נרשמים בתקופה הזו</p>'}`;
}

// Invoice requests in the period/filters currently shown in the report summary.
let _reportInvoicePayments = [];

function showInvoiceRequests() {
    const members = getMembers();
    const rows = _reportInvoicePayments.map(p => {
        const m = members.find(x => x.id === p.memberId);
        const name = m ? m.name : 'לא ידוע';
        const phone = m?.phone || '';
        return `
        <div class="card" style="cursor:pointer;margin-bottom:10px" ${m ? `onclick="showMemberDetails('${escHtml(m.id)}')"` : ''}>
            <div class="card-info">
                <h4>${escHtml(name)}</h4>
                ${phone ? `<p>📞 <a href="tel:${escHtml(phone)}" onclick="event.stopPropagation()">${escHtml(phone)}</a></p>` : ''}
                ${m?.email ? `<p>✉️ ${escHtml(m.email)}</p>` : ''}
                <p>${formatDateTime(new Date(p.date))} · ${num(p.quantity)} כניסות · ${p.paymentMethod === 'credit' ? '💳 אשראי' : '💵 מזומן'}</p>
                ${p.note ? `<p>📝 ${escHtml(p.note)}</p>` : ''}
            </div>
            <div class="card-actions"><span style="font-weight:700;color:var(--success)">₪${num(p.amount)}</span></div>
        </div>`;
    }).join('');
    openModal('🧾 מבקשי חשבונית', rows || '<div style="text-align:center;padding:30px;color:#b2bec3">אין בקשות לחשבונית בתקופה שנבחרה</div>');
}

function showReport() {
    const startDate = _getReportRange();

    const knownTerminals = _cloudSettings.knownTerminals || [];
    const dataTerminals = getCheckins().map(c => c.terminal).filter(Boolean);
    const allTerminals = [...new Set([...knownTerminals, ...dataTerminals])];
    const sel = document.getElementById('report-terminal');
    if (sel) {
        const current = sel.value;
        sel.innerHTML = '<option value="">כל המסופים</option>' +
            allTerminals.map(t => `<option value="${escHtml(t)}" ${t === current ? 'selected' : ''}>${escHtml(t)}</option>`).join('');
    }
    const terminalFilter = sel?.value || '';
    const dayFilter = document.querySelector('#report-day-filter .filter-btn.active')?.dataset.day ?? '';

    const members  = getMembers();
    let payments = getPayments().filter(p => new Date(p.date) >= startDate);
    let checkins   = getCheckins().filter(c => new Date(c.timestamp) >= startDate);
    if (terminalFilter) {
        checkins = checkins.filter(c => c.terminal === terminalFilter);
        payments = payments.filter(p => (p.terminal || 'ראשי') === terminalFilter);
    }
    if (dayFilter !== '') {
        checkins = checkins.filter(c => new Date(c.timestamp).getDay() === +dayFilter);
        payments = payments.filter(p => new Date(p.date).getDay() === +dayFilter);
    }

    // Round sums to agorot: adding decimal amounts leaves float noise like 581.8199999999
    const revenue       = Math.round(payments.reduce((s, p) => s + (p.amount || 0), 0) * 100) / 100;
    const cashRevenue   = Math.round(payments.filter(p => p.paymentMethod !== 'credit').reduce((s, p) => s + (p.amount || 0), 0) * 100) / 100;
    const creditRevenue = Math.round(payments.filter(p => p.paymentMethod === 'credit').reduce((s, p) => s + (p.amount || 0), 0) * 100) / 100;
    const entriesUsed   = checkins.filter(c => c.entryType !== 'vip-single' && c.entryType !== 'vip-couple' && c.entryType !== 'vip-triple' && c.entryType !== 'birthday').reduce((s, c) => s + (c.entryType === 'couple' ? 2 : 1), 0);
    const birthdayCount = checkins.filter(c => c.entryType === 'birthday').length;
    const withBalanceCount = members.filter(m => !(m.vipSlots > 0) && (m.balance || 0) > 0).length;
    const remainingEntries = members.filter(m => !(m.vipSlots > 0) && (m.balance || 0) > 0).reduce((s, m) => s + (m.balance || 0), 0);

    const periodGuests = getGuestCheckins().filter(gc => {
        const d = new Date(gc.timestamp || gc.date);
        return d >= startDate && (dayFilter === '' || d.getDay() === +dayFilter);
    });
    const todayGuestsCount = periodGuests.reduce((s, gc) => s + (gc.count || 1), 0);

    const vipCount     = members.filter(m => m.vipSlots > 0).length;
    const regularCount = members.length - vipCount;

    document.getElementById('stat-members').textContent      = members.length;
    const membersDetail = document.getElementById('stat-members-detail');
    if (membersDetail) membersDetail.textContent = `⭐ ${vipCount} | 👥 ${regularCount}`;
    document.getElementById('stat-revenue').textContent      = '₪' + revenue;
    const detail = document.getElementById('stat-revenue-detail');
    if (detail) detail.textContent = revenue > 0 ? `\u{1F4B5} ₪${cashRevenue} | \u{1F4B3} ₪${creditRevenue}` : '';
    document.getElementById('stat-active-subs').textContent  = withBalanceCount;
    const activeSubsDetail = document.getElementById('stat-active-subs-detail');
    if (activeSubsDetail) activeSubsDetail.textContent = withBalanceCount > 0 ? `● ${remainingEntries} נותרו` : '';
    document.getElementById('stat-tickets-sold').textContent = payments.length;
    document.getElementById('stat-entries-used').textContent = entriesUsed + birthdayCount;
    const entriesDetail = document.getElementById('stat-entries-detail');
    if (entriesDetail) entriesDetail.textContent = (entriesUsed + birthdayCount) > 0 ? `🚪 ${entriesUsed} | 🎂 ${birthdayCount}` : '';
    document.getElementById('stat-guests-today').textContent = todayGuestsCount;
    _reportInvoicePayments = payments.filter(p => p.wantsInvoice).sort((a, b) => new Date(b.date) - new Date(a.date));
    const invEl = document.getElementById('stat-invoices');
    if (invEl) invEl.textContent = _reportInvoicePayments.length;

    // Unified activity list
    const allActivity = [];
    getCheckins()
        .filter(c => new Date(c.timestamp) >= startDate && (dayFilter === '' || new Date(c.timestamp).getDay() === +dayFilter))
        .forEach(c => {
            const member = members.find(m => m.id === c.memberId);
            const name = member ? member.name : 'לא ידוע';
            let type;
            if (c.entryType === 'vip-single') type = '⭐ כניסה חופשית (1)';
            else if (c.entryType === 'vip-couple') type = '⭐ כניסה חופשית (2)';
            else if (c.entryType === 'vip-triple') type = '⭐ כניסה חופשית (3)';
            else if (c.entryType === 'birthday') type = '🎂 כניסת יום הולדת';
            else if (c.entryType === 'couple') type = '🚪 כניסה זוגית';
            else type = '🚪 כניסה בודדת';
            allActivity.push({ ts: c.timestamp, name, label: type, color: 'var(--primary)' });
        });
    getGuestCheckins()
        .filter(gc => new Date(gc.timestamp || gc.date) >= startDate && (dayFilter === '' || new Date(gc.timestamp || gc.date).getDay() === +dayFilter))
        .forEach(gc => {
            allActivity.push({ ts: gc.timestamp || gc.date, name: gc.name, label: `👤 אורח (${num(gc.count)})`, color: 'var(--warning)' });
        });
    getPayments()
        .filter(p => new Date(p.date) >= startDate && (dayFilter === '' || new Date(p.date).getDay() === +dayFilter))
        .forEach(p => {
            const member = members.find(m => m.id === p.memberId);
            const name = member ? member.name : 'לא ידוע';
            const method = p.paymentMethod === 'credit' ? '💳' : '💵';
            allActivity.push({ ts: p.date, name, label: `${method} רכישה ${num(p.quantity)} כניסות · ₪${num(p.amount)}`, color: 'var(--success)' });
        });
    allActivity.sort((a, b) => new Date(b.ts) - new Date(a.ts));
    const el = document.getElementById('recent-checkins');
    if (el) el.innerHTML = allActivity.length
        ? allActivity.map(a => `<div class="recent-item">
            <span style="font-weight:600">${escHtml(a.name)}</span>
            <div style="text-align:left;font-size:0.82rem">
                <div style="color:${a.color};font-weight:600">${a.label}</div>
                <div style="color:var(--text-light)">${formatDateTime(new Date(a.ts))}</div>
            </div>
        </div>`).join('')
        : '<p style="color:#b2bec3;text-align:center;padding:20px">אין פעילות בתקופה זו</p>';
}

// Defense-in-depth against formula injection: if a spreadsheet app ever treats a cell
// starting with =, +, -, @ or a tab as a formula (a known risk class for CSV/XLSX
// exports of user-supplied text), a leading apostrophe forces it to be read as plain text.
function sheetSafe(v) {
    return typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

function exportExcel(share = false) {
    if (typeof XLSX === 'undefined') { showToast('טוען ספריית Excel...'); return; }
    const startDate = _getReportRange();
    const terminalFilter = document.getElementById('report-terminal')?.value || '';
    const dayFilter = document.querySelector('#report-day-filter .filter-btn.active')?.dataset.day ?? '';
    const members = getMembers();

    let checkins = getCheckins().filter(c => new Date(c.timestamp) >= startDate);
    if (terminalFilter) checkins = checkins.filter(c => c.terminal === terminalFilter);
    if (dayFilter !== '') checkins = checkins.filter(c => new Date(c.timestamp).getDay() === +dayFilter);
    let payments = getPayments().filter(p => new Date(p.date) >= startDate);
    if (dayFilter !== '') payments = payments.filter(p => new Date(p.date).getDay() === +dayFilter);

    const wb = XLSX.utils.book_new();
    const rtl = ws => { ws['!views'] = [{ rightToLeft: true }]; return ws; };

    // Checkins sheet: regular/VIP rows, then guests section, then summary
    const guestCheckins = getGuestCheckins().filter(gc => {
        const ts = gc.timestamp ? new Date(gc.timestamp) : new Date(gc.date + 'T23:59:59');
        return ts >= startDate && (dayFilter === '' || ts.getDay() === +dayFilter);
    });

    const sep = { 'תאריך ושעה': '', 'שם משתתף': '', 'סוג כניסה': '', 'מסוף': '', 'כמות': '' };

    const regularRows = checkins
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .map(c => ({
            'תאריך ושעה': formatDateTime(new Date(c.timestamp)),
            'שם משתתף':  sheetSafe(members.find(m => m.id === c.memberId)?.name || 'לא ידוע'),
            'סוג כניסה': c.entryType === 'vip-triple' ? 'חופשית (3)' : c.entryType === 'vip-couple' ? 'חופשית (2)' : c.entryType === 'vip-single' ? 'חופשית (1)' : c.entryType === 'birthday' ? 'יום הולדת (חינם)' : c.entryType === 'couple' ? 'זוגית' : 'בודדת',
            'מסוף':      c.terminal || 'ראשי',
            'כמות':      c.entryType === 'vip-triple' ? 3 : c.entryType === 'couple' || c.entryType === 'vip-couple' ? 2 : 1
        }));

    const guestRows = guestCheckins
        .sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date))
        .map(gc => ({
            'תאריך ושעה': formatDateTime(new Date(gc.timestamp || gc.date)),
            'שם משתתף':  sheetSafe(gc.name),
            'סוג כניסה': `אורח (${gc.count})`,
            'מסוף':      gc.terminal || 'ראשי',
            'כמות':      gc.count || 1
        }));

    // Summary per terminal (regular + guests combined)
    const allRows = [...regularRows, ...guestRows];
    const terminals = [...new Set(allRows.map(r => r['מסוף']))];
    const totalGuests = guestRows.reduce((s, r) => s + (r['כמות'] || 0), 0);
    const totalRegular = regularRows.reduce((s, r) => s + (r['כמות'] || 0), 0);
    const summaryRows = [
        { 'תאריך ושעה': '--- סיכום ---', 'שם משתתף': '', 'סוג כניסה': '', 'מסוף': '', 'כמות': '' },
        ...terminals.map(t => {
            const tRows = allRows.filter(r => r['מסוף'] === t);
            return { 'תאריך ושעה': `סה"כ — ${t}`, 'שם משתתף': '', 'סוג כניסה': '', 'מסוף': t, 'כמות': tRows.reduce((s, r) => s + (r['כמות'] || 0), 0) };
        }),
        sep,
        { 'תאריך ושעה': 'סה"כ כניסות', 'שם משתתף': '', 'סוג כניסה': '', 'מסוף': '', 'כמות': totalRegular },
        { 'תאריך ושעה': 'סה"כ אורחים', 'שם משתתף': '', 'סוג כניסה': '', 'מסוף': '', 'כמות': totalGuests },
        { 'תאריך ושעה': 'סה"כ כולל', 'שם משתתף': '', 'סוג כניסה': '', 'מסוף': '', 'כמות': totalRegular + totalGuests }
    ];

    const guestHeader = guestRows.length > 0
        ? [sep, { 'תאריך ושעה': '--- אורחים ---', 'שם משתתף': '', 'סוג כניסה': '', 'מסוף': '', 'כמות': '' }, ...guestRows]
        : [];

    XLSX.utils.book_append_sheet(wb, rtl(XLSX.utils.json_to_sheet([...regularRows, ...guestHeader, sep, ...summaryRows])), 'כניסות');

    const paymentRows = payments.map(p => ({
        'תאריך ושעה':   formatDateTime(new Date(p.date)),
        'שם משתתף':    sheetSafe(members.find(m => m.id === p.memberId)?.name || 'לא ידוע'),
        'כמות כניסות': num(p.quantity),
        'סכום':        num(p.amount),
        'אמצעי תשלום': p.paymentMethod === 'credit' ? 'אשראי' : 'מזומן',
        'מסוף':        sheetSafe(p.terminal || 'ראשי'),
        'הערה':        sheetSafe(p.note || ''),
        'חשבונית':     p.wantsInvoice ? 'כן' : ''
    }));
    const totalAmount = Math.round(payments.reduce((s, p) => s + (p.amount || 0), 0) * 100) / 100;
    const totalQty = payments.reduce((s, p) => s + (p.quantity || 0), 0);
    const sepPayment = { 'תאריך ושעה': '', 'שם משתתף': '', 'כמות כניסות': '', 'סכום': '', 'אמצעי תשלום': '', 'מסוף': '', 'הערה': '', 'חשבונית': '' };
    paymentRows.push(sepPayment);
    paymentRows.push({ 'תאריך ושעה': 'סה"כ', 'שם משתתף': '', 'כמות כניסות': totalQty, 'סכום': totalAmount, 'אמצעי תשלום': '', 'מסוף': '', 'הערה': '', 'חשבונית': '' });
    XLSX.utils.book_append_sheet(wb, rtl(XLSX.utils.json_to_sheet(paymentRows)), 'רכישות');

    const vipCount = members.filter(m => m.vipSlots > 0).length;
    const regularCount = members.length - vipCount;
    const memberRows = [
        ...members.map(m => ({
            'שם פרטי':         sheetSafe(nameParts(m).first),
            'שם משפחה':        sheetSafe(nameParts(m).last),
            'טלפון':           sheetSafe(m.phone),
            'אימייל':          sheetSafe(m.email || ''),
            'עיר':             sheetSafe(m.city || ''),
            'ארץ':             sheetSafe(m.country || ''),
            'ימי ריקוד':       _danceDays(m),
            'דיוור':           mailChannels(m),
            'יתרת כניסות':    _partnerOf(m) ? sheetSafe(_balanceOf(m) + ' (משותפת עם ' + _partnerOf(m).name + ')') : _balanceOf(m),
            'סוג':             m.vipSlots > 0 ? `VIP (${num(m.vipSlots)})` : 'רגיל',
            'תאריך הצטרפות': formatDate(new Date(m.createdAt))
        })),
        { 'שם פרטי': '', 'טלפון': '', 'אימייל': '', 'יתרת כניסות': '', 'סוג': '', 'תאריך הצטרפות': '' },
        { 'שם פרטי': `סה"כ: ${members.length} חברי מועדון`, 'טלפון': `VIP: ${vipCount}`, 'אימייל': `רגילים: ${regularCount}`, 'יתרת כניסות': '', 'סוג': '', 'תאריך הצטרפות': '' }
    ];
    XLSX.utils.book_append_sheet(wb, rtl(XLSX.utils.json_to_sheet(memberRows)), 'חברי מועדון');

    if (share && navigator.share) {
        const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const file = new File([buf], `club-report-v51-${formatDateFile(new Date())}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        navigator.share({ files: [file], title: 'דוח מועדון' })
            .catch(() => {
                XLSX.writeFile(wb, `club-report-v51-${formatDateFile(new Date())}.xlsx`);
                showToast('קובץ Excel הורד ✓');
            });
        return;
    }
    XLSX.writeFile(wb, `club-report-v51-${formatDateFile(new Date())}.xlsx`);
    showToast('קובץ Excel הורד ✓');
}

function shareReport() {
    let period = document.querySelector('.period-selector .filter-btn.active')?.textContent || 'שבוע';
    const dayLabel = document.querySelector('#report-day-filter .filter-btn.active')?.textContent || 'הכל';
    if (dayLabel !== 'הכל') period += ` · ימי ${dayLabel}`;
    const members  = document.getElementById('stat-members')?.textContent || '0';
    const revenue  = document.getElementById('stat-revenue')?.textContent || '₪0';
    const entries  = document.getElementById('stat-entries-used')?.textContent || '0';
    const tickets  = document.getElementById('stat-tickets-sold')?.textContent || '0';
    const guests   = document.getElementById('stat-guests-today')?.textContent || '0';
    const withCard = document.getElementById('stat-active-subs')?.textContent || '0';
    const eventName = DB.getSetting('eventName', 'מועדון');

    const text = `📊 דוח ${eventName} — ${period}
👥 חברי מועדון: ${members}
💰 הכנסות: ${revenue}
🎫 כרטיסיות שנמכרו: ${tickets}
🚪 ניקובים: ${entries}
👤 אורחים: ${guests}
🎟️ בעלי כרטיסיות: ${withCard}`;

    if (navigator.share) {
        navigator.share({ title: `דוח ${eventName}`, text })
            .catch(err => {
                if (err.name !== 'AbortError') {
                    if (navigator.clipboard) {
                        navigator.clipboard.writeText(text).then(() => showToast('הדוח הועתק ✓'));
                    } else {
                        showToast('שיתוף נכשל');
                    }
                }
            });
    } else if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => showToast('הדוח הועתק ✓'));
    } else {
        showToast('שיתוף אינו נתמך במכשיר זה');
    }
}

// ===== SETTINGS =====
function loadSettings() {
    document.querySelectorAll('.owner-only').forEach(el => { el.hidden = !staffOwner; });   // the rules enforce it
    document.getElementById('setting-event-name').value = DB.getSetting('eventName', '');
    document.getElementById('setting-terminal').value = DB.getSetting('terminalName', '');
    document.getElementById('setting-price').value = DB.getSetting('singlePrice', '');
    document.getElementById('setting-sub-price').value = DB.getSetting('couplePrice', '');

    const days = DB.getSetting('activeDays', '');
    if (days) {
        const dayArr = days.split(',');
        document.querySelectorAll('.days-selector input').forEach(cb => {
            cb.checked = dayArr.includes(cb.value);
        });
    }

    const el = document.getElementById('terminals-list');
    if (!el) return;
    const known = _cloudSettings.knownTerminals || [];
    if (known.length === 0) {
        el.innerHTML = '<p style="color:var(--text-light);font-size:0.85rem">אין מסופים רשומים</p>';
    } else {
        el.innerHTML = known.map(t => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="font-weight:600">${escHtml(t)}</span>
                <button class="btn btn-danger" style="padding:4px 10px;font-size:0.8rem" onclick="deleteTerminal('${escJsAttr(t)}')">🗑 מחק</button>
            </div>`).join('');
    }
}

function saveAllSettings() {
    DB.setSetting('eventName',    document.getElementById('setting-event-name').value.trim());
    DB.setSetting('singlePrice',  document.getElementById('setting-price').value);
    DB.setSetting('couplePrice',  document.getElementById('setting-sub-price').value);
    const termName = document.getElementById('setting-terminal').value.trim();
    DB.setSetting('terminalName', termName);
    if (termName && _db) {
        _db.collection('settings').doc('main').set(
            { knownTerminals: firebase.firestore.FieldValue.arrayUnion(termName) },
            { merge: true }
        );
    }
    const eventName = DB.getSetting('eventName');
    if (eventName) document.querySelector('.top-bar h1').textContent = '🎫 ' + eventName;
    showToast('הגדרות נשמרו ✓');
}

async function deleteTerminal(name) {
    if (!(await askYes(`למחוק את המסוף "${name}"?`, 'מחיקה'))) return;
    if (!_db) return;
    _db.collection('settings').doc('main').update({
        knownTerminals: firebase.firestore.FieldValue.arrayRemove(name)
    }).then(() => showToast(`מסוף "${name}" נמחק ✓`));
}

function saveSetting(key, value) {
    DB.setSetting(key, value);
    if (key === 'eventName' && value) {
        document.querySelector('.top-bar h1').textContent = '🎫 ' + value;
    }
    showToast('נשמר ✓');
}

function saveDays() {
    const days = Array.from(document.querySelectorAll('.days-selector input:checked'))
        .map(cb => cb.value).join(',');
    DB.setSetting('activeDays', days);
    showToast('נשמר ✓');
}

async function resetAllData() {
    if (!staffOwner) { tellUser('רק הבעלים יכולים למחוק נתונים.'); return; }
    if (!(await askYes('מחיקת כל הכניסות, הרכישות ואיפוס יתרות חברי המועדון?\nהפעולה בלתי הפיכה!', 'מחיקה'))) return;
    if (!(await askYes('אישור סופי — להמשיך?'))) return;

    const batchDelete = async col => {
        const snap = await _db.collection(col).get();
        for (let i = 0; i < snap.docs.length; i += 400) {
            const b = _db.batch();
            snap.docs.slice(i, i + 400).forEach(d => b.delete(d.ref));
            await b.commit();
        }
    };

    showToast('מוחק נתונים...');
    await batchDelete('payments');
    await batchDelete('checkins');
    await batchDelete('guestcheckins');
    {
        const ms = await _db.collection('members').get();
        for (const m of ms.docs) {
            const cs = await m.ref.collection('checkins').get();
            for (let i = 0; i < cs.docs.length; i += 400) {
                const b = _db.batch();
                cs.docs.slice(i, i + 400).forEach(d => b.delete(d.ref));
                await b.commit();
            }
        }
    }

    const memSnap = await _db.collection('members').get();
    const at = new Date().toISOString(), terminal = DB.getSetting('terminalName', 'ראשי');
    for (let i = 0; i < memSnap.docs.length; i += 200) {   // up to 2 writes a member, 500 a batch
        const b = _db.batch();
        memSnap.docs.slice(i, i + 200).forEach(d => {
            b.update(d.ref, { balance: 0 });
            const had = num(d.data().balance), id = generateId();
            if (had) b.set(_db.collection('memberLog').doc(id), { id, memberId: d.id, label: `🧹 איפוס כל הנתונים: יתרה ${had} ← 0`, terminal, timestamp: at });
        });
        await b.commit();
    }

    _payments = [];
    _checkins = [];
    _members = _members.map(m => ({ ...m, balance: 0 }));
    renderCurrentPage();
    showToast('הנתונים נמחקו ✓');
}

function exportData() {
    const data = {
        members: getMembers(),
        payments: _payments,   // with the cancelled ones
        checkins: _checkins,
        settings: {
            eventName: DB.getSetting('eventName'),
            singlePrice: DB.getSetting('singlePrice'),
            couplePrice: DB.getSetting('couplePrice'),
            activeDays: DB.getSetting('activeDays')
        },
        exportDate: new Date().toISOString()
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `club-backup-${formatDateFile(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('נתונים יוצאו בהצלחה');
}

async function importData(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!staffOwner) { tellUser('רק הבעלים יכולים לשחזר נתונים.'); return; }
    if (!(await askYes('לשחזר מהקובץ?\nהפרטים והיתרות של החברים שבקובץ יחזרו למצב שהיה ביום הגיבוי.', 'שחזור'))) return;

    const reader = new FileReader();
    reader.onload = async e => {
        try {
            const data = JSON.parse(e.target.result);
            if (_db) {
                // The file may be older than a refusal of SMS, and it is written over the card
                const back = new Set((data.members || []).map(m => m.id));
                for (const m of getMembers()) if (back.has(m.id) && !(await _stopMarketingSms(m))) return;
                // Parts of up to 300 records / about 4MB: one request may hold only 10MB (the photos)
                const parts = [];
                let size = Infinity, n = 0;
                const batch = { set(ref, doc) {
                    const len = JSON.stringify(doc).length;
                    if (n >= 300 || size + len > 4e6) { parts.push(_db.batch()); size = n = 0; }
                    parts[parts.length - 1].set(ref, doc); size += len; n++;
                } };
                // Sales and entries that are still here stay as they are (one may have been cancelled since)
                const here = new Set([..._payments, ..._checkins].map(x => x.id));
                data.payments = (data.payments || []).filter(x => !here.has(x.id));
                data.checkins = (data.checkins || []).filter(x => !here.has(x.id));
                (data.members  || []).forEach(m => batch.set(_db.collection('members').doc(m.id),  m));
                (data.payments || []).forEach(p => batch.set(_db.collection('payments').doc(p.id), p));
                (data.checkins || []).forEach(c => batch.set(_db.collection('checkins').doc(c.id), c));
                (data.checkins || []).forEach(c => { if (c.memberId) batch.set(_db.collection('members').doc(c.memberId).collection('checkins').doc(c.id), c); });
                (data.members  || []).forEach(m => { const k = _phoneKey(m.phone); if (k) batch.set(_db.collection('phones').doc(k), { createdAt: new Date().toISOString() }); });
                for (const p of parts) await p.commit();
            }
            if (data.settings) {
                Object.entries(data.settings).forEach(([k, v]) => {
                    if (v) DB.setSetting(k, v);
                });
            }
            loadSettings();
            showToast('הנתונים שוחזרו ✓');
        } catch (err) {
            console.error('import', err);
            tellUser(err instanceof SyntaxError ? 'זה לא קובץ גיבוי תקין.' : 'השחזור נעצר באמצע. אפשר להפעיל אותו שוב מאותו קובץ.');
        }
    };
    reader.readAsText(file);
}

// ===== QR CODE GENERATOR =====
function generateQRCode(containerId, data) {
    const container = document.getElementById(containerId);
    if (!container || typeof QRCode === 'undefined') return;
    container.innerHTML = '';
    new QRCode(container, {
        text: data,
        width: 200,
        height: 200,
        colorDark: '#000000',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
    });
}

// ===== UTILITIES =====
function generateId() {
    // crypto.getRandomValues gives an unguessable id (vs. the old Date.now()+Math.random()
    // combo, whose ~25 bits of Math.random() entropy plus a knowable timestamp made ids
    // brute-forceable) — matters because a member's id is also their user.html?id= URL key.
    const bytes = new Uint8Array(9);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    let rand = '';
    bytes.forEach(b => rand += b.toString(36).padStart(2, '0'));
    return Date.now().toString(36) + rand;
}

function normalizePhone(p) {
    let d = (p || '').replace(/\D/g, '');
    if (d.startsWith('972')) d = '0' + d.slice(3);
    return d;
}

function findMemberByPhone(phone, excludeId) {
    const norm = normalizePhone(phone);
    if (!norm) return null;
    return getMembers().find(m => m.id !== excludeId && normalizePhone(m.phone) === norm);
}

// HTML-escapes a value for safe use in both text content and quoted attribute values
// (the previous textContent/innerHTML trick left " and ' untouched, which is unsafe
// inside value="..." / src="..." attributes built via string interpolation).
function escHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

// For untrusted text embedded inside an inline onclick="fn('...')" JS-string argument.
// HTML-entity-escaping alone (escHtml) does NOT protect this context: the browser
// HTML-decodes the attribute before handing it to the JS parser, so an entity-encoded
// quote decodes right back into a real quote and still breaks out of the string.
function escJsAttr(str) {
    return String(str == null ? '' : str)
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/[\r\n]/g, ' ')
        .replace(/&/g, '&amp;')   // before ": text like &#39; must not turn back into a quote
        .replace(/"/g, '&quot;');
}

// SECURITY (stored XSS, fixed 2026-11-23): ids are embedded raw in many inline
// onclick="fn('${m.id}')" handlers. Public pages can create member docs, so a doc whose
// key or `id` field holds quotes/brackets/spaces could run script in the admin app.
// Every Firestore snapshot the admin app renders goes through here: such docs are dropped
// (and logged), never displayed. Keep in sync with safeId() in firestore.rules.
const SAFE_ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
function isSafeId(id) {
    return (typeof id === 'string' && SAFE_ID_RE.test(id)) || (typeof id === 'number' && Number.isFinite(id));
}
// optional reference field: missing/empty is fine, otherwise it must be a safe id
function _optSafeId(v) { return v === undefined || v === null || v === '' || isSafeId(v); }
function _safeDocs(snap) {
    const out = [];
    snap.docs.forEach(d => {
        const data = d.data();
        const ok = isSafeId(d.id) && _optSafeId(data.id)
            && _optSafeId(data.memberId) && _optSafeId(data.refId);
        if (ok) out.push(data);
        else console.warn('Skipped a document with an unsafe id:', JSON.stringify(d.id).slice(0, 80));
    });
    return out;
}

// Coerces a Firestore field to a safe display number, since Firestore has no schema —
// a field that should be numeric (balance, quantity, count...) could hold an attacker-
// or corruption-supplied string, and raw string interpolation of that into innerHTML
// would otherwise be an injection point.
function num(x) {
    const n = Number(x);
    return Number.isFinite(n) ? n : 0;
}

// Only real camera/gallery captures (canvas.toDataURL) should ever end up as a photo
// src= — this rejects any other value a corrupted/attacker-written record might hold,
// which would otherwise let arbitrary attribute injection into avatar <img> tags.
function isSafeImageDataUrl(s) {
    return typeof s === 'string' && /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(s);
}

function formatDate(date) {
    return date.toLocaleDateString('he-IL');
}

function formatDateTime(date) {
    const day = date.toLocaleDateString('he-IL', { weekday: 'long' });
    const d = date.toLocaleDateString('he-IL');
    const t = date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
    return `${day} ${d} ${t}`;
}

function formatDateFile(date) {
    return date.toISOString().split('T')[0];
}

function openModal(title, body) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = body;
    document.getElementById('modal-overlay').classList.add('visible');
}

function closeModal() {
    document.getElementById('modal-overlay').classList.remove('visible');
}

function showToast(msg) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.hidden = false;
    setTimeout(() => { toast.hidden = true; }, 2500);
}

// ===== INIT =====
document.addEventListener('DOMContentLoaded', () => {
    if (!document.getElementById('members-list')) return;

    const eventName = DB.getSetting('eventName');
    if (eventName) {
        document.querySelector('.top-bar h1').textContent = '🎫 ' + eventName;
    }

    // Set sticky top offset based on actual top-bar height
    const topBarH = document.querySelector('.top-bar')?.offsetHeight || 56;
    document.documentElement.style.setProperty('--topbar-h', topBarH + 'px');

    document.getElementById('members-list').innerHTML =
        '<div style="text-align:center;padding:40px;color:#b2bec3;">מתחבר לענן...</div>';

    _initFirebase();

    if (_nfcAvailable()) {
        const autoStart = () => {
            document.removeEventListener('click', autoStart);
            // touchstart removed — it fires before the button's onclick (toggleNfc),
            // causing NFC to start then immediately stop when toggleNfc sees it running.
            if (!nfcAbortController) startNfc();
        };
        document.addEventListener('click', autoStart);
    }
});

// No internet: entries are kept on this phone and sent later, so the balance here may be out of date
(function () {
    const bar = document.createElement('div');
    bar.setAttribute('role', 'status');
    bar.textContent = 'אין אינטרנט. הכניסות נשמרות במכשיר ויישלחו כשהחיבור יחזור.';
    bar.style.cssText = 'position:fixed;top:0;inset-inline:0;z-index:99998;background:#c8202f;color:#fff;text-align:center;font-weight:700;padding:calc(8px + var(--safe-top, 0px)) 12px 8px;font-size:14px';
    const show = () => { bar.hidden = navigator.onLine; if (!bar.isConnected && document.body) document.body.append(bar); };
    addEventListener('online', show); addEventListener('offline', show); show();
})();

// PWA Service Worker
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
        .then(reg => reg.update())
        .catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
}
