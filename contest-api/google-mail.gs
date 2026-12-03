// Sends the club's email codes from this Google account (Apps Script, deployed as a web app).
// It can only send this one message, and only for the club server, which knows the key.
const KEY = 'PASTE-KEY';
function doPost(e) {
  const b = JSON.parse(e.postData.contents);
  const ok = KEY.length > 20 && b.key === KEY && /^\d{6}$/.test(b.code) && /^[^\s@,;:<>"()]+@[^\s@,;:<>"()]+$/.test(b.to);
  if (!ok) return ContentService.createTextOutput('NO');
  MailApp.sendEmail({
    to: b.to,
    subject: 'קוד אימות / Your code: ' + b.code,
    name: 'מחול ישראלי - גדי ביטון',
    body: 'הקוד שלך למועדון מחול ישראלי: ' + b.code + '\nהקוד תקף ל-10 דקות. אין למסור אותו לאיש.\n\n' +
      'Your Israeli Dance Club code is ' + b.code + '\nIt is valid for 10 minutes. Do not share it.\n\nclub.gadibitton.co.il'
  });
  return ContentService.createTextOutput('OK');
}
// Run this once from the editor: Google asks for permission, and a test code arrives in your own mailbox.
function test() {
  doPost({ postData: { contents: JSON.stringify({ key: KEY, to: Session.getEffectiveUser().getEmail(), code: '123456' }) } });
}
