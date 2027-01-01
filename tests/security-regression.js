// Security regression checks — run before every release:  node tests/security-regression.js
// No dependencies. Static checks on firestore.rules + a unit test of the admin app's id filter.
// (Full rule tests against the Firestore emulator need Java; see CLAUDE.md "Security".)
//
// Each check guards a vulnerability that was found and fixed — do not delete a check to make
// the script pass; fix the code instead.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');   // Windows checkouts may be CRLF
const rules = read('firestore.rules');
const rulesCode = rules.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
const appJs = read('app.js');

let failed = 0;
function check(name, ok) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name);
  if (!ok) failed++;
}

// --- 2026-11-23: allowlists by email could be claimed by signing up an unused address ---
check('rules: no access decision uses request.auth.token.email', !/token\.email/.test(rulesCode));
check('rules: hasUid() checks request.auth.uid', /request\.auth\.uid in uids/.test(rulesCode));
check('rules: isAdmin/siteEditor/contestBot/contentStaff all use hasUid()',
  ['isAdmin', 'siteEditor', 'contestBot', 'contentStaff'].every(fn => {
    const i = rulesCode.indexOf('function ' + fn + '()');
    return i >= 0 && rulesCode.slice(i, rulesCode.indexOf('\n    }', i)).includes('hasUid(');
  }));

// --- 2026-12-04: staff sign in by SMS code only; their old passwords gave full access whatever their role ---
check('rules: the old staff password logins stay removed', !/3RdIeBqefGeV|HO0dyP1wtaP2|EMVUf7TXgMga|gTOX6beyRGQr|llzwbBrU7zO8/.test(rulesCode + appJs + read('admin-auth.js') + read('office.html')));

// --- 2026-11-23: temporary store-reviewer admin (kept only for the Google Play production review) ---
// Allowed until REVIEWER_DEADLINE with a warning; after that its presence fails the run.
const REVIEWER_DEADLINE = new Date('2026-12-10');
if (/google-review/.test(rules) && new Date() < REVIEWER_DEADLINE) {
  console.log('WARN rules: temporary google-review admin still present — remove after Play approval (fails from 2026-12-10)');
} else {
  check('rules: no google-review reviewer account', !/google-review/.test(rules));
}

// --- 2026-11-23: stored XSS via member doc id embedded in admin onclick handlers ---
check('rules: members create requires safeId(memberId)', /allow create: if safeId\(memberId\)/.test(rulesCode));
check('rules: deletionRequests require safeId(reqId)', /safeId\(reqId\)/.test(rulesCode));
check('rules: phones key is digits only', /phoneKey\.matches\('\^\[0-9\]\{1,20\}\$'\)/.test(rulesCode));
const rulesRe = (/function safeId[\s\S]*?matches\('([^']+)'\)/.exec(rulesCode) || [])[1];
const appRe = (/const SAFE_ID_RE = \/(.+)\/;/.exec(appJs) || [])[1];
check('rules safeId() and app.js SAFE_ID_RE are identical', !!rulesRe && rulesRe === appRe);

// --- 2026-11-24: contest-admin self sign-up let anyone claim a listed phone first ---
check("contest-admin.html has no self sign-up", !/createUserWithEmailAndPassword/.test(read("contest-admin.html")));

// --- 2026-12-03 security review ---
const worker = read('contest-api/src/index.js');
check('rules: strangers cannot read or delete the phones index', !/match \/phones[\s\S]*?signedIn\(\)[\s\S]*?\n    \}/.test(rulesCode.slice(rulesCode.indexOf('match /phones'), rulesCode.indexOf('function paymentCreateOk'))));
check('worker: a member keeps exactly the phone that was verified', !/cleanText\(m\.phone, 30\) \|\| phone/.test(worker));
check('worker: every code check goes through useCode()', (worker.match(/safeEqual\(otp\.codeHash/g) || []).length === 1);
check('worker: push goes only to real push services', /push\\\.apple\\\.com/.test(worker));
check('worker: iPhone pushes go only to a device address at Apple', worker.includes(String.raw`if (!/^https:\/\/api\.push\.apple\.com\/3\/device\/[0-9a-f]{64,200}$/.test(endpoint)) return 410;`));
// --- 2026-12-08: push pictures are inline JPEGs only (an outside image address would see every member who opens it) ---
{ const pushBlock = (i => rulesCode.slice(i, rulesCode.indexOf('\n    }', i)))(rulesCode.indexOf('match /pushMessages/'));
check('rules: a push picture can only be an inline JPEG', pushBlock.includes("image.matches('^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$')")
  && pushBlock.includes('image.size() <= 200000')); }
check('no private key in the repo', !/BEGIN (EC |RSA )?PRIVATE KEY/.test(worker + read('push-client.js')));
check('no staff phone numbers in public code', ['firestore.rules', 'admin-auth.js', 'site-admin.html', 'office.html'].every(f => !/\b05\d{8}\b/.test(read(f))));
check('every page that loads outside scripts has a CSP', fs.readdirSync(root).filter(f => /\.html$/.test(f) && /<script[^>]+https:/.test(read(f))).every(f => /Content-Security-Policy/.test(read(f))));
check('service worker never stores database answers', /never data from the database/.test(read('sw.js')));

// --- 2026-12-03 second review ---
const fnBody = name => { const i = worker.indexOf('async function ' + name + '('); return i < 0 ? '' : worker.slice(i, worker.indexOf('\n}\n', i)); };
// Who is a member / instructor must not be checkable without a limit: the count comes before any database look-up
check('worker: number look-ups are limited before they are answered', ['sendOtp', 'voteSendOtp', 'clubSendOtp', 'clubLoginOtp', 'staffSendOtp'].every(fn => {
  const b = fnBody(fn), limit = b.search(/hitAsk\(|hitIp\(/), look = b.search(/fsGet\(|isTester\(|memberByPhone\(/);
  return limit > 0 && look > limit;
}));
// Registering again updates the card: only after the SMS code, and never the birth date already on it
check('rules: the bot cannot change an existing birth date', rulesCode.includes("hasAny(['birthDate']) || resource.data.get('birthDate', '') in ['', null])"));
check('worker: details change only after the SMS code', (() => { const b = fnBody('clubLogin'); return b.indexOf('useCode(') > 0 && b.indexOf('updateDetails(') > b.indexOf('useCode('); })());
check('worker: a phone number can never be registered twice at once', /fsNewMember\(/.test(fnBody('clubRegister')) && /fsNewMember\(/.test(fnBody('clubRegisterAbroad')) && !/fsSet\('members\//.test(worker));
check('worker: members abroad register and vote only after an email code', /useCode\(/.test(fnBody('clubRegisterAbroad')) && /needEmail/.test(fnBody('voteMember')));
check('worker: every SMS code has 6 digits', !/String\(1000 \+|\? 100000 : 1000|code\.length !== 4|\[4, 6\]/.test(worker));
check('public documents never say which staff member saved them', !/updatedBy|sentBy/.test(rulesCode) && ['office.html', 'site-admin.html', 'admin-push.js'].every(f => !/(updatedBy|sentBy):/.test(read(f))));
// Text inside onclick="fn('...')": the browser decodes HTML entities first, so &#39; must not become a quote
for (const f of ['app.js', 'guest.html']) {
  const src = (/function escJsAttr\(str\) \{[\s\S]*?;\n\s*\}/.exec(read(f)) || [''])[0];
  const decode = s => s.replace(/&(#39|quot|lt|gt|amp);/g, (m, e) => ({ '#39': "'", quot: '"', lt: '<', gt: '>', amp: '&' }[e]));
  const box = { hit: false, got: null };
  vm.createContext(box);
  const same = ["x&#39;);hit=true;//", "x');hit=true;//", '"><b>', 'a\\', 'a&amp;#39;b'].every(t => {
    box.t = t;
    const attr = vm.runInContext(src + '\nescJsAttr(t)', box);
    vm.runInContext("function fn(v) { got = v; }\nfn('" + decode(attr) + "')", box);
    return box.got === t && !attr.includes('"');
  });
  check(f + ': escJsAttr cannot be broken out of', same && box.hit === false);
}

// --- 2026-12-04: the entry QR held the member's card link, so a photo of it opened the card (phone, email, birth date) ---
const userHtml = read('user.html');
const doorFormula = s => { const i = s.indexOf("subtle.digest('SHA-256'"); return i < 0 ? '' : s.slice(i, s.indexOf("join('')", i)).replace(/\s+/g, ' '); };
check('user.html: the entry QR never holds the card number', userHtml.includes("text: new URL('./?d=' + door") && !/text:[^\n]*\?id=/.test(userHtml));
check('the entry code is made the same way in user.html and app.js', !!doorFormula(userHtml) && doorFormula(userHtml) === doorFormula(appJs));
// --- 2026-12-04: any staff member could erase all sales and entries ---
const ruleBlock = name => { const i = rulesCode.indexOf('match /' + name + '/{'); return rulesCode.slice(i, rulesCode.indexOf('\n    }', i)); };
check('rules: only the owners erase sales and entries', ['payments/{paymentId}', 'checkins/{checkinId}'].every(c => {
  const i = rulesCode.indexOf('\n    match /' + c), r = rulesCode.slice(i, rulesCode.indexOf('\n    }', i));
  return i > 0 && r.includes('allow delete: if staffOwner();') && !r.includes('read, delete');
}));
check('rules: the staff action log is never rewritten, and a line is deleted only once its card is gone', ruleBlock('memberLog').includes('allow update: if false;') && (ruleBlock('memberLog').match(/allow [a-z, ]*delete/g) || []).length === 1 && /allow delete: if \(clubStaff\(\) \|\| contestBot\(\)\)\s*&& !exists\(\/databases\/\$\(database\)\/documents\/members\/\$\(resource\.data\.memberId\)\);/.test(ruleBlock('memberLog')));
check('rules: a cancelled sale or entry cannot be cancelled twice', rulesCode.split("!('canceledAt' in oldData)").length === 3);

// unit test of _safeDocs from app.js
const start = appJs.indexOf('const SAFE_ID_RE');
const end = appJs.indexOf('\n}\n', appJs.indexOf('function _safeDocs')) + 3;
const ctx = { console: { warn() {} } };
vm.createContext(ctx);
vm.runInContext(appJs.slice(start, end) + '\nthis._safeDocs = _safeDocs;', ctx);
const snap = docs => ({ docs: docs.map(([id, data]) => ({ id, data: () => data })) });
const evil = ["x');alert(1);//", 'a b', 'a"b', 'a<b>', "a'", 'a)', ''];
const good = ['mbt3k9x0a1b2c3d4e5f6g7', 'demoreviewer1', 'abc_DEF-1.2'];
check('_safeDocs drops every malicious doc key',
  ctx._safeDocs(snap(evil.map(id => [id, { id }]))).length === 0);
check('_safeDocs drops a safe key whose id/memberId/refId field is malicious',
  ctx._safeDocs(snap([['ok1', { id: "x');alert(1)//" }], ['ok2', { memberId: "'-alert(1)-'" }], ['ok3', { refId: 'a b' }]])).length === 0);
check('_safeDocs keeps legitimate ids', ctx._safeDocs(snap(good.map(id => [id, { id, memberId: '' }]))).length === good.length);

// dances: only content staff write, with a fixed field list; the 'hidden' switch is true/false only
{
  const at = rulesCode.indexOf('match /dances/{danceId}');
  const dn = rulesCode.slice(at, rulesCode.indexOf('allow delete: if contentStaff();', at));
  check('rules: dances writes need contentStaff() and a fixed field list', dn.includes('allow create, update: if contentStaff()') && dn.includes('keys().hasOnly('));
  check('rules: dance teach video is a short text like the other video ids', dn.includes("danceText(request.resource.data, 'teachYoutube', 20)"));
  check('rules: dance hidden switch must be a bool', dn.includes("(!('hidden' in request.resource.data) || request.resource.data.hidden is bool)"));
}

// in-app outside sites: only the listed hosts may be framed, and a framed site can never take over the app page
{
  const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), hj = fs.readFileSync(path.join(root, 'home.js'), 'utf8');
  const fs_ = (/frame-src ([^;"]*)/.exec(idx) || [])[1] || '';
  check('index.html CSP frame-src is a short fixed list (no wildcard, no http)', fs_ && !/[*]|http:|data:|blob:/.test(fs_) && fs_.trim().split(/\s+/).length <= 4);
  const sb = (/setAttribute\('sandbox', '([^']*)'\)/.exec(hj) || [])[1] || '';
  check('in-app site frame is sandboxed without top navigation', sb.includes('allow-scripts') && !/top-navigation|allow-modals/.test(sb));
  check('in-app site opens only https hosts on the fixed list', hj.includes("u.protocol !== 'https:' || IN_APP_SITES.indexOf(u.hostname) < 0"));
}

// landing pages (moved from the dance site): own CSP, scripts only from this site, Firestore read only
for (const f of ['harkadot.html', 'beginners.html']) {
  const p = read(f), csp = (/http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(p) || [])[1] || '';
  check(f + ' has a CSP with scripts from this site only', /script-src 'self';/.test(csp) && /object-src 'none'/.test(csp) && csp.includes('connect-src https://firestore.googleapis.com;'));
  check(f + ' has no inline script', !/<script>/.test(p) && !/ on[a-z]+=/.test(p));
}
check('site-admin.html loads no script from another site', !/<script src="https?:\/\/(?!www\.gstatic\.com\/)/.test(read('site-admin.html')));

// back office "new dances from YouTube": the Worker reads only the club channel's public feed (no address from the caller)
check('worker: yt-latest fetches only the fixed channel feed', worker.includes("fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + YT_CHANNEL)") && /const YT_CHANNEL = 'UC[A-Za-z0-9_-]{22}';/.test(worker) && (worker.match(/youtube\.com\/feeds/g) || []).length === 1);
{ const yi = rulesCode.slice(rulesCode.indexOf('match /ytIgnored/'), rulesCode.indexOf('match /appConfig/'));
  check('rules: ignored YouTube list is staff only (no public read)', yi.includes('allow read, delete: if contentStaff();') && !/if true|signedIn()/.test(yi));
  check('rules: ignored YouTube entry is a video id with a short title only', yi.includes("videoId.matches('^[A-Za-z0-9_-]{6,20}$')") && yi.includes("hasOnly(['title', 'at'])")); }
check('office: YouTube titles are escaped before they are shown', read('office.html').includes("'<span>' + esc(v.title)"));

// 2026-12-08: "סורק כניסות בלבד" (door) staff: scan only - take 1 or 2 entries off a card, never add, never cancel, no money
{
  const blockOf = m => { const i = rulesCode.indexOf(m); return i < 0 ? '' : rulesCode.slice(i, rulesCode.indexOf('\n    }', i)); };
  const doorLines = rulesCode.split('\n').filter(l => l.includes('doorStaff()') && !l.includes('function doorStaff'));
  const mem = blockOf('match /members/{memberId}');
  check('rules: door staff change only the balance of a member, down by 1 or 2, never below 0',
    mem.includes("doorStaff() && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['balance'])")
    && mem.includes('request.resource.data.balance >= 0')
    && mem.includes("(request.resource.data.balance == resource.data.get('balance', 0) - 1 || request.resource.data.balance == resource.data.get('balance', 0) - 2)"));
  check('rules: door staff never delete, never touch payments, staff, promotions, push or the member log',
    !doorLines.some(l => /delete/.test(l))
    && ['match /payments/', 'match /staff/', 'match /promotions/', 'match /pushMessages/', 'match /memberLog/', 'match /guests/'].every(m => !blockOf(m).includes('doorStaff()')));
  check('rules: door staff cannot cancel an entry', /doorStaff\(\) && checkinCreateOk\(request\.resource\.data, checkinId\) && !\('canceledAt' in request\.resource\.data\)/.test(rulesCode)
    && /function doorCheckinUpdateOk[\s\S]*?hasOnly\(\['entryType', 'terminal'\]\)/.test(rulesCode));
  check('rules: a scanner works only while switched on (activeUntil in the future)', rulesCode.includes("function doorStaff() { return staffIs('door') && doorActive(); }")
    && rulesCode.includes('until is timestamp && until > request.time'));
  check('rules: a scanner can be switched on for at most ~4 hours', rulesCode.includes("request.resource.data.activeUntil <= request.time + duration.value(270, 'm')"));
  // (2026-12-08: a switched-off scanner now stays signed in but gets only the lock screen - the data stays locked by the rules check above)
  { const aa = read('admin-auth.js'), i = aa.indexOf('if (left <= 0) {'), j = aa.indexOf('onReady(app.firestore())');
    const blk = i < 0 ? '' : aa.slice(i, aa.indexOf('\n                    }\n', i));
    check('sign-in: a switched-off scanner gets only the lock screen, never the back office', i > 0 && i < j && blk.includes('overlay.hidden = true') && /\n\s*return;\s*$/.test(blk) && !blk.includes('onReady')); }
  check('worker: the scanner button shows only while switched on', worker.includes("if (out.role === 'door') out.active = Date.parse(st.activeUntil || '') > Date.now();"));
  check('rules: door staff may not write settings', /allow write: if clubStaff\(\) && settingsWriteOk/.test(rulesCode) && !blockOf('match /settings/').match(/write: if[^\n]*doorStaff/));
}

// 2026-12-22: "צוות זמני" (desk) staff: no database access at all; the Worker works on one scanned member at a time
{
  const code = rulesCode.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
  check('rules: temporary staff appear in no rule (only as an allowed value on the staff list)', (code.match(/'desk'/g) || []).length === 1 && (code.match(/'deskscan'/g) || []).length === 1 && (code.match(/'deskguests'/g) || []).length === 1 && !/staffIs\('desk/.test(code));
  check('rules: the Worker may only take 1-2 entries off, or add exactly 11, for temporary staff', code.includes("(newData.balance == oldData.get('balance', 0) - 1 || newData.balance == oldData.get('balance', 0) - 2 || newData.balance == oldData.get('balance', 0) + 11)")
    && code.includes("return changed.hasOnly(['balance']) && newData.balance is int && newData.balance >= 0") && !/nfcTag|punchCard/.test(code.slice(code.indexOf('function deskMemberOk('), code.indexOf('function deskCardOk('))));
  // 2026-12-26, by the owner's decision: a new card may be written right after a sale. Only a member without a card, only the club's own address
  check('rules: the Worker may link a card only where there is none, with that member\'s own club address', code.includes("return newData.diff(oldData).affectedKeys().hasOnly(['nfcTag']) && oldData.get('nfcTag', null) in [null, '']")
    && rulesCode.includes("&& newData.nfcTag is string && newData.nfcTag.matches('^https://club[.]gadibitton[.]co[.]il/user[.]html[?]id=' + memberId + '&c=[A-Za-z0-9]{12,32}$')") && (code.match(/deskCardOk\(/g) || []).length === 2 && code.includes('if contestBot() && deskCardOk('));
  { const k = worker.indexOf('async function deskNewCard('), f = worker.slice(k, worker.indexOf('\n}\n', k)), at = x => f.indexOf(x);
    check('worker: a card address is given to temporary staff only after the same worker just sold to that member; and to anyone only for a member who has no card', k > 0 && at("const sale = staff.quick ? null : await ctx.fsGet('payments/k' + b.sale);") > 0 && at("if (!staff.quick && (!sale || sale.memberId !== id || sale.terminal !== terminal || sale.canceledAt || !(Date.now() - Date.parse(sale.date) < DESK_TICKET))) throw") > 0
      && at('sale.memberId !== id') < at("'/user.html?id='") && at('const linked = has(await deskCard(ctx, id));') > 0 && at('const linked = has(') < at('return { write: url }') && at("await hit(ctx, 'desk-card-' + who") > 0 && (worker.match(/deskNewCard\(/g) || []).length === 2); }
  check('rules: what the Worker records for temporary staff carries their name and is never a cancel', code.includes("d.terminal.matches('^(צוות זמני|כניסה מהירה): .+') && !('canceledAt' in d)")
    && /contestBot\(\) && paymentCreateOk\([^\n]*deskRecord\(request\.resource\.data\) && request\.resource\.data\.quantity == 11;/.test(code));
  const i = worker.indexOf('async function desk(ctx, req, b) {'), d = worker.slice(i, worker.indexOf('\n}\n', i)), st = worker.slice(worker.indexOf('async function deskStaff(req)'), worker.indexOf('async function deskTicket('));
  check('worker: temporary staff are checked before anything else, role and time', i > 0 && d.split('\n')[1].includes('await deskStaff(req)') && st.includes("const role = st.role === undefined ? 'admin' : st.role;") && st.includes("const quick = role === 'club' || role === 'admin';") && st.includes("if (!quick && st.role !== 'desk' && st.role !== 'deskscan' && st.role !== 'deskguests') throw") && st.includes('if (!quick && until <= Date.now()) throw') && st.includes("Authorization: 'Bearer ' + jwt"));
  { const gate = d.indexOf("if (!staff.sell && !['open', 'view', 'enter'].includes(b.act)) throw new HttpError(403");
    check('worker: "scan only" temporary staff are stopped before any sale or new member', st.includes("sell: st.role === 'desk' || quick,") && gate > 0 && ["b.act === 'open'", "b.act === 'code'", "b.act === 'sell'", "b.act === 'card'", 'fsNewMember('].every(x => d.indexOf(x) > gate)); }
  // 2026-12-30: tonight's guest list for temporary staff
  { const only = d.indexOf("if (staff.guestsOnly) throw new HttpError(403"), g = worker.slice(worker.indexOf('async function deskQuery('), i), out = (/const deskGuestList = [^\n]*/.exec(g) || [''])[0];
    check('worker: "guests only" temporary staff reach nothing but the guest list', st.includes("guestsOnly: st.role === 'deskguests',") && only > 0 && ["b.act === 'open'", "b.act === 'code'", "b.act === 'enter'", "b.act === 'sell'", "b.act === 'card'", 'deskId(', 'deskView(', 'fsNewMember('].every(x => d.indexOf(x) > only));
    check('worker: the guest list gives a name, a kind and numbers, never a member id, and only of those invited', out.includes('g.all.map(({ ref, type, name, slots, came }) => ({ ref, type, name, slots, came }))') && !/phone|email|birthDate|balance|nfcTag|doorKey/.test(g)
      && g.includes("deskQuery(ctx, 'members', 'vipSlots', 'GREATER_THAN', 0,") && g.includes("deskQuery(ctx, 'members', 'marathonSlots', 'GREATER_THAN', 0,") && (g.match(/'members'/g) || []).length === 2 && g.includes('b.count > x.slots) throw'));
    const gi = code.indexOf('match /guestcheckins/'), gc = code.slice(gi, code.indexOf('\n    }', gi));
    check('rules: the Worker lists only members with free entry, and its guest marks always carry the worker\'s name', code.includes('allow list: if contestBot() && (resource.data.vipSlots > 0 || resource.data.marathonSlots > 0);')
      && gc.includes('allow create: if contestBot() && guestCheckinCreateOk(request.resource.data, gcId) && deskRecord(request.resource.data);') && /allow update: if contestBot\(\) && guestCheckinCreateOk\(request\.resource\.data, gcId\) && deskRecord\(request\.resource\.data\)\s*&& request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasOnly\(\['name', 'count', 'terminal', 'timestamp'\]\);/.test(gc)); }
  check('worker: temporary staff cannot delete, cancel or set a price', !/delete:|canceledAt|b\.(amount|price|quantity|balance)/.test(d));
  const v = worker.slice(worker.indexOf('async function deskView('), worker.indexOf('async function deskSave('));
  check('worker: temporary staff never get a phone, email, birth date or card id', !/m\.(phone|email|birthDate|city|id)\b|\bid:/.test(v));
  // found in the review of 2026-12-22, before release: a signed ticket could be decoded to the card id, which opens the whole card
  check('worker: the desk ticket is encrypted, and no answer to temporary staff holds a card address or id (but the new card after a sale, checked above)', /async function deskTicket\([\s\S]*?crypto\.subtle\.encrypt\(\{ name: 'AES-GCM', iv \}/.test(worker) && /async function deskId\([\s\S]*?crypto\.subtle\.decrypt\(/.test(worker) && !/user\.html|SITE_ORIGIN|return \{[^}]*\b(id|url)\b/.test(d));
  // 2026-12-22, found by the owner: tapping a card (even a cancelled one) turned the staff phone into that member's phone
  { const home = read('home.js').replace(/\r/g, ''), user = read('user.html').replace(/\r/g, '');
    check('the phone leads: a card or a link never changes who a phone belongs to, only the SMS code does', home.includes('if (bySms) setStored(id);') && (home.match(/\bsetStored\(/g) || []).length === 2 && (user.match(/setItem\('club_member_id'/g) || []).length === 1
      && user.includes("if (!mine && !cardCancelled() && localStorage.getItem('club_admin_device') !== '1') localStorage.setItem('club_member_id', id);"));
    check('a cancelled card stays cancelled when the app opens it (its number goes along)', (home.match(/acceptId\(id, false, (c|cardNo\(u\))\)/g) || []).length === 3 && !/acceptId\(id\)/.test(home) && home.includes("(c ? '&c=' + encodeURIComponent(c) : '')")); }
  // the rules list exactly the fields the Worker saves for such a member (doorKey is added in fsNewMember); one missing field and nobody can be added
  { const sent = (/ctx\.fsNewMember\(\{ ([^}]*) \}, phone\)/.exec(d) || [])[1] || '', list = (/keys\(\)\.hasOnly\(\[([^\]]*'doorKey','phoneVerifiedAt')\]\)/.exec(code) || [])[1] || '';
    check('rules: a member added by temporary staff has exactly the fields the Worker sends, and no entries', sent && [...sent.split(', ').map(x => x.split(':')[0].trim()), 'doorKey'].sort().join() === list.replace(/'/g, '').split(',').sort().join()
      && /'doorKey','phoneVerifiedAt'\]\)\s*&& request\.resource\.data\.get\('balance', 0\) == 0/.test(code)); }
  check('worker: temporary staff add a member only with a city and a real birth date', d.includes("birthDate = birthDay(b.birthDate)") && d.indexOf("if (!birthDate) throw") > 0 && d.indexOf("if (!birthDate) throw") < d.indexOf("await sendSms("));
  const page = read('desk.html');
  check('desk.html reads no database and writes no HTML from data', !/\.collection\(|firestore\.googleapis\.com\/v1|innerHTML|insertAdjacentHTML|document\.write/.test(page));
  check('sign-in: temporary staff are kept on desk.html, and out when switched off', read('admin-auth.js').includes("desk: /\\/desk\\.html$/") && read('admin-auth.js').includes("if (['door', 'desk', 'deskscan', 'deskguests'].includes(staffRole)) {") && read('admin-auth.js').includes("deskguests: /\\/desk\\.html$/") && read('admin-auth.js').includes("deskscan: /\\/desk\\.html$/"));
  check('worker: temporary staff add a member only with the code sent to that phone', d.indexOf("await useCode(ctx, 'clubRegOtps', 'desk', phone, code)") > 0 && d.indexOf("await useCode(ctx, 'clubRegOtps', 'desk', phone, code)") < d.indexOf('ctx.fsNewMember(') && !/return \{[^}]*\bcode\b/.test(d));
  check('worker: temporary staff open a member by a whole phone number only, counted per hour', d.includes("const phone = normalizePhone(b.phone);") && d.indexOf("hit(ctx, 'desk-phone-' + who") < d.indexOf('memberByPhone(ctx, phone);'));
}

// --- 2026-12-14: mailing lists screen ---
{ const i = rulesCode.indexOf('match /mailingMarks/'), blk = rulesCode.slice(i, rulesCode.indexOf('\n    }', i)), page = read('mailing.html');
  check('rules: only full staff, or content staff marked by the owner, read or set the mailing marks, and a mark holds only a time', i > 0 && /allow read: if isAdmin\(\) \|\| mailingStaff\(\);/.test(blk) && /allow create, update: if \(isAdmin\(\) \|\| mailingStaff\(\)\) &&/.test(blk) && blk.includes("hasOnly(['at'])") && /allow delete: if false/.test(blk));
  check('mailing: names in a chosen file are never sent, and an email or SMS file is never sent at all (saved: the mark, since 2026-12-21 an invitation time, and since 2026-12-22, by the owner\'s request, the numbers of a community file and the cards found in it)', (page.match(/fetch\(/g) || []).length === 1 && page.includes("documents:runQuery'") && (page.replace(/\b(v|invited)\.set\(/g, '').match(/\.set\(/g) || []).length === 3 && page.includes("batch.set(db.collection('waCommunities').doc('c' + (COMMUNITIES.indexOf([...x.list.groups][0]) + 1)), { phones: [...x.list.has], at: new Date(x.at).toISOString(), savedAt: FV.serverTimestamp() });") && (page.match(/remember\(/g) || []).length === 2 && (page.match(/\.update\(/g) || []).length === 2 && page.includes("batch.update(db.collection('mailingKnown').doc('whatsapp'), data)") && page.includes('MICROPAY.update(') && page.includes('const data = { at, checkedAt: FV.serverTimestamp() }; if (ids.length) data.ids = FV.arrayUnion(...ids);') && page.includes('const ids = C.idsIn(members, merge(read))') && page.includes("collection('mailingMarks').doc(c).set({ at })") && page.includes("collection('whatsappInvites').doc(id).set({ at: firebase.firestore.FieldValue.serverTimestamp() })") && !/localStorage|sessionStorage|indexedDB|sendBeacon|XMLHttpRequest/.test(page + read('mailing-core.js')));
  // 2026-12-14, owner's decision: the last files (phones or emails, no names) are remembered in this browser, only through
  // mailing-store.js. The check above still forbids storage in the page itself; these checks hold the limits of the exception.
  { const st = read('mailing-store.js'), off = read('office.html');
    check('mailing store: one browser key, and nothing is ever sent', (st.match(/localStorage\.setItem\(/g) || []).length === (st.match(/localStorage\.setItem\(KEY, /g) || []).length && !/fetch\(|sessionStorage|indexedDB|sendBeacon|XMLHttpRequest|WebSocket|document\.|firebase/.test(st));
    const mem = {}; global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
    const S = require('../mailing-store.js'), P = (saved, n) => [{ at: 1, saved, file: 'SECRET.xlsx', name: 'SECRET', list: { has: new Set([n]), removed: new Set(), groups: new Set(), names: ['SECRET'] } }], get = u => S.load(u, 'sms', x => x).length;
    S.save('u1', 'sms', P(Date.now(), '1'));
    check('mailing store: keeps no names', get('u1') === 1 && !JSON.stringify(mem).includes('SECRET'));
    check('mailing store: another staff user gets nothing, and the copy is deleted', get('u2') === 0 && !Object.keys(mem).length);
    S.save('u1', 'sms', P(Date.now(), '1')); mem.club_mailing_files = mem.club_mailing_files.replace(/"saved":\d+/, '"saved":' + (Date.now() - 7 * 864e5 - 1000)); S.tidy();
    check('mailing store: deleted after 7 days', S.DAYS === 7 && !Object.keys(mem).length);
    S.save('u1', 'sms', P(Date.now(), '1')); let cb; S.guard({ onAuthStateChanged: f => { cb = f; } }); cb({ uid: 'u1' }); const stays = get('u1') === 1; cb(null);
    check('mailing store: deleted on sign-out, from the office and from the screen', stays && !Object.keys(mem).length && [page, off].every(p => p.includes('guard(_adminApp().auth())')));
    delete global.localStorage; }
  check('mailing: member text is escaped on screen and in Excel', ['esc(p.name)', 'esc(shown(p))', 'esc(p.city)', 'esc(p.joined)', 'esc(p.why)', 'C.safeCell(p.name)', 'C.safeCell(p.city)', 'C.safeCell(p.joined)'].every(s => page.includes(s)));
  check('mailing: opens only after the staff sign-in', page.includes('requireAdmin(') && /<main id="app" hidden>/.test(page)); }

// --- 2026-12-20: the owner's mailing report reads through the Worker with a long secret (no login that expires) ---
{ const w = read('contest-api/src/index.js'), f = w.slice(w.indexOf('async function mailingConsenters('), w.indexOf('async function mailingMicropay('));
  check('worker: the mailing report needs the long secret, compared in constant time, after a per-address limit', f.includes("if (!want || want.length < 32) throw new HttpError(503") && f.indexOf("hitIp(ctx, req, 'mailing-report-ip'") < f.indexOf('safeEqual(got, want)') && f.includes("if (!got || !safeEqual(got, want)) throw new HttpError(401"));
  check('worker: the mailing report gives only those who agreed, and only the report fields', f.includes("op: 'EQUAL', value: { booleanValue: true }") && f.includes("if (m.marketingConsent === true) out.push({ id: m.id, email: m.email || '', name: m.name || '', lastName: m.lastName || '', phone: m.phone || '', city: m.city || '', country: m.country || '', createdAt: m.createdAt || '', ...(m.mailWhatsapp === false ? { mailWhatsapp: false } : {}) })") && f.includes("return list.map(({ id, ...m }) => ({ ...m, ...(leaving.has(id) ? { leaving: true } : {}), ...(invited.has(id) ? { waInvited: true } : {}) }));") && (f.match(/return \{ members: await withLeaving\(ctx, out\)/g) || []).length === 2 /* card ids never leave the server */);
  check('rules: the bot lists all members only for those who agreed to mail, or refused it', rulesCode.includes("allow list: if contestBot() && resource.data.marketingConsent == true;") && (rulesCode.slice(rulesCode.indexOf('match /members/{memberId}'), rulesCode.indexOf('match /members/{memberId}') + 1500).match(/allow list: if contestBot\(\)/g) || []).length === 4 && rulesCode.includes('allow list: if contestBot() && (resource.data.vipSlots > 0 || resource.data.marathonSlots > 0);') /* since 2026-12-30: the guest list */ && rulesCode.includes('allow list: if contestBot() && (resource.data.mailSms == false || resource.data.marketingConsent == false);') /* since 2026-12-21: whoever must not get an SMS */);
  check('the report secret is never in a tracked file', !/MAILING_REPORT_TOKEN\s*=\s*['"][A-Za-z0-9_-]{20,}/.test(w)); }

// --- 2026-12-25, owner's request: Radio HaRokdim inside the app, sound only ---
{ const js = read('radio.js'), csp = p => (/http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(read(p)) || [])[1] || '';
  check('radio: sound comes only from the station, on the home and card pages', ['index.html', 'user.html'].every(p => /(^|; )media-src https:\/\/live\.ecast\.co\.il;/.test(csp(p)) && !/(script|frame|default)-src[^;]*ecast/.test(csp(p))));
  // 2027-01-01, the owner's decision: the radio is off for everyone, staff too (before: the staff, and everyone on the evening of 31.12)
  { const h = read('home.js');
    check('radio: off for everyone, the button stays hidden and nothing plays', /id="btn-radio"[^>]* hidden>/.test(read('index.html'))
      && h.includes('const RADIO_ON = false;') && (h.match(/RADIO_ON = /g) || []).length === 2   // the second is the comment above it
      && h.includes("$('btn-radio').hidden = !RADIO_ON;") && (h.match(/\$\('btn-radio'\)\.hidden =/g) || []).length === 1 && !/btn-radio'\)\.(removeAttribute|toggleAttribute)/.test(h)
      && h.includes('clubRadio.until(RADIO_ON ? 0 : 1);') && (h.match(/clubRadio\.until\(/g) || []).length === 1 && h.includes('return RADIO_ON && !!getStored() && !noSuchMember;')
      && h.includes("addEventListener('load', () => { showRadio(); if (window.clubRadio) clubRadio.gate(() => { const ok = showRadio(); if (!ok)")
      && js.includes("let gate = () => false;") && js.includes("if (on()) stop('off'); else if (gate()) start();") && js.includes("function start() { if (over()) { stop('off'); return; }")); }
  // 2026-12-28: the home page starts with what the phone remembers of its own member
  { const h = read('home.js');
    check('remembered member: only for the member this phone belongs to, forgotten otherwise and on signing out',
      h.includes("if (!lastMe || !getStored() || lastMe.id !== getStored()) { lastMe = null; keepLast('me', null); }")
      && read('user.html').split("removeItem('club_member_id');").slice(1).every(x => x.startsWith(" localStorage.removeItem('club_last_me');"))
      && !/phone|email|birth/i.test((/const me = \{[^}]*\}/.exec(h) || ['phone'])[0])); }
  check('radio: the song name is shown as text only, and nothing about the listener is sent', js.includes("querySelector('.rb-song').textContent =") && !/innerHTML = [^;]*[^-\w]song/.test(js) && (js.match(/fetch\(/g) || []).length === 1 && js.includes("fetch(INFO, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })") && !/localStorage|document\.cookie|club_member/.test(js)); }

// --- 2026-12-21, owner's request: SMS to the whole list from the back office (behaviour is checked in tests/mailing-sms.test.js) ---
{ const a = rulesCode.indexOf('match /smsCampaigns/{campaignId}'), r = rulesCode.slice(a, rulesCode.indexOf('\n    }', a)), w = worker.slice(worker.indexOf('async function mailingSms('), worker.indexOf('// Micropay wants the hour in Israel')), page = read('mailing-sms.js');
  check('rules: SMS campaigns are read only by full-access staff (owner\'s decision, 2026-12-22; it was the owners only) and written only by the server', a > 0 && r.includes('allow read: if isAdmin();') && r.includes('allow read, create, update: if contestBot();') && r.includes('allow delete: if false;') && (r.match(/allow /g) || []).length === 3);
  check('worker: SMS to the list asks with the caller\'s own sign-in before anything else, needs a trial, and skips refusals', w.indexOf("collectionId: 'smsCampaigns'") > 0 && w.indexOf("collectionId: 'smsCampaigns'") < w.indexOf("b.act === 'list'") && !w.slice(0, w.indexOf("b.act === 'list'")).includes('botToken') && w.includes("d.state === 'trial' && Date.now() - d.createdAt < 864e5") && w.indexOf('fsTake(SMS_LOCK') > 0 && w.indexOf('fsTake(SMS_LOCK') < w.indexOf('fsTake(path') && w.includes('master.filter(p => !no.has(p))') && w.indexOf('await smsPeople(ctx, ask)') < w.indexOf("list: to.join(',')") && (w.match(/to\.join\(/g) || []).length === 1 && !/pid:/.test(w) && w.includes("!text.includes('הסר')"));
  { const mi = rulesCode.indexOf('match /smsMaster/{part}'), mr = rulesCode.slice(mi, rulesCode.indexOf('\n    }', mi));
    check('the master SMS list: read by the server only, and no number ever comes off it (owner\'s rule), here or in Micropay', mi > 0 && mr.includes('allow read: if contestBot();') && mr.includes('request.resource.data.phones.hasAll(resource.data.phones)') && mr.includes('allow delete: if false;') && (mr.match(/allow /g) || []).length === 4 && !/isAdmin|Staff/.test(mr) && worker.includes("if (act !== 'add') throw new Error('the master list is add only');") && !worker.includes("act: 'del', list") && !/removeAllFromArray/.test(worker) && !/smsMaster/.test(read('mailing.html') + read('mailing-sms.js'))); }
  { const lv = worker.slice(worker.indexOf('async function clubLeave('), worker.indexOf('\n}', worker.indexOf('async function clubLeave('))), app = read('app.js'), rq = read('admin-requests.js'), bi = rulesCode.indexOf('match /smsBlocked/'), bl = rulesCode.slice(bi, rulesCode.indexOf('\n    }', bi));
    check('a refusal of SMS is saved before a card is deleted or its number changes, and when it is not saved nothing is deleted',
      /if \(sms && \(key \|\| refused\)\) await ctx\.fsBlockSms\(\[sms\]\);/.test(lv) && lv.indexOf('fsBlockSms(') < lv.indexOf('fsDeleteMany(') && !/fsBlockSms[^\n]*catch/.test(worker)
      && (app.match(/_deleteMemberDoc\(/g) || []).length === 2 && (rq.match(/_deleteMemberDoc\(/g) || []).length === 1
      && rq.indexOf('if (!(await _stopMarketingSms(m, true))) return;') > 0 && rq.indexOf('if (!(await _stopMarketingSms(m, true))) return;') < rq.indexOf('_deleteMemberDoc(memberId)')
      && /if \(m && !\(await _stopMarketingSms\(m, [^\n]*\)\)\) return;\r?\n    _deleteMemberDoc\(id\);/.test(app) && /const ok = await _stopMarketingSms\(member\);\r?\n        _savingMember = false;\r?\n        if \(!ok\) return;/.test(app) && app.indexOf('if (phone !== member.phone) {') < app.indexOf('await _stopMarketingSms(member)') && app.indexOf('await _stopMarketingSms(member)') < app.indexOf('_saveMember(updated)')
      && app.includes('if (back.has(m.id) && !(await _stopMarketingSms(m))) return;') && app.indexOf('if (back.has(m.id)') < app.lastIndexOf("batch.set(_db.collection('members').doc(m.id)"));
    { const jn = worker.slice(worker.indexOf('async function smsJoin('), worker.indexOf('async function smsPeople(')), pp = worker.slice(worker.indexOf('async function smsPeople('), worker.indexOf('async function smsPlanned('));
      check('worker: only members who agreed to SMS and did not refuse join the list before a sending, never an empty list, and a failed update stops the sending', jn.indexOf('if (!master) throw') > 0 && jn.indexOf('if (!master) throw') < jn.indexOf('micropayList(') && jn.includes('fresh.filter(p => !no.has(p))') && pp.includes("cards('marketingConsent', true)") && pp.includes("yes.filter(m => m.mailSms !== false && /SMS/i.test(m.consentText || ''))") && pp.includes('!had.has(p) && !no.has(p)') && w.includes('await smsJoin(ctx, people)); } catch (e) { await back(); throw e; }')); }
    check('rules: whoever saves a refusal may also look for it, the Worker included', bl.includes('allow get, list: if contestBot();') && bl.includes('allow get: if clubStaff();') && (bl.match(/allow /g) || []).length === 6);
    check('worker: a refusal in Micropay is copied here, and an SMS to the list leaves a reserve for the sign-in codes', (worker.match(/await ctx\.fsBlockSms\(came\.blocked\);/g) || []).length === 3 && worker.includes('if (Number.isNaN(credit)) { await back();') && worker.includes('if (credit < need + SMS_KEEP) { await back();') && worker.includes('...left.map(m => m.phone)].map(smsPhone)')); }
  check('mailing: texts of sent messages are escaped, and sending to everyone asks first', page.includes("esc(c.text.length > 90") && page.includes("data-stop=\"' + esc(c.id)") && page.indexOf('await askYes(') < page.indexOf("act: 'send'") && !/localStorage|sessionStorage/.test(page)); }

// --- 2026-12-21, owner's request: WhatsApp invitations sent by hand from the mailing page, one tap each ---
{ const a = rulesCode.indexOf('match /whatsappInvites/{memberId}'), r = rulesCode.slice(a, rulesCode.indexOf('match /mailingMarks/{channel}')), page = read('mailing.html');
  check('rules: an invitation holds only the server time under a real card id, is never changed, and only mailing staff add or undo it', a > 0 && r.includes('allow create: if (isAdmin() || mailingStaff()) && safeId(memberId)') && r.includes("hasOnly(['at']) && request.resource.data.at == request.time") && r.includes('exists(/databases/$(database)/documents/members/$(memberId))') && r.includes('allow update: if false;') && r.includes('allow delete: if isAdmin() || mailingStaff() || clubStaff() || contestBot();') && worker.includes("base + '/whatsappInvites/' + id") && read('app.js').includes("collection('whatsappInvites').doc(id).delete()") && r.includes('allow get: if contestBot();') && (r.match(/allow /g) || []).length === 5);
  check('mailing: invitations are plain links a person taps (nothing opens or sends by itself), and names are escaped', !/window\.open|\.click\(\)[^;]*inv|setInterval/.test(page) && page.includes("esc(C.inviteLink(p.key, INVITE, !PHONE))") && page.includes("'<div class=\"inv\"><span>' + esc(p.name)") && page.includes("(p.saving ? '⏳ ' : '✓ ') + esc(p.name)") && page.includes('rel="noopener noreferrer" data-inv="')); }

// --- 2026-12-20: the mailing page skips cards the owner's lists already hold (mailingKnown, written only with the admin login) ---
{ const r = rulesCode.slice(rulesCode.indexOf('match /mailingKnown/{channel}'), rulesCode.indexOf('match /waCommunities/{doc}'));
  check('rules: the known-on-list ids are read only by mailing staff; the app may only add cards to the WhatsApp one, never remove, never touch email or SMS (owner\'s request, 2026-12-22)', r.includes('allow read: if isAdmin() || mailingStaff();') && r.includes("allow update: if (isAdmin() || mailingStaff()) && channel == 'whatsapp'") && r.includes("hasOnly(['ids', 'at', 'checkedAt'])") && r.includes('request.resource.data.ids.hasAll(resource.data.ids)') && r.includes('request.resource.data.at >= resource.data.at') && r.includes('request.resource.data.checkedAt == request.time;') && r.includes('request.resource.data.ids is list && request.resource.data.ids.size() <= 20000') && r.includes('request.resource.data.at is string') && r.includes('request.resource.data.at.matches(') && r.includes('allow create, delete: if false;') && (r.match(/allow /g) || []).length === 3);
  const w = rulesCode.slice(rulesCode.indexOf('match /waCommunities/{doc}'), rulesCode.indexOf('match /whatsappInvites/{memberId}'));
  check('rules: the community numbers are open only to mailing staff, hold only numbers and times, are replaced only by a newer file and never deleted', w.length > 0 && w.includes("doc in ['c1', 'c2', 'c3']") && w.includes("hasOnly(['phones', 'at', 'savedAt'])") && w.includes('request.resource.data.phones is list && request.resource.data.phones.size() > 0 && request.resource.data.phones.size() <= 20000') && w.includes('request.resource.data.at is string') && w.includes('request.resource.data.at.matches(') && w.includes('request.resource.data.savedAt == request.time;') && w.includes('allow read: if isAdmin() || mailingStaff();') && w.includes('allow create: if (isAdmin() || mailingStaff()) && goodList();') && w.includes('allow update: if (isAdmin() || mailingStaff()) && goodList() && request.resource.data.at >= resource.data.at;') && w.includes('allow delete: if false;') && (w.match(/allow /g) || []).length === 4);
  check('mailing: the community numbers are not kept in the browser', read('mailing.html').includes("keep('whatsapp', []);") && read('mailing.html').includes("['email', 'sms'].forEach(c => {"));
  check('mailing: only a file of the owner\'s own communities is saved', read('mailing.html').includes('!COMMUNITIES.includes([...x.list.groups][0])')); }

// --- 2026-12-20, owner's request: the card link goes by SMS from Micropay, never from a staff phone ---
{ const w = read('contest-api/src/index.js'), f = w.slice(w.indexOf('async function clubCardSms('), w.indexOf('// A shared punch card (two members')), app = read('app.js');
  check('worker card SMS: only a sign-in that may read sales (club staff), the phone read on the server, limits per card and per day', f.includes("from: [{ collectionId: 'payments' }]") && f.includes("if (!r.ok) throw new HttpError(403") && f.includes("const m = await ctx.fsGet('members/' + id)") && f.includes('normalizePhone(m.phone)') && !/b\.(phone|msg|text|to)/.test(f) && f.includes("'cardsms-' + (await ctx.hmac(") && f.includes("hitDay(ctx, 'cardsms-day'") && f.indexOf('hitDay(') < f.indexOf('sendSms(') && f.indexOf('if (!r.ok) throw new HttpError(403') < f.indexOf("ctx.fsGet('members/'"));
  check('rules: sales are read by club staff only (the card SMS relies on it)', /match \/payments\/\{paymentId\} \{\s*allow read: if clubStaff\(\);/.test(rulesCode));
  check('app: the card SMS sends only the card id, and no sms: link exposes the staff phone', app.includes("body: JSON.stringify({ memberId: id }) });") && !/'sms:'/.test(app)); }

// --- 2026-12-20, owner's request: one punch card shared by two members ---
{ const upd = rulesCode.slice(rulesCode.indexOf('function memberUpdateOk('), rulesCode.indexOf('\n    }', rulesCode.indexOf('function memberUpdateOk('))), app = read('app.js'), u = read('user.html');
  check('rules: a shared card is a random pair id, never the other card\'s id', upd.includes("(newData.sharedPair is string && safeId(newData.sharedPair))") && upd.includes("newData.sharedHolder == true") && !/shared(With|Card)/.test(rulesCode + app + u + read('home.js')));
  check('rules: members, the bot, the door and guest staff still cannot link cards (their field lists are unchanged)', !/hasOnly\(\[[^\]]*shared(Pair|Holder)/.test(rulesCode) && !/memberCreateOk[\s\S]{0,400}shared(Pair|Holder)/.test(rulesCode));
  check('app: a card is shared only with exactly one other card and one holder', app.includes("return o.length === 1 && !!o[0].sharedHolder !== !!m.sharedHolder ? o[0] : null;"));
  check('rules: which card paid for a sale or entry is set once, never changed', (rulesCode.match(/&& !changed\.hasAny\(\['card'\]\)/g) || []).length === 2);
  { const w = read('contest-api/src/index.js'), f = w.slice(w.indexOf('async function clubShared('), w.indexOf('// ---------------- usage statistics'));
    check('worker: the shared-card answer gives only the balance and a first name, never an id or phone', /return \{ shared: true, balance: [^}]*partner: String\(other\[0\]\.name[^}]*\.slice\(0, 40\) \};/.test(f) && !/phone|email|\bid:/.test(f.slice(f.indexOf('return { shared: true'))) && f.includes("both.length !== 2") && f.includes("hitIp(ctx, req, 'shared-ip'"));
    check('card page + home: the other card is never read directly', !/doc\((_member|m)\.shared/.test(u + read('home.js'))); }
  check('app + card page: names in the shared-card screens are escaped', app.includes("👫 כרטיסייה משותפת עם ${escHtml(partner.name)}") && app.includes("onclick=\"shareCard('${id}', '${escJsAttr(x.id)}')\">${escHtml(x.name)}") && u.includes("👫 כרטיסייה משותפת עם ${esc(sharedName)}")); }

// --- 2026-12-20, owner's request: every change to a member goes into their history (memberLog) ---
{ const b = ruleBlock('memberLog'), u = read('user.html');
  check('rules: the bot writes history only as a re-registration line', /allow create: if contestBot\(\) && memberLogCreateOk\(request\.resource\.data, logId\)\s*&& request\.resource\.data\.terminal == 'הרשמה מחדש' && request\.resource\.data\.label\.matches\('\^👤 החבר עדכן בהרשמה: \.\*'\);/.test(b));
  check('rules: a member page writes only fixed history lines, for a card that exists', /allow create: if signedIn\(\) && memberLogCreateOk\(request\.resource\.data, logId\)\s*&& request\.resource\.data\.terminal == 'החבר'\s*&& request\.resource\.data\.label in selfLines\(\)\s*&& logId in selfLogIds\(selfLines\(\)\[request\.resource\.data\.label\], request\.resource\.data\.memberId\)\s*&& exists\(/.test(b) && /function selfLogIds\(code, memberId\) \{\s*let slot = request\.time\.toMillis\(\) \/ 600000;/.test(rulesCode) && !/signedIn\(\)[^;]*label\.(matches|size)/.test(b) && (b.match(/allow create:/g) || []).length === 4 && b.includes("allow create: if contestBot() && memberLogCreateOk(request.resource.data, logId) && deskRecord(request.resource.data);") /* 4th writer, 2026-12-22: the Worker for temporary staff */ && (b.match(/allow read:/g) || []).length === 1 && b.includes('allow read: if clubStaff();'));
  check('a deleted member\'s history goes with them (staff delete and the Worker)', read('app.js').includes("_memberLog.filter(e => e.memberId === id)") && worker.includes('await forgetHistory(ctx, id);'));
  check('member page: history lines are written only by uLog, with fixed wording', (u.match(/collection\('memberLog'\)/g) || []).length === 1 && u.includes("uLog('👤 החבר החליף תמונה')")); }

// --- 2026-12-16, owner's request: the "do not send SMS" list, the one place the mailing screen saves numbers ---
{ const i = rulesCode.indexOf('match /smsBlocked/'), blk = rulesCode.slice(i, rulesCode.indexOf('\n    }', i)), js = read('mailing-block.js'), page = read('mailing.html');
  check('rules: smsBlocked is closed to the public, holds only a number, a time and how it was added, and only full staff delete', i > 0 && /allow read: if isAdmin\(\) \|\| mailingStaff\(\);/.test(blk) && /allow create: if \(clubStaff\(\) \|\| mailingStaff\(\) \|\| contestBot\(\)\) && phone\.matches\('\^9725\[0-9\]\{8\}\$'\)/.test(blk) && blk.includes("hasOnly(['at', 'why'])") && blk.includes('.at == request.time') && blk.includes(".why in ['manual', 'file']") && /allow update: if false;/.test(blk) && /allow delete: if isAdmin\(\);/.test(blk) && blk.includes('allow get, list: if contestBot();') && blk.includes('allow get: if clubStaff();') && (blk.match(/allow /g) || []).length === 6 /* since 2026-12-21: the Worker, before an SMS; club staff look up one number before a card is deleted */);
  check('mailing block: writes only to smsBlocked, only a time and how it was added, and sends nothing elsewhere', js.includes("COL = 'smsBlocked'") && (js.match(/collection\(/g) || []).length === (js.match(/collection\(COL\)/g) || []).length && (js.match(/\.set\(/g) || []).length === 2 && js.includes('b.set(db.collection(COL).doc(p), { at: now(), why })') && !/fetch\(|localStorage|sessionStorage|indexedDB|sendBeacon|XMLHttpRequest|WebSocket/.test(js));
  check('mailing block: numbers of a file are saved only after a staff member confirms', (page.match(/block\(l, 'file'\)/g) || []).length === 1 && (page.match(/BLOCK\.add\(/g) || []).length === 1 && /!\(await askYes\('להוסיף ' \+ num\(l\.length\)/.test(page));
  check('mailing block: the SMS list cannot be downloaded or marked while the block list is not loaded', (page.match(/\(ch === 'sms' && !stopReady\)/g) || []).length === 2);
  check('mailing block: names, numbers and file statuses are escaped', ["esc(who.get(p) || '')", 'esc(C.showPhone(p))', 'esc(x.name ||'].every(s => page.includes(s))); }

// --- 2026-12-16, owner's request: a button that updates the SMS list in Micropay through the Worker ---
{ const i = worker.indexOf('async function mailingMicropay('), fn = worker.slice(i, worker.indexOf('\n}', i)), js = read('mailing-micropay.js'), page = read('mailing.html');
  check('worker: the Micropay list update asks Firestore with the caller\'s own sign-in before anything else, never as the bot', i > 0 && fn.includes("Authorization: 'Bearer ' + jwt") && !/botToken|fsGet|fsList|fsFind/.test(fn) && fn.indexOf("collectionId: 'smsBlocked'") < fn.indexOf('ids(b.add)') && fn.indexOf("collectionId: 'smsBlocked'") < fn.indexOf('micropayList('));
  check('worker: phones and consent are read on the server, and a "do not send" number is never added', !/b\.(phone|list|pid)/.test(fn) && fn.includes('.filter(agreed)') && !/b\.off|'del'/.test(fn) && fn.includes('!leaving.has(m.id) && m.marketingConsent') && fn.includes('!stop.has(p)') && fn.includes('m.marketingConsent === true && m.mailSms !== false'));
  check('worker: the list update uses its own token and one fixed list', (worker.match(/extApi\/poolMembers\.php/g) || []).length === 1 && worker.includes('token: ctx.env.MICROPAY_LIST_TOKEN, pid: MICROPAY_LIST') && worker.includes("const MICROPAY_LIST = '1353242'"));
  check('mailing micropay: the page sends only member ids, and only after a staff member confirms', (js.match(/fetch\(/g) || []).length === 1 && js.includes('l.map(p => p.id)') && !/p\.key|p\.name|localStorage|sessionStorage|sendBeacon/.test(js) && (page.match(/MICROPAY\.update\(/g) || []).length === 1 && page.indexOf("askYes('לעדכן את רשימת המאסטר") < page.indexOf('MICROPAY.update(') && page.includes("$('micropay').disabled = busy || !marksReady || !stopReady")); }

// --- 2026-12-15, owner's request: content staff marked one by one (mailing:true) open the mailing lists ---
{ check('rules: the mailing extra needs the content role AND the owner\'s mark, and is off by default', /function mailingStaff\(\) \{\s*return staffIs\('content'\) && get\([^;]*\)\.data\.get\('mailing', false\) == true;/.test(rulesCode));
  check('rules: the mailing extra only lists members and leave requests and handles the marks, never writes a member', (rulesCode.match(/mailingStaff\(\)/g) || []).length === 15 /* 2026-12-22: + adding cards to mailingKnown/whatsapp, and waCommunities (read, create, update) */ && (rulesCode.match(/allow read: if isAdmin\(\) \|\| mailingStaff\(\);/g) || []).length === 5 /* waCommunities (2026-12-22), the marks, "do not send", the read-only mailingKnown (2026-12-20), and whatsappInvites (2026-12-21: read, create, delete) */ && (rulesCode.match(/allow list: if mailingStaff\(\);/g) || []).length === 2);
  check('rules: only the owner may set the mailing mark on a staff entry', /allow create, update: if staffOwner\(\) && phone\.matches/.test(rulesCode) && rulesCode.includes("request.resource.data.get('mailing', false) is bool"));
  check('office: changing a permission turns the mailing extra off', read('office.html').includes('{ ...roleData(s.value), mailing: false }')); }

// --- 2026-12-14: a menu button without its section opened an empty screen ---
{ const o = read('office.html'); check('office: every menu button that opens inside the page has a section', [...o.matchAll(/data-(?:page|go)="([a-z]+)"/g)].every(m => m[1] === 'club' || o.includes('id="page-' + m[1] + '"'))); }

// --- 2026-12-17, owner's request: usage statistics (who opened the app and how often) ---
{ const b = n => { const i = rulesCode.indexOf('match /' + n + '/'); return i < 0 ? '' : rulesCode.slice(i, rulesCode.indexOf('\n    }', i)); }, m = b('usageMembers'), d = b('usageDevices'), y = b('usageDays');
  check('rules: only the Worker counts openings, and only full staff read them', [m, d, y].every(x => x && /allow read: if (contestBot\(\) \|\| )?isAdmin\(\);/.test(x) && /allow create, update: if contestBot\(\) && /.test(x) && !/signedIn|if true|allow write/.test(x)));
  check('rules: an opening record holds only numbers and times', m.includes('usageOk(') && d.includes('usageOk(') && rulesCode.includes("d.keys().hasOnly(['n','days','day','first','last'])"));
  const i = worker.indexOf('async function seen('), fn = worker.slice(i, worker.indexOf('\n}', i));
  check('worker: counting is limited per address, checks the device id and always answers the same', i > 0 && fn.indexOf('[0-9a-f]{32}') < fn.indexOf('hitIp(') && fn.indexOf('hitIp(') < fn.indexOf('fsRaw(') && !/return (?!ok;)/.test(fn));
  const js = read('seen.js'), page = read('usage-stats.js');
  check('app: an opening sends only the device id and the card id', js.includes('JSON.stringify({ device, memberId })') && (js.match(/fetch\(/g) || []).length === 1 && !/userAgent|referrer|location\.href/.test(js));
  check('worker: staff are not in the statistics, and the answer does not tell who is staff', /await ctx\.fsGet\('staff\/' \+ phone\)\) \{[^}]*return ok; \}/.test(fn));
  check('usage screen: names are escaped, and only names are read', page.includes('esc(d.id in who') && page.includes("mask: { fieldPaths: ['name'] }") && !/\.(set|update|delete|add)\(/.test(page));
  check('a member who is deleted takes the opening record along', worker.includes("base + '/usageMembers/' + id") && appJs.includes("collection('usageMembers').doc(id).delete()")); }

// --- 2026-12-23: on iPhone the clock covered the top buttons. It was fixed on one screen only and came back on others ---
{ const pages = require('fs').readdirSync(require('path').join(__dirname, '..')).filter(f => f.endsWith('.html'));
  check('iPhone: every page leaves room for the status bar', pages.every(f => { const t = read(f); return /name="viewport"[^>]*viewport-fit=cover/.test(t) && t.includes('safe-top.css') && (/--safe-top/.test(t) || ['poster.html', 'draw-demo.html', 'beginners.html', 'harkadot.html', 'admin.html'].includes(f)); }));
  check('iPhone: screens inside the office frame do not add the room twice', ['admin', 'mailing', 'site-admin', 'contest-admin'].every(f => read(f + '.html').includes("classList.add('framed')")) && read('safe-top.css').includes('html.framed { --safe-top: 0px; }'));
  check('office: the top bar has a back button', read('office.html').includes('id="btn-back"')); }

// --- 2026-12-25: the prize draw opens from a link without a sign-in: the key is checked first, and only names go out ---
{ const w = read('contest-api/src/index.js'), f = w.slice(w.indexOf('async function contestDraw('), w.indexOf("const MICROPAY_LIST = '")), i = rulesCode.indexOf('match /contestWinners/'), r = rulesCode.slice(i, rulesCode.indexOf('\n    }', i)), page = read('draw.html');
  check('draw link: closed without a long key, tries are limited, and the key is checked before anything is read', f.indexOf('want.length < 32') > 0 && f.indexOf('hitIp(') > f.indexOf('want.length < 32') && f.indexOf('safeEqual(got, want)') > f.indexOf('hitIp(') && f.indexOf('drawAll(ctx') > f.indexOf('safeEqual(got, want)'));
  check('draw link: the answer holds a name and a town only', f.includes('({ trial, winner: { name: cleanText(w.name, 80), city: cleanText(w.city, 60) } })') && (f.match(/return /g) || []).length === 3);
  check('draw link: the key is never in a tracked file and leaves the address bar', !/DRAW_KEY\s*=\s*['"]|#k=[A-Za-z0-9_-]{20,}/.test(w + page + read('contest-admin.html')) && page.includes("history.replaceState(null, '', location.pathname)") && !/innerHTML/.test(page));
  check('rules: prize winners are closed to the public and never rewritten', i > 0 && r.includes('allow read: if contestBot() || contestAdmin();') && r.includes('allow create: if (contestBot() || contestAdmin())') && r.includes('allow update: if false;') && r.includes('allow delete: if contestAdmin();') && (r.match(/allow /g) || []).length === 4); }

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll security checks passed');
process.exit(failed ? 1 : 0);
