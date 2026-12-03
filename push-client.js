// Web Push subscription of this browser, shared by the home page (the bell) and the member's profile (user.html).
// The subscription goes to pushSubs/{sha256(endpoint)}; admins send from admin.html through the Worker; sw.js shows it.
window.ClubPush = (function () {
    const VAPID_PUBLIC = 'BMIVLhTu55hmYIont52kqBHtkqYQDZi3l_5z2FkL-O72Azqb8BpXnSeg2318CTlzr1dXtZKD0ha6laqZOs2w2aY';
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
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
    async function isOn() { return !!(await current()) && Notification.permission === 'granted'; }
    // → false when the person did not allow notifications. getDb: () => signed-in Firestore (or a promise of it)
    async function enable(getDb, memberId) {
        if (await Notification.requestPermission() !== 'granted') return false;
        const reg = await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) ||
            await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
        const db = await getDb();
        await db.collection('pushSubs').doc(await subId(sub.endpoint)).set({
            endpoint: sub.endpoint,
            createdAt: new Date().toISOString(),
            ua: navigator.userAgent.slice(0, 290),
            memberId: memberId && /^[A-Za-z0-9_.-]{1,100}$/.test(memberId) ? memberId : null
        });
        return true;
    }
    async function disable(getDb) {
        const sub = await current();
        if (!sub) return;
        const id = await subId(sub.endpoint);
        await sub.unsubscribe();
        try { const db = await getDb(); await db.collection('pushSubs').doc(id).delete(); } catch (e) { /* the server drops it on the next send */ }
    }
    return { supported, isOn, enable, disable };
})();
