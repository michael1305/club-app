// Questions and messages of the back office, in Hebrew. Replaces confirm() / alert() / prompt():
// their buttons follow the phone's language (OK / Cancel).
//   await askYes('למחוק?', 'מחיקה')  → true / false
//   await askText('שם:', 'דנה')      → the text, or null when cancelled
//   tellUser('הפעולה נכשלה')          → only a "סגירה" button
function _askBox(text, yes, no, value) {
    return new Promise(done => {
        const d = document.createElement('dialog');
        d.dir = 'rtl';
        d.style.cssText = 'border:0;border-radius:18px;padding:22px 20px 18px;width:min(88vw,360px);box-sizing:border-box;margin:auto;background:#fff;color:#141414;box-shadow:0 12px 40px rgba(0,0,0,.3);font-family:Assistant,Heebo,Arial,sans-serif';
        let input = null;
        // The answer is taken on the tap itself: the browser's own 'close' event can come late (it still covers Escape / back)
        const end = ok => { d.close(); d.remove(); done(input ? (ok ? input.value : null) : ok); };
        const p = document.createElement('p');
        p.textContent = text;
        p.style.cssText = 'margin:0 0 18px;font-size:17px;line-height:1.5;font-weight:600;white-space:pre-line;overflow-wrap:anywhere';
        d.append(p);
        if (value !== undefined) {
            input = document.createElement('input');
            input.type = 'text';
            input.value = value;
            input.setAttribute('aria-label', text);
            input.style.cssText = 'width:100%;box-sizing:border-box;padding:12px;margin:0 0 16px;border:1.5px solid #d8d2c7;border-radius:12px;font:inherit;font-size:16px';
            input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); end(true); } });
            d.append(input);
        }
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:10px';
        const danger = /^(מחיקה|הסרה|למחוק)/.test(yes || '');
        const add = (label, val, css) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = label;
            b.style.cssText = 'flex:1;min-height:48px;padding:10px;border:0;border-radius:12px;font:inherit;font-size:17px;font-weight:700;cursor:pointer;' + css;
            b.addEventListener('click', () => end(val));
            row.append(b);
            return b;
        };
        if (yes) add(yes, true, danger ? 'background:#c8202f;color:#fff' : 'background:#1d6b3a;color:#fff');
        const noBtn = add(no, false, 'background:#ebe6dd;color:#141414');
        d.append(row);
        d.addEventListener('close', () => { if (d.isConnected) end(false); });
        document.body.append(d);
        d.showModal();
        (input || noBtn).focus();
    });
}
function askYes(text, yes, no) { return _askBox(text, yes || 'אישור', no || 'ביטול'); }
function askText(text, value) { return _askBox(text, 'אישור', 'ביטול', value || ''); }
function tellUser(text) { return _askBox(text, '', 'סגירה'); }
