// "SMS to the whole list" (mailing.html, SMS tab). Only talks to our server (contest-api), which checks that this is full-access staff,
// skips whoever must not get it (nobody comes off the master list), and sends exactly the text that was tried. Hidden from everyone else.
(function (root) {
    'use strict';
    const API = 'https://club-contest-api.contest-api.workers.dev/api/mailing/sms', SIGN = '\n\nלהסרה השיבו 10';
    // How Micropay counts: 70 letters in one message, 67 in each part of a longer one (140 / 134 without Hebrew or emoji)
    function parts(text) {
        const wide = /[^\x00-\x7f]/.test(text), n = text.length;
        return !n ? 0 : n <= (wide ? 70 : 140) ? 1 : Math.ceil(n / (wide ? 67 : 134));
    }
    const STATE = { sending: 'נשלחת למיקרופיי…', planned: 'מתוזמנת', missed: '⚠️ לא נשלחה בזמן, צריך לשלוח מחדש', scheduled: 'ממתינה', running: 'נשלחת עכשיו', done: '✓ נשלחה', empty: 'לא נמצאו מספרים ברשימה', stopped: 'נעצרה באמצע', noMsgLeft: 'נעצרה: נגמרה היתרה במיקרופיי', cancelled: 'בוטלה', missing: '⚠️ לא נמצאה במיקרופיי. אולי בוטלה שם', unknown: '⚠️ לא ידוע אם נשלחה, צריך לבדוק במיקרופיי' };
    function start(user, askYes, esc, phonesIn, readFile, joined) {   // joined: { undecided(): how many wait for a decision, done(): the new ones are on the list now }
        const $ = id => document.getElementById(id), num = n => Number(n).toLocaleString('he-IL');
        let allowed = null, busy = false, tried = null, credit = null, items = [], timer = 0, visible = false, later = false, people = null;   // tried: { id, text }
        async function call(body) {
            let r, j = {};
            try {
                r = await fetch(API, { method: 'POST', cache: 'no-store', headers: { Authorization: 'Bearer ' + await user().getIdToken(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                j = await r.json();
            } catch (e) { throw new Error(body.act === 'send' ? 'אין תשובה מהשרת. לא לשלוח שוב לפני שבודקים למטה אם ההודעה נקלטה.' : 'אין תשובה מהשרת. אפשר לנסות שוב.'); }
            if (!r.ok) throw Object.assign(new Error(j.error || 'הפעולה נכשלה. אפשר לנסות שוב.'), { status: r.status });
            return j;
        }
        const news = n => n === 1 ? 'חבר חדש אחד ייכנס' : num(n) + ' חברים חדשים ייכנסו';
        const text = () => $('s-text').value.replace(/\r\n?/g, '\n').trim();
        const hour = ms => new Date(ms).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
        function draw() {
            $('s-card').hidden = !(visible && allowed); if ($('s-card').hidden) return;
            const t = text(), n = parts(t), waits = items.filter(c => c.state === 'planned' || (c.state === 'scheduled' && c.sendAt > Date.now())).length;
            $('s-wait').textContent = waits ? (waits === 1 ? 'הודעה אחת ממתינה' : waits + ' הודעות ממתינות') : '';
            $('s-people').textContent = !people ? '' : people.people ? 'תישלח ל־' + num(people.people) + ' אנשים. ' + num(people.skipped) + ' מהמאסטר לא יקבלו.' + (people.fresh ? ' ' + news(people.fresh) + ' למאסטר לבד, לפני השליחה.' : '') : 'רשימת המאסטר עוד לא נטענה, ולכן אי אפשר לשלוח לכולם.';
            $('s-count').textContent = num(t.length) + ' תווים. ' + (n > 1 ? 'כל אדם נחשב ל־' + n + ' הודעות בחיוב.' : 'כל אדם נחשב להודעה אחת בחיוב.') + (people && people.people && n ? ' בסך הכול ' + num(people.people * n) + ' הודעות.' : '') + (credit === null ? '' : ' היתרה במיקרופיי: ' + num(credit) + ' הודעות.');
            $('s-trial').disabled = $('s-add').disabled = $('s-pick').disabled = busy; $('s-text').disabled = busy;
            $('s-send').disabled = busy || !tried || tried.text !== t || (people && !people.people) || (later && !$('s-at').value);
            $('s-send').textContent = later ? '🕒 תזמון לכל הרשימה' : '📤 שליחה לכל הרשימה';
            $('s-at').hidden = !later;
            $('s-when').querySelectorAll('button').forEach(b => { b.setAttribute('aria-pressed', String((b.dataset.w === 'later') === later)); b.disabled = busy; }); $('s-at').disabled = busy;
            $('s-items').hidden = !items.length;
            $('s-items').innerHTML = items.map(c => {
                const waiting = c.state === 'planned' || (c.state === 'scheduled' && c.sendAt > Date.now());
                return '<div class="inv"><span>' + esc(c.text.length > 90 ? c.text.slice(0, 90) + '…' : c.text) + '<small>' + esc((waiting ? 'תצא ב' : '') + hour(c.sendAt) + ' · ' + (c.state === 'scheduled' && !waiting ? 'יוצאת עכשיו' : c.state === 'planned' && c.sendAt < Date.now() ? 'מתעכבת, עוד מנסים' : STATE[c.state] || c.state) + (c.missed ? ' · לא נשלחה ל־' + num(c.missed) : '')) + '</small></span>' +
                    (waiting ? '<button class="btn" data-stop="' + esc(c.id) + '"' + (busy ? ' disabled' : '') + '>ביטול</button>' : '') + '</div>';
            }).join('');
            clearTimeout(timer);
            if (items.some(c => ['planned', 'scheduled', 'running', 'sending'].includes(c.state) && c.sendAt - Date.now() < 15 * 60e3)) timer = setTimeout(() => { if (visible && !busy && !document.hidden) load(); else draw(); }, 30e3);
        }
        async function load() {   // the people are counted only when the box is open
            try { const j = await call({ act: 'list', ...($('s-card').open && !people ? { people: true } : {}) }); if (j.people !== undefined) people = { people: j.people, skipped: j.skipped, fresh: j.fresh || 0 }; allowed = true; credit = j.credit; items = j.items || []; }
            catch (e) { if (e.status === 403 || e.status === 401) allowed = false; else if (allowed) $('s-msg').textContent = e.message; else allowed = null; }
            draw();
        }
        async function act(wait, f) {
            if (busy) return; busy = true; $('s-msg').textContent = wait; draw();
            let m; try { m = await f(); } catch (e) { m = e.message; }
            busy = false; await load(); $('s-msg').textContent = m;
        }
        $('s-text').value = SIGN;
        $('s-text').addEventListener('input', draw); $('s-at').addEventListener('input', draw);
        $('s-when').addEventListener('click', e => {
            const b = e.target.closest('[data-w]'); if (!b || busy) return;
            later = b.dataset.w === 'later'; $('s-at').min = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).slice(0, 16).replace(' ', 'T'); draw();
        });
        $('s-trial').addEventListener('click', () => {
            const t = text(), phone = $('s-phone').value;
            if (!t.replace(SIGN.trim(), '').trim()) { $('s-msg').textContent = 'צריך לכתוב הודעה.'; return; }
            tried = null;
            act('שולח ניסיון…', async () => { tried = { id: (await call({ act: 'trial', text: t, phone })).id, text: t }; return 'הניסיון נשלח ✓ אם ההודעה הגיעה ונראית טוב, אפשר לשלוח לכל הרשימה.'; });
        });
        $('s-send').addEventListener('click', async () => {
            const x = tried; if (!x || busy || x.text !== text()) return;
            const at = later ? $('s-at').value : '';
            if (later && !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(at)) return;
            const day = at && new Date(at + 'Z').toLocaleString('he-IL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
            const clock = at ? at.slice(11) : new Date().toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }), h = parseInt(clock, 10), late = h < 8 || h >= 21 ? 'שים לב, ' + (at ? 'ההודעה תצא בשעה ' : 'השעה בישראל עכשיו ') + clock + '.\n\n' : '';
            if (!(await askYes(late + (at ? 'לתזמן את ההודעה לכל רשימת המאסטר? היא תצא ב' + day + ' לפי שעון ישראל, ועד אז אפשר לבטל.' : 'לשלוח את ההודעה ' + (people ? 'ל־' + num(people.people) + ' אנשים' : 'לכל רשימת המאסטר') + '? היא תצא בעוד כ־5 דקות, ועד אז אפשר לבטל.') + (people && people.fresh ? ' לפני כן ' + news(people.fresh) + ' למאסטר.' : '') +
                (joined.undecided() ? ' שים לב, ' + (joined.undecided() === 1 ? 'אחד שב"להחלטה" לא ייכנס' : num(joined.undecided()) + ' שב"להחלטה" לא ייכנסו') + ' ולא יופיע שוב, כדאי לבדוק קודם.' : '') + '\n\n' + x.text, at ? 'תזמון לכולם' : 'שליחה לכולם'))) return;
            if (busy || tried !== x) return;
            tried = null;   // one try, one sending
            act('מוסיף את החדשים ושולח למיקרופיי…', async () => { const r = await call({ act: 'send', id: x.id, ...(at ? { at } : {}) }); people = null; if (r.added !== undefined) await joined.done(); return (r.added ? 'נוספו למאסטר ' + num(r.added) + ' חדשים ✓ ' : '') + 'ההודעה תצא ב' + hour(r.sendAt) + '. ' + (r.cancel ? 'עד אז אפשר לבטל כאן למטה.' : '⚠️ לא לשלוח שוב. ביטול אפשרי רק באתר של מיקרופיי.'); });
        });
        // More numbers for the master list. local: 9725… → 05…
        async function addAll(phones, bad) {
            const l = phones.map(p => '0' + p.slice(3)); if (!l.length) { $('s-msg').textContent = 'לא נמצאו מספרי נייד ישראליים.'; return false; }
            if (!(await askYes('להוסיף ' + (l.length === 1 ? 'מספר אחד' : num(l.length) + ' מספרים') + ' למאסטר, במיקרופיי וכאן? להוסיף רק מי שאישר לקבל הודעות. מי שכבר נמצא לא ייכנס פעמיים, ולא נשלחת הודעה.', 'הוספה'))) return false;
            if (busy) return false;
            let ok = false;
            await act('מוסיף…', async () => { const r = await call({ act: 'add', phones: l }); ok = true; people = null; return 'נוספו למאסטר ' + num(r.added) + ' ✓' + (r.already ? ' עוד ' + num(r.already) + ' כבר היו.' : '') + (r.blocked ? ' ' + num(r.blocked) + ' חסומים במיקרופיי.' : '') + (bad ? ' ' + num(bad) + ' שורות לא תקינות נשארו בתיבה.' : ''); });
            return ok;
        }
        $('s-add').addEventListener('click', async () => { if (busy) return; const r = phonesIn($('s-new').value); if (await addAll(r.phones, r.bad.length)) $('s-new').value = r.bad.join('\n'); });
        $('s-pick').addEventListener('click', () => { if (!busy) $('s-file').click(); });
        $('s-file').addEventListener('change', async () => {
            const f = $('s-file').files[0]; $('s-file').value = ''; if (!f || busy) return;
            $('s-msg').textContent = 'קורא את הקובץ…';
            let l; try { l = await readFile(f); } catch (e) { $('s-msg').textContent = 'לא הצלחנו לקרוא את הקובץ.'; return; }
            $('s-msg').textContent = ''; await addAll(l, 0);
        });
        $('s-items').addEventListener('click', e => {
            const b = e.target.closest('[data-stop]'); if (!b) return;
            act('מבטל…', async () => { await call({ act: 'cancel', id: b.dataset.stop }); return 'השליחה בוטלה ✓ שום הודעה לא יצאה.'; });
        });
        $('s-card').addEventListener('toggle', () => { if ($('s-card').open && !people && !busy) load(); });
        return { show(on) { const first = on && !visible; visible = on; if (first) people = null; draw(); if (first && allowed !== false && !busy) load(); }, recount() { people = null; if (visible && allowed && !busy) load(); } };
    }
    const api = { start, parts };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MailingSms = api;
})(typeof window !== 'undefined' ? window : globalThis);
