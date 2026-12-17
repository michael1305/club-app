// Counts one opening of the app (index / card / vote pages) for the owner's statistics: contest-api /api/seen.
// Sent: a random id made on this device, and the member's card id if signed in. Nothing else.
// Coming back within half an hour is the same visit (the Worker checks that too).
(function () {
    const API = 'https://club-contest-api.contest-api.workers.dev/api/seen', GAP = 30 * 60e3;
    if (location.hostname !== 'club.gadibitton.co.il' || navigator.webdriver) return;   // not from test copies
    function count() {
        if (document.visibilityState !== 'visible') return;
        let device, memberId, last;
        try {
            device = localStorage.getItem('club_device');
            if (!/^[0-9a-f]{32}$/.test(device || '')) {
                device = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
                localStorage.setItem('club_device', device);
            }
            memberId = localStorage.getItem('club_member_id') || '';
            // a phone that was used for the back office: staff are not counted (with a card, the Worker checks the staff list)
            if (!memberId && localStorage.getItem('club_admin_device') === '1') return;
            last = JSON.parse(localStorage.getItem('club_seen') || '{}');
            const who = memberId ? 'm' : 'd', ago = Date.now() - (last.t || 0);
            if (last.who === who && ago >= 0 && ago < GAP) return;
            localStorage.setItem('club_seen', JSON.stringify({ t: Date.now(), who }));
        } catch (e) { return; }   // private mode: not counted (it would look like a new device every time)
        fetch(API, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device, memberId }) })
            .then(r => { if (!r.ok) throw 0; })
            .catch(() => { try { localStorage.setItem('club_seen', JSON.stringify(last || {})); } catch (e) { /* nothing to do */ } });
    }
    setTimeout(count, 3000);   // after the page is up, and only if the person stayed
    document.addEventListener('visibilitychange', () => setTimeout(count, 1000));
})();
