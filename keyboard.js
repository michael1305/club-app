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
