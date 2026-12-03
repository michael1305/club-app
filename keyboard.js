// iPhone opens the keyboard only during the tap itself, not after waiting for the server. Without the keyboard the
// SMS code is not offered above it. So: on the tap, call keepKeyboard() (a hidden field takes the focus), then focus
// the real field when it is ready, and call the function that came back.
function keepKeyboard() {
    const g = document.createElement('input');
    g.type = 'text'; g.inputMode = 'numeric'; g.tabIndex = -1; g.setAttribute('aria-hidden', 'true');
    g.style.cssText = 'position:fixed;top:40%;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px';
    document.body.appendChild(g);
    g.focus({ preventScroll: true });
    return () => g.remove();
}

// Staff: the SMS code that opened the club also signs them in to the back office (the server sends their
// own back-office user only for a number on the staff list). If it fails, the back office simply asks for a code.
async function staffSignIn(c) {
    if (!c || !c.email) return;
    try {
        let app;
        try { app = firebase.app('admin'); } catch (e) { app = firebase.initializeApp(firebase.app().options, 'admin'); }
        await Promise.race([app.auth().signInWithEmailAndPassword(c.email, c.password), new Promise(r => setTimeout(r, 6000))]);
    } catch (e) { /* the back office asks for a code */ }
}
