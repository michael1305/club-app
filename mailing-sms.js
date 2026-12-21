// "SMS to the whole list" (mailing.html, SMS tab). Only talks to our server (contest-api), which checks that this is an owner,
// removes whoever must not get it, and sends exactly the text that was tried. Hidden from everyone else.
(function (root) {
    'use strict';
    const API = 'https://club-contest-api.contest-api.workers.dev/api/mailing/sms', SIGN = '\n\nלהסרה השיבו הסר';
    // How Micropay counts: 70 letters in one message, 67 in each part of a longer one (140 / 134 without Hebrew or emoji)
    function parts(text) {
        const wide = /[^\x00-\x7f]/.test(text), n = text.length;
        return !n ? 0 : n <= (wide ? 70 : 140) ? 1 : Math.ceil(n / (wide ? 67 : 134));
    }
    const STATE = { sending: 'נשלחת למיקרופיי…', scheduled: 'ממתינה', running: 'נשלחת עכשיו', done: '✓ נשלחה', empty: 'לא נמצאו מספרים ברשימה', stopped: 'נעצרה באמצע', noMsgLeft: 'נעצרה: נגמרה היתרה במיקרופיי', cancelled: 'בוטלה', missing: '⚠️ לא נמצאה במיקרופיי. אולי בוטלה שם', unknown: '⚠️ לא ידוע אם נשלחה, צריך לבדוק במיקרופיי' };
    function start(user, askYes, esc) {
        const $ = id => document.getElementById(id), num = n => Number(n).toLocaleString('he-IL');
        let allowed = null, busy = false, tried = null, credit = null, items = [], timer = 0, visible = false;   // tried: { id, text }
        async function call(body) {
            let r, j = {};
            try {
                r = await fetch(API, { method: 'POST', cache: 'no-store', headers: { Authorization: 'Bearer ' + await user().getIdToken(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                j = await r.json();
            } catch (e) { throw new Error(body.act === 'send' ? 'אין תשובה מהשרת. לא לשלוח שוב לפני שבודקים למטה אם ההודעה נקלטה.' : 'אין תשובה מהשרת. אפשר לנסות שוב.'); }
            if (!r.ok) throw Object.assign(new Error(j.error || 'הפעולה נכשלה. אפשר לנסות שוב.'), { status: r.status });
            return j;
        }
        const text = () => $('s-text').value.replace(/\r\n?/g, '\n').trim();
        const hour = ms => new Date(ms).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
        function draw() {
            $('s-card').hidden = !(visible && allowed); if ($('s-card').hidden) return;
            const t = text(), n = parts(t);
            $('s-count').textContent = num(t.length) + ' תווים. ' + (n > 1 ? 'כל אדם נחשב ל־' + n + ' הודעות בחיוב.' : 'כל אדם נחשב להודעה אחת בחיוב.') + (credit === null ? '' : ' היתרה במיקרופיי: ' + num(credit) + ' הודעות.');
            $('s-trial').disabled = busy; $('s-text').disabled = busy;
            $('s-send').disabled = busy || !tried || tried.text !== t;
            $('s-items').hidden = !items.length;
            $('s-items').innerHTML = items.map(c => {
                const waiting = c.state === 'scheduled' && c.sendAt > Date.now();
                return '<div class="inv"><span>' + esc(c.text.length > 90 ? c.text.slice(0, 90) + '…' : c.text) + '<small>' + esc((waiting ? 'תצא ב־' : '') + hour(c.sendAt) + ' · ' + (c.state === 'scheduled' && !waiting ? 'יוצאת עכשיו' : STATE[c.state] || c.state) + (c.missed ? ' · לא נשלחה ל־' + num(c.missed) : '')) + '</small></span>' +
                    (waiting ? '<button class="btn" data-stop="' + esc(c.id) + '"' + (busy ? ' disabled' : '') + '>ביטול</button>' : '') + '</div>';
            }).join('');
            clearTimeout(timer);
            if (items.some(c => ['scheduled', 'running', 'sending'].includes(c.state))) timer = setTimeout(() => { if (visible && !busy && !document.hidden) load(); else draw(); }, 30e3);
        }
        async function load() {
            try { const j = await call({ act: 'list' }); allowed = true; credit = j.credit; items = j.items || []; }
            catch (e) { if (e.status === 403 || e.status === 401) allowed = false; else if (allowed) $('s-msg').textContent = e.message; else allowed = null; }
            draw();
        }
        async function act(wait, f) {
            if (busy) return; busy = true; $('s-msg').textContent = wait; draw();
            let m; try { m = await f(); } catch (e) { m = e.message; }
            busy = false; await load(); $('s-msg').textContent = m;
        }
        $('s-text').value = SIGN;
        $('s-text').addEventListener('input', draw);
        $('s-trial').addEventListener('click', () => {
            const t = text(), phone = $('s-phone').value;
            if (!t.replace(SIGN.trim(), '').trim()) { $('s-msg').textContent = 'צריך לכתוב הודעה.'; return; }
            tried = null;
            act('שולח ניסיון…', async () => { tried = { id: (await call({ act: 'trial', text: t, phone })).id, text: t }; return 'הניסיון נשלח ✓ אם ההודעה הגיעה ונראית טוב, אפשר לשלוח לכל הרשימה.'; });
        });
        $('s-send').addEventListener('click', async () => {
            const x = tried; if (!x || busy || x.text !== text()) return;
            const clock = new Date().toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }), h = parseInt(clock, 10), late = h < 8 || h >= 21 ? 'שים לב, השעה בישראל עכשיו ' + clock + '.\n\n' : '';
            if (!(await askYes(late + 'לשלוח את ההודעה לכל רשימת המאסטר במיקרופיי? היא תצא בעוד כ־5 דקות, ועד אז אפשר לבטל.\n\n' + x.text, 'שליחה לכולם'))) return;
            if (busy || tried !== x) return;
            tried = null;   // one try, one sending
            act('שולח למיקרופיי…', async () => { const r = await call({ act: 'send', id: x.id }); return 'ההודעה תצא ב־' + hour(r.sendAt) + '. ' + (r.cancel ? 'עד אז אפשר לבטל כאן למטה.' : '⚠️ לא לשלוח שוב. ביטול אפשרי רק באתר של מיקרופיי.'); });
        });
        $('s-items').addEventListener('click', e => {
            const b = e.target.closest('[data-stop]'); if (!b) return;
            act('מבטל…', async () => { await call({ act: 'cancel', id: b.dataset.stop }); return 'השליחה בוטלה ✓ שום הודעה לא יצאה.'; });
        });
        return { show(on) { const first = on && !visible; visible = on; draw(); if (first && allowed !== false && !busy) load(); } };
    }
    const api = { start, parts };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MailingSms = api;
})(typeof window !== 'undefined' ? window : globalThis);
