// Full-screen prize draw for the big screens (opened from contest-admin.html).
//   openDrawShow({ pool, test, onWinner, pick })
// pick (draw.html): the server chooses → {winner: {name, city}, trial}; pool is then only the running names.
// pool: [{ name, city, phone }]. The winner is picked first, with the browser's secure random generator;
// the running names are only the show. Other voters appear as first name + initial, and no phone
// number is ever put on the screen.
(() => {
  const SPIN_MS = 10000, HOLD_MS = 1300, ROWS = 70;
  const CSS = `
  #dshow { position: fixed; inset: 0; z-index: 1000; overflow: hidden; direction: rtl; color: #fff; text-align: center; user-select: none; -webkit-user-select: none;
    font-family: 'Assistant', Arial, sans-serif; background: radial-gradient(ellipse at 50% 42%, #1c2f6e 0%, #0b1436 48%, #04081a 100%); --u: min(1vw, 1.45vh); }   /* the content fills about 3/4 of the height: projectors and LED walls cut the edges */
  @media (max-aspect-ratio: 1/1) { #dshow { --u: min(1.9vw, 1.1vh); } }
  #dshow .beams { position: absolute; left: 50%; top: 45%; width: 260vmax; height: 260vmax; margin: -130vmax 0 0 -130vmax; opacity: .16;
    background: repeating-conic-gradient(#f2c75c 0 6deg, transparent 6deg 24deg); -webkit-mask: radial-gradient(circle, #000 0, transparent 46%); mask: radial-gradient(circle, #000 0, transparent 46%); animation: ds-turn 90s linear infinite; }
  #dshow.spin .beams { animation-duration: 14s; opacity: .26; }
  #dshow.done .beams { animation-duration: 40s; opacity: .42; }
  @keyframes ds-turn { to { transform: rotate(360deg); } }
  #dshow canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 3; }
  #dshow .stage { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 3vh 4vw; z-index: 2; }
  #dshow .stage[hidden] { display: none; }
  #dshow .logo { width: calc(var(--u) * 22); height: calc(var(--u) * 22); border-radius: 50%; background: #fff; box-shadow: 0 0 calc(var(--u) * 6) rgba(242,199,92,.6); }
  #dshow .big { font-family: 'Secular One', 'Assistant', sans-serif; font-weight: 400; line-height: 1.12; margin: 0;
    background: linear-gradient(180deg, #fff3c4, #f2c75c 55%, #c98f25); -webkit-background-clip: text; background-clip: text; color: transparent; }
  #dshow .go { font-family: 'Secular One', 'Assistant', sans-serif; font-size: calc(var(--u) * 3.2); margin-top: calc(var(--u) * 3.4); padding: calc(var(--u) * 1.1) calc(var(--u) * 5); min-height: 48px; border: 0; border-radius: 999px; cursor: pointer;
    color: #3a1a08; background: linear-gradient(180deg, #ffe9a6, #f2c75c 50%, #d9a43a); box-shadow: 0 0 calc(var(--u) * 4) rgba(242,199,92,.55); }
  #dshow .note { min-height: 1.5em; margin-top: calc(var(--u) * 1.6); font-size: max(17px, calc(var(--u) * 2)); font-weight: 700; }
  #dshow .head { display: flex; align-items: center; justify-content: center; gap: calc(var(--u) * 2.5); }
  #dshow .head .logo { width: calc(var(--u) * 13); height: calc(var(--u) * 13); }
  #dshow .reel { position: relative; width: min(88vw, calc(var(--u) * 84)); height: calc(var(--u) * 36); margin-top: calc(var(--u) * 1.6); overflow: hidden; border-radius: calc(var(--u) * 2.4); background: rgba(3,7,24,.72); border: calc(var(--u) * .45) solid #f2c75c; box-shadow: 0 0 calc(var(--u) * 7) rgba(242,199,92,.4); }
  #dshow .reel::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, #050a1f 2%, transparent 36%, transparent 64%, #050a1f 98%); }
  #dshow .reel .pick { position: absolute; inset: calc(var(--u) * 12) 0 auto 0; height: calc(var(--u) * 12); background: rgba(242,199,92,.17); border-block: calc(var(--u) * .3) solid #f2c75c; }
  #dshow .reel.hit .pick { animation: ds-hit .32s ease-in-out 4 alternate; }
  @keyframes ds-hit { to { background: rgba(242,199,92,.65); } }
  #dshow .strip { position: absolute; inset: 0 0 auto 0; will-change: transform; }
  #dshow .strip div { height: calc(var(--u) * 12); display: flex; align-items: center; justify-content: center; font-family: 'Secular One', 'Assistant', sans-serif; font-size: calc(var(--u) * 7.6); white-space: nowrap; }
  #dshow .crown { display: flex; align-items: center; justify-content: center; gap: calc(var(--u) * 2.5); font-size: calc(var(--u) * 8); line-height: 1.1; margin-bottom: calc(var(--u) * .8); }
  #dshow .crown .logo { width: calc(var(--u) * 15.5); height: calc(var(--u) * 15.5); }
  #dshow .wname { --fit: 1; font-size: calc(var(--u) * 11.5 * var(--fit)); max-width: 94vw; overflow-wrap: anywhere; animation: ds-pop .9s cubic-bezier(.2,1.6,.4,1) both; }
  @media (min-aspect-ratio: 1/1) { #dshow .wname { white-space: nowrap; } }
  @media (max-aspect-ratio: 1/1) { #dshow .wname.long { font-size: calc(var(--u) * 9); } }
  #dshow .wcity { font-size: calc(var(--u) * 4.4); font-weight: 700; margin-top: calc(var(--u) * .4); }
  @keyframes ds-pop { from { transform: scale(.2); opacity: 0; } }
  #dshow .tools { position: absolute; z-index: 5; top: max(12px, env(safe-area-inset-top)); left: 12px; display: flex; gap: 8px; opacity: .55; margin: 0; }
  #dshow .tools:hover, #dshow .tools:focus-within { opacity: 1; }
  #dshow .tools button { width: 44px; height: 44px; border-radius: 50%; border: 1px solid rgba(255,255,255,.4); background: rgba(5,9,22,.6); color: #fff; font-size: 18px; cursor: pointer; padding: 0; }
  #dshow .badge { position: absolute; z-index: 5; top: 14px; right: 14px; padding: 6px 14px; border-radius: 999px; background: #a15c00; font-weight: 700; font-size: 15px; }
  #dshow button:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
  @media (prefers-reduced-motion: reduce) { #dshow .beams, #dshow .wname, #dshow .reel.hit .pick { animation: none; } }`;

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  // Every ticket has exactly the same chance (values that would favour the first ones are thrown away)
  function randomIndex(n) {
    const top = Math.floor(0x100000000 / n) * n, r = new Uint32Array(1);
    do crypto.getRandomValues(r); while (r[0] >= top);
    return r[0] % n;
  }
  function shortName(name) {
    const p = String(name || '').trim().split(/\s+/);
    return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '׳' : (p[0] || '—');
  }

  window.openDrawShow = ({ pool, test, onWinner, pick }) => {
    if (document.getElementById('dshow') || !pool.length) return;
    if (!document.getElementById('ds-css')) {
      const st = el('style'); st.id = 'ds-css'; st.textContent = CSS; document.head.append(st);
      const f = el('link'); f.rel = 'stylesheet'; f.href = 'https://fonts.googleapis.com/css2?family=Assistant:wght@600;700&family=Secular+One&display=swap'; document.head.append(f);
    }
    let left = pool.slice(), phase = 'idle', muted = false, closed = false, busy = false, ac = null, bits = [], confettiOn = false;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = el('div'); root.id = 'dshow'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'הגרלה');
    const canvas = el('canvas'), g = canvas.getContext('2d');
    const idle = el('div', 'stage'), spin = el('div', 'stage'), win = el('div', 'stage');
    win.setAttribute('aria-live', 'polite');

    const logo = el('img', 'logo'); logo.src = 'contest-logo-2026.webp'; logo.alt = '';
    const title = el('h1', 'big', 'ההגרלה הגדולה'); title.style.cssText = 'font-size:calc(var(--u)*10);margin-top:calc(var(--u)*2)';
    const go = el('button', 'go', 'מתחילים!'); go.type = 'button';
    const note = el('div', 'note'); note.setAttribute('role', 'alert');
    idle.append(logo, title, go, note);

    const spinT = el('h2', 'big', 'ומי הזוכה?'); spinT.style.fontSize = 'calc(var(--u)*6)';
    const reel = el('div', 'reel'), strip = el('div', 'strip'); reel.append(el('div', 'pick'), strip); const head = el('div', 'head'); head.append(logo.cloneNode(), spinT); spin.append(head, reel);

    const wname = el('h1', 'big wname'), wcity = el('div', 'wcity');
    const wt = el('h2', 'big', 'מזל טוב!'); wt.style.fontSize = 'calc(var(--u)*6)';
    const crown = el('div', 'crown'), logo2 = logo.cloneNode(); crown.append(el('span', '', '🏆'), logo2, el('span', '', '🏆'));
    win.append(crown, wt, wname, wcity);

    const tools = el('div', 'tools'), bx = el('button', '', '✕'), bs = el('button', '', '🔊');
    bx.type = bs.type = 'button'; bx.setAttribute('aria-label', 'סגירה'); bs.setAttribute('aria-label', 'השתקת הצליל'); tools.append(bx, bs);
    root.append(el('div', 'beams'), canvas, idle, spin, win, tools);
    const badge = el('div', 'badge', '🧪 הגרלת ניסיון'); badge.hidden = !test; root.append(badge);
    const back = document.activeElement, oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; document.body.append(root);

    const full = () => { if (!document.fullscreenElement && root.requestFullscreen) root.requestFullscreen().catch(() => {}); };
    const show = p => {
      phase = p; root.className = p; idle.hidden = p !== 'idle'; spin.hidden = p !== 'spin'; win.hidden = p !== 'done';
      if (p === 'idle') go.focus();
    };

    // ---- sound (made here, no audio files) ----
    function tone(freq, at, len, vol, type) {
      if (!ac || muted) return;
      const o = ac.createOscillator(), v = ac.createGain(), t = ac.currentTime + at;
      o.type = type || 'triangle'; o.frequency.value = freq;
      v.gain.setValueAtTime(.0001, t); v.gain.exponentialRampToValueAtTime(vol, t + .012); v.gain.exponentialRampToValueAtTime(.0001, t + len);
      o.connect(v).connect(ac.destination); o.start(t); o.stop(t + len + .02);
    }
    const fanfare = () => {
      [[392, 0, .18], [392, .18, .18], [392, .36, .18], [523.25, .54, .5], [466.16, 1.04, .25], [523.25, 1.3, 1.4]].forEach(([f, a, l]) => { tone(f, a, l, .2, 'sawtooth'); tone(f * 1.25, a, l, .1); tone(f * 1.5, a, l, .1); });
    };

    // ---- confetti ----
    function burst(n, side) {
      const w = canvas.width, h = canvas.height, k = h / 1000, colors = ['#f2c75c', '#ffe9a6', '#e4485b', '#3f8cff', '#37c978', '#ffffff'];
      for (let i = 0; i < n; i++) {
        const fromSide = side !== undefined;
        bits.push({ x: fromSide ? (side ? w : 0) : Math.random() * w, y: fromSide ? h * .85 : -20 - Math.random() * h * .3,
          vx: fromSide ? (side ? -1 : 1) * (4 + Math.random() * 20) * k : (Math.random() - .5) * 3 * k, vy: fromSide ? -(14 + Math.random() * 18) * k : (2 + Math.random() * 3) * k,
          s: (9 + Math.random() * 13) * k, r: Math.random() * 6, vr: (Math.random() - .5) * .3, c: colors[i % colors.length] });
      }
    }
    function confetti() {
      if (calm) return;
      canvas.width = root.clientWidth; canvas.height = root.clientHeight;
      bits = []; confettiOn = true; burst(130, 0); burst(130, 1);
      let last = performance.now(), rain = 0;
      const tick = now => {
        if (!confettiOn || closed) { g.clearRect(0, 0, canvas.width, canvas.height); return; }
        const f = Math.min(3, (now - last) / 16.7), h = canvas.height, k = h / 1000; last = now;
        rain += f; if (rain > 5 && bits.length < 420) { rain = 0; burst(4); }
        g.clearRect(0, 0, canvas.width, h);
        bits = bits.filter(b => b.y < h + 40);
        bits.forEach(b => {
          b.vy = Math.min(b.vy + .42 * k * f, 5.5 * k); b.vx *= Math.pow(.985, f); b.x += b.vx * f; b.y += b.vy * f; b.r += b.vr * f;
          g.save(); g.translate(b.x, b.y); g.rotate(b.r); g.scale(1, Math.cos(b.r * 2)); g.fillStyle = b.c; g.fillRect(-b.s / 2, -b.s / 3, b.s, b.s * .66); g.restore();
        });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }

    // ---- the draw ----
    async function start() {
      if (phase !== 'idle' || busy || !left.length) return;
      full();
      try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch (e) { /* no sound */ }
      let winner;
      if (pick) {
        busy = true; go.disabled = true; note.textContent = '';
        try { const r = await pick(); winner = r.winner; badge.hidden = !r.trial; }
        catch (e) { note.textContent = e.message; }
        busy = false; go.disabled = false;
        if (!winner) { go.focus(); return; }
      } else winner = left[randomIndex(left.length)];
      const target = ROWS - 3;
      strip.replaceChildren(...Array.from({ length: ROWS }, (_, i) => el('div', '', shortName((i === target ? winner : left[Math.floor(Math.random() * left.length)]).name))));
      reel.classList.remove('hit'); show('spin');
      const ms = calm ? 1500 : SPIN_MS;
      let t0 = 0, lastRow = -1;
      const place = row => { const h = strip.firstChild.getBoundingClientRect().height; strip.style.transform = 'translateY(' + (-(row - 1) * h) + 'px)'; };
      const frame = now => {
        if (closed) return;
        t0 = t0 || now;
        const p = Math.min(1, (now - t0) / ms), row = 1 + (target - 1) * (1 - Math.pow(1 - p, 3.4));
        place(row);
        const r = Math.round(row); if (r !== lastRow) { lastRow = r; tone(620 + 500 * p, 0, .05, .11, 'square'); }
        if (p < 1) { requestAnimationFrame(frame); return; }
        reel.classList.add('hit'); tone(880, 0, .5, .2);
        setTimeout(() => {
          if (closed) return;
          if (!pick) left = left.filter(v => v.phone !== winner.phone);
          wname.textContent = winner.name || '—'; wname.classList.toggle('long', String(winner.name || '').length > 14); wcity.textContent = winner.city || '';
          show('done');
          wname.style.setProperty('--fit', 1);
          wname.style.setProperty('--fit', innerWidth > innerHeight ? Math.min(1, root.clientWidth * .92 / wname.scrollWidth) : 1);   // a long name stays on one line
          fanfare(); confetti();
          onWinner(winner);
        }, HOLD_MS);
      };
      requestAnimationFrame(frame);
    }
    function close() {
      if (closed || busy || phase === 'spin') return;   // a draw that started always ends with a recorded winner
      closed = true; confettiOn = false; document.removeEventListener('keydown', keys, true);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      if (ac) ac.close().catch(() => {});
      document.body.style.overflow = oldOverflow; root.remove(); if (back && back.focus) back.focus();
    }
    function keys(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'Tab') {   // keep the focus inside the show
        const f = [...root.querySelectorAll('button')].filter(b => b.offsetParent !== null), i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); return;
      }
      if ((e.key === ' ' || e.key === 'Enter') && phase === 'idle' && !tools.contains(document.activeElement)) { e.preventDefault(); if (!e.repeat) start(); }
    }
    document.addEventListener('keydown', keys, true);
    go.onclick = start; bx.onclick = close;
    logo2.onclick = () => { if (phase !== 'done' || !left.length) return; confettiOn = false; show('idle'); };   // another draw: on purpose nothing on the screen hints at it
    bs.onclick = () => { muted = !muted; bs.textContent = muted ? '🔇' : '🔊'; bs.setAttribute('aria-label', muted ? 'הפעלת הצליל' : 'השתקת הצליל'); };
    show('idle'); full();
  };
})();
