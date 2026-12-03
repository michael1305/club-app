// Dance-contest API (מצעד הריקודים) — Cloudflare Worker.
//
// Why a server at all: SMS goes through Micropay, whose token must stay secret, and the
// club's Firebase project is on the free plan (no Cloud Functions). So this small API:
//   POST /api/send-otp   {phone}        → 4-digit SMS code via Micropay (allowlisted phones only)
//   POST /api/verify-otp {phone, code}  → {token, name}  (signed session token, 30 days)
//   GET  /api/picks      (Bearer token) → {name, picks, open}
//   POST /api/picks      (Bearer token) {picks:[ids]} → saves contestPicks/{phone}
//   POST /api/fb-login   (Bearer token) → {email, password} of the instructor's own Firebase user
//
// Stage 2 — public voting (vote.html), any phone:
//   POST /api/vote/send-otp {phone, name, email?, city, ios} → SMS code (limits: per phone, per IP, per day)
//   POST /api/vote/verify   {phone, code}            → {token, voted, picks}
//   POST /api/club/send-otp {phone, ios}            → SMS code to a NEW club member (phone not registered yet)
//   POST /api/club/register {phone, code, member}   → checks the code, creates members/{id} + phones/{phone} → {id}
//   POST /api/club/register-abroad {phone, member}  → a member living abroad: no SMS, no city (never an Israeli mobile) → {id}
//   POST /api/club/login-otp {phone, ios}           → 6-digit SMS code to an EXISTING member (new phone, no card at hand)
//   POST /api/club/login    {phone, code}           → {id, staff?} that member's card (staff: their back-office user)
//   POST /api/staff/check    {memberId}              → {staff, phone?, role?}: is this club member on the staff list
//   POST /api/staff/send-otp {phone, ios}            → 6-digit SMS code to a staff phone (must be a club member)
//   POST /api/staff/verify   {phone, code}           → {email, password} of that person's own back-office Firebase user
//   POST /api/vote/member   {memberId}               → the member's club details {name, phone, email, city} (SMS still required)
//   POST /api/vote/submit   (Bearer vote token) {picks:{circle:[],couple:[],line:[]}} → final, once
// Voters live in contestVoters/{phone}. Open/closed = contestConfig/vote.open (admin page);
// Testers = contestVoteTesters/{phone}: NO SMS is sent (the code comes back on screen), they may
// vote while it's closed and vote again; their votes are marked test:true and left out of results.
// Testing stage = contestConfig/vote {open, testing}: everyone may vote again and again (real SMS),
// all votes are marked test:true. Once it ends, those people vote for real, once.
//
// After login the page reads/writes contestPicks/{phone} straight in Firestore (Google), so it
// works on networks that block *.workers.dev. The Worker creates one Firebase user per
// instructor (email/password derived from SESSION_SECRET, unguessable) and records
// contestAuth/{uid} = {phone, name}; firestore.rules contestOwner() trusts only that doc.
// It talks to Firestore over REST, signed in as a dedicated Firebase Auth user
// (CONTEST_BOT_EMAIL). firestore.rules contestBot() lets only that user write
// contestOtps / contestPicks and read contestInstructors.
//
// Secrets (wrangler secret put, never in git):
//   MICROPAY_TOKEN, MICROPAY_FROM  — same Micropay account as camp2026 / dance-lock (sender must be pre-approved)
//   CONTEST_BOT_PASSWORD           — password of the bot Firebase user
//   SESSION_SECRET                 — HMAC key for session tokens + OTP hashes

const FB_API_KEY = 'AIzaSyCOBQNSRju9Fgxy3_DZAWapzuyv0DoUUCo';
const FB_PROJECT = 'club-app-8f954';
const CONTEST_BOT_EMAIL = 'contest-bot@club-contest.local';
const SITE_ORIGIN = 'https://club.gadibitton.co.il';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${FB_PROJECT}/databases/(default)/documents`;
const ALLOWED_ORIGINS = [SITE_ORIGIN, 'http://localhost:8080', 'http://127.0.0.1:8080'];
const SESSION_DAYS = 30;
const ID_RE = /^d\d{2,3}$/;
const MAX_PICKS = 200;
const EXTRA_KEYS = ['circle', 'couple', 'line'];

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const cors = {
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Cache-Control': 'no-store',
      Vary: 'Origin'
    };
    if (ALLOWED_ORIGINS.includes(origin)) cors['Access-Control-Allow-Origin'] = origin;
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    try {
      const ctx = new Ctx(env);
      if (path === '/api/send-otp' && req.method === 'POST') return json(200, await sendOtp(ctx, await body(req)));
      if (path === '/api/verify-otp' && req.method === 'POST') return json(200, await verifyOtp(ctx, await body(req)));
      if (path === '/api/picks' && req.method === 'GET') return json(200, await getPicks(ctx, req));
      if (path === '/api/vote/send-otp' && req.method === 'POST') return json(200, await voteSendOtp(ctx, req, await body(req)));
      if ((path === '/api/vote/verify' || path === '/api/vote/verify-otp') && req.method === 'POST') return json(200, await voteVerify(ctx, await body(req)));
      if (path === '/api/ics' && req.method === 'GET') return icsFile(new URL(req.url).searchParams, cors);
      if (path === '/api/club/send-otp' && req.method === 'POST') return json(200, await clubSendOtp(ctx, req, await body(req)));
      if (path === '/api/club/register' && req.method === 'POST') return json(200, await clubRegister(ctx, await body(req)));
      if (path === '/api/club/register-abroad' && req.method === 'POST') return json(200, await clubRegisterAbroad(ctx, req, await body(req)));
      if (path === '/api/club/login-otp' && req.method === 'POST') return json(200, await clubLoginOtp(ctx, req, await body(req)));
      if (path === '/api/club/login' && req.method === 'POST') return json(200, await clubLogin(ctx, await body(req)));
      if (path === '/api/staff/check' && req.method === 'POST') return json(200, await staffCheck(ctx, await body(req)));
      if (path === '/api/staff/send-otp' && req.method === 'POST') return json(200, await staffSendOtp(ctx, req, await body(req)));
      if (path === '/api/staff/verify' && req.method === 'POST') return json(200, await staffVerify(ctx, await body(req)));
      if (path === '/api/vote/member' && req.method === 'POST') return json(200, await voteMember(ctx, await body(req)));
      if (path === '/api/vote/submit' && req.method === 'POST') return json(200, await voteSubmit(ctx, req, await body(req)));
      if (path === '/api/fb-login' && req.method === 'POST') return json(200, await fbLogin(ctx, req));
      if (path === '/api/picks' && req.method === 'POST') return json(200, await savePicks(ctx, req, await body(req)));
      if (path === '/api/push/send' && req.method === 'POST') return json(200, await pushSend(ctx, await body(req)));
      return json(404, { error: 'not found' });
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e && e.stack || e);
      return json(500, { error: 'שגיאת מערכת' });
    }
  }
};

async function body(req) { try { return await req.json(); } catch (e) { return {}; } }

function normalizePhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return /^05\d{8}$/.test(d) ? d : '';
}

// ---------------- handlers ----------------

async function sendOtp(ctx, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'מספר טלפון לא תקין');
  if (!(await ctx.fsGet('contestInstructors/' + phone))) throw new HttpError(403, 'המספר הזה לא מופיע ברשימת המרקידים');
  if (!(await ctx.stage1Open())) throw new HttpError(403, 'הבחירה נסגרה');

  // Rate limit per phone: 60s between codes, 5 codes per hour.
  const now = Date.now();
  const prev = (await ctx.fsGet('contestOtps/' + phone)) || {};
  if (prev.sentAt && now - prev.sentAt < 60e3) throw new HttpError(429, 'קוד נשלח לפני רגע — אפשר לבקש חדש בעוד דקה');
  const inWindow = prev.windowStart && now - prev.windowStart < 3600e3;
  const sendCount = inWindow ? (prev.sendCount || 0) : 0;
  if (sendCount >= 5) throw new HttpError(429, 'יותר מדי בקשות קוד — נסו שוב בעוד שעה');

  const code = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
  const rec = {
    codeHash: await ctx.hmac('o:' + phone + ':' + code),
    expiresAt: now + 10 * 60e3, attempts: 0, sentAt: now,
    sendCount: sendCount + 1, windowStart: inWindow ? prev.windowStart : now
  };
  await ctx.fsSet('contestOtps/' + phone, rec);
  // If the SMS doesn't go out, don't make the person wait 60s before trying again.
  const unblock = () => ctx.fsSet('contestOtps/' + phone, { ...rec, sentAt: 0 }).catch(() => {});

  // Android: last line is the WebOTP format (Chrome fills the code by itself) and must stay last.
  // iPhone: the domain line kept the code from being suggested above the keyboard, so iPhones get the
  // wording that worked in the camp app — English "Your ... code is 1234", no domain line.
  const msg = b.ios
    ? `מצעד הריקודים – קוד הכניסה שלך: ${code}\nYour Dance Contest code is ${code}`
    : `מצעד הריקודים\nקוד הכניסה שלך: ${code}\nתקף ל-10 דקות\n\n@club.gadibitton.co.il #${code}`;
  const url = 'https://www.micropay.co.il/extApi/scheduleSms.php?get=1'
    + '&token=' + encodeURIComponent(ctx.env.MICROPAY_TOKEN || '')
    + '&msg=' + encodeURIComponent(msg)
    + '&list=' + phone
    + '&from=' + encodeURIComponent(ctx.env.MICROPAY_FROM || '');
  let txt;
  try { txt = await (await fetch(url, { signal: AbortSignal.timeout(12000) })).text(); }
  catch (e) { console.error("micropay fetch", phone, e && e.name, e && e.message); await unblock(); throw new HttpError(504, "שירות ה-SMS לא ענה, נסו שוב בעוד רגע"); }
  console.log("sms", phone, txt.slice(0, 80));
  if (!txt.startsWith('OK')) {
    console.error('micropay', txt);
    await unblock();
    throw new HttpError(502, 'שליחת ה-SMS נכשלה, נסו שוב');
  }
  return { ok: true };
}

async function verifyOtp(ctx, b) {
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\D/g, '');
  if (!phone || code.length !== 4) throw new HttpError(400, 'קוד לא תקין');

  const otp = await ctx.fsGet('contestOtps/' + phone);
  if (!otp || !otp.codeHash || otp.expiresAt < Date.now() || (otp.attempts || 0) >= 5) {
    throw new HttpError(400, 'הקוד פג תוקף — בקשו קוד חדש');
  }
  if (!safeEqual(otp.codeHash, await ctx.hmac('o:' + phone + ':' + code))) {
    await ctx.fsSet('contestOtps/' + phone, { ...otp, attempts: (otp.attempts || 0) + 1 });
    throw new HttpError(400, 'קוד שגוי');
  }
  await ctx.fsSet('contestOtps/' + phone, { ...otp, codeHash: '', attempts: 5 });   // one use only

  const inst = await ctx.fsGet('contestInstructors/' + phone);
  if (!inst) throw new HttpError(403, 'המספר הזה לא מופיע ברשימת המרקידים');
  const fb = await fbCreds(ctx, phone, inst.name || '').catch(e => { console.error('fbCreds', e && e.message); return null; });
  return { token: await ctx.makeToken(phone), name: inst.name || '', fb };
}

async function auth(ctx, req) {
  const phone = await ctx.readToken(req);
  const inst = phone && await ctx.fsGet('contestInstructors/' + phone);
  if (!inst) throw new HttpError(401, 'יש להתחבר מחדש');
  return { phone, inst };
}

// ---------------- stage 2: public voting ----------------
const VOTE_LIMITS = { circle: 4, couple: 4, line: 1 };
// Exact consent line shown on vote.html (stored on each voter as proof of what they agreed to)
// Only club members vote (decided 2026-12-03). Membership = the phone is in the club's phones index
// (written when a member registers in register.html or is added in admin). Consents (privacy notice,
// optional marketing) are given and stored once, in the club registration — not here.
const CONSENT_TEXT = 'חבר/ת מועדון — ההסכמות נשמרות ברישום למועדון';
const VOTE_DAILY_SMS_CAP = 3000;       // safety net against SMS abuse (Micropay costs money)
const VOTE_IP_PER_HOUR = 6;

async function isTester(ctx, phone) { return !!(await ctx.fsGet('contestVoteTesters/' + phone)); }
async function voteState(ctx) {
  const cfg = await ctx.fsGet('contestConfig/vote', { asBot: false });
  const open = !!(cfg && cfg.open === true);
  return { open, testing: open && cfg.testing === true };
}
const hasVoted = v => !!(v && v.votedAt && !v.test);   // a test vote never uses up the real one

function cleanText(s, max) { return String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }

async function voteSendOtp(ctx, req, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'מספר טלפון לא תקין');
  const name = cleanText(b.name, 80), city = cleanText(b.city, 60), email = cleanText(b.email, 120).toLowerCase();
  if (name.length < 2) throw new HttpError(400, 'נא למלא שם מלא');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, 'כתובת האימייל לא תקינה');
  if (city.length < 2) throw new HttpError(400, 'נא למלא יישוב מגורים');
  const tester = await isTester(ctx, phone);
  // preview (vote.html?test=1): a real SMS before voting opens, so the owner can try the whole flow; sending the vote stays blocked
  const st = await voteState(ctx);
  if (!tester && !b.preview && !st.open) throw new HttpError(403, 'ההצבעה עדיין לא נפתחה');
  if (!tester && !(await ctx.fsGet('phones/' + phone))) throw new HttpError(412, 'המספר הזה עדיין לא רשום במועדון. ההצבעה לחברי מועדון בלבד — ההצטרפות חינם ולוקחת דקה.');
  const voter = await ctx.fsGet('contestVoters/' + phone);
  if (!tester && !st.testing && hasVoted(voter)) throw new HttpError(409, 'כבר הצבעת מהמספר הזה — תודה! נתראה במצעד');

  const now = Date.now();
  // Per-IP limit (hashed, never stored raw) and a daily cap for the whole vote.
  const ip = req.headers.get('CF-Connecting-IP') || 'none';
  const ipKey = 'contestVoteLimits/ip-' + (await ctx.hmac('ip:' + ip)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const ipRec = (await ctx.fsGet(ipKey)) || {};
  const ipFresh = ipRec.windowStart && now - ipRec.windowStart < 3600e3;
  const ipCount = ipFresh ? (ipRec.count || 0) : 0;
  if (ipCount >= VOTE_IP_PER_HOUR) throw new HttpError(429, 'יותר מדי בקשות מהרשת הזו — נסו שוב בעוד שעה');
  const day = new Date(now + 2 * 3600e3).toISOString().slice(0, 10);
  const dayKey = 'contestVoteLimits/day-' + day;
  const dayRec = (await ctx.fsGet(dayKey)) || {};
  if ((dayRec.count || 0) >= VOTE_DAILY_SMS_CAP) throw new HttpError(429, 'המערכת עמוסה כרגע — נסו שוב מחר');

  const prev = (await ctx.fsGet('contestVoteOtps/' + phone)) || {};
  if (prev.sentAt && now - prev.sentAt < 60e3) throw new HttpError(429, 'קוד נשלח לפני רגע — אפשר לבקש חדש בעוד דקה');
  const inWindow = prev.windowStart && now - prev.windowStart < 3600e3;
  const sendCount = inWindow ? (prev.sendCount || 0) : 0;
  if (sendCount >= 5) throw new HttpError(429, 'יותר מדי בקשות קוד — נסו שוב בעוד שעה');

  const code = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
  const rec = {
    codeHash: await ctx.hmac('v:' + phone + ':' + code), name, city, email,
    expiresAt: now + 10 * 60e3, attempts: 0, sentAt: now,
    sendCount: sendCount + 1, windowStart: inWindow ? prev.windowStart : now
  };
  await ctx.fsSet('contestVoteOtps/' + phone, rec);
  await ctx.fsSet(ipKey, { count: ipCount + 1, windowStart: ipFresh ? ipRec.windowStart : now });
  await ctx.fsSet(dayKey, { count: (dayRec.count || 0) + 1 });
  const unblock = () => ctx.fsSet('contestVoteOtps/' + phone, { ...rec, sentAt: 0 }).catch(() => {});

  const msg = b.ios
    ? `מצעד ריקודי העם – קוד ההצבעה שלך: ${code}\nYour Dance Vote code is ${code}`
    : `מצעד ריקודי העם הארצי\nקוד ההצבעה שלך: ${code}\nתקף ל-10 דקות\n\n@club.gadibitton.co.il #${code}`;
  await sendSms(ctx, phone, msg, unblock);
  return { ok: true };
}

async function voteVerify(ctx, b) {
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\D/g, '');
  if (!phone || code.length !== 4) throw new HttpError(400, 'קוד לא תקין');
  const otp = await ctx.fsGet('contestVoteOtps/' + phone);
  if (!otp || !otp.codeHash || otp.expiresAt < Date.now() || (otp.attempts || 0) >= 5) throw new HttpError(400, 'הקוד פג תוקף — בקשו קוד חדש');
  if (!safeEqual(otp.codeHash, await ctx.hmac('v:' + phone + ':' + code))) {
    await ctx.fsSet('contestVoteOtps/' + phone, { ...otp, attempts: (otp.attempts || 0) + 1 });
    throw new HttpError(400, 'קוד שגוי');
  }
  await ctx.fsSet('contestVoteOtps/' + phone, { ...otp, codeHash: '', attempts: 5 });
  const test = await isTester(ctx, phone) || (await voteState(ctx)).testing;
  const voter = (await ctx.fsGet('contestVoters/' + phone)) || {};
  if (test || !hasVoted(voter)) {
    await ctx.fsSet('contestVoters/' + phone, { name: otp.name || '', city: otp.city || '', email: otp.email || '', verifiedAt: new Date().toISOString(), consent: CONSENT_TEXT, ...(test ? { test: true } : {}) });
    return { token: await ctx.makeToken(phone, 'v'), voted: false, picks: null, name: otp.name || '', test };
  }
  return { token: await ctx.makeToken(phone, 'v'), voted: true, picks: voter.picks || null, name: voter.name || '' };
}

// A club member signed in to the app. Their details come from the club record (no typing again).
// If the phone was proven at registration (SMS code, phoneVerifiedAt) or the team registered them,
// they vote straight away. Older self-registrations were never proven: they get the details only,
// and the page sends the SMS code (/send-otp + /verify).
// Members abroad (number not Israeli, country not Israel) vote without a code (the owner's decision, 2026-12-03);
// their country stands in for the city, so these votes are easy to spot in the back office.
async function voteMember(ctx, b) {
  const id = String(b.memberId || '');
  if (!/^[A-Za-z0-9_.-]{4,100}$/.test(id)) throw new HttpError(404, 'חבר המועדון לא נמצא');
  const m = await ctx.fsGet('members/' + id);
  if (!m) throw new HttpError(404, 'חבר המועדון לא נמצא');
  const digits = String(m.phone || '').replace(/\D/g, '').replace(/^00/, '');
  const abroad = !normalizePhone(digits) && !digits.startsWith('972') && /^\d{7,15}$/.test(digits) && !!m.country && m.country !== 'ישראל';
  const phone = abroad ? digits : normalizePhone(m.phone);
  if (!phone) throw new HttpError(422, 'אין במועדון מספר נייד לחבר הזה');
  const name = cleanText(m.name, 80), email = cleanText(m.email, 120).toLowerCase();
  const details = { name, phone, email, city: cleanText(abroad ? m.country : m.city, 60) };
  if (!(abroad || m.phoneVerifiedAt || !m.registeredSelf)) return details;
  const tester = await isTester(ctx, phone);
  const voter = (await ctx.fsGet('contestVoters/' + phone)) || {};
  const st = await voteState(ctx), test = tester || st.testing;
  if (!test && hasVoted(voter)) return { ...details, token: await ctx.makeToken(phone, 'v'), voted: true, picks: voter.picks || null };
  if (!tester && !b.preview && !st.open) throw new HttpError(403, 'ההצבעה עדיין לא נפתחה');
  const city = details.city || cleanText(b.city || voter.city, 60);
  if (city.length < 2) return { ...details, needCity: true };
  await ctx.fsSet('contestVoters/' + phone, { name, city, email, verifiedAt: new Date().toISOString(), consent: CONSENT_TEXT, ...(test ? { test: true } : {}) });
  return { ...details, city, token: await ctx.makeToken(phone, 'v'), voted: false, picks: null, test };
}

// ---------------- "add to calendar" for iPhone: a real .ics file (Calendar opens it) ----------------
// GET /api/ics?t=title&s=20261206T191500|20261206&e=...&p=place   (all-day when s has no time)
function icsFile(q, cors) {
  const clean = v => String(v || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 200).replace(/[\\;,]/g, m => '\\' + m);
  const s = String(q.get('s') || ''), e = String(q.get('e') || '');
  const allDay = /^\d{8}$/.test(s) && /^\d{8}$/.test(e), timed = /^\d{8}T\d{6}$/.test(s) && /^\d{8}T\d{6}$/.test(e);
  if (!allDay && !timed) return new Response('bad dates', { status: 400, headers: cors });
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//gadibitton//club//HE', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    'UID:' + s + '-' + crypto.randomUUID() + '@club.gadibitton.co.il',
    'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z',
    allDay ? 'DTSTART;VALUE=DATE:' + s : 'DTSTART;TZID=Asia/Jerusalem:' + s,
    allDay ? 'DTEND;VALUE=DATE:' + e : 'DTEND;TZID=Asia/Jerusalem:' + e,
    'SUMMARY:' + clean(q.get('t')), 'LOCATION:' + clean(q.get('p')), 'URL:https://club.gadibitton.co.il/', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return new Response(ics, { status: 200, headers: { ...cors, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="event.ics"' } });
}

// ---------------- club registration with an SMS code ----------------
// The phone is proven once, here; the member doc is written by the bot only after the code checks out.
const REG_IP_PER_HOUR = 6, REG_DAILY_SMS_CAP = 1500;
async function clubSendOtp(ctx, req, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'נא להזין מספר טלפון נייד ישראלי (מתחיל ב-05)');
  if (await ctx.fsGet('phones/' + phone)) throw new HttpError(409, 'מספר טלפון זה כבר רשום במועדון');
  const now = Date.now();
  // 6 digits; an old copy of the page still asks for 4
  const min = b.digits === 6 ? 100000 : 1000;
  const code = String(min + (crypto.getRandomValues(new Uint32Array(1))[0] % (9 * min)));
  const ip = req.headers.get('CF-Connecting-IP') || 'none';
  const ipKey = 'contestVoteLimits/reg-ip-' + (await ctx.hmac('ip:' + ip)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const ipRec = (await ctx.fsGet(ipKey)) || {};
  const ipFresh = ipRec.windowStart && now - ipRec.windowStart < 3600e3;
  const ipCount = ipFresh ? (ipRec.count || 0) : 0;
  if (ipCount >= REG_IP_PER_HOUR) throw new HttpError(429, 'יותר מדי בקשות מהרשת הזו — נסו שוב בעוד שעה');
  const dayKey = 'contestVoteLimits/reg-day-' + new Date(now + 2 * 3600e3).toISOString().slice(0, 10);
  const dayRec = (await ctx.fsGet(dayKey)) || {};
  if ((dayRec.count || 0) >= REG_DAILY_SMS_CAP) throw new HttpError(429, 'המערכת עמוסה כרגע — נסו שוב מחר');
  const prev = (await ctx.fsGet('clubRegOtps/' + phone)) || {};
  if (prev.sentAt && now - prev.sentAt < 60e3) throw new HttpError(429, 'קוד נשלח לפני רגע — אפשר לבקש חדש בעוד דקה');
  const inWindow = prev.windowStart && now - prev.windowStart < 3600e3;
  const sendCount = inWindow ? (prev.sendCount || 0) : 0;
  if (sendCount >= 5) throw new HttpError(429, 'יותר מדי בקשות קוד — נסו שוב בעוד שעה');
  const rec = { codeHash: await ctx.hmac('r:' + phone + ':' + code), expiresAt: now + 10 * 60e3, attempts: 0, sentAt: now, sendCount: sendCount + 1, windowStart: inWindow ? prev.windowStart : now };
  await ctx.fsSet('clubRegOtps/' + phone, rec);
  await ctx.fsSet(ipKey, { count: ipCount + 1, windowStart: ipFresh ? ipRec.windowStart : now });
  await ctx.fsSet(dayKey, { count: (dayRec.count || 0) + 1 });
  const unblock = () => ctx.fsSet('clubRegOtps/' + phone, { ...rec, sentAt: 0 }).catch(() => {});
  const msg = b.ios
    ? `מועדון מחול ישראלי – קוד ההרשמה שלך: ${code}\nYour Dance Club code is ${code}`
    : `מועדון מחול ישראלי\nקוד ההרשמה שלך: ${code}\nתקף ל-10 דקות\n\n@club.gadibitton.co.il #${code}`;
  await sendSms(ctx, phone, msg, unblock);
  return { ok: true };
}

const PHOTO_RE = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+=*$/;
async function clubRegister(ctx, b) {
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\D/g, '');
  if (!phone || ![4, 6].includes(code.length)) throw new HttpError(400, 'קוד לא תקין');
  // Each guess is paid for BEFORE it is checked (see staffVerify)
  const otp = await ctx.fsTake('clubRegOtps/' + phone, o => o.codeHash && o.expiresAt > Date.now() && (o.attempts || 0) < 5
    ? { ...o, attempts: (o.attempts || 0) + 1 } : null);
  if (!otp) throw new HttpError(400, 'הקוד פג תוקף — בקשו קוד חדש');
  if (!safeEqual(otp.codeHash, await ctx.hmac('r:' + phone + ':' + code))) throw new HttpError(400, 'קוד שגוי');
  if (await ctx.fsGet('phones/' + phone)) throw new HttpError(409, 'מספר טלפון זה כבר רשום במועדון');
  const doc = newMember(b.member || {}, phone, true);
  await ctx.fsSet('clubRegOtps/' + phone, { ...otp, codeHash: '', attempts: 5 });
  await ctx.fsSet('members/' + doc.id, doc);
  await ctx.fsSet('phones/' + phone, { createdAt: doc.createdAt });
  // A 4-digit code is too short to open the back office
  return { id: doc.id, ...(code.length === 6 ? await staffLogin(ctx, phone) : {}) };
}
// Checks the form and builds the member. verified: the phone was proven by SMS (Israel); otherwise abroad, where the city is optional
function newMember(m, phone, verified) {
  const name = cleanText(m.name, 110), city = cleanText(m.city, 60), country = cleanText(m.country, 60), email = cleanText(m.email, 190);
  const birthDate = /^\d{4}-\d{2}-\d{2}$/.test(String(m.birthDate || '')) ? m.birthDate : '';
  if (name.length < 2) throw new HttpError(400, 'נא להזין שם מלא');
  if (city.length < 2 && (!country || country === 'ישראל')) throw new HttpError(400, 'נא להזין יישוב מגורים');
  if (!birthDate) throw new HttpError(400, 'נא להזין תאריך לידה');
  if (!m.terms) throw new HttpError(400, 'יש לסמן את אישור מדיניות הפרטיות');
  const now = new Date().toISOString();
  const rnd = crypto.getRandomValues(new Uint8Array(9));
  const id = Date.now().toString(36) + [...rnd].map(x => x.toString(36).padStart(2, '0')).join('');
  const doc = { id, name, phone: verified && cleanText(m.phone, 30) || phone, birthDate, balance: 0, createdAt: now, registeredSelf: true, termsAt: now };
  if (verified) doc.phoneVerifiedAt = now;
  if (city) doc.city = city;
  if (email) doc.email = email;
  if (country) doc.country = country;
  if (m.termsVote) doc.termsVote = true;
  if (typeof m.photo === 'string' && m.photo.length < 900000 && PHOTO_RE.test(m.photo)) doc.photo = m.photo;
  doc.marketingConsent = !!m.marketingConsent;
  if (doc.marketingConsent) { doc.consentText = cleanText(m.consentText, 590); doc.consentAt = now; }
  return doc;
}

// Members abroad cannot get our SMS, so their number is not proven: no phoneVerifiedAt (voting still needs a code), and an
// Israeli mobile is refused here, so nobody can take an Israeli number by choosing another country.
// Coming back on a new phone: the same number with the same birth date opens the existing card.
const ABROAD_IP_PER_HOUR = 10, ABROAD_PER_DAY = 300;
async function clubRegisterAbroad(ctx, req, b) {
  const m = b.member || {}, raw = String(b.phone || '').trim();
  const key = raw.replace(/\D/g, '').replace(/^00/, ''), intl = /^(\+|00)/.test(raw);
  const country = cleanText(m.country, 60);
  if (!country || country === 'ישראל') throw new HttpError(400, 'נא לבחור ארץ');
  if (key.startsWith('972') || normalizePhone(key)) throw new HttpError(400, 'למספר נייד ישראלי נשלח קוד ב-SMS');
  if (key.length < 7 || key.length > 15) throw new HttpError(400, 'נא להזין מספר טלפון תקין');
  const doc = newMember(m, intl ? '+' + key : key, false);
  const now = Date.now();
  const ip = req.headers.get('CF-Connecting-IP') || 'none';
  const limits = [['contestVoteLimits/abroad-ip-' + (await ctx.hmac('ip:' + ip)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24), ABROAD_IP_PER_HOUR, 3600e3],
    ['contestVoteLimits/abroad-phone-' + key, 5, 86400e3],   // birth date guesses for one number
    ['contestVoteLimits/abroad-day', ABROAD_PER_DAY, 86400e3]];
  for (const [k, max, span] of limits) {
    const r = (await ctx.fsGet(k)) || {}, fresh = r.windowStart && now - r.windowStart < span;
    if (fresh && (r.count || 0) >= max) throw new HttpError(429, 'יותר מדי בקשות — נסו שוב מאוחר יותר');
    await ctx.fsSet(k, { count: (fresh ? r.count || 0 : 0) + 1, windowStart: fresh ? r.windowStart : now });
  }
  if (await ctx.fsGet('phones/' + key)) {
    const found = await ctx.fsFind('members', 'phone', [key, '+' + key], ['birthDate', 'phoneVerifiedAt']);
    const me = found.find(x => x.birthDate === doc.birthDate && !x.phoneVerifiedAt);
    if (me) return { id: me.id };
    throw new HttpError(409, 'מספר טלפון זה כבר רשום במועדון');
  }
  await ctx.fsSet('members/' + doc.id, doc);
  await ctx.fsSet('phones/' + key, { createdAt: doc.createdAt });
  return { id: doc.id };
}

// ---------------- an existing member identifies on a phone ----------------
// The code opens that member's card, so: 6 digits, and it is never returned to the page (testers included).
const LOGIN_IP_PER_HOUR = 40;   // many members share one venue Wi-Fi
// members.phone is stored as typed, so ask for every usual spelling of the number
async function memberByPhone(ctx, phone) {
  const a = phone.slice(0, 3), b = phone.slice(3), b1 = b.slice(0, 3), b2 = b.slice(3), n = a.slice(1);
  const tails = [b, b1 + '-' + b2, b1 + ' ' + b2];
  const spellings = [phone, ...tails.flatMap(t => [a + '-' + t, a + ' ' + t]), '972' + n + b, '+972' + n + b,
    ...tails.flatMap(t => ['+972-' + n + '-' + t, '+972 ' + n + '-' + t, '+972 ' + n + ' ' + t])];
  const found = await ctx.fsFind('members', 'phone', spellings, ['balance']);
  return found.sort((x, y) => (Number(y.balance) || 0) - (Number(x.balance) || 0))[0] || null;
}
async function clubLoginOtp(ctx, req, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'נא להזין מספר טלפון נייד ישראלי (מתחיל ב-05)');
  const now = Date.now();
  const ip = req.headers.get('CF-Connecting-IP') || 'none';
  const ipKey = 'contestVoteLimits/login-ip-' + (await ctx.hmac('ip:' + ip)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const ipRec = (await ctx.fsGet(ipKey)) || {};
  const ipFresh = ipRec.windowStart && now - ipRec.windowStart < 3600e3;
  const ipCount = ipFresh ? (ipRec.count || 0) : 0;
  if (ipCount >= LOGIN_IP_PER_HOUR) throw new HttpError(429, 'יותר מדי בקשות מהרשת הזו — נסו שוב בעוד שעה');
  await ctx.fsSet(ipKey, { count: ipCount + 1, windowStart: ipFresh ? ipRec.windowStart : now });   // failed tries count too
  if (!(await memberByPhone(ctx, phone))) throw new HttpError(404, 'המספר הזה לא רשום במועדון');
  const dayKey = 'contestVoteLimits/login-day-' + new Date(now + 2 * 3600e3).toISOString().slice(0, 10);
  const dayRec = (await ctx.fsGet(dayKey)) || {};
  if ((dayRec.count || 0) >= REG_DAILY_SMS_CAP) throw new HttpError(429, 'המערכת עמוסה כרגע — נסו שוב מחר');
  const prev = (await ctx.fsGet('clubRegOtps/' + phone)) || {};
  if (prev.sentAt && now - prev.sentAt < 60e3) throw new HttpError(429, 'קוד נשלח לפני רגע — אפשר לבקש חדש בעוד דקה');
  const inWindow = prev.windowStart && now - prev.windowStart < 3600e3;
  const sendCount = inWindow ? (prev.sendCount || 0) : 0;
  if (sendCount >= 5) throw new HttpError(429, 'יותר מדי בקשות קוד — נסו שוב בעוד שעה');
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const rec = { codeHash: await ctx.hmac('l:' + phone + ':' + code), expiresAt: now + 10 * 60e3, attempts: 0, sentAt: now, sendCount: sendCount + 1, windowStart: inWindow ? prev.windowStart : now };
  await ctx.fsSet('clubRegOtps/' + phone, rec);
  await ctx.fsSet(dayKey, { count: (dayRec.count || 0) + 1 });
  const msg = b.ios
    ? `מחול ישראלי – קוד הכניסה שלך: ${code}\nYour Dance Club code is ${code}`
    : `מחול ישראלי\nקוד הכניסה שלך: ${code}\nאין למסור את הקוד לאיש\n\n@club.gadibitton.co.il #${code}`;
  await sendSms(ctx, phone, msg, () => ctx.fsSet('clubRegOtps/' + phone, { ...rec, sentAt: 0 }).catch(() => {}));
  return { ok: true };
}
async function clubLogin(ctx, b) {
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\D/g, '');
  if (!phone || code.length !== 6) throw new HttpError(400, 'קוד לא תקין');
  // Each guess is paid for BEFORE it is checked (see staffVerify)
  const otp = await ctx.fsTake('clubRegOtps/' + phone, o => o.codeHash && o.expiresAt > Date.now() && (o.attempts || 0) < 5
    ? { ...o, attempts: (o.attempts || 0) + 1 } : null);
  if (!otp) throw new HttpError(400, 'הקוד פג תוקף — בקשו קוד חדש');
  if (!safeEqual(otp.codeHash, await ctx.hmac('l:' + phone + ':' + code))) throw new HttpError(400, 'קוד שגוי');
  const m = await memberByPhone(ctx, phone);
  await ctx.fsSet('clubRegOtps/' + phone, { ...otp, codeHash: '' });   // one use only
  if (!m) throw new HttpError(404, 'המספר הזה לא רשום במועדון');
  return { id: m.id, ...(await staffLogin(ctx, phone)) };
}
// The phone was just proven by a 6-digit SMS code: staff get their back-office user too, so one code is enough
async function staffLogin(ctx, phone) {
  try { return (await ctx.fsGet('staff/' + phone)) ? { staff: await staffUser(ctx, phone) } : {}; }
  catch (e) { console.error('staffLogin', e && e.message); return {}; }   // they can still ask for a code in the back office
}
async function staffUser(ctx, phone) {
  const u = await fbUser(ctx, 's', 'club-staff.local', phone);
  await ctx.fsSet('staffAuth/' + u.uid, { phone });
  return { email: u.email, password: u.password };
}

// ---------------- back office login for staff ----------------
// staff/{phone} is edited only by the owners (office.html → צוות). The SMS code proves the phone; then
// staffAuth/{uid} ties that person's own Firebase user to it. firestore.rules isStaff() needs BOTH docs,
// so removing a phone from the list locks that person out at once.
// Testers get no shortcut here: the code is never returned to the page.
const STAFF_IP_PER_HOUR = 10, STAFF_DAILY_SMS_CAP = 100;

async function staffCheck(ctx, b) {
  const id = String(b.memberId || '');
  if (!/^[A-Za-z0-9_.-]{4,100}$/.test(id)) return { staff: false };
  const m = await ctx.fsGet('members/' + id);
  const phone = m && normalizePhone(m.phone);
  const st = phone && await ctx.fsGet('staff/' + phone);
  return st ? { staff: true, phone, role: st.role || 'admin' } : { staff: false };
}

async function staffSendOtp(ctx, req, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'נא להזין מספר טלפון נייד');
  const now = Date.now();
  const ip = req.headers.get('CF-Connecting-IP') || 'none';
  const ipKey = 'contestVoteLimits/staff-ip-' + (await ctx.hmac('ip:' + ip)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const ipRec = (await ctx.fsGet(ipKey)) || {};
  const ipFresh = ipRec.windowStart && now - ipRec.windowStart < 3600e3;
  const ipCount = ipFresh ? (ipRec.count || 0) : 0;
  if (ipCount >= STAFF_IP_PER_HOUR) throw new HttpError(429, 'יותר מדי בקשות — נסו שוב בעוד שעה');
  await ctx.fsSet(ipKey, { count: ipCount + 1, windowStart: ipFresh ? ipRec.windowStart : now });   // failed tries count too
  if (!(await ctx.fsGet('staff/' + phone))) throw new HttpError(403, 'המספר הזה לא מופיע ברשימת הצוות');
  if (!(await ctx.fsGet('phones/' + phone))) throw new HttpError(409, 'קודם צריך להירשם למועדון עם המספר הזה');
  const dayKey = 'contestVoteLimits/staff-day-' + new Date(now + 2 * 3600e3).toISOString().slice(0, 10);
  const dayRec = (await ctx.fsGet(dayKey)) || {};
  if ((dayRec.count || 0) >= STAFF_DAILY_SMS_CAP) throw new HttpError(429, 'המערכת עמוסה כרגע — אפשר להיכנס עם סיסמה');
  const prev = (await ctx.fsGet('staffOtps/' + phone)) || {};
  if (prev.sentAt && now - prev.sentAt < 60e3) throw new HttpError(429, 'קוד נשלח לפני רגע — אפשר לבקש חדש בעוד דקה');
  const inWindow = prev.windowStart && now - prev.windowStart < 3600e3;
  const sendCount = inWindow ? (prev.sendCount || 0) : 0;
  if (sendCount >= 5) throw new HttpError(429, 'יותר מדי בקשות קוד — נסו שוב בעוד שעה');
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const rec = { codeHash: await ctx.hmac('st:' + phone + ':' + code), expiresAt: now + 10 * 60e3, attempts: 0, sentAt: now, sendCount: sendCount + 1, windowStart: inWindow ? prev.windowStart : now };
  await ctx.fsSet('staffOtps/' + phone, rec);
  await ctx.fsSet(dayKey, { count: (dayRec.count || 0) + 1 });
  const msg = b.ios
    ? `מועדון מחול ישראלי – קוד הכניסה למשרד האחורי: ${code}\nYour Dance Club code is ${code}`
    : `מועדון מחול ישראלי\nקוד הכניסה למשרד האחורי: ${code}\nאין למסור את הקוד לאיש\n\n@club.gadibitton.co.il #${code}`;
  await sendSms(ctx, phone, msg, () => ctx.fsSet('staffOtps/' + phone, { ...rec, sentAt: 0 }).catch(() => {}));
  return { ok: true };
}

async function staffVerify(ctx, b) {
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\D/g, '');
  if (!phone || code.length !== 6) throw new HttpError(400, 'קוד לא תקין');
  // Each guess is paid for BEFORE it is checked, so parallel requests cannot squeeze in extra guesses
  const otp = await ctx.fsTake('staffOtps/' + phone, o => o.codeHash && o.expiresAt > Date.now() && (o.attempts || 0) < 5
    ? { ...o, attempts: (o.attempts || 0) + 1 } : null);
  if (!otp) throw new HttpError(400, 'הקוד פג תוקף — בקשו קוד חדש');
  if (!safeEqual(otp.codeHash, await ctx.hmac('st:' + phone + ':' + code))) throw new HttpError(400, 'קוד שגוי');
  await ctx.fsSet('staffOtps/' + phone, { ...otp, codeHash: '' });   // one use only
  if (!(await ctx.fsGet('staff/' + phone))) throw new HttpError(403, 'המספר הזה לא מופיע ברשימת הצוות');
  return staffUser(ctx, phone);
}

async function voteSubmit(ctx, req, b) {
  const phone = await ctx.readToken(req, 'v');
  if (!phone) throw new HttpError(401, 'יש להתחבר מחדש');
  const tester = await isTester(ctx, phone);
  const st = await voteState(ctx), test = tester || st.testing;
  if (!tester && !st.open) throw new HttpError(403, 'ההצבעה לא פתוחה כרגע — אפשר לשלוח רק בזמן ההצבעה');
  const voter = await ctx.fsGet('contestVoters/' + phone);
  if (!voter) throw new HttpError(401, 'יש להתחבר מחדש');
  if (!test && hasVoted(voter)) throw new HttpError(409, 'כבר הצבעת מהמספר הזה — תודה!');
  const main = (await ctx.fsGet('contestConfig/main', { asBot: false })) || {};
  const allowed = Array.isArray(main.finalists) && main.finalists.length ? new Set(main.finalists) : null;
  const picks = {};
  let total = 0;
  for (const [k, max] of Object.entries(VOTE_LIMITS)) {
    const ids = [...new Set(((b.picks && b.picks[k]) || []).map(String))].filter(id => ID_RE.test(id) && (!allowed || allowed.has(id)));
    if (ids.length > max) throw new HttpError(400, 'נבחרו יותר ריקודים מהמותר');
    picks[k] = ids; total += ids.length;
  }
  if (!total) throw new HttpError(400, 'לא נבחר אף ריקוד');
  const votedAt = new Date().toISOString();
  await ctx.fsSet('contestVoters/' + phone, { name: voter.name || '', city: voter.city || '', email: voter.email || '', verifiedAt: voter.verifiedAt || votedAt, consent: voter.consent || '', picks, votedAt, ...(test ? { test: true } : {}) });
  return { ok: true, picks, votedAt };
}

async function sendSms(ctx, phone, msg, unblock) {
  const url = 'https://www.micropay.co.il/extApi/scheduleSms.php?get=1'
    + '&token=' + encodeURIComponent(ctx.env.MICROPAY_TOKEN || '')
    + '&msg=' + encodeURIComponent(msg)
    + '&list=' + phone
    + '&from=' + encodeURIComponent(ctx.env.MICROPAY_FROM || '');
  let txt;
  try { txt = await (await fetch(url, { signal: AbortSignal.timeout(12000) })).text(); }
  catch (e) { console.error('micropay fetch', phone, e && e.name, e && e.message); await unblock(); throw new HttpError(504, 'שירות ה-SMS לא ענה, נסו שוב בעוד רגע'); }
  console.log('sms', phone, txt.slice(0, 80));
  if (!txt.startsWith('OK')) { console.error('micropay', txt); await unblock(); throw new HttpError(502, 'שליחת ה-SMS נכשלה, נסו שוב'); }
}

// The instructor's own Firebase user (created on first use) + the contestAuth mapping doc.
async function fbCreds(ctx, phone, name) {
  const { uid, email, password } = await fbUser(ctx, 'i', 'club-contest.local', phone);
  await ctx.fsSet('contestAuth/' + uid, { phone, name: String(name).slice(0, 119) });
  return { email, password };
}

// One Firebase user per phone and kind ('i' instructor, 's' staff), created on first use.
// Email and password come from SESSION_SECRET: nobody can guess them or sign up first.
async function fbUser(ctx, kind, domain, phone) {
  const salt = kind === 'i' ? '' : kind + ':';   // instructors keep the credentials they already have
  const tag = (await ctx.hmac('fe:' + salt + phone)).replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toLowerCase();
  const email = `${kind}${phone}-${tag}@${domain}`;
  const password = (await ctx.hmac('fp:' + salt + phone)).slice(0, 32);
  const idt = (op, extra = {}) => fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${op}?key=${FB_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: SITE_ORIGIN + '/' },
    body: JSON.stringify({ email, password, returnSecureToken: true, ...extra })
  }).then(r => r.json());
  let j = await idt('signInWithPassword');
  if (!j.localId) j = await idt('signUp');
  if (!j.localId) throw new Error('firebase user: ' + JSON.stringify(j.error || j));
  return { uid: j.localId, email, password };
}

async function fbLogin(ctx, req) {
  const { phone, inst } = await auth(ctx, req);
  return await fbCreds(ctx, phone, inst.name || '');
}

async function getPicks(ctx, req) {
  const { phone, inst } = await auth(ctx, req);
  const doc = await ctx.fsGet('contestPicks/' + phone);
  return { name: inst.name || '', picks: (doc && doc.picks) || [], extra: (doc && doc.extra) || {}, open: await ctx.stage1Open(), updatedAt: (doc && doc.updatedAt) || null };
}

async function savePicks(ctx, req, b) {
  const { phone, inst } = await auth(ctx, req);
  if (!(await ctx.stage1Open())) throw new HttpError(403, 'הבחירה נסגרה — לא ניתן לשנות');
  if (!Array.isArray(b.picks)) throw new HttpError(400, 'נתונים לא תקינים');
  const picks = [...new Set(b.picks.map(String).filter(id => ID_RE.test(id)))].slice(0, MAX_PICKS);
  // Dances the instructor typed in by hand (not on the list), one free-text field per style.
  const extra = {};
  for (const k of EXTRA_KEYS) extra[k] = String((b.extra && b.extra[k]) || '').slice(0, 2000);
  const updatedAt = new Date().toISOString();
  await ctx.fsSet('contestPicks/' + phone, { name: inst.name || '', picks, extra, updatedAt });
  return { ok: true, picks, extra, updatedAt };
}

// ---------------- crypto + Firestore ----------------

// ---------------- Club push notifications (the bell on the home page) ----------------
// Members subscribe in the browser; home.js stores the subscription in pushSubs/{sha256(endpoint)}.
// An admin writes pushMessages/{id} (status 'pending') in admin.html and then calls
//   POST /api/push/send {id}            → sends to the first page of subscribers
//   POST /api/push/send {id, page}      → next page (page = the `next` value it got back)
// The free Workers plan allows 50 outgoing requests per call, so each call sends to PUSH_PAGE
// subscribers and the admin page keeps calling until `done`. Only the page the message doc
// itself points at (`cursor`) is accepted, so a stranger calling this cannot resend anything:
// it can only advance a send an admin already started.
// The push carries NO payload (no encryption needed): sw.js fetches the newest pushMessages doc
// (public read) and shows it. VAPID private key = secret VAPID_PRIVATE_JWK; public key is in home.js.
const PUSH_PAGE = 40;
const VAPID_SUBJECT = 'mailto:info@gadibitton.co.il';

async function pushSend(ctx, b) {
  const id = String(b.id || '');
  if (!/^[A-Za-z0-9_-]{6,60}$/.test(id)) throw new HttpError(400, 'bad id');
  const msg = await ctx.fsGet('pushMessages/' + id);
  if (!msg) throw new HttpError(404, 'ההודעה לא נמצאה');
  if (msg.status === 'sent') return { done: true, sent: msg.sent || 0, failed: msg.failed || 0 };
  if (Date.now() - new Date(msg.createdAt).getTime() > 30 * 60e3) throw new HttpError(410, 'ההודעה ישנה מדי לשליחה');
  const page = String(b.page || '');
  if (page !== String(msg.cursor || '')) throw new HttpError(409, 'שליחה כפולה נחסמה');

  const list = await ctx.fsList('pushSubs', PUSH_PAGE, page);
  const jwtCache = {};
  let sent = 0, failed = 0;
  const gone = [];
  await Promise.all(list.docs.map(async d => {
    const sub = docData(d);
    try {
      const st = await webPush(ctx, sub.endpoint, jwtCache);
      if (st >= 200 && st < 300) sent++;
      else { failed++; if (st === 404 || st === 410) gone.push(d.name); }
    } catch (e) { failed++; }
  }));
  if (gone.length) await ctx.fsDeleteMany(gone);
  const total = { sent: (msg.sent || 0) + sent, failed: (msg.failed || 0) + failed };
  const done = !list.next;
  await ctx.fsUpdate('pushMessages/' + id, done
    ? { ...total, cursor: '', status: 'sent', sentAt: new Date().toISOString() }
    : { ...total, cursor: list.next, status: 'sending' });
  return { done, next: list.next || '', ...total };
}

async function vapidKey(ctx) {
  if (!ctx._vapid) {
    const jwk = JSON.parse(ctx.env.VAPID_PRIVATE_JWK || '{}');
    const priv = await crypto.subtle.importKey('jwk', { ...jwk, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const pub = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
    ctx._vapid = { priv, pubB64: b64url(await crypto.subtle.exportKey('raw', pub)) };
  }
  return ctx._vapid;
}

// One empty push (TTL 1 day). Returns the push service's HTTP status.
async function webPush(ctx, endpoint, jwtCache) {
  const u = new URL(endpoint);
  if (u.protocol !== 'https:') return 400;
  const { priv, pubB64 } = await vapidKey(ctx);
  if (!jwtCache[u.origin]) {
    const head = b64urlText(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const claims = b64urlText(JSON.stringify({ aud: u.origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUBJECT }));
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(head + '.' + claims));
    jwtCache[u.origin] = head + '.' + claims + '.' + b64url(sig);
  }
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `vapid t=${jwtCache[u.origin]}, k=${pubB64}`, TTL: '86400', Urgency: 'normal', 'Content-Length': '0' }
  });
  return r.status;
}

function b64url(bytes) {
  let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlText(str) { return b64url(new TextEncoder().encode(str)); }
function fromB64urlText(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}
function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function toFs(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (typeof v === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFs(x)])) } };
  return { stringValue: String(v) };
}
function fromFs(f) {
  if (!f) return undefined;
  if ('stringValue' in f) return f.stringValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('doubleValue' in f) return f.doubleValue;
  if ('booleanValue' in f) return f.booleanValue;
  if ('nullValue' in f) return null;
  if ('timestampValue' in f) return f.timestampValue;
  if ('arrayValue' in f) return (f.arrayValue.values || []).map(fromFs);
  if ('mapValue' in f) return docData(f.mapValue);
  return undefined;
}
function docData(doc) { return Object.fromEntries(Object.entries(doc.fields || {}).map(([k, v]) => [k, fromFs(v)])); }

// Bot ID token is cached per isolate (valid ~1h).
let _bot = { token: '', exp: 0 };

class Ctx {
  constructor(env) {
    this.env = env;
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET missing');
  }
  async key() {
    if (!this._key) this._key = await crypto.subtle.importKey('raw', new TextEncoder().encode(this.env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return this._key;
  }
  async hmac(data) { return b64url(await crypto.subtle.sign('HMAC', await this.key(), new TextEncoder().encode(data))); }

  // Session token: base64url(JSON{p,e}).sig
  async makeToken(phone, kind = '') {
    const b = b64urlText(JSON.stringify(kind ? { p: phone, k: kind, e: Date.now() + 2 * 864e5 } : { p: phone, e: Date.now() + SESSION_DAYS * 864e5 }));
    return b + '.' + await this.hmac('s:' + b);
  }
  async readToken(req, kind = '') {
    const m = /^Bearer\s+(.+)$/.exec(req.headers.get('Authorization') || '');
    if (!m) return '';
    const [b, sig] = m[1].split('.');
    if (!b || !sig || !safeEqual(sig, await this.hmac('s:' + b))) return '';
    try { const { p, k, e } = JSON.parse(fromB64urlText(b)); return e > Date.now() && (k || '') === kind ? normalizePhone(p) || (kind === 'v' && /^\d{7,15}$/.test(p) ? p : '') : ''; }
    catch (e) { return ''; }
  }

  async botToken() {
    if (_bot.token && _bot.exp > Date.now() + 60e3) return _bot.token;
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FB_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: SITE_ORIGIN + '/' },
      body: JSON.stringify({ email: CONTEST_BOT_EMAIL, password: this.env.CONTEST_BOT_PASSWORD, returnSecureToken: true })
    });
    const j = await r.json();
    if (!j.idToken) throw new Error('bot sign-in failed: ' + JSON.stringify(j.error || j));
    _bot = { token: j.idToken, exp: Date.now() + Number(j.expiresIn || 3600) * 1000 };
    return _bot.token;
  }
  async fsGet(path, { asBot = true } = {}) {
    const headers = asBot ? { Authorization: 'Bearer ' + await this.botToken() } : {};
    const r = await fetch(`${FS_BASE}/${path}`, { headers });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`fsGet ${path}: ${r.status} ${await r.text()}`);
    return docData(await r.json());
  }
  async fsSet(path, data) {
    const r = await fetch(`${FS_BASE}/${path}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toFs(v)])) })
    });
    if (!r.ok) throw new Error(`fsSet ${path}: ${r.status} ${await r.text()}`);
  }
  // Read-change-write that fails if anyone else wrote the doc in between. change() → new data, or null to refuse.
  async fsTake(path, change) {
    const headers = { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' };
    const r = await fetch(`${FS_BASE}/${path}`, { headers });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`fsTake ${path}: ${r.status}`);
    const doc = await r.json(), data = change(docData(doc));
    if (!data) return null;
    const w = await fetch(`${FS_BASE}/${path}?currentDocument.updateTime=${encodeURIComponent(doc.updateTime)}`, {
      method: 'PATCH', headers, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toFs(v)])) })
    });
    if (w.status === 400 || w.status === 409) throw new HttpError(429, 'נסו שוב בעוד רגע');
    if (!w.ok) throw new Error(`fsTake ${path}: ${w.status}`);
    return data;
  }
  // Update only the given fields (fsSet replaces the whole document)
  async fsUpdate(path, data) {
    const mask = Object.keys(data).map(k => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
    const r = await fetch(`${FS_BASE}/${path}?${mask}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toFs(v)])) })
    });
    if (!r.ok) throw new Error(`fsUpdate ${path}: ${r.status} ${await r.text()}`);
  }
  // One page of a collection → {docs (raw REST docs), next (page token or '')}
  async fsList(coll, pageSize, pageToken) {
    const q = `pageSize=${pageSize}` + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const r = await fetch(`${FS_BASE}/${coll}?${q}`, { headers: { Authorization: 'Bearer ' + await this.botToken() } });
    if (!r.ok) throw new Error(`fsList ${coll}: ${r.status} ${await r.text()}`);
    const j = await r.json();
    return { docs: j.documents || [], next: j.nextPageToken || '' };
  }
  // Docs whose field equals one of the values → [{id, ...fields}] (at most 5, only the given fields)
  async fsFind(coll, field, values, fields) {
    const r = await fetch(`${FS_BASE}:runQuery`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: {
        select: { fields: fields.map(f => ({ fieldPath: f })) }, from: [{ collectionId: coll }], limit: 5,
        where: { fieldFilter: { field: { fieldPath: field }, op: 'IN', value: { arrayValue: { values: values.map(toFs) } } } }
      } })
    });
    if (!r.ok) throw new Error(`fsFind ${coll}: ${r.status} ${await r.text()}`);
    return (await r.json()).filter(x => x.document).map(x => ({ ...docData(x.document), id: x.document.name.split('/').pop() }));
  }
  // Delete several docs (full resource names) in one request
  async fsDeleteMany(names) {
    const r = await fetch(`${FS_BASE.replace(/\/documents$/, '/documents:commit')}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: names.map(n => ({ delete: n })) })
    });
    if (!r.ok) console.error('fsDeleteMany', r.status, await r.text());
  }
  // Stage 1 is open unless the admin closed it in contest-admin.html (contestConfig/main.stage1Open).
  async stage1Open() {
    const cfg = await this.fsGet('contestConfig/main', { asBot: false });
    return !cfg || cfg.stage1Open !== false;
  }
}
