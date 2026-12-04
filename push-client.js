// Web Push subscription of this browser, shared by the home page (the bell) and the member's profile (user.html).
// The subscription goes to pushSubs/{sha256(endpoint)}; admins send from admin.html through the Worker; sw.js shows it.
window.ClubPush = (function () {
    const VAPID_PUBLIC = 'BMIVLhTu55hmYIont52kqBHtkqYQDZi3l_5z2FkL-O72Azqb8BpXnSeg2318CTlzr1dXtZKD0ha6laqZOs2w2aY';
    // Android app (1.3.0 and later): the app itself subscribes and shows the notifications (ClubPush, PushReceiver)
    const C = window.Capacitor;
    const has = name => !!(C && C.isNativePlatform && C.isNativePlatform() && C.isPluginAvailable(name));
    const app = has('ClubPush') ? C.Plugins.ClubPush : has('PushNotifications') && C.getPlatform() === 'ios' ? iphoneApp(C.Plugins.PushNotifications) : null;
    const supported = !!app || 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    // iPhone app (1.3 and later): Apple gives the phone an address; the Worker sends the text itself
    function iphoneApp(P) {
        P.addListener('pushNotificationActionPerformed', e => {   // a tap on a notification
            const url = String((e.notification && e.notification.data && e.notification.data.url) || '');
            if (/^https:\/\//.test(url)) location.href = url;
        });
        return {
            async status() {
                const endpoint = localStorage.getItem('club_push_app');
                return { endpoint, on: !!endpoint && (await P.checkPermissions()).receive === 'granted' };
            },
            async enable() {
                if ((await P.requestPermissions()).receive !== 'granted') return { on: false };
                const token = await new Promise((done, fail) => {
                    setTimeout(() => fail(new Error('timeout')), 15000);
                    Promise.all([P.addListener('registration', t => done(t.value)), P.addListener('registrationError', e => fail(new Error(e.error)))]).then(() => P.register()).catch(fail);
                });
                return { on: true, endpoint: 'https://api.push.apple.com/3/device/' + String(token).toLowerCase() };
            },
            disable: () => P.unregister()
        };
    }
    function b64ToBytes(s) {
        const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
        return Uint8Array.from(b, c => c.charCodeAt(0));
    }
    async function subId(endpoint) {
        const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
        return Array.from(new Uint8Array(h), x => x.toString(16).padStart(2, '0')).join('');
    }
    async function current() {
        if (!supported) return null;
        try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch (e) { return null; }
    }
    async function save(endpoint, getDb, memberId) {
        const db = await getDb();
        await db.collection('pushSubs').doc(await subId(endpoint)).set({
            endpoint,
            createdAt: new Date().toISOString(),
            ua: navigator.userAgent.slice(0, 290),
            memberId: memberId && /^[A-Za-z0-9_.-]{1,100}$/.test(memberId) ? memberId : null
        });
    }
    async function appOn(getDb, memberId) {
        const r = await app.enable({ key: VAPID_PUBLIC });
        if (!r.on) return false;
        if (localStorage.getItem('club_push_app') !== r.endpoint) {   // new, or Google replaced the address
            await save(r.endpoint, getDb, memberId);
            localStorage.setItem('club_push_app', r.endpoint);
        }
        return true;
    }
    async function isOn(getDb, memberId) {
        if (app) {
            const on = (await app.status()).on;
            if (on) appOn(getDb, memberId).catch(() => {});
            return on;
        }
        return !!(await current()) && Notification.permission === 'granted';
    }
    // → false when the person did not allow notifications. getDb: () => signed-in Firestore (or a promise of it)
    async function enable(getDb, memberId) {
        if (app) return appOn(getDb, memberId);
        if (await Notification.requestPermission() !== 'granted') return false;
        const reg = await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) ||
            await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
        await save(sub.endpoint, getDb, memberId);
        return true;
    }
    async function disable(getDb) {
        if (app) {
            const { endpoint } = await app.status();
            await app.disable();
            localStorage.removeItem('club_push_app');
            if (endpoint) try { await (await getDb()).collection('pushSubs').doc(await subId(endpoint)).delete(); } catch (e) { /* the server drops it on the next send */ }
            return;
        }
        const sub = await current();
        if (!sub) return;
        const id = await subId(sub.endpoint);
        await sub.unsubscribe();
        try { const db = await getDb(); await db.collection('pushSubs').doc(id).delete(); } catch (e) { /* the server drops it on the next send */ }
    }
    return { supported, isOn, enable, disable };
})();
