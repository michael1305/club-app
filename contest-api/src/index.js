// Dance-contest API (מצעד הריקודים) — Cloudflare Worker.
//
// Why a server at all: SMS goes through Micropay, whose token must stay secret, and the
// club's Firebase project is on the free plan (no Cloud Functions). So this small API:
//   POST /api/send-otp   {phone}        → 6-digit SMS code via Micropay (allowlisted phones only)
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
//   POST /api/club/abroad-otp      {phone, member}  → a member living abroad (never an Israeli mobile): code by email
//   POST /api/club/register-abroad {phone, code, member}  → checks that code → {id}
//   POST /api/club/login-otp {phone, ios}           → 6-digit SMS code to an EXISTING member (new phone, no card at hand)
//   POST /api/club/login    {phone, code}           → {id, staff?} that member's card (staff: their back-office user)
//   POST /api/staff/check    {memberId}              → {staff, phone?, role?}: is this club member on the staff list
//   POST /api/staff/send-otp {phone, ios}            → 6-digit SMS code to a staff phone (must be a club member)
//   POST /api/staff/verify   {phone, code}           → {email, password} of that person's own back-office Firebase user
//   POST /api/club/card-sms (Bearer Firebase sign-in of club staff) {memberId} → SMS with the card link to the member, from Micropay
//   POST /api/desk (Bearer Firebase sign-in of temporary staff) {act: hello|open|view|enter|sell|code|add|guests|guest, ...} → the desk.html page, one scanned member at a time; and tonight's guest list
//   POST /api/mailing/consenters (Bearer MAILING_REPORT_TOKEN) → members who agreed to marketing mail, for the owner's own report
//   POST /api/mailing/micropay (Bearer Firebase sign-in of staff) {add, off: member ids} → updates the SMS list in Micropay
//   POST /api/mailing/sms (Bearer Firebase sign-in of full-access staff) {act: list|add|trial|send|cancel, text, phone, phones, id, at} → SMS to the whole Micropay list
//   POST /api/seen {device, memberId?}             → counts one opening of the app (usage statistics); always {ok}
//   POST /api/contest/draw (Bearer DRAW_KEY) {act: hello|draw, rid} → the prize draw opened from the presentation (draw.html)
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
//   DRAW_KEY                       — the key inside the prize-draw link; delete or replace the secret to cancel the link
//   MAILING_REPORT_TOKEN           — kept only on the owner's computer (git-ignored), for the mailing report every 3 days
//   MICROPAY_LIST_TOKEN            — a separate Micropay token that may only edit lists (רשימות תפוצה), not send
//   CONTEST_BOT_PASSWORD           — password of the bot Firebase user
//   SESSION_SECRET                 — HMAC key for session tokens + OTP hashes
//   MAIL_URL, MAIL_KEY             — the script that sends email codes (google-mail.gs), and the key it expects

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
  async scheduled(event, env) { await smsPlanned(new Ctx(env)); },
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
      if (path === '/api/send-otp' && req.method === 'POST') return json(200, await sendOtp(ctx, req, await body(req)));
      if (path === '/api/verify-otp' && req.method === 'POST') return json(200, await verifyOtp(ctx, await body(req)));
      if (path === '/api/picks' && req.method === 'GET') return json(200, await getPicks(ctx, req));
      if (path === '/api/vote/send-otp' && req.method === 'POST') return json(200, await voteSendOtp(ctx, req, await body(req)));
      if ((path === '/api/vote/verify' || path === '/api/vote/verify-otp') && req.method === 'POST') return json(200, await voteVerify(ctx, await body(req)));
      if (path === '/api/ics' && req.method === 'GET') return icsFile(new URL(req.url).searchParams, cors);
      if (path === '/api/club/send-otp' && req.method === 'POST') return json(200, await clubSendOtp(ctx, req, await body(req)));
      if (path === '/api/club/register' && req.method === 'POST') return json(200, await clubRegister(ctx, await body(req)));
      if (path === '/api/club/abroad-otp' && req.method === 'POST') return json(200, await clubAbroadOtp(ctx, req, await body(req)));
      if (path === '/api/club/register-abroad' && req.method === 'POST') return json(200, await clubRegisterAbroad(ctx, await body(req)));
      if (path === '/api/club/leave' && req.method === 'POST') return json(200, await clubLeave(ctx, await body(req)));
      if (path === '/api/club/card-sms' && req.method === 'POST') return json(200, await clubCardSms(ctx, req, await body(req)));
      if (path === '/api/desk' && req.method === 'POST') return json(200, await desk(ctx, req, await body(req)));
      if (path === '/api/club/shared' && req.method === 'POST') return json(200, await clubShared(ctx, req, await body(req)));
      if (path === '/api/yt-latest' && req.method === 'GET') return json(200, await ytLatest());
      if (path === '/api/dances' && req.method === 'GET') return new Response(await dancesPage(ctx, new URL(req.url).searchParams.get('page') || ''), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
      if (path === '/api/club/login-otp' && req.method === 'POST') return json(200, await clubLoginOtp(ctx, req, await body(req)));
      if (path === '/api/club/login' && req.method === 'POST') return json(200, await clubLogin(ctx, await body(req)));
      if (path === '/api/staff/check' && req.method === 'POST') return json(200, await staffCheck(ctx, await body(req)));
      if (path === '/api/staff/send-otp' && req.method === 'POST') return json(200, await staffSendOtp(ctx, req, await body(req)));
      if (path === '/api/staff/verify' && req.method === 'POST') return json(200, await staffVerify(ctx, await body(req)));
      if (path === '/api/vote/member' && req.method === 'POST') return json(200, await voteMember(ctx, await body(req)));
      if (path === '/api/vote/submit' && req.method === 'POST') return json(200, await voteSubmit(ctx, req, await body(req)));
      if (path === '/api/contest/draw' && req.method === 'POST') return json(200, await contestDraw(ctx, req, await body(req)));
      if (path === '/api/fb-login' && req.method === 'POST') return json(200, await fbLogin(ctx, req));
      if (path === '/api/picks' && req.method === 'POST') return json(200, await savePicks(ctx, req, await body(req)));
      if (path === '/api/push/send' && req.method === 'POST') return json(200, await pushSend(ctx, await body(req)));
      if (path === '/api/mailing/consenters' && req.method === 'POST') return json(200, await mailingConsenters(ctx, req));
      if (path === '/api/mailing/micropay' && req.method === 'POST') return json(200, await mailingMicropay(ctx, req, await body(req)));
      if (path === '/api/mailing/sms' && req.method === 'POST') return json(200, await mailingSms(ctx, req, await body(req)));
      if (path === '/api/seen' && req.method === 'POST') return json(200, await seen(ctx, req, await body(req)));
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
  const d = String(p || '').replace(/\D/g, '').replace(/^(00)?9720?/, '0');   // +972 50, 00972 50, +972 (0)50
  return /^05\d{8}$/.test(d) ? d : '';
}

// Also a number that was typed without the first 0 (as in mailing-core.js): a refusal must not be missed because of it
function smsPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  return normalizePhone(/^5\d{8}$/.test(d) ? '0' + d : d);
}

// ---------------- limits (every one is atomic: parallel requests cannot slip past) ----------------
// One address. An IPv6 customer owns a whole /64, so only that part counts.
function clientIp(req) {
  const ip = req.headers.get('CF-Connecting-IP') || 'none';
  if (!ip.includes(':')) return ip;
  const [a, b] = ip.split('::'), head = a ? a.split(':') : [], tail = b ? b.split(':') : [];
  return (b === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]).slice(0, 4).join(':');
}
// Counts this call; refuses after max calls in the same hour / day
async function hit(ctx, key, max, span, msg) {
  if (await ctx.fsCount('contestVoteLimits/' + key + '-' + Math.floor(Date.now() / span)) > max) throw new HttpError(429, msg);
}
async function hitIp(ctx, req, kind, max) {
  await hit(ctx, kind + '-' + (await ctx.hmac('ip:' + clientIp(req))).replace(/[^A-Za-z0-9]/g, '').slice(0, 24), max, 3600e3, 'יותר מדי בקשות מהרשת הזו — נא לנסות שוב בעוד שעה');
}
// Pages that answer "is this number on the list" count every question, before looking, so nobody can go over all numbers
const hitAsk = (ctx, req) => hitIp(ctx, req, 'ask-ip', 100);
const hitDay = (ctx, kind, max, msg) => hit(ctx, kind, max, 864e5, msg || 'המערכת עמוסה כרגע — נא לנסות שוב מחר');
// Saves a new code for this phone: one a minute, five an hour
async function newCode(ctx, path, tag, phone, code, extra = {}) {
  const codeHash = await ctx.hmac(tag + ':' + phone + ':' + code), now = Date.now();
  return await ctx.fsTake(path + '/' + phone, prev => {
    if (prev.sentAt && now - prev.sentAt < 60e3) throw new HttpError(429, 'קוד נשלח לפני רגע — אפשר לבקש חדש בעוד דקה');
    const inWindow = prev.windowStart && now - prev.windowStart < 3600e3, sendCount = inWindow ? (prev.sendCount || 0) : 0;
    if (sendCount >= 5) throw new HttpError(429, 'יותר מדי בקשות קוד — נא לנסות שוב בעוד שעה');
    return { codeHash, ...extra, expiresAt: now + 10 * 60e3, attempts: 0, sentAt: now, sendCount: sendCount + 1, windowStart: inWindow ? prev.windowStart : now };
  }, true);
}
// Checks a code. Each guess is paid for BEFORE it is checked; a right code works once.
async function useCode(ctx, path, tag, phone, code) {
  const otp = await ctx.fsTake(path + '/' + phone, o => o.codeHash && o.expiresAt > Date.now() && (o.attempts || 0) < 5
    ? { ...o, attempts: (o.attempts || 0) + 1 } : null);
  if (!otp) throw new HttpError(400, 'הקוד פג תוקף — אפשר לבקש קוד חדש');
  if (!safeEqual(otp.codeHash, await ctx.hmac(tag + ':' + phone + ':' + code))) throw new HttpError(400, 'קוד שגוי');
  return otp;
}

// ---------------- handlers ----------------

async function sendOtp(ctx, req, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'מספר טלפון לא תקין');
  await hitAsk(ctx, req);
  if (!(await ctx.fsGet('contestInstructors/' + phone))) throw new HttpError(403, 'המספר הזה לא מופיע ברשימת המרקידים');
  if (!(await ctx.stage1Open())) throw new HttpError(403, 'הבחירה נסגרה');

  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const rec = await newCode(ctx, 'contestOtps', 'o', phone, code);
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
  catch (e) { console.error("micropay fetch", phone, e && e.name, e && e.message); await unblock(); throw new HttpError(504, "שירות ה-SMS לא ענה, נא לנסות שוב בעוד רגע"); }
  console.log("sms", phone, txt.slice(0, 80));
  if (!txt.startsWith('OK')) {
    console.error('micropay', txt);
    await unblock();
    throw new HttpError(502, 'שליחת ה-SMS נכשלה, נא לנסות שוב');
  }
  return { ok: true };
}

async function verifyOtp(ctx, b) {
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\D/g, '');
  if (!phone || code.length !== 6) throw new HttpError(400, 'קוד לא תקין');

  const otp = await useCode(ctx, 'contestOtps', 'o', phone, code);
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
const VOTE_IP_PER_HOUR = 40;   // many phones share one address (cellular, a hall's Wi-Fi)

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
  await hitAsk(ctx, req);
  const tester = await isTester(ctx, phone);
  // preview (vote.html?test=1): a real SMS before voting opens, so the owner can try the whole flow; sending the vote stays blocked
  const st = await voteState(ctx);
  if (!tester && !b.preview && !st.open) throw new HttpError(403, 'ההצבעה סגורה');
  if (!tester && !(await ctx.fsGet('phones/' + phone))) throw new HttpError(412, 'המספר הזה עדיין לא רשום במועדון. ההצבעה לחברי מועדון בלבד — ההצטרפות חינם ולוקחת דקה.');
  const voter = await ctx.fsGet('contestVoters/' + phone);
  if (!tester && !st.testing && hasVoted(voter)) throw new HttpError(409, 'כבר הצבעת מהמספר הזה — תודה! נתראה במצעד');

  await hitIp(ctx, req, 'vote-ip', VOTE_IP_PER_HOUR);   // hashed, never stored raw
  await hitDay(ctx, 'vote-day', VOTE_DAILY_SMS_CAP);
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const rec = await newCode(ctx, 'contestVoteOtps', 'v', phone, code, { name, city, email });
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
  if (!phone || code.length !== 6) throw new HttpError(400, 'קוד לא תקין');
  const otp = await useCode(ctx, 'contestVoteOtps', 'v', phone, code);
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
// Members abroad (number not Israeli, country not Israel) proved their email instead; older cards do it now (needEmail →
// the registration page). Their country stands in for the city, so these votes are easy to spot in the back office.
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
  const details = { name, phone, email, city: cleanText((!abroad && m.city) || (m.country !== 'ישראל' && m.country), 60) };
  if (abroad && m.registeredSelf && !m.emailVerifiedAt) return { ...details, needEmail: true };
  if (!(abroad || m.phoneVerifiedAt || !m.registeredSelf)) return details;
  const tester = await isTester(ctx, phone);
  const voter = (await ctx.fsGet('contestVoters/' + phone)) || {};
  const st = await voteState(ctx), test = tester || st.testing;
  if (!test && hasVoted(voter)) return { ...details, token: await ctx.makeToken(phone, 'v'), voted: true, picks: voter.picks || null };
  if (!tester && !b.preview && !st.open) throw new HttpError(403, 'ההצבעה סגורה');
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
const REG_IP_PER_HOUR = 40, REG_DAILY_SMS_CAP = 1500;
async function clubSendOtp(ctx, req, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'נא להזין מספר טלפון נייד ישראלי (מתחיל ב-05)');
  await hitAsk(ctx, req);
  if (await ctx.fsGet('phones/' + phone)) throw new HttpError(409, 'מספר טלפון זה כבר רשום במועדון');
  await hitIp(ctx, req, 'reg-ip', REG_IP_PER_HOUR);
  await hitDay(ctx, 'reg-day', REG_DAILY_SMS_CAP);
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const rec = await newCode(ctx, 'clubRegOtps', 'r', phone, code);
  const unblock = () => ctx.fsSet('clubRegOtps/' + phone, { ...rec, sentAt: 0 }).catch(() => {});
  const msg = b.ios
    ? `מועדון מחול ישראלי – קוד ההרשמה שלך: ${code}\nYour Dance Club code is ${code}`
    : `מועדון מחול ישראלי\nקוד ההרשמה שלך: ${code}\nתקף ל-10 דקות\n\n@club.gadibitton.co.il #${code}`;
  await sendSms(ctx, phone, msg, unblock);
  return { ok: true };
}

const MAIL_RE = /^[^\s@,;:<>"()]+@[^\s@,;:<>"()]+\.[a-z0-9-]{2,}$/i;   // one plain address
const PHOTO_RE = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+=*$/;
async function clubRegister(ctx, b) {
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\D/g, '');
  if (!phone || code.length !== 6) throw new HttpError(400, 'קוד לא תקין');
  const otp = await useCode(ctx, 'clubRegOtps', 'r', phone, code);
  const doc = newMember(b.member || {}, phone, true);
  await ctx.fsSet('clubRegOtps/' + phone, { ...otp, codeHash: '', attempts: 5 });
  let id = doc.id;
  if (!(await ctx.fsNewMember(doc, phone))) {
    // Already a member (the phone sent the code twice): the code proved the number, so it opens the card they have
    const m = await memberByPhone(ctx, phone);
    if (!m) throw new HttpError(409, 'מספר טלפון זה כבר רשום במועדון');
    id = m.id;
  }
  return { id, ...(await staffLogin(ctx, phone)) };
}
// A real birth date (yyyy-mm-dd, age 3 to 110), or ''
function birthDay(v) {
  const s = /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '', born = new Date(s + 'T00:00:00Z');
  return s && !isNaN(born) && born.toISOString().slice(0, 10) === s && s >= (new Date().getFullYear() - 110) + '-01-01' && born <= Date.now() - 2.99 * 365.25 * 864e5 ? s : '';
}
// Checks the form and builds the member. verified: the phone was proven by SMS (Israel); otherwise abroad, where the city is optional
function newMember(m, phone, verified) {
  const name = cleanText(m.name, 110), city = cleanText(m.city, 60), country = cleanText(m.country, 60), email = cleanText(m.email, 190);
  const birthDate = birthDay(m.birthDate);
  if (name.length < 2) throw new HttpError(400, 'נא להזין שם מלא');
  if (/[0-9]/.test(name)) throw new HttpError(400, 'השם לא יכול להכיל מספרים');   // e.g. the phone's autofill put a number there
  if (city.length < 2 && (!country || country === 'ישראל')) throw new HttpError(400, 'נא להזין יישוב מגורים');
  if (!birthDate) throw new HttpError(400, 'נא להזין תאריך לידה');
  if (email && !MAIL_RE.test(email)) throw new HttpError(400, 'נא להזין כתובת אימייל');
  if (/\d/.test(city)) throw new HttpError(400, 'נא להזין יישוב מגורים');
  if (!m.terms) throw new HttpError(400, 'יש לסמן את אישור מדיניות הפרטיות');
  const now = new Date().toISOString();
  const rnd = crypto.getRandomValues(new Uint8Array(9));
  const id = Date.now().toString(36) + [...rnd].map(x => x.toString(36).padStart(2, '0')).join('');
  const doc = { id, name, phone, birthDate, balance: 0, createdAt: now, registeredSelf: true, termsAt: now };
  const lastName = cleanText(m.lastName, 60);   // which part of the full name is the family name
  if (lastName && name.endsWith(' ' + lastName)) doc.lastName = lastName;
  if (verified) doc.phoneVerifiedAt = now;
  if (city) doc.city = city;
  if (email) doc.email = email;
  if (country) doc.country = country;
  const danceDays = [0, 2, 4].filter(d => Array.isArray(m.danceDays) && m.danceDays.includes(d));   // Sunday, Tuesday, Thursday
  if (danceDays.length) doc.danceDays = danceDays;
  if (m.termsVote) doc.termsVote = true;
  if (typeof m.photo === 'string' && m.photo.length < 900000 && PHOTO_RE.test(m.photo)) doc.photo = m.photo;
  doc.marketingConsent = !!m.marketingConsent;
  if (doc.marketingConsent) { doc.consentText = cleanText(m.consentText, 590); doc.consentAt = now; }
  return doc;
}

// Members abroad cannot get our SMS: the code goes to their email (emailVerifiedAt; the phone number itself is not proven).
// An Israeli mobile is refused here, so nobody can take an Israeli number by choosing another country.
// Coming back on a new phone: the same number, birth date and email open the existing card.
const ABROAD_IP_PER_HOUR = 10, ABROAD_PER_DAY = 300, CARDS_PER_EMAIL = 2;   // a couple may share one address
function abroadForm(b) {
  const raw = String(b.phone || '').trim();
  const key = raw.replace(/\D/g, '').replace(/^00/, ''), intl = /^(\+|00)/.test(raw);
  const m = { ...(b.member || {}) }, country = cleanText(m.country, 60), email = m.email = cleanText(m.email, 120).toLowerCase();
  if (!country || country === 'ישראל') throw new HttpError(400, 'נא לבחור מדינה');
  if (key.startsWith('972') || normalizePhone(key)) throw new HttpError(400, 'למספר נייד ישראלי נשלח קוד ב-SMS');
  if (!intl && /^5\d{8}$/.test(key)) throw new HttpError(400, 'מספר ישראלי? יש להקליד אותו עם 05 בהתחלה. מספר מחו"ל? עם + וקידומת המדינה');   // 50-1234567 could be either
  if (key.length < 7 || key.length > 15) throw new HttpError(400, 'נא להזין מספר טלפון תקין');
  if (!MAIL_RE.test(email)) throw new HttpError(400, 'נא להזין כתובת אימייל — לשם נשלח הקוד');
  return { key, m, email, doc: newMember(m, intl ? '+' + key : key, false) };
}
// The card this form may open, or null for a new member
async function abroadCard(ctx, { key, email, doc }) {
  let me = null;
  if (await ctx.fsGet('phones/' + key)) {
    const found = await ctx.fsFind('members', 'phone', [key, '+' + key], ['birthDate', 'phoneVerifiedAt', 'email', 'emailVerifiedAt']);
    me = found.find(x => x.birthDate === doc.birthDate && !x.phoneVerifiedAt);
    if (!me) throw new HttpError(409, 'מספר טלפון זה כבר רשום במועדון');
    if (me.emailVerifiedAt && me.email && String(me.email).toLowerCase() !== email) throw new HttpError(409, 'המספר הזה רשום עם כתובת אימייל אחרת. נא להזין אותה, או לפנות אלינו');
    me.shared = found.length > 1;
  }
  const same = (await ctx.fsFind('members', 'email', [email], ['emailVerifiedAt'])).filter(x => x.emailVerifiedAt && !(me && x.id === me.id));
  if (same.length >= CARDS_PER_EMAIL) throw new HttpError(409, 'כתובת האימייל הזו כבר רשומה במועדון עם מספר אחר');
  return me;
}
async function clubAbroadOtp(ctx, req, b) {
  const f = abroadForm(b), path = 'contestVoteLimits/mail-' + f.key;
  await hitIp(ctx, req, 'abroad-ip', ABROAD_IP_PER_HOUR);
  await hit(ctx, 'abroad-phone-' + f.key, 5, 864e5, 'יותר מדי בקשות — נא לנסות שוב מחר');   // birth date guesses for one number
  await hit(ctx, 'abroad-mail-' + (await ctx.hmac('mail:' + f.email)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24), 5, 864e5, 'יותר מדי בקשות — נא לנסות שוב מחר');
  await hitDay(ctx, 'abroad-day', ABROAD_PER_DAY);
  await abroadCard(ctx, f);
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const rec = await newCode(ctx, 'contestVoteLimits', 'mail:' + f.email, 'mail-' + f.key, code);
  await sendMail(ctx, f.email, code, () => ctx.fsSet(path, { ...rec, sentAt: 0 }).catch(() => {}));
  return { ok: true };
}
async function clubRegisterAbroad(ctx, b) {
  const code = String(b.code || '').replace(/\D/g, '');
  if (code.length !== 6) throw new HttpError(400, 'קוד לא תקין — נא לרענן את הדף ולנסות שוב');
  const f = abroadForm(b), path = 'contestVoteLimits/mail-' + f.key;
  const otp = await useCode(ctx, 'contestVoteLimits', 'mail:' + f.email, 'mail-' + f.key, code);
  await ctx.fsSet(path, { ...otp, codeHash: '', attempts: 5 });   // one use, also when the birth date is wrong
  const me = await abroadCard(ctx, f), now = new Date().toISOString();
  if (me) {
    if (!me.shared) await updateDetails(ctx, me.id, f.m, false);
    if (!me.emailVerifiedAt) await ctx.fsUpdate('members/' + me.id, { email: f.email, emailVerifiedAt: now });
    return { id: me.id };
  }
  if (!(await ctx.fsNewMember({ ...f.doc, emailVerifiedAt: now }, f.key))) throw new HttpError(409, 'מספר טלפון זה כבר רשום במועדון');
  return { id: f.doc.id };
}
// The code is sent from the club's own Google account, by a small script there (contest-api/google-mail.gs)
async function sendMail(ctx, to, code, unblock) {
  let txt = '';
  try {
    const r = await fetch(ctx.env.MAIL_URL, { method: 'POST', body: JSON.stringify({ key: ctx.env.MAIL_KEY, to, code }), signal: AbortSignal.timeout(20000) });
    txt = (await r.text()).slice(0, 80);
  } catch (e) { txt = 'fetch ' + (e && e.name); }
  if (txt === 'OK') return;
  console.error('mail', txt);
  await unblock();
  throw new HttpError(502, 'שליחת המייל נכשלה, נא לנסות שוב בעוד רגע');
}

// A member leaves the club: the page deletes their history, then this removes the member and frees their phone number.
// Knowing the (unguessable) card id is the permission; a card with paid entries goes through the team instead.
async function clubLeave(ctx, b) {
  const id = String(b.memberId || '');
  if (!/^[A-Za-z0-9_.-]{4,100}$/.test(id)) throw new HttpError(404, 'הכרטיס לא נמצא');
  const m = await ctx.fsGet('members/' + id);
  if (!m) return { ok: true };
  if (Number(m.balance) > 0) throw new HttpError(409, 'נשארו כניסות בכרטיס');
  let key = String(m.phone || '').replace(/\D/g, '');
  const sms = smsPhone(m.phone), refused = m.mailSms === false || (m.marketingConsent !== true && !!m.consentAt);
  if (key.startsWith('972')) key = '0' + key.slice(3);
  // Two cards with one number: the number stays taken as long as one of them is left
  if (normalizePhone(key) && ((await memberByPhone(ctx, key)) || {}).shared) key = '';
  // No more marketing SMS. Before the card is deleted, because the refusal is written only on it; when this fails nothing is deleted.
  // Another card with this number keeps getting messages, unless the one that leaves had refused them.
  if (sms && (key || refused)) await ctx.fsBlockSms([sms]);
  const base = FS_BASE.split('/v1/')[1];
  if (!(await ctx.fsDeleteMany([base + '/members/' + id, base + '/usageMembers/' + id, base + '/whatsappInvites/' + id, ...(key && key.length <= 20 ? [base + '/phones/' + key] : [])]))) throw new HttpError(500, 'המחיקה נכשלה');
  await forgetHistory(ctx, id);
  return { ok: true };
}

// Club staff send a member the link to their card by SMS from the club's Micropay sender, so no staff phone shows.
// Staff only: the sign-in must be allowed to read sales (firestore.rules lets only club staff). The phone is read here, never sent by the page.
async function clubCardSms(ctx, req, b) {
  const jwt = (/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(req.headers.get('Authorization') || '') || [])[1];
  if (!jwt) throw new HttpError(401, 'צריך להתחבר מחדש');
  const id = String(b.memberId || '');
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(id)) throw new HttpError(400, 'בקשה לא תקינה');
  const r = await fetch(`${FS_BASE}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'payments' }], select: { fields: [{ fieldPath: '__name__' }] }, limit: 1 } }) });
  if (r.status === 401) throw new HttpError(401, 'צריך להתחבר מחדש');
  if (!r.ok) throw new HttpError(403, 'אין הרשאה');
  const m = await ctx.fsGet('members/' + id);
  if (!m) throw new HttpError(404, 'הכרטיס לא נמצא');
  const phone = normalizePhone(m.phone);
  if (!phone) throw new HttpError(400, 'אפשר לשלוח SMS רק לנייד ישראלי. לחו"ל אפשר בוואטסאפ');
  await hit(ctx, 'cardsms-' + (await ctx.hmac('cardsms:' + id)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24), 3, 864e5, 'כבר נשלחו לכרטיס הזה 3 הודעות היום');
  await hitDay(ctx, 'cardsms-day', 300);
  const first = String(m.name || '').trim().split(/\s+/)[0].slice(0, 30);
  await sendSms(ctx, phone, `שלום${first ? ' ' + first : ''}, הנה הקישור לכרטיסייה האישית שלך במועדון מחול ישראלי:\nhttps://club.gadibitton.co.il/user.html?id=${id}`, async () => {});
  return { ok: true };
}

// A shared punch card (two members, one balance; the team links them in the club screen). The member's own card page asks
// here for the balance and the other member's first name: the other card's id (which opens that card) never reaches the page.
// Knowing your own (unguessable) card id is the permission, as for reading the card itself.
async function clubShared(ctx, req, b) {
  const id = String(b.memberId || ''), no = { shared: false };
  if (!/^[A-Za-z0-9_.-]{4,100}$/.test(id) || /^\.+$/.test(id)) return no;
  await hitIp(ctx, req, 'shared-ip', 300);   // a whole dance hall may share one address
  const m = await ctx.fsGet('members/' + id);
  if (!m || typeof m.sharedPair !== 'string' || !m.sharedPair) return no;
  const both = await ctx.fsFind('members', 'sharedPair', [m.sharedPair], ['balance', 'name', 'sharedHolder']);
  const other = both.filter(x => x.id !== id);
  if (both.length !== 2 || other.length !== 1 || !!other[0].sharedHolder === !!m.sharedHolder) return no;
  const holder = m.sharedHolder ? m : other[0];
  return { shared: true, balance: Math.max(0, Number(holder.balance) || 0), partner: String(other[0].name || '').trim().split(/\s+/)[0].slice(0, 40) };
}

// ---------------- usage statistics (office.html → שימוש באפליקציה) ----------------
// One small doc per member (usageMembers/{card id}) or per signed-out device (usageDevices/{random id}), and one per day
// with numbers only (usageDays). No address, phone type or page is kept. The answer is always the same, so it cannot
// be used to ask whether a card exists.
const SEEN_GAP = 30 * 60e3, SEEN_IP_PER_HOUR = 1000;   // a whole dance hall may share one address
const israelDay = ms => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' });
async function seen(ctx, req, b) {
  const device = String(b.device || ''), id = String(b.memberId || ''), ok = { ok: true };
  if (!/^[0-9a-f]{32}$/.test(device)) throw new HttpError(400, 'bad request');
  await hitIp(ctx, req, 'seen-ip', SEEN_IP_PER_HOUR);
  const now = Date.now(), day = israelDay(now), fresh = d => !!d && now - Date.parse(d.data.last) < SEEN_GAP;
  let member = /^[A-Za-z0-9_.-]{4,100}$/.test(id) && !/^\.+$/.test(id), me = member ? await ctx.fsRaw('usageMembers/' + id) : null;
  const guest = await ctx.fsRaw('usageDevices/' + device);
  if (fresh(me) && !guest) return ok;
  const card = member ? await ctx.fsGet('members/' + id + '?mask.fieldPaths=phone') : null, phone = card && normalizePhone(card.phone);
  // Staff are not part of the statistics: not counted, and what was counted before they joined the staff is removed
  if (phone && await ctx.fsGet('staff/' + phone)) { await ctx.fsUnseen([['usageMembers/' + id, me, 'members'], ['usageDevices/' + device, guest, 'guests']], day); return ok; }
  if (!card) member = false;   // no such card: counted as a device
  if (!member) me = guest;
  const path = member ? 'usageMembers/' + id : 'usageDevices/' + device;
  const moved = member && guest;   // signed in on a device that was counted without a name: not two people
  if (fresh(me) && !moved) return ok;
  const prev = me ? me.data : {}, newDay = prev.day !== day, at = new Date(now).toISOString(), add = {};
  const data = { n: (prev.n || 0) + (fresh(me) ? 0 : 1), days: (prev.days || 0) + (newDay ? 1 : 0), day, first: prev.first || (moved ? guest.data.first : at), last: at };
  if (!fresh(me) && !(moved && fresh(guest))) add.opens = 1;
  if (newDay) add[member ? 'members' : 'guests'] = 1;
  if (moved && guest.data.day === day) add.guests = -1;
  await ctx.fsSeen(path, data, me, 'usageDays/' + day, add, moved ? 'usageDevices/' + device : '');
  return ok;
}

// ---------------- the dance catalog, kept in memory for 10 minutes ----------------
// Every direct read costs the database one read per dance (300+); the free plan allows 50,000 a day for the whole app.
const _dances = {};
// The channel's newest uploads (YouTube's public feed: the last 15). Read-only, fixed address, public data.
// The back office lists the ones no dance links to yet ("ריקודים חדשים מיוטיוב").
const YT_CHANNEL = 'UCIMw4hORPbIio7KrldAz5lA';
let _yt = null;
async function ytLatest() {
  if (_yt && Date.now() - _yt.at < 300e3) return _yt.data;
  const r = await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + YT_CHANNEL);
  if (!r.ok) throw new HttpError(502, 'יוטיוב לא ענה');
  const xml = await r.text();
  const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const videos = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const id = (/<yt:videoId>([A-Za-z0-9_-]{6,20})<\/yt:videoId>/.exec(m[1]) || [])[1];
    const title = unxml((/<title>([^<]*)<\/title>/.exec(m[1]) || [])[1] || '').slice(0, 200);
    const published = ((/<published>([0-9T:+.Z-]{10,40})<\/published>/.exec(m[1]) || [])[1] || '');
    if (id) videos.push({ id, title, published });
    if (videos.length >= 30) break;
  }
  const data = { videos };
  _yt = { at: Date.now(), data };
  return data;
}

async function dancesPage(ctx, token) {
  const c = _dances[token];
  if (c && Date.now() - c.at < 600e3) return c.text;
  const r = await fetch(FS_BASE + '/dances?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
  if (!r.ok) throw new HttpError(r.status === 400 ? 400 : 502, 'הקטלוג לא נטען');
  const text = await r.text();
  if (Object.keys(_dances).length > 10) for (const k in _dances) delete _dances[k];
  _dances[token] = { at: Date.now(), text };
  return text;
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
  const best = found.sort((x, y) => (Number(y.balance) || 0) - (Number(x.balance) || 0))[0];
  return best ? { ...best, shared: found.length > 1 } : null;
}
// A member who fills in the registration form again: the new details replace the old ones on their card.
// The birth date is kept as first given (it earns the free birthday entry); it is only filled in when missing.
// verified: the phone was just proven by SMS. firestore.rules allows the bot exactly these fields.
async function updateDetails(ctx, id, form, verified) {
  try {
    const old = await ctx.fsGet('members/' + id);
    const f = newMember(form, '', verified), set = {};   // same checks as a new registration
    for (const k of ['name', 'lastName', 'email', 'city', 'country', 'photo']) if (f[k] && f[k] !== old[k]) set[k] = f[k];
    if (f.country && f.country !== 'ישראל' && !f.city && old.city) set.city = '';   // moved abroad
    if (f.danceDays && String(f.danceDays) !== String(old.danceDays)) set.danceDays = f.danceDays;
    if (!old.birthDate) set.birthDate = f.birthDate;
    if (f.marketingConsent && !old.marketingConsent) Object.assign(set, { marketingConsent: true, consentText: f.consentText, consentAt: f.consentAt });   // an empty box never cancels a consent
    if (verified && !old.phoneVerifiedAt) set.phoneVerifiedAt = f.phoneVerifiedAt;
    if (Object.keys(set).length) await ctx.fsUpdate('members/' + id, set);
    const line = detailsLine(old, set);
    if (line) await memberLog(ctx, id, line, 'הרשמה מחדש');
  } catch (e) { console.error('updateDetails', e && e.message); }   // never block the sign-in itself
}
// The member's history (memberLog, shown to the team on the member's card): which details changed, old ← new.
// The same wording as memberChanges() in app.js; firestore.rules lets the bot write only lines starting with 👤.
const DETAIL_NAMES = [['name', 'שם'], ['lastName', 'שם משפחה'], ['email', 'מייל'], ['city', 'עיר'], ['country', 'ארץ'], ['birthDate', 'תאריך לידה'], ['danceDays', 'ימי ריקוד']];
function detailsLine(old, set) {
  const v = x => Array.isArray(x) ? x.map(d => ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'][d] || '').join(',') : String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
  const cut = x => x.length > 40 ? x.slice(0, 39) + '…' : x;
  const parts = DETAIL_NAMES.filter(([k]) => k in set && v(old[k]) !== v(set[k])).map(([k, t]) => t + ': ' + cut(v(old[k]) || '—') + ' ← ' + cut(v(set[k]) || '—'));
  if ('photo' in set) parts.push(old.photo ? 'תמונה הוחלפה' : 'נוספה תמונה');
  if (set.marketingConsent) parts.push('אישר דיוור');
  if (!parts.length) return '';
  const line = '👤 החבר עדכן בהרשמה: ' + parts.join(' · ');
  return line.length > 290 ? line.slice(0, 289) + '…' : line;
}
// A member who left: their history lines go too (they hold old names and details). firestore.rules allows it only once the card is gone.
async function forgetHistory(ctx, id) {
  try {
    const base = FS_BASE.split('/v1/')[1];
    for (let round = 0; round < 10; round++) {
      const r = await fetch(`${FS_BASE}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer ' + await ctx.botToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ structuredQuery: { select: { fields: [{ fieldPath: '__name__' }] }, from: [{ collectionId: 'memberLog' }], limit: 400,
          where: { fieldFilter: { field: { fieldPath: 'memberId' }, op: 'EQUAL', value: { stringValue: id } } } } }) });
      if (!r.ok) throw new Error('memberLog query ' + r.status);
      const names = (await r.json()).filter(x => x.document).map(x => base + '/memberLog/' + x.document.name.split('/').pop());
      if (!names.length || !(await ctx.fsDeleteMany(names))) return;
    }
  } catch (e) { console.error('forgetHistory', e && e.message); }   // the card itself is already deleted
}
async function memberLog(ctx, memberId, label, terminal) {
  const rnd = crypto.getRandomValues(new Uint8Array(9)), id = Date.now().toString(36) + [...rnd].map(x => x.toString(36).padStart(2, '0')).join('');
  await ctx.fsSet('memberLog/' + id, { id, memberId, label, terminal, timestamp: new Date().toISOString() });
}
async function clubLoginOtp(ctx, req, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'נא להזין מספר טלפון נייד ישראלי (מתחיל ב-05)');
  await hitIp(ctx, req, 'login-ip', LOGIN_IP_PER_HOUR);
  if (!(await memberByPhone(ctx, phone))) throw new HttpError(404, 'המספר הזה לא רשום במועדון');
  await hitDay(ctx, 'login-day', REG_DAILY_SMS_CAP);
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const rec = await newCode(ctx, 'clubRegOtps', 'l', phone, code);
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
  const otp = await useCode(ctx, 'clubRegOtps', 'l', phone, code);
  const m = await memberByPhone(ctx, phone);
  await ctx.fsSet('clubRegOtps/' + phone, { ...otp, codeHash: '' });   // one use only
  if (!m) throw new HttpError(404, 'המספר הזה לא רשום במועדון');
  // from the registration form. A number shared by several members: we can't tell whose details these are
  if (b.member && typeof b.member === 'object' && !m.shared) await updateDetails(ctx, m.id, b.member, true);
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

// ---------------- temporary staff (desk.html) ----------------
// Three roles on the staff list: 'deskguests' (sees who is invited tonight and marks who came, see deskGuests; no member is ever opened), 'deskscan' (opens a member and records an entry, nothing else) and 'desk' (also sells punch cards
// and adds members). Only while switched on (activeUntil). firestore.rules give these roles nothing at all: everything
// goes through here, one member at a time, and only a member whose card or entry code was just scanned, whose full phone number was typed,
// or who was just added. There is no search by name or by part of a number, and no list but tonight's guests. The page gets a ticket for that member, never the card id (which opens the card).
// Every record carries the worker's name in `terminal`; nothing can be cancelled, changed or deleted from here but a guest's mark of tonight.
const DESK_CARD = 11, DESK_TICKET = 20 * 60e3, DESK_RID = /^[0-9a-f]{32}$/;
async function doorKeyOf(id) {   // the same formula as doorCode() in app.js and user.html
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('door:' + id)));
  return [...h.slice(0, 12)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function deskStaff(req) {
  const jwt = (/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(req.headers.get('Authorization') || '') || [])[1];
  if (!jwt) throw new HttpError(401, 'צריך להתחבר מחדש');
  let phone = '';
  try { phone = (/^s(05\d{8})-[a-z0-9]+@club-staff\.local$/.exec(JSON.parse(fromB64urlText(jwt.split('.')[1])).email) || [])[1] || ''; } catch (e) { /* refused below */ }
  if (!phone) throw new HttpError(403, 'העמוד הזה פתוח רק לצוות זמני');
  // Asked with the caller's own sign-in: Firestore checks the token, and the rules show this entry only to the person it belongs to
  const r = await fetch(`${FS_BASE}/staff/${phone}`, { headers: { Authorization: 'Bearer ' + jwt } });
  if (r.status === 401) throw new HttpError(401, 'צריך להתחבר מחדש');
  if (r.status === 403 || r.status === 404) throw new HttpError(403, 'המספר הזה כבר לא ברשימת הצוות');
  if (!r.ok) throw new Error('desk staff: ' + r.status);
  const st = docData(await r.json()), until = Date.parse(st.activeUntil || '') || 0;
  const role = st.role === undefined ? 'admin' : st.role;   // no role = full access, as in firestore.rules
  const quick = role === 'club' || role === 'admin';   // regular staff on the same screen ("כניסה מהירה"): they may do all this in admin.html too, so no time limit
  if (!quick && st.role !== 'desk' && st.role !== 'deskscan' && st.role !== 'deskguests') throw new HttpError(403, 'העמוד הזה פתוח רק לצוות זמני');
  if (!quick && until <= Date.now()) throw new HttpError(403, 'הגישה כבויה כרגע. האחראי צריך לסמן ✓ ברשימת הצוות');
  return { phone, until: quick ? 0 : until, quick, sell: st.role === 'desk' || quick, guestsOnly: st.role === 'deskguests', name: cleanText(st.name, 60) || 'ללא שם' };
}
// Encrypted, not only signed: the card id inside opens the member's whole card, so the page must not be able to read it
async function deskCrypt(ctx) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('desk-ticket:' + ctx.env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function deskTicket(ctx, staff, id) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), text = new TextEncoder().encode(JSON.stringify({ i: id, s: staff.phone, e: Date.now() + DESK_TICKET }).padEnd(240));   // one length for all
  return b64url(iv) + '.' + b64url(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deskCrypt(ctx), text));
}
async function deskId(ctx, staff, ticket) {
  try {
    const [iv, data] = String(ticket || '').split('.').map(x => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
    const { i, s, e } = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await deskCrypt(ctx), data)));
    if (s === staff.phone && e > Date.now()) return i;
  } catch (e) { /* not one of ours */ }
  throw new HttpError(410, 'עבר זמן מאז הסריקה. צריך לסרוק שוב');
}
// The member, and the card that holds the entries (a shared punch card: the other member's), each with its update time
async function deskCard(ctx, id) {
  const m = await ctx.fsRaw('members/' + id);
  if (!m) throw new HttpError(404, 'הכרטיס לא נמצא');
  let holder = { ...m, id }, partner = null;
  if (typeof m.data.sharedPair === 'string' && m.data.sharedPair) {
    const other = (await ctx.fsFind('members', 'sharedPair', [m.data.sharedPair], ['name', 'sharedHolder'])).filter(x => x.id !== id);
    if (other.length === 1 && !!other[0].sharedHolder !== !!m.data.sharedHolder) {
      partner = other[0];
      if (partner.sharedHolder) holder = { ...(await ctx.fsRaw('members/' + partner.id)), id: partner.id };
    }
  }
  return { id, m: m.data, time: m.time, holder, partner, balance: Math.max(0, Number(holder.data.balance) || 0) };
}
// The latest entry of the last 10 hours, or null. From the member's own copy, where a cancelled entry is removed
async function deskTonight(ctx, id) {
  const r = await fetch(`${FS_BASE}/members/${id}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer ' + await ctx.botToken(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'checkins' }], where: { fieldFilter: { field: { fieldPath: 'timestamp' }, op: 'GREATER_THAN', value: { stringValue: new Date(Date.now() - 10 * 3600e3).toISOString() } } }, orderBy: [{ field: { fieldPath: 'timestamp' }, direction: 'DESCENDING' }], limit: 1 } }) });
  if (!r.ok) throw new Error('desk tonight: ' + r.status);
  const d = (await r.json()).find(x => x.document);
  return d ? docData(d.document) : null;
}
const hhmmIL = t => new Date(t).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
// What the page may show about this one member. No phone, address, birth date or id.
async function deskView(ctx, staff, id) {
  const c = await deskCard(ctx, id), t = await deskTonight(ctx, id), price = Number(((await ctx.fsGet('settings/main')) || {}).singlePrice) || 0;
  return {
    ticket: await deskTicket(ctx, staff, id), name: String(c.m.name || ''), photo: PHOTO_RE.test(c.m.photo || '') ? c.m.photo : '', balance: c.balance,
    shared: c.partner ? String(c.partner.name || '').trim().split(/\s+/)[0].slice(0, 40) : '', before: t ? { at: hhmmIL(t.timestamp), couple: t.entryType === 'couple' } : null,
    free: Number(c.m.vipSlots) > 0 || Number(c.m.marathonSlots) > 0, price, size: DESK_CARD, card: !!c.m.nfcTag
  };
}
// A new club card (NFC), only for a member who has no card. Temporary staff: only right after a sale the same worker made to this
// member. Regular club staff: any time, as in admin.html (sale is then just a random number the page made up).
// The phone must know the card's address to write it, exactly as it reads it from any card it scans: this is the one answer that holds it.
// First call: what to write. Second call (done), once it is written: the card is linked. The number comes from the sale, so a repeat gives the same card.
async function deskNewCard(ctx, staff, who, terminal, id, b, change, log) {
  if (!DESK_RID.test(String(b.sale || ''))) throw new HttpError(400, 'בקשה לא תקינה');
  await hit(ctx, 'desk-card-' + who, 120, 3600e3, 'קודדו יותר מדי כרטיסים בשעה האחרונה, נא לפנות לאחראי');
  const sale = staff.quick ? null : await ctx.fsGet('payments/k' + b.sale);
  if (!staff.quick && (!sale || sale.memberId !== id || sale.terminal !== terminal || sale.canceledAt || !(Date.now() - Date.parse(sale.date) < DESK_TICKET))) throw new HttpError(409, 'אפשר לקודד כרטיס רק מיד אחרי רכישה');
  const url = SITE_ORIGIN + '/user.html?id=' + id + '&c=' + (await ctx.hmac('desk-card:' + b.sale + ':' + id)).replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
  const has = c => { if (c.m.nfcTag && c.m.nfcTag !== url) throw new HttpError(409, 'לחבר הזה כבר יש כרטיס. החלפת כרטיס עושים אצל הצוות הקבוע'); return !!c.m.nfcTag; };
  const linked = has(await deskCard(ctx, id));
  if (b.done !== true) return { write: url };
  if (!linked) await deskSave(ctx, id, '', async c => { has(c); return [change(id, c.time, { nfcTag: url }), log('k' + b.sale + 'c', id, '📱 שיוך כרטיס NFC')]; });
  return deskView(ctx, staff, id);
}
// Saves everything of one action together or not at all, and only if nobody changed the card meanwhile. The same request sent
// twice (rid) is saved once. build(card) → the writes; it checks the balance again on every try.
async function deskSave(ctx, id, done, build) {
  for (let i = 0; i < 3; i++) {
    if (done && await ctx.fsGet(done)) return;
    const writes = await build(await deskCard(ctx, id));
    const r = await fetch(FS_BASE.replace(/\/documents$/, '/documents:commit'), { method: 'POST', headers: { Authorization: 'Bearer ' + await ctx.botToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) });
    if (r.ok) return;
    if (![400, 403, 409, 429].includes(r.status)) throw new Error('desk save: ' + r.status);
    console.error('desk save', r.status, i);
  }
  throw new HttpError(503, 'השמירה לא הצליחה. צריך לבדוק את היתרה ולנסות שוב');
}
// Who is invited tonight: the guests the regular staff entered (guest.html), and the members with free entry (permanent: only on their
// days; marathon). Who came is saved in guestcheckins, the same place and the same way as the guests screen in admin.html.
// The day is the UTC date, as in app.js: after midnight it is still the same evening.
async function deskQuery(ctx, coll, field, op, value, fields) {
  const r = await fetch(`${FS_BASE}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer ' + await ctx.botToken(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { select: { fields: fields.map(f => ({ fieldPath: f })) }, from: [{ collectionId: coll }], limit: 1000, where: { fieldFilter: { field: { fieldPath: field }, op, value: toFs(value) } } } }) });
  if (!r.ok) throw new Error('desk guests ' + coll + ': ' + r.status);
  return (await r.json()).filter(x => x.document).map(x => ({ ...docData(x.document), id: x.document.name.split('/').pop() }));
}
async function deskGuests(ctx) {
  const now = new Date(), date = now.toISOString().slice(0, 10), day = now.getUTCDay();
  const today = x => !Array.isArray(x.days) || !x.days.length || x.days.map(Number).includes(day);
  const [temp, vip, run, came] = await Promise.all([
    deskQuery(ctx, 'guests', 'expiresAt', 'GREATER_THAN', now.toISOString(), ['name', 'slots', 'days']),
    deskQuery(ctx, 'members', 'vipSlots', 'GREATER_THAN', 0, ['name', 'vipSlots', 'days']),
    deskQuery(ctx, 'members', 'marathonSlots', 'GREATER_THAN', 0, ['name', 'marathonSlots']),
    deskQuery(ctx, 'guestcheckins', 'date', 'EQUAL', date, ['refId', 'type', 'count'])
  ]);
  const all = [...temp.filter(today).map(x => ({ x, type: 'temp', slots: x.slots })), ...vip.filter(today).map(x => ({ x, type: 'vip', slots: x.vipSlots })), ...run.map(x => ({ x, type: 'marathon', slots: x.marathonSlots }))];
  return { date, all: await Promise.all(all.map(async ({ x, type, slots }) => {
    const mark = came.find(c => c.refId === x.id && c.type === type);
    // the page gets this number, never the member's id (which opens the card)
    return { id: x.id, ref: (await ctx.hmac('desk-guest:' + date + ':' + type + ':' + x.id)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24), type, name: String(x.name || ''), slots: Math.min(3, Math.max(1, Math.floor(Number(slots)) || 1)), mark: mark ? mark.id : '', came: mark ? Number(mark.count) || 1 : 0 };
  })) };
}
const deskGuestList = g => ({ guests: g.all.map(({ ref, type, name, slots, came }) => ({ ref, type, name, slots, came })).sort((a, b) => a.name.localeCompare(b.name, 'he')) });
// count: how many came, 0 = did not come (takes the mark off)
async function deskGuestMark(ctx, who, terminal, b) {
  await hit(ctx, 'desk-guest-' + who, 1000, 3600e3, 'יותר מדי סימונים, נא לנסות שוב בעוד שעה');
  const g = await deskGuests(ctx), x = typeof b.ref === 'string' && g.all.find(y => y.ref === b.ref);
  if (!x) throw new HttpError(404, 'המוזמן הזה כבר לא ברשימה');
  if (!Number.isInteger(b.count) || b.count < 0 || b.count > x.slots) throw new HttpError(400, 'בקשה לא תקינה');
  const name = id => FS_BASE.split('/v1/')[1] + '/guestcheckins/' + id, id = x.mark || 'k' + g.date.replace(/-/g, '') + x.ref;   // one number for a guest and a day: two workers never mark twice
  if (b.count) await ctx.fsCommit([{ update: { name: name(id), fields: Object.fromEntries(Object.entries({ id, refId: x.id, name: x.name.slice(0, 119), type: x.type, date: g.date, count: b.count, terminal: terminal.slice(0, 99), timestamp: new Date().toISOString() }).map(([k, v]) => [k, toFs(v)])) } }], 'desk guest');
  else if (x.mark) await ctx.fsCommit([{ delete: name(x.mark) }], 'desk guest off');
  x.came = b.count;
  return deskGuestList(g);
}
async function desk(ctx, req, b) {
  const staff = await deskStaff(req), terminal = (staff.quick ? 'כניסה מהירה: ' : 'צוות זמני: ') + staff.name, now = new Date().toISOString();
  const who = (await ctx.hmac('desk:' + staff.phone)).replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const name = p => FS_BASE.split('/v1/')[1] + '/' + p, fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toFs(v)]));
  const create = (path, doc) => ({ update: { name: name(path), fields: fields(doc) }, currentDocument: { exists: false } });
  const change = (id, time, doc) => ({ update: { name: name('members/' + id), fields: fields(doc) }, updateMask: { fieldPaths: Object.keys(doc) }, currentDocument: { updateTime: time } });
  const log = (logId, memberId, label) => create('memberLog/' + logId, { id: logId, memberId, label: label.slice(0, 290), terminal, timestamp: now });
  if (b.act === 'hello') return { name: staff.name, until: staff.until, sell: staff.sell, quick: staff.quick, guestsOnly: staff.guestsOnly };
  if (b.act === 'guests') return deskGuestList(await deskGuests(ctx));
  if (b.act === 'guest') return deskGuestMark(ctx, who, terminal, b);
  // The guest list is all this role has
  if (staff.guestsOnly) throw new HttpError(403, 'אין לך הרשאה לפעולה הזו. צריך לפנות לצוות הקבוע');
  // Everything but opening a member and recording an entry is only for those who may sell
  if (!staff.sell && !['open', 'view', 'enter'].includes(b.act)) throw new HttpError(403, 'אין לך הרשאה לפעולה הזו. צריך לפנות לצוות הקבוע');

  if (b.act === 'open') {
    await hit(ctx, 'desk-open-' + who, 400, 3600e3, 'יותר מדי סריקות, נא לנסות שוב בעוד שעה');
    const door = String(b.door || ''), given = String(b.id || ''), serial = String(b.serial || '').toLowerCase(), unknown = () => new HttpError(404, 'הקוד או הכרטיס לא מזוהים');
    let id = '';
    if (b.phone !== undefined) {   // the whole number, as the member says it
      const phone = normalizePhone(b.phone);
      if (!phone) throw new HttpError(400, 'צריך מספר נייד ישראלי מלא, 10 ספרות');
      await hit(ctx, 'desk-phone-' + who, 100, 3600e3, 'יותר מדי חיפושים לפי טלפון, נא לנסות שוב בעוד שעה');
      const m = await memberByPhone(ctx, phone);
      if (!m) throw new HttpError(404, 'המספר הזה לא רשום במועדון');
      if (m.shared) throw new HttpError(409, 'כמה חברים רשומים עם המספר הזה. צריך לסרוק את הקוד או את הכרטיס');
      id = m.id;
    } else if (/^[0-9a-f]{24}$/.test(door)) { for (const m of await ctx.fsFind('members', 'doorKey', [door], ['name'])) if (await doorKeyOf(m.id) === door) id = m.id; }
    else if (/^[A-Za-z0-9_.-]{4,100}$/.test(given) && !/^\.+$/.test(given)) {
      const m = await ctx.fsGet('members/' + given); if (!m) throw unknown();
      // The same as the door scan (_nfcCardCheck in app.js): a card that was unlinked or replaced no longer works
      if (b.nfc === true || b.c) {
        let want = null; try { want = new URL(m.nfcTag).searchParams.get('c'); } catch (e) { /* an old card, linked by its serial number */ }
        if (!m.nfcTag) throw new HttpError(409, 'הכרטיס הזה בוטל. צריך לפנות לצוות הקבוע');
        if (want && want !== String(b.c || '')) throw new HttpError(409, 'זה כרטיס ישן שהוחלף בכרטיס חדש. הכרטיס לא בתוקף');
      }
      id = given;
    } else if (/^([0-9a-f]{2}:){3,9}[0-9a-f]{2}$/.test(serial)) { const f = await ctx.fsFind('members', 'nfcTag', [serial], ['name']); if (f.length === 1) id = f[0].id; }
    if (!id) throw unknown();
    return deskView(ctx, staff, id);
  }

  // A new member: the code goes to their phone, and they tell it to the worker
  if (b.act === 'code' || b.act === 'add') {
    const first = cleanText(b.first, 50), last = cleanText(b.last, 50), phone = normalizePhone(b.phone);
    if (first.length < 2 || last.length < 2 || /\d/.test(first + last)) throw new HttpError(400, 'צריך שם פרטי ושם משפחה');
    if (!phone) throw new HttpError(400, 'צריך מספר נייד ישראלי, 10 ספרות');
    const city = cleanText(b.city, 60), birthDate = birthDay(b.birthDate);
    if (city.length < 2 || /\d/.test(city)) throw new HttpError(400, 'צריך עיר');
    if (!birthDate) throw new HttpError(400, 'צריך תאריך לידה');
    const taken = () => new HttpError(409, 'המספר הזה כבר רשום במועדון. אפשר לפתוח את הכרטיס לפי מספר הטלפון');
    if (await ctx.fsGet('phones/' + phone) || await memberByPhone(ctx, phone)) throw taken();
    if (b.act === 'code') {
      await hit(ctx, 'desk-add-' + who, 60, 3600e3, 'נשלחו יותר מדי קודים בשעה האחרונה, נא לפנות לאחראי');
      await hitDay(ctx, 'reg-day', REG_DAILY_SMS_CAP);
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
      const rec = await newCode(ctx, 'clubRegOtps', 'desk', phone, code);
      await sendSms(ctx, phone, `מועדון מחול ישראלי\nקוד ההצטרפות שלך: ${code}\nיש למסור אותו לצוות בכניסה. תקף ל-10 דקות`, () => ctx.fsSet('clubRegOtps/' + phone, { ...rec, sentAt: 0 }).catch(() => {}));
      return { ok: true };
    }
    const code = String(b.code || '').replace(/\D/g, '');
    if (code.length !== 6) throw new HttpError(400, 'צריך את הקוד מה-SMS, 6 ספרות');
    const otp = await useCode(ctx, 'clubRegOtps', 'desk', phone, code);
    await ctx.fsSet('clubRegOtps/' + phone, { ...otp, codeHash: '', attempts: 5 });   // one use
    const id = Date.now().toString(36) + [...crypto.getRandomValues(new Uint8Array(9))].map(x => x.toString(36).padStart(2, '0')).join('');
    if (!(await ctx.fsNewMember({ id, name: first + ' ' + last, lastName: last, phone, city, country: 'ישראל', birthDate, balance: 0, createdAt: now, phoneVerifiedAt: now }, phone))) throw taken();
    await ctx.fsCommit([log('k' + id, id, '➕ נוסף למועדון')], 'desk add log').catch(e => console.error(e.message));   // the member is saved already
    return deskView(ctx, staff, id);
  }

  const id = await deskId(ctx, staff, b.ticket);
  if (['enter', 'sell'].includes(b.act) && !(typeof b.rid === 'string' && DESK_RID.test(b.rid))) throw new HttpError(400, 'בקשה לא תקינה');
  const rid = 'k' + b.rid;
  if (b.act === 'view') return deskView(ctx, staff, id);

  if (b.act === 'enter') {
    if (!['single', 'couple'].includes(b.kind)) throw new HttpError(400, 'בקשה לא תקינה');
    const cost = b.kind === 'couple' ? 2 : 1;
    await deskSave(ctx, id, 'members/' + id + '/checkins/' + rid, async c => {
      if (Number(c.m.vipSlots) > 0 || Number(c.m.marathonSlots) > 0) throw new HttpError(409, 'לחבר הזה יש כניסה חופשית. צריך לפנות לצוות הקבוע');
      const t = b.again === true ? null : await deskTonight(ctx, id);
      if (t) throw new HttpError(409, 'כבר נרשמה כניסה הערב בשעה ' + hhmmIL(t.timestamp));
      if (c.balance < cost) throw new HttpError(409, 'אין מספיק כניסות בכרטיס');
      const doc = { id: rid, memberId: id, entryType: b.kind, terminal, timestamp: now, ...(c.holder.id !== id ? { card: c.holder.id } : {}) };
      return [change(c.holder.id, c.holder.time, { balance: c.balance - cost }), create('checkins/' + rid, doc), create('members/' + id + '/checkins/' + rid, doc)];
    });
    return deskView(ctx, staff, id);
  }

  // One punch card at the price in the settings. The page chooses only how it was paid.
  if (b.act === 'sell') {
    if (!['cash', 'credit'].includes(b.method)) throw new HttpError(400, 'צריך לבחור מזומן או אשראי');
    const amount = Number(((await ctx.fsGet('settings/main')) || {}).singlePrice) || 0;
    if (!(amount > 0)) throw new HttpError(409, 'לא הוגדר מחיר לכרטיסייה. צריך לפנות לצוות הקבוע');
    await deskSave(ctx, id, 'payments/' + rid, async c => [
      change(c.holder.id, c.holder.time, { balance: c.balance + DESK_CARD }),
      create('payments/' + rid, { id: rid, memberId: id, quantity: DESK_CARD, amount, paymentMethod: b.method, note: '', terminal, date: now, ...(b.invoice === true ? { wantsInvoice: true } : {}), ...(c.holder.id !== id ? { card: c.holder.id } : {}) }),
      ...(c.partner ? [log(rid + 'p', c.partner.id, `💳 רכישה בכרטיס של ${cleanText(c.m.name, 100)}: ${DESK_CARD} כניסות (יתרה משותפת)`)] : [])
    ]);
    return deskView(ctx, staff, id);
  }

  if (b.act === 'card') return deskNewCard(ctx, staff, who, terminal, id, b, change, log);

  throw new HttpError(400, 'בקשה לא תקינה');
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
  if (!st) return { staff: false };
  // a scanner shows the back office button only while switched on (staff list ✓, activeUntil)
  const out = { staff: true, phone, role: st.role || 'admin' };
  if (out.role === 'door') out.active = Date.parse(st.activeUntil || '') > Date.now();
  if (['desk', 'deskscan', 'deskguests'].includes(out.role)) out.active = Date.parse(st.activeUntil || '') > Date.now();   // temporary staff: the same
  return out;
}

async function staffSendOtp(ctx, req, b) {
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'נא להזין מספר טלפון נייד');
  await hitIp(ctx, req, 'staff-ip', STAFF_IP_PER_HOUR);
  if (!(await ctx.fsGet('staff/' + phone))) throw new HttpError(403, 'המספר הזה לא מופיע ברשימת הצוות');
  if (!(await ctx.fsGet('phones/' + phone))) throw new HttpError(409, 'קודם צריך להירשם למועדון עם המספר הזה');
  await hitDay(ctx, 'staff-day', STAFF_DAILY_SMS_CAP, 'המערכת עמוסה כרגע — אפשר להיכנס עם סיסמה');
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const rec = await newCode(ctx, 'staffOtps', 'st', phone, code);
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
  const otp = await useCode(ctx, 'staffOtps', 'st', phone, code);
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
  catch (e) { console.error('micropay fetch', phone, e && e.name, e && e.message); await unblock(); throw new HttpError(504, 'שירות ה-SMS לא ענה, נא לנסות שוב בעוד רגע'); }
  console.log('sms', phone, txt.slice(0, 80));
  if (!txt.startsWith('OK')) { console.error('micropay', txt); await unblock(); throw new HttpError(502, 'שליחת ה-SMS נכשלה, נא לנסות שוב'); }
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
  const jwtCache = {}, apns = await apnsToken(ctx);
  let sent = 0, failed = 0;
  const gone = [];
  await Promise.all(list.docs.map(async d => {
    const sub = docData(d);
    try {
      const st = /^https:\/\/api\.push\.apple\.com\//.test(sub.endpoint) ? await iphonePush(apns, sub.endpoint, msg) : await webPush(ctx, sub.endpoint, jwtCache);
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

// ---------------- the SMS list in Micropay (button in mailing.html) ----------------
// Who may: whoever firestore.rules lets read smsBlocked (full staff, or content staff the owner marked). Firestore is asked
// with the caller's own sign-in, never the bot's. The page sends only member ids: phones and consent are read here.
// ---------------- the prize draw from the presentation (draw.html) ----------------
// The link holds a long secret instead of a sign-in, so it answers with as little as possible: the winner's name and town,
// and "first name + initial" for the running names. Never a phone, an email, a vote or a result.
// While the voting is not closed every draw is only a trial: nothing is saved. Once it is closed the winner is kept
// in contestWinners/{phone} and does not win again (the back office shows the list and can clear it).
const drawText = s => String(s || '').toLowerCase().replace(/[^\u05d0-\u05eaa-z0-9]+/g, ' ').trim();   // same rules as drawSkip() in contest-admin.html
let _countries = null;
function drawCountries() {
  if (_countries) return _countries;
  const set = new Set(['ארהב', 'ארה ב', 'אנגליה', 'הולנד', 'usa', 'us', 'uk', 'england', 'אחר'].map(drawText)), AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const l of ['he', 'en']) { const n = new Intl.DisplayNames([l], { type: 'region', fallback: 'none' });
    for (const a of AZ) for (const b of AZ) { const x = a + b !== 'IL' && n.of(a + b); if (x) set.add(drawText(x)); } }
  return _countries = set;
}
function randomBelow(n) {   // every ticket has exactly the same chance
  const top = Math.floor(0x100000000 / n) * n, r = new Uint32Array(1);
  do crypto.getRandomValues(r); while (r[0] >= top);
  return r[0] % n;
}
const drawShort = name => { const p = String(name || '').trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '׳' : p[0] || '—'; };
async function drawAll(ctx, coll) {
  const out = []; let next = '';
  for (let i = 0; i < 30; i++) {
    const page = await ctx.fsList(coll, 300, next);
    out.push(...page.docs.map(d => ({ ...docData(d), phone: d.name.split('/').pop() })));
    if (!(next = page.next)) return out;
  }
  throw new Error('draw: too many in ' + coll);   // a draw from only part of the voters would not be fair
}
async function contestDraw(ctx, req, b) {
  const want = ctx.env.DRAW_KEY, got = (/^Bearer ([A-Za-z0-9_-]{32,200})$/.exec(req.headers.get('Authorization') || '') || [])[1];
  if (!want || want.length < 32) throw new HttpError(503, 'קישור ההגרלה לא פעיל');
  await hitIp(ctx, req, 'draw-ip', 60);   // before the check, so the key cannot be guessed
  if (!got || !safeEqual(got, want)) throw new HttpError(401, 'קישור ההגרלה לא תקין');
  if (!['hello', 'draw'].includes(b.act)) throw new HttpError(400, 'בקשה לא תקינה');
  const rid = String(b.rid || '');
  if (b.act === 'draw' && !/^[0-9a-f]{32}$/.test(rid)) throw new HttpError(400, 'בקשה לא תקינה');
  const [cfg, voters, instructors, winners] = await Promise.all([ctx.fsGet('contestConfig/vote'), drawAll(ctx, 'contestVoters'), drawAll(ctx, 'contestInstructors'), drawAll(ctx, 'contestWinners')]);
  if (!instructors.length) throw new HttpError(503, 'רשימת המרקידים לא נטענה');
  const testing = !!(cfg && cfg.testing), trial = !cfg || !!cfg.open || testing;
  const show = w => ({ trial, winner: { name: cleanText(w.name, 80), city: cleanText(w.city, 60) } });
  const same = winners.find(w => w.rid === rid);   // the answer was lost on the way and the page asks again: the same winner
  if (b.act === 'draw' && !trial && same) return show(same);
  const phones = new Set(instructors.map(i => i.phone)), names = new Set(instructors.map(i => drawText(i.name)).filter(n => n.includes(' '))), won = new Set(winners.map(w => w.phone)), abroad = drawCountries();
  const pool = voters.filter(v => v.votedAt && (testing || !v.test) && /^05\d{8}$/.test(v.phone) && !abroad.has(drawText(v.city)) && !phones.has(v.phone) && !names.has(drawText(v.name)) && (trial || !won.has(v.phone)));
  if (!pool.length) throw new HttpError(409, 'אין משתתפים בהגרלה');
  if (b.act === 'hello') {
    for (let i = pool.length - 1; i > 0; i--) { const j = randomBelow(i + 1); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    return { trial, names: pool.slice(0, 60).map(v => drawShort(cleanText(v.name, 80))) };
  }
  const w = pool[randomBelow(pool.length)];
  if (!trial && !await ctx.fsTake('contestWinners/' + w.phone, d => d.at ? null : { name: cleanText(w.name, 80), city: cleanText(w.city, 60), email: String(w.email || '').slice(0, 120), of: pool.length, at: new Date().toISOString(), rid }, true)) throw new HttpError(429, 'נא לנסות שוב בעוד רגע');
  return show(w);
}

const MICROPAY_LIST = '1353242', MAILING_PART = 300;
// The owner's computer asks every 3 days who agreed to marketing mail (to add them to the mail list by hand).
// A long secret, not a sign-in, so it never expires. Only those who agreed, only the fields the report needs.
async function mailingConsenters(ctx, req) {
  const want = ctx.env.MAILING_REPORT_TOKEN, got = (/^Bearer ([A-Za-z0-9_-]{32,200})$/.exec(req.headers.get('Authorization') || '') || [])[1];
  if (!want || want.length < 32) throw new HttpError(503, 'not set up');
  await hitIp(ctx, req, 'mailing-report-ip', 20);   // before the check, so the secret cannot be guessed
  if (!got || !safeEqual(got, want)) throw new HttpError(401, 'bad token');
  const base = FS_BASE.split('/v1/')[1] + '/members/', out = [];
  let after = '';
  for (let round = 0; round < 50; round++) {   // up to 25,000 people
    const r = await fetch(`${FS_BASE}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer ' + await ctx.botToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: {
        select: { fields: ['email', 'name', 'lastName', 'phone', 'city', 'country', 'createdAt', 'marketingConsent', 'mailWhatsapp'].map(f => ({ fieldPath: f })) },
        from: [{ collectionId: 'members' }], orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: 500,
        where: { fieldFilter: { field: { fieldPath: 'marketingConsent' }, op: 'EQUAL', value: { booleanValue: true } } },
        ...(after ? { startAt: { values: [{ referenceValue: base + after }], before: false } } : {})
      } }) });
    if (!r.ok) throw new Error('consenters query ' + r.status);
    const page = (await r.json()).filter(x => x.document).map(x => ({ ...docData(x.document), id: x.document.name.split('/').pop() }));
    for (const m of page) if (m.marketingConsent === true) out.push({ id: m.id, email: m.email || '', name: m.name || '', lastName: m.lastName || '', phone: m.phone || '', city: m.city || '', country: m.country || '', createdAt: m.createdAt || '', ...(m.mailWhatsapp === false ? { mailWhatsapp: false } : {}) });
    if (page.length < 500) return { members: await withLeaving(ctx, out) };
    after = page[page.length - 1].id;
  }
  return { members: await withLeaving(ctx, out), truncated: true };
}
// Which of these members have a document under their own id in this collection
async function idsIn(ctx, coll, list) {
  const base = FS_BASE.split('/v1/')[1] + '/' + coll + '/', has = new Set();
  for (let i = 0; i < list.length; i += 300) {
    const r = await fetch(`${FS_BASE}:batchGet`, { method: 'POST', headers: { Authorization: 'Bearer ' + await ctx.botToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ documents: list.slice(i, i + 300).map(m => base + m.id), mask: { fieldPaths: ['at'] } }) });
    if (!r.ok) throw new Error(coll + ' batchGet ' + r.status);
    for (const x of await r.json()) if (x.found) has.add(x.found.name.split('/').pop());
  }
  return has;
}
// Who asked to leave the club (deletionRequests/{member id}) goes on no list; who was invited by hand is marked. The id itself stays on the server.
async function withLeaving(ctx, list) {
  const leaving = await idsIn(ctx, 'deletionRequests', list), invited = await idsIn(ctx, 'whatsappInvites', list);
  return list.map(({ id, ...m }) => ({ ...m, ...(leaving.has(id) ? { leaving: true } : {}), ...(invited.has(id) ? { waInvited: true } : {}) }));
}

async function mailingMicropay(ctx, req, b) {
  const jwt = (/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(req.headers.get('Authorization') || '') || [])[1];
  if (!jwt) throw new HttpError(401, 'צריך להתחבר מחדש');
  const ask = async q => {
    const r = await fetch(`${FS_BASE}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: q }) });
    if (r.status === 401) throw new HttpError(401, 'צריך להתחבר מחדש');
    if (r.status === 403) throw new HttpError(403, 'אין הרשאה לעדכן את הרשימה');
    if (!r.ok) throw new Error('mailing query: ' + r.status);
    return (await r.json()).filter(x => x.document).map(x => ({ ...docData(x.document), id: x.document.name.split('/').pop() }));
  };
  // First, because it is also the permission check
  const stop = new Set((await ask({ select: { fields: [{ fieldPath: '__name__' }] }, from: [{ collectionId: 'smsBlocked' }] })).map(d => normalizePhone(d.id)).filter(Boolean));
  if (!ctx.env.MICROPAY_LIST_TOKEN) throw new HttpError(503, 'החיבור למיקרופיי עוד לא הוגדר');
  const ids = l => {
    if (!Array.isArray(l) || l.length > MAILING_PART || l.some(x => typeof x !== 'string' || !/^[\w.-]{1,100}$/.test(x) || /^(__|\.\.?$)/.test(x))) throw new HttpError(400, 'בקשה לא תקינה');
    return [...new Set(l)];
  };
  const add = ids(b.add);
  await hit(ctx, 'mailing-micropay', 60, 3600e3, 'יותר מדי עדכונים, נא לנסות שוב בעוד שעה');
  const members = async l => {
    const out = [], base = FS_BASE.split('/v1/')[1] + '/members/';
    for (let i = 0; i < l.length; i += 30) out.push(...await ask({
      select: { fields: ['phone', 'marketingConsent', 'consentText', 'consentAt', 'mailSms'].map(f => ({ fieldPath: f })) }, from: [{ collectionId: 'members' }],
      where: { fieldFilter: { field: { fieldPath: '__name__' }, op: 'IN', value: { arrayValue: { values: l.slice(i, i + 30).map(x => ({ referenceValue: base + x })) } } } }
    }));
    return out;
  };
  const leaving = new Set((await ask({ select: { fields: [{ fieldPath: '__name__' }] }, from: [{ collectionId: 'deletionRequests' }] })).map(d => d.id));
  // The same rules as consent() in mailing-core.js: 'yes' and 'off'. Nobody is removed just because the page asked.
  const agreed = m => !leaving.has(m.id) && m.marketingConsent === true && m.mailSms !== false && /SMS/i.test(m.consentText || '');
  const plus = new Set((await members(add)).filter(agreed).map(m => normalizePhone(m.phone)).filter(p => p && !stop.has(p)));
  // Only adds. The owner's rule: no number ever comes off the master list; "do not send" is skipped when sending.
  const came = await micropayList(ctx, 'add', [...plus]);
  await ctx.fsBlockSms(came.blocked);   // whoever refused in Micropay is refused here too
  await ctx.fsMasterAdd([...plus]);
  return { added: came.done, already: came.ALREADY_REG, refused: add.length - came.done - came.ALREADY_REG };
}
// ---------------- SMS to the whole list (mailing.html, SMS tab) ----------------
// Full-access staff only (firestore.rules isAdmin(), asked with the caller's own sign-in). Always in two steps: a trial to one phone,
// and then exactly the text that was tried, once, to the list. It leaves about 5 minutes later, so it can still be cancelled,
// or at the day and hour that were chosen (at): then it waits here, not in Micropay, and smsPlanned() sends it.
// Club members who agreed and are not on the master list yet are added first, by themselves (smsJoin), and get the message too.
const SMS_KEEP = 500;   // messages that always stay for the sign-in codes
const SMS_AHEAD = 11 * 60e3, SMS_WAIT = 6, SMS_FINAL = { done: 'done', empty: 'empty', cancel: 'stopped', stop: 'stopped', error: 'stopped', abort: 'stopped', noMsgLeft: 'noMsgLeft', na: 'missing' };
const SMS_LOCK = 'smsCampaigns/lock';   // one sending to the list at a time, from any device
async function mailingSms(ctx, req, b) {
  const jwt = (/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(req.headers.get('Authorization') || '') || [])[1];
  if (!jwt) throw new HttpError(401, 'צריך להתחבר מחדש');
  const ask = async q => {
    const r = await fetch(`${FS_BASE}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: q }) });
    if (r.status === 401) throw new HttpError(401, 'צריך להתחבר מחדש');
    if (r.status === 403) throw new HttpError(403, 'שליחה לכל הרשימה פתוחה רק למי שיש גישה מלאה');
    if (!r.ok) throw new Error('sms query: ' + r.status);
    return (await r.json()).filter(x => x.document).map(x => ({ ...docData(x.document), id: x.document.name.split('/').pop() }));
  };
  // First, because it is also the permission check
  const campaigns = async () => {   // the last ones, and everything that still waits, however long ago it was written
    const from = [{ collectionId: 'smsCampaigns' }], last = await ask({ from, orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: 100 });
    const wait = await ask({ from, where: { fieldFilter: { field: { fieldPath: 'state' }, op: 'EQUAL', value: { stringValue: 'planned' } } } });
    return [...last, ...wait.filter(w => !last.some(l => l.id === w.id))];
  };
  const recent = await campaigns();
  if (!ctx.env.MICROPAY_TOKEN) throw new HttpError(503, 'החיבור למיקרופיי עוד לא הוגדר');
  const id = String(b.id || ''), path = 'smsCampaigns/' + id;
  if (['send', 'cancel'].includes(b.act) && !/^[0-9a-f]{32}$/.test(id)) throw new HttpError(400, 'בקשה לא תקינה');

  if (b.act === 'list') {
    await hit(ctx, 'mailing-sms-list', 300, 3600e3, 'יותר מדי בקשות, נא לנסות שוב בעוד שעה');
    const credit = await micropaySms(ctx, 'scheduleSms', { act: 'credit' }).then(d => Number(d.credit), () => null), items = [];
    const shown = recent.filter(c => c.state !== 'trial');
    for (const c of shown.filter((c, i) => i < 8 || c.state === 'planned')) {
      let state = c.state, missed = Number(c.missed) || 0;
      if (state === 'sending' && Date.now() - c.startedAt > 120e3) state = 'unknown';   // the answer from Micropay never came
      if (state === 'scheduled' && c.taskId && Date.now() > c.sendAt) {
        const d = await micropaySms(ctx, 'taskStatus', { tid: c.taskId }).catch(() => null), s = d && String(d.taskStatus);
        if (s === 'running') state = 'running';
        else if (s && Object.hasOwn(SMS_FINAL, s)) { state = SMS_FINAL[s]; missed = Array.isArray(d.notSent) ? d.notSent.length : 0; await ctx.fsUpdate('smsCampaigns/' + c.id, { state, missed }); }
      }
      items.push({ id: c.id, text: c.text, state, sendAt: c.sendAt || c.startedAt || c.createdAt, missed });
    }
    // How many people a message would go to now (asked once, when the screen opens)
    const people = b.people === true ? await smsPeople(ctx, ask) : null;
    return { credit: Number.isFinite(credit) ? credit : null, items, ...(people ? { people: people.master ? people.to.length + people.fresh.length : 0, skipped: people.skipped, fresh: people.fresh.length } : {}) };
  }

  // More people for the master list: into Micropay's list and into the copy here, so both stay the same. Running it again does no harm.
  if (b.act === 'add') {
    if (!Array.isArray(b.phones) || !b.phones.length || b.phones.length > 10000 || b.phones.some(p => typeof p !== 'string' || p.length > 30)) throw new HttpError(400, 'צריך בין מספר אחד ל־10,000 מספרים');
    const phones = [...new Set(b.phones.map(normalizePhone).filter(Boolean))];
    if (!phones.length) throw new HttpError(400, 'לא נמצאו מספרי נייד ישראליים');
    if (!ctx.env.MICROPAY_LIST_TOKEN) throw new HttpError(503, 'החיבור למיקרופיי עוד לא הוגדר');
    await hitDay(ctx, 'mailing-sms-add', 30, 'יותר מדי הוספות היום, אפשר להמשיך מחר');
    const had = new Set(await ctx.fsMaster()), came = await micropayList(ctx, 'add', phones);
    await ctx.fsBlockSms(came.blocked);   // whoever refused in Micropay is refused here too
    await ctx.fsMasterAdd(phones);
    return { added: phones.filter(p => !had.has(p)).length, already: phones.filter(p => had.has(p)).length, blocked: came.BLOCKED };
  }

  if (b.act === 'trial') {
    const text = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim() : '', phone = normalizePhone(b.phone);
    if (!text) throw new HttpError(400, 'צריך לכתוב הודעה');
    if (text.length > 1000) throw new HttpError(400, 'ההודעה ארוכה מדי, אפשר עד 1,000 תווים');
    if (!text.includes('הסר')) throw new HttpError(400, 'חסרה שורת הסרה, למשל: להסרה השיבו 10');
    if (!phone) throw new HttpError(400, 'צריך מספר נייד ישראלי לניסיון');
    await hitDay(ctx, 'mailing-sms-trial', 20, 'נשלחו היום יותר מדי ניסיונות, אפשר להמשיך מחר');
    await micropaySms(ctx, 'scheduleSms', { from: ctx.env.MICROPAY_FROM || '', msg: text.replace(/\n/g, '\r'), list: phone });
    const fresh = crypto.randomUUID().replace(/-/g, '');
    await ctx.fsSet('smsCampaigns/' + fresh, { text, state: 'trial', createdAt: Date.now() });
    return { id: fresh };
  }

  if (b.act === 'send') {
    let sendAt = Math.floor((Date.now() + SMS_WAIT * 60e3) / 60e3) * 60e3;
    if (b.at !== undefined) {
      sendAt = israelMs(b.at);
      if (!sendAt) throw new HttpError(400, 'צריך לבחור יום ושעה');
      if (sendAt < Date.now() + 5 * 60e3) throw new HttpError(400, 'השעה שנבחרה כבר עברה או קרובה מדי. צריך לפחות 5 דקות מעכשיו.');
      if (sendAt > Date.now() + 60 * 864e5) throw new HttpError(400, 'אפשר לתזמן עד חודשיים קדימה');
    }
    await hitDay(ctx, 'mailing-sms-send', 10, 'נשלחו היום יותר מדי הודעות לכל הרשימה, אפשר להמשיך מחר');
    if (!(await ctx.fsTake(SMS_LOCK, d => (d.until > Date.now() ? null : { until: Date.now() + 5 * 60e3 }), true))) throw new HttpError(409, 'הודעה אחרת לכל הרשימה נשלחת ברגע זה. נא לנסות שוב בעוד כמה דקות.');
    try {
      if ((await campaigns()).some(c => c.id !== id && ['planned', 'sending', 'scheduled', 'unknown'].includes(c.state) && Math.abs(c.sendAt - sendAt) < 15 * 60e3)) throw new HttpError(409, 'כבר יש הודעה לכל הרשימה בערך באותה שעה. צריך הפרש של רבע שעה לפחות.');
      const tried = d => d.state === 'trial' && Date.now() - d.createdAt < 864e5, none = () => new HttpError(409, 'צריך לשלוח קודם הודעת ניסיון. ניסיון תקף ליממה, ולשליחה אחת.');
      if (sendAt - Date.now() > SMS_AHEAD) {
        if (!tried((await ctx.fsGet(path)) || {})) throw none();
        const { added } = await smsJoin(ctx, await smsPeople(ctx, ask));   // whoever joins the club until then is added when it goes out
        if (!(await ctx.fsTake(path, d => (tried(d) ? { ...d, state: 'planned', sendAt, startedAt: Date.now() } : null)))) throw none();
        return { sendAt, cancel: true, added };
      }
      const r = await smsDispatch(ctx, ask, id, tried, sendAt);
      if (!r) throw none();
      return r;
    } finally { await ctx.fsUpdate(SMS_LOCK, { until: 0 }).catch(() => {}); }
  }

  if (b.act === 'cancel') {
    if (await ctx.fsTake(path, d => (d.state === 'planned' ? { ...d, state: 'cancelled' } : null))) return { ok: true };
    const c = await ctx.fsGet(path);
    if (!c || c.state !== 'scheduled' || !c.taskId) throw new HttpError(409, 'אין מה לבטל');
    try { await micropaySms(ctx, 'taskStatus', { act: 'del', tid: c.taskId }); }
    catch (e) { throw e.refused ? new HttpError(409, 'אי אפשר לבטל, השליחה כבר התחילה') : e; }
    await ctx.fsUpdate(path, { state: 'cancelled' });
    return { ok: true };
  }
  throw new HttpError(400, 'בקשה לא תקינה');
}
// Takes the campaign (so nothing can send it twice) and hands it to Micropay for everyone but the refusals → null when it is not ready
async function smsDispatch(ctx, ask, id, ready, sendAt) {
  const path = 'smsCampaigns/' + id, people = await smsPeople(ctx, ask);
  if (!people.to.length) throw new HttpError(503, NO_MASTER);
  if (people.to.length + people.fresh.length > 10000) throw new HttpError(409, 'ברשימה יותר מ־10,000 מספרים, וצריך להתאים את השליחה לפני ששולחים');   // Micropay's limit for one sending
  let was = '';
  const doc = await ctx.fsTake(path, d => (ready(d) ? (was = d.state, { ...d, state: 'sending', sendAt, startedAt: Date.now() }) : null));
  if (!doc) return null;
  const back = () => ctx.fsUpdate(path, { state: was }).catch(() => {});
  let to, added;
  try { ({ to, added } = await smsJoin(ctx, people)); } catch (e) { await back(); throw e; }   // not updated: not sent
  // The sign-in codes use the same balance, so a message that would finish it does not go out
  const credit = await micropaySms(ctx, 'scheduleSms', { act: 'credit' }).then(d => Number(d.credit), () => NaN), need = to.length * smsParts(doc.text);
  if (Number.isNaN(credit)) { await back(); throw new HttpError(503, 'לא הצלחנו לבדוק את היתרה במיקרופיי, ולכן ההודעה לא נשלחה. נא לנסות שוב בעוד רגע.'); }
  if (credit < need + SMS_KEEP) { await back(); throw new HttpError(409, 'היתרה במיקרופיי לא מספיקה: צריך ' + (need + SMS_KEEP).toLocaleString('en-US') + ' הודעות (כולל ' + SMS_KEEP + ' ששמורות לקודי הכניסה) ויש ' + credit.toLocaleString('en-US')); }
  let d;
  try { d = await micropaySms(ctx, 'scheduleSms', { from: ctx.env.MICROPAY_FROM || '', msg: doc.text.replace(/\n/g, '\r'), list: to.join(','), desc: 'club ' + id.slice(0, 8), ...israelTime(sendAt) }); }
  catch (e) {
    if (e.refused) { await back(); throw e; }   // Micropay said no: nothing went out
    await ctx.fsUpdate(path, { state: 'unknown' }).catch(() => {});
    throw new HttpError(504, 'מיקרופיי לא ענה, ולא ידוע אם ההודעה נקלטה. לא לשלוח שוב לפני שבודקים במיקרופיי.');
  }
  // Without the campaign number it cannot be cancelled from here, so the page has to say so
  for (let i = 0; i < 3; i++) {
    try { await ctx.fsUpdate(path, { state: 'scheduled', taskId: String(d.taskId || ''), sendAt }); return { sendAt, cancel: !!d.taskId, added }; }
    catch (e) { console.error('sms campaign not recorded', d.taskId, e && e.message); }
  }
  return { sendAt, cancel: false, added };
}
const NO_MASTER = 'רשימת המאסטר עוד לא נטענה, ולכן לא נשלחה שום הודעה';
// The new ones go into the master list, in Micropay and here, before a message goes out → everyone it goes to. Never on an empty list.
async function smsJoin(ctx, { to, fresh, master }) {
  if (!master) throw new HttpError(503, NO_MASTER);
  if (!fresh.length) return { to, added: 0 };
  if (!ctx.env.MICROPAY_LIST_TOKEN) throw new HttpError(503, 'החיבור למיקרופיי עוד לא הוגדר');
  const came = await micropayList(ctx, 'add', fresh), no = new Set(came.blocked);
  await ctx.fsBlockSms(came.blocked);   // whoever refused in Micropay is refused here too
  await ctx.fsMasterAdd(fresh);
  const more = fresh.filter(p => !no.has(p));
  return { to: [...to, ...more], added: more.length };
}
// Who must not get it: the "do not send" list, whoever turned SMS off or took the consent back, and whoever asked to leave.
// fresh: club members who agreed to SMS (the same rule as mailingMicropay) and are not on the master list yet
async function smsPeople(ctx, ask) {
  const cards = (f, is) => ask({ select: { fields: ['phone', 'consentAt', 'consentText', 'mailSms'].map(x => ({ fieldPath: x })) }, from: [{ collectionId: 'members' }], where: { fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: { booleanValue: is } } } });
  const names = c => ask({ select: { fields: [{ fieldPath: '__name__' }] }, from: [{ collectionId: c }] });
  const [stop, noSms, noMail, leave, yes] = await Promise.all([names('smsBlocked'), cards('mailSms', false), cards('marketingConsent', false), names('deletionRequests'), cards('marketingConsent', true)]);
  const left = await ctx.fsGetMany(leave.map(x => 'members/' + x.id), ['phone']);
  const no = new Set([...stop.map(x => x.id), ...noSms.map(m => m.phone), ...noMail.filter(m => m.consentAt).map(m => m.phone), ...left.map(m => m.phone)].map(smsPhone).filter(Boolean));
  const master = await ctx.fsMaster(), to = master.filter(p => !no.has(p));
  const had = new Set(master), fresh = [...new Set(yes.filter(m => m.mailSms !== false && /SMS/i.test(m.consentText || '')).map(m => smsPhone(m.phone)))].filter(p => p && !had.has(p) && !no.has(p));
  return { to, fresh, skipped: master.length - to.length, master: master.length };
}
// Every 5 minutes: hands the messages that were set for later to Micropay, about 10 minutes ahead. The refusals are read then, not on
// the day it was planned. A failed try is repeated on the next round; more than half an hour late it is given up, and the page says so.
async function smsPlanned(ctx) {
  const ask = async q => {
    const r = await fetch(`${FS_BASE}:runQuery`, { method: 'POST', headers: { Authorization: 'Bearer ' + await ctx.botToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: q }) });
    if (!r.ok) throw new Error('sms planned query: ' + r.status);
    return (await r.json()).filter(x => x.document).map(x => ({ ...docData(x.document), id: x.document.name.split('/').pop() }));
  };
  const planned = d => d.state === 'planned';
  for (const c of await ask({ from: [{ collectionId: 'smsCampaigns' }], where: { fieldFilter: { field: { fieldPath: 'state' }, op: 'EQUAL', value: { stringValue: 'planned' } } } })) {
    const now = Date.now();
    if (c.sendAt - now > SMS_AHEAD) continue;
    try {
      if (now - c.sendAt > 30 * 60e3) await ctx.fsTake('smsCampaigns/' + c.id, d => (planned(d) ? { ...d, state: 'missed' } : null));
      else await smsDispatch(ctx, ask, c.id, planned, Math.max(c.sendAt, Math.ceil(now / 60e3 + 2) * 60e3));
    } catch (e) { console.error('sms planned', c.id, e && e.message); }
  }
}
// How Micropay counts one text (the same as parts() in mailing-sms.js)
function smsParts(text) {
  const wide = /[^\x00-\x7f]/.test(text), n = text.length;
  return n <= (wide ? 70 : 140) ? 1 : Math.ceil(n / (wide ? 67 : 134));
}
// 'YYYY-MM-DDTHH:MM' on an Israeli clock → ms, or 0 (also for an hour that does not exist when the clock moves)
function israelMs(s) {
  if (typeof s !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(s)) return 0;
  for (const h of [2, 3]) {
    const ms = Date.parse(s + ':00Z') - h * 3600e3; if (isNaN(ms)) return 0;
    const t = israelTime(ms);
    if (`${t.dy}-${t.dm}-${t.dd}T${t.dh}:${t.di}` === s) return ms;
  }
  return 0;
}
// Micropay wants the hour in Israel
function israelTime(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(ms).map(x => [x.type, x.value]));
  return { dh: p.hour, di: p.minute, dy: p.year, dm: p.month, dd: p.day };
}
// One call to Micropay → its data. e.refused = it answered no; otherwise nobody knows what happened.
async function micropaySms(ctx, page, params) {
  let j;
  try {
    const r = await fetch('https://www.micropay.co.il/extApi/' + page + '.php', { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: ctx.env.MICROPAY_TOKEN, ...params }) });
    j = await r.json();
  } catch (e) { console.error('micropay sms', page, e && e.name); throw new HttpError(504, 'מיקרופיי לא ענה. אפשר לנסות שוב בעוד רגע.'); }
  if (j && j.status === 1 && j.message === 'OK') return j.data || {};
  console.error('micropay sms', page, j && j.message, j && j.data && j.data.description);
  throw Object.assign(new HttpError(502, 'מיקרופיי לא קיבל את הבקשה'), { refused: !!j && j.status === 0 });
}
// → how many were done, and how many Micropay left out and why. Running it again does no harm.
async function micropayList(ctx, act, phones) {
  if (act !== 'add') throw new Error('the master list is add only');
  const out = { done: 0, ALREADY_REG: 0, NOT_REG: 0, BLOCKED: 0, blocked: [] };
  if (!phones.length) return out;
  let j;
  try {
    const r = await fetch('https://www.micropay.co.il/extApi/poolMembers.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: ctx.env.MICROPAY_LIST_TOKEN, pid: MICROPAY_LIST, act, list: phones.join(',') }) });
    j = await r.json();
  } catch (e) { console.error('micropay list', act, e && e.name); throw new HttpError(504, 'מיקרופיי לא ענה. אפשר לנסות שוב בעוד רגע.'); }
  const d = (j && j.data) || {}, n = k => Array.isArray(d[k]) ? d[k].length : 0;
  if (!j || j.status !== 1 || j.message !== 'OK' || n('ACTION_ERROR')) { console.error('micropay list', act, j && j.message, d.description, n('ACTION_ERROR')); throw new HttpError(502, 'מיקרופיי לא השלים את העדכון. אפשר לנסות שוב.'); }
  for (const k of ['ALREADY_REG', 'NOT_REG', 'BLOCKED']) out[k] = n(k);
  if (out.BLOCKED) out.blocked = [...new Set(d.BLOCKED.map(smsPhone).filter(Boolean))];
  out.done = phones.length - out.ALREADY_REG - out.NOT_REG - out.BLOCKED;
  return out;
}

// The iPhone app: Apple's own service (APNs), and the text goes with the push. Secret APNS_KEY = the .p8 key file.
const APNS_KEY_ID = 'S58XYGJFC2', APNS_TEAM = 'VA2RQCYV47', APNS_APP = 'il.co.gadibitton.club';
let apnsLast = {};   // Apple wants the same token reused for at least 20 minutes
async function apnsToken(ctx) {
  if (!ctx.env.APNS_KEY) return '';
  const iat = Math.floor(Date.now() / 2400e3) * 2400;
  if (apnsLast.iat !== iat) {
    try {
      const der = Uint8Array.from(atob(ctx.env.APNS_KEY.replace(/-----[^-]+-----/g, '').replace(/[^A-Za-z0-9+/=]/g, '')), c => c.charCodeAt(0));
      const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
      const text = b64urlText(JSON.stringify({ alg: 'ES256', kid: APNS_KEY_ID })) + '.' + b64urlText(JSON.stringify({ iss: APNS_TEAM, iat }));
      apnsLast = { iat, token: text + '.' + b64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(text))) };
    } catch (e) { console.error('APNS_KEY is not a valid key'); return ''; }   // the other phones still get theirs
  }
  return apnsLast.token;
}
// Returns 410 for an address that is no longer in use (the caller deletes it)
async function iphonePush(token, endpoint, msg) {
  if (!/^https:\/\/api\.push\.apple\.com\/3\/device\/[0-9a-f]{64,200}$/.test(endpoint)) return 410;
  if (!token) return 500;
  const r = await fetch(endpoint, {
    method: 'POST', redirect: 'manual',
    headers: { authorization: 'bearer ' + token, 'apns-topic': APNS_APP, 'apns-push-type': 'alert', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400) },
    body: JSON.stringify({ aps: { alert: { title: msg.title, body: msg.body || '' }, sound: 'default' }, url: msg.url || '' })
  });
  if (r.status === 200) return 200;
  const reason = ((await r.json().catch(() => ({}))) || {}).reason;
  if (reason === 'BadDeviceToken' || reason === 'Unregistered') return 410;
  console.error('apns', r.status, reason);
  return 500;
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
  // Anyone can store an address: send only to real push services, never to a server someone typed in
  if (u.protocol !== 'https:' || !/(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|google\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(u.hostname)) return 410;
  const { priv, pubB64 } = await vapidKey(ctx);
  if (!jwtCache[u.origin]) {
    const head = b64urlText(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const claims = b64urlText(JSON.stringify({ aud: u.origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUBJECT }));
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(head + '.' + claims));
    jwtCache[u.origin] = head + '.' + claims + '.' + b64url(sig);
  }
  const r = await fetch(endpoint, {
    method: 'POST', redirect: 'manual',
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
  // The member and their phone number in one step: two requests at the same moment cannot both register it → false if it is taken
  async fsNewMember(doc, key) {
    doc = { ...doc, doorKey: await doorKeyOf(doc.id) };   // finds the member by the code they show at the door (desk)
    const base = FS_BASE.split('/v1/')[1] + '/', fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toFs(v)]));
    const r = await fetch(FS_BASE.replace(/\/documents$/, '/documents:commit'), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [
        { update: { name: base + 'phones/' + key, fields: fields({ createdAt: doc.createdAt }) }, currentDocument: { exists: false } },
        { update: { name: base + 'members/' + doc.id, fields: fields(doc) }, currentDocument: { exists: false } }
      ] })
    });
    if (r.ok) return true;
    // Taken: "already exists", or refused by the rules (the bot may not change a number that is there)
    if (await this.fsGet('phones/' + key)) return false;
    throw new Error('fsNewMember: ' + r.status + ' ' + await r.text());
  }
  // Read-change-write that fails if anyone else wrote the doc in between. change() → new data, or null to refuse.
  // create: a missing doc counts as {} and is created.
  async fsTake(path, change, create = false) {
    const headers = { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' };
    const r = await fetch(`${FS_BASE}/${path}`, { headers });
    if (r.status === 404 && !create) return null;
    if (!r.ok && r.status !== 404) throw new Error(`fsTake ${path}: ${r.status}`);
    const doc = r.ok ? await r.json() : {}, data = change(docData(doc));
    if (!data) return null;
    const w = await fetch(`${FS_BASE}/${path}?currentDocument.${doc.updateTime ? 'updateTime=' + encodeURIComponent(doc.updateTime) : 'exists=false'}`, {
      method: 'PATCH', headers, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toFs(v)])) })
    });
    if (w.status === 400 || w.status === 409) throw new HttpError(429, 'נא לנסות שוב בעוד רגע');
    if (!w.ok) throw new Error(`fsTake ${path}: ${w.status}`);
    return data;
  }
  // A doc with its update time → {data, time}, or null
  async fsRaw(path) {
    const r = await fetch(`${FS_BASE}/${path}`, { headers: { Authorization: 'Bearer ' + await this.botToken() } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`fsRaw ${path}: ${r.status}`);
    const d = await r.json();
    return { data: docData(d), time: d.updateTime };
  }
  // Usage statistics: the visitor, the day's numbers and (after signing in) the old device doc, all or nothing.
  // Two requests at the same moment: the second one is refused and not counted.
  async fsSeen(path, data, prev, dayPath, add, drop) {
    const name = p => FS_BASE.split('/v1/')[1] + '/' + p;
    const writes = [{ update: { name: name(path), fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toFs(v)])) }, currentDocument: prev ? { updateTime: prev.time } : { exists: false } }];
    if (Object.keys(add).length) writes.push({ update: { name: name(dayPath), fields: {} }, updateMask: { fieldPaths: [] },
      updateTransforms: Object.entries(add).map(([fieldPath, v]) => ({ fieldPath, increment: toFs(v) })) });
    if (drop) writes.push({ delete: name(drop), currentDocument: { exists: true } });
    const r = await fetch(FS_BASE.replace(/\/documents$/, '/documents:commit'), { method: 'POST',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) });
    if (!r.ok && ![400, 404, 409].includes(r.status)) throw new Error('fsSeen: ' + r.status + ' ' + await r.text());
  }
  // Takes visitors out of the statistics (staff), together with their share of today's numbers
  async fsUnseen(list, day) {
    const name = p => FS_BASE.split('/v1/')[1] + '/' + p, add = {}, writes = [];
    for (const [path, d, kind] of list) {
      if (!d) continue;
      writes.push({ delete: name(path), currentDocument: { updateTime: d.time } });
      if (d.data.day !== day) continue;
      add[kind] = -1;
      if (d.data.days === 1) add.opens = (add.opens || 0) - d.data.n;   // all their openings were today
    }
    if (!writes.length) return;
    if (Object.keys(add).length) writes.push({ update: { name: name('usageDays/' + day), fields: {} }, updateMask: { fieldPaths: [] },
      updateTransforms: Object.entries(add).map(([fieldPath, v]) => ({ fieldPath, increment: toFs(v) })) });
    const r = await fetch(FS_BASE.replace(/\/documents$/, '/documents:commit'), { method: 'POST',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) });
    if (!r.ok && ![400, 404, 409].includes(r.status)) throw new Error('fsUnseen: ' + r.status + ' ' + await r.text());
  }
  // The master SMS list, ten docs by the last digit. There is no way to take a number off it, here or in the rules.
  async fsMaster() {
    return [...new Set((await this.fsGetMany([...'0123456789'].map(i => 'smsMaster/d' + i))).flatMap(d => d.phones || []).map(normalizePhone).filter(Boolean))];
  }
  // Many docs in one request → those that exist, each with its id
  async fsGetMany(paths, fields) {
    const out = [];
    for (let i = 0; i < paths.length; i += 400) {
      const r = await fetch(`${FS_BASE}:batchGet`, { method: 'POST', headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ documents: paths.slice(i, i + 400).map(p => FS_BASE.split('/v1/')[1] + '/' + p), ...(fields ? { mask: { fieldPaths: fields } } : {}) }) });
      if (!r.ok) throw new Error('fsGetMany: ' + r.status);
      for (const x of await r.json()) if (x.found) out.push({ ...docData(x.found), id: x.found.name.split('/').pop() });
    }
    return out;
  }
  async fsMasterAdd(phones) {
    const by = {}; for (const p of phones) (by[p.slice(-1)] = by[p.slice(-1)] || []).push(p);
    const writes = Object.entries(by).map(([i, l]) => ({ update: { name: FS_BASE.split('/v1/')[1] + '/smsMaster/d' + i, fields: {} }, updateMask: { fieldPaths: [] },
      updateTransforms: [{ fieldPath: 'phones', appendMissingElements: { values: l.map(toFs) } }] }));
    if (writes.length) await this.fsCommit(writes, 'fsMasterAdd');
  }
  // "Do not send SMS": only the number and the time. One that is already there stays as it is.
  async fsBlockSms(phones) {
    const ids = phones.map(p => '972' + p.slice(1)), had = new Set((await this.fsGetMany(ids.map(x => 'smsBlocked/' + x))).map(d => d.id)), fresh = ids.filter(x => !had.has(x));
    for (let i = 0; i < fresh.length; i += 400) await this.fsCommit(fresh.slice(i, i + 400).map(x => ({ update: { name: FS_BASE.split('/v1/')[1] + '/smsBlocked/' + x, fields: { why: toFs('manual') } }, currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] })), 'fsBlockSms');
  }
  async fsCommit(writes, what) {
    const r = await fetch(FS_BASE.replace(/\/documents$/, '/documents:commit'), { method: 'POST',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) });
    if (!r.ok) throw new Error(what + ': ' + r.status);
  }
  // Adds 1 to the doc's count in one step → the new count
  async fsCount(path) {
    const r = await fetch(FS_BASE.replace(/\/documents$/, '/documents:commit'), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + await this.botToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [{ update: { name: FS_BASE.split('/v1/')[1] + '/' + path, fields: {} }, updateMask: { fieldPaths: [] },
        updateTransforms: [{ fieldPath: 'count', increment: { integerValue: '1' } }] }] })
    });
    if (!r.ok) throw new Error(`fsCount ${path}: ${r.status} ${await r.text()}`);
    return Number((await r.json()).writeResults[0].transformResults[0].integerValue);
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
    return r.ok;
  }
  // Stage 1 is open unless the admin closed it in contest-admin.html (contestConfig/main.stage1Open).
  async stage1Open() {
    const cfg = await this.fsGet('contestConfig/main', { asBot: false });
    return !cfg || cfg.stage1Open !== false;
  }
}
