// Another site may not show this page inside its own (a trick to make people press buttons they don't see)
if (window.top !== window.self) { let same = false; try { same = window.top.location.origin === location.origin; } catch (e) { /* another site */ } if (!same) { document.documentElement.style.display = 'none'; try { window.top.location = location.href; } catch (e) { /* stays hidden */ } } }
// English view of the member pages (home, registration, card, privacy, accessibility).
// The pages are written in Hebrew; in English mode every Hebrew text on screen (also text that
// scripts add later) is translated: exact match → patterns → known words. Text we can't translate
// fully stays in Hebrew rather than half-translated. Dance-site data (places, schedule, instructors)
// also goes through dance.gadibitton.co.il/js/landing-en.js when that page loaded it.
// Language: Hebrew by default for everyone; English only after the user taps EN (saved in club_lang).
(function () {
    const KEY = 'club_lang';
    let lang = null;
    try { lang = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
    const qs = /[?&]lang=(he|en)\b/.exec(location.search);
    if (qs) lang = qs[1];
    if (lang !== 'he' && lang !== 'en') lang = 'he'; // the phone's language does not matter
    const EN = lang === 'en';
    document.documentElement.lang = EN ? 'en' : 'he';
    document.documentElement.dir = EN ? 'ltr' : 'rtl';

    function setLang(l) {
        try { localStorage.setItem(KEY, l); } catch (e) { /* ignore */ }
        // A same-URL replace with a #hash only scrolls (no reload), so reload explicitly
        const search = location.search.replace(/([?&])lang=(he|en)&?/, '$1').replace(/[?&]$/, '');
        if (search !== location.search) location.replace(location.pathname + search + location.hash);
        else location.reload();
    }
    window.I18N = { lang, en: EN, setLang, t: (he, en) => (EN ? en : he), tr: s => (EN ? translate(s) || s : s) };
    if (!EN) { document.addEventListener('DOMContentLoaded', addToggle); return; }

    // ---------------- dictionary ----------------
    const DAYS = { 'ראשון': 'Sunday', 'שני': 'Monday', 'שלישי': 'Tuesday', 'רביעי': 'Wednesday', 'חמישי': 'Thursday', 'שישי': 'Friday', 'שבת': 'Saturday' };
    const EXACT = {
        // brand / common
        'מועדון חברים': 'Members club', 'חוגי מתחילים': 'Beginners classes', 'השנתי': 'of the year', 'ההצבעה למצעד הריקודים השנתי נפתחה!': 'Voting for the annual dance contest is open!', 'לבחירת הריקודים האהובים עליך, ואולי גם לזכות בפרס! 🎁': 'Choose your favorite dances, and maybe win a prize! 🎁', 'על האפליקציה': 'About the app', 'פסטיבלים': 'Festivals', 'לוח שנה': 'Calendar',
        'הצטרפו לקהילת הרוקדים ב-WhatsApp': 'Join our dancers community on WhatsApp', 'לכל העדכונים': 'for all the updates', 'קהילת ההרקדה': 'Dance community', 'מציאת בן/בת זוג להרקדה': 'Find a dance partner',
        'מועדון החברים של מחול ישראלי - להיות מעודכנים לפני כולם וליהנות ממגוון הטבות': 'The Israeli Dance members club - be the first to know and enjoy a range of benefits',
        'שם פרטי': 'First name', 'שם משפחה': 'Last name', 'נא להזין שם פרטי': 'Please enter your first name', 'נא להזין שם משפחה': 'Please enter your last name', 'ישראל': 'Israel', 'ישראלי': 'Israeli', 'נייד': 'Mobile',
        '🖼️ לבחירה מהגלריה': '🖼️ Choose from gallery', 'למה להצטרף למועדון?': 'Why join the club?', 'מגוון הטבות ומבצעים בלעדיים': 'Exclusive benefits and offers', 'עדכונים על הרקדות ואירועים לפני כולם': 'Dance and event updates before everyone else',
        'רשימות דיוור': 'Mailing lists', 'וואטסאפ': 'WhatsApp', 'נשמר ✓': 'Saved ✓',
        'וואטסאפ: יוצאים מהרשימה לבד, בתוך וואטסאפ.': 'WhatsApp: leave the list yourself, inside WhatsApp.', 'התראות: מבטלים בפעמון שבדף הבית.': 'Notifications: turn them off with the bell on the home page.', 'הסרה מהרשימה': 'Remove me', 'הצטרפות לרשימה': 'Join the list',
        'באייפון, התראות עובדות רק כשהאתר מותקן במסך הבית.': 'On iPhone, notifications work only when the site is added to the home screen.', 'התראות עדיין לא זמינות כאן.': 'Notifications are not available here yet.',
        'ההתראות לא אושרו. אפשר לאשר אותן בהגדרות הטלפון.': 'Notifications were not allowed. You can allow them in the phone settings.',
        'כניסת צוות': 'Staff login', '🎫 הזמנת אורחים': '🎫 Add guests', '⚙️ משרד אחורי': '⚙️ Back office',
        '📅 ליומן': '📅 Add to calendar',
        'אימות האימייל': 'Email verification', 'מספר ישראלי? הקלידו אותו עם 05 בהתחלה. מספר מחו"ל? עם + וקידומת המדינה': 'Israeli number? Type it starting with 05. Number from abroad? Type it with + and the country code', 'מספר ישראלי? יש להקליד אותו עם 05 בהתחלה. מספר מחו"ל? עם + וקידומת המדינה': 'Israeli number? Type it starting with 05. Number from abroad? Type it with + and the country code', 'יש לך מספר נייד ישראלי? אפשר להזין אותו, והקוד יגיע ב-SMS.': 'Have an Israeli mobile number? Enter it and the code will come by SMS.', 'הקוד מהמייל': 'Code from the email', '(חובה, לשם יישלח הקוד)': '(required, the code is sent there)', 'נא להזין כתובת אימייל': 'Please enter your email address', 'שלחנו קוד בן 6 ספרות לכתובת': 'We sent a 6-digit code to', 'אם לא הגיע תוך דקה, כדאי לבדוק בתיקיית הספאם.': 'If it does not arrive within a minute, check your spam folder.',
        'נא להזין כתובת אימייל — לשם נשלח הקוד': 'Please enter your email address — the code is sent there', 'נא להקליד את 6 הספרות': 'Please enter the 6 digits', 'קוד שגוי': 'Wrong code', 'הקוד פג תוקף — בקשו קוד חדש': 'The code has expired — please request a new one', 'הקוד פג תוקף — אפשר לבקש קוד חדש': 'The code has expired — please request a new one',
        'קוד נשלח לפני רגע — אפשר לבקש חדש בעוד דקה': 'A code was just sent — you can request a new one in a minute', 'יותר מדי בקשות — נסו שוב מחר': 'Too many requests — please try again tomorrow', 'יותר מדי בקשות — נא לנסות שוב מחר': 'Too many requests — please try again tomorrow', 'שליחת המייל נכשלה, נסו שוב בעוד רגע': 'The email could not be sent, please try again in a moment', 'שליחת המייל נכשלה, נא לנסות שוב בעוד רגע': 'The email could not be sent, please try again in a moment',
        'המספר הזה רשום עם כתובת אימייל אחרת. נא להזין אותה, או לפנות אלינו': 'This number is registered with another email address. Please enter that one, or contact us', 'כתובת האימייל הזו כבר רשומה במועדון עם מספר אחר': 'This email address is already registered with another number',
        'Google (Gmail) – שליחת קוד אימות במייל למי שגר בחו"ל.': 'Google (Gmail) – sending verification codes by email to members living abroad.',
        'אימות הטלפון': 'Phone verification', 'קוד מה-SMS': 'Code from the SMS', 'אישור': 'Confirm', 'שליחת קוד חדש': 'Send a new code', 'תיקון הפרטים': 'Edit details', 'נשלח קוד חדש': 'A new code was sent', 'שולח קוד...': 'Sending code...', 'בודק...': 'Checking...',
        'יש לסמן את אישור מדיניות הפרטיות ותקנון ההצבעה': 'Please accept the privacy policy and the voting rules', 'יש לסמן את אישור מדיניות הפרטיות': 'Please accept the privacy policy',
        'קראתי ואני מאשר/ת את': 'I have read and accept the', 'מדיניות הפרטיות': 'privacy policy', 'ואת': 'and the', 'תקנון ההצבעה וההגרלה': 'voting and prize draw rules', '(חובה)': '(required)', '(רשות)': '(optional)', 'יש לסמן את האישור כדי להירשם': 'Please tick this box to register',
        'חסרים פרטים — מסומן באדום למעלה': 'Some details are missing — marked in red above',
        '(יום / חודש / שנה)': '(day / month / year)', 'בחירה מלוח שנה': 'Choose from a calendar', 'בחירת מדינה': 'Choose a country', 'כניסה מחו"ל': 'Joining from abroad', 'שולח...': 'Sending...',
        'נא להזין מספר נייד ישראלי (מתחיל ב-05). מספר מחו"ל? יש לבחור למעלה את המדינה': 'Please enter an Israeli mobile number (starts with 05). Live abroad? Choose your country above',
        'נא להזין מספר טלפון נייד ישראלי (מתחיל ב-05). מספר מחו"ל? יש להקליד עם + וקידומת המדינה': 'Please enter an Israeli mobile number (starts with 05). Number from abroad? Type it with + and the country code',
        'לצאת מהמועדון ולמחוק את הכרטיס?': 'Leave the club and delete your card?', 'כן, לצאת מהמועדון': 'Yes, leave the club', 'למחוק סופית?': 'Delete for good?', 'זה לא הכרטיס שלי': 'This is not my card', 'להחליף את החבר בטלפון הזה?': 'Change the member on this phone?', 'הכרטיס עצמו לא משתנה. אחר כך מתחברים בדף הבית עם מספר הטלפון הנכון וקוד ב-SMS.': 'The card itself does not change. Then sign in on the home page with the right phone number and an SMS code.', 'כן, להחליף': 'Yes, change', 'כן, למחוק': 'Yes, delete', 'אי אפשר לשחזר את הכרטיס אחרי המחיקה.': 'A deleted card cannot be restored.',
        'יימחקו השם, הטלפון, המייל, תאריך הלידה, התמונה והיסטוריית הכניסות, ויתרת הכניסות תאבד. הפעולה אינה הפיכה.': 'Your name, phone, email, date of birth, photo and entry history will be deleted, and any remaining entries will be lost. This cannot be undone.',
        'המספר הזה כבר רשום במועדון. יש להקליד את הקוד, והכרטיס שלך ייפתח עם הפרטים שמילאת. תאריך הלידה נשאר כפי שנרשם בפעם הראשונה.': 'This number is already a member. Enter the code and your card will open with the details you entered. The birth date stays as first registered.',
        'מספר טלפון זה כבר רשום במועדון': 'This phone number is already registered',
        'אני רוקד/ת בימים': 'I dance on', 'השם לא יכול להכיל מספרים': 'The name cannot contain numbers', 'לרכישת כרטיסייה אפשר לפנות לצוות בהרקדה': 'To buy a punch card, talk to the team at the dance night', "א'": 'Sun', "ג'": 'Tue', "ה'": 'Thu',
        'יישוב מגורים': 'City of residence', 'מדינה': 'Country', 'נא לבחור מדינה': 'Please choose a country', 'להקליד 2 אותיות ולבחור': 'Type 2 letters and choose', 'נא להזין יישוב מגורים': 'Please enter your city', 'לא מצאנו יישוב בשם הזה. הקלידו 2 אותיות ובחרו מהרשימה': 'We could not find this town. Type 2 letters and choose from the list', 'עוד פרט אחד': 'One more detail', 'תל אביב': 'Tel Aviv',
        'כבר במועדון?': 'Already a club member?', 'להצבעה ←': 'To the vote ←', 'כדי להצביע למצעד הריקודים יש להירשם תחילה למועדון': 'To vote in the dance contest, please join the club first',
        'מועדון מחול ישראלי': 'Israeli Dance Club', 'מחול ישראלי - גדי ביטון': 'Israeli Dance - Gadi Bitton', 'גדי ביטון · מחול ישראלי': 'Gadi Bitton · Israeli Dance', 'גדי ביטון': 'Gadi Bitton', 'מחול ישראלי': 'Israeli Dance', 'גדי ביטון ·': 'Gadi Bitton ·',
        'חזרה': 'Back', 'חזרה ←': '← Back', 'חזרה לאפליקציה': 'Back to the app', 'סגירה': 'Close', 'תמונת האירוע': 'Event picture', 'סגור': 'Close', 'ביטול': 'Cancel', 'טוען...': 'Loading...', 'רגע...': 'One moment...', 'שולח...': 'Sending...',
        'הבא': 'Next', 'דילוג': 'Skip', 'יאללה': "Let's go", 'סיימנו! 💃': 'All done! 💃', 'בקרוב': 'Coming soon', 'חדש': 'New', 'הכל': 'All', 'או': 'or',
        // welcome / tour
        'כיף שבאת': 'Welcome', 'כיף שבאת!': 'Welcome!', 'למועדון מחול ישראלי': 'to the Israeli Dance Club', 'טוב לראות אותך': 'Great to see you', 'כניסה': 'Enter', '👤 תצוגת חבר': '👤 Member view',
        'סיור קצר של חצי דקה באפליקציה של מועדון מחול ישראלי.': 'A 30-second tour of the Israeli Dance Club app.',
        'כמה כניסות נשארו, וכפתור כניסה להרקדה עם QR אישי. התחברות אחת, והטלפון זוכר אותך.': 'How many entries you have left, and an entry button with your personal QR. Identify once and the phone remembers you.',
        'לחיצה על יום פותחת מקום, ניווט ולוח הזמנים של הערב.': "Tap a day for the place, navigation and the evening's schedule.",
        'מועדון חברים, חוגי מתחילים, הריקודים שלי, מצעד הריקודים השנתי ועוד.': 'The club, beginners class, my dances, the dance contest and more.',
        'עוד לא במועדון? ההרשמה כאן.': 'Not a member yet? Sign up for the club here.',
        // home hero / card
        'בא לך לרקוד?': 'Ready to dance?', 'הצטרפות למועדון': 'Join the club', 'חבר/ת מועדון': 'Club member', 'מבצעים ועדכונים': 'Notifications',
        'בוקר טוב,': 'Good morning,', 'צהריים טובים,': 'Good afternoon,', 'ערב טוב,': 'Good evening,', 'לילה טוב,': 'Good night,', 'שלום,': 'Hello,',
        'הכרטיסייה שלי': 'My punch card', 'התחברות למועדון': 'Sign in to the club', 'כבר במועדון?': 'Already a member?', 'כניסה להרקדה': 'Dance entry', 'כניסה להרקדה עם QR אישי': 'Dance entry with personal QR',
        'אין כרטיסייה': 'No punch card', 'נשארה כניסה אחת': 'One entry left', '⭐ כניסה חופשית': '⭐ Free entry', 'כניסה חופשית': 'Free entry',
        'מצעד הריקודים פתוח להצבעה': 'The dance contest is open for voting', 'בחרו את הריקודים האהובים עליכם': 'Choose your favorite dances', 'לבחירת הריקודים האהובים עליך': 'Choose your favorite dances',
        // radio
        '📻 רדיו ריקודי עם': '📻 Folk Dance Radio', 'רדיו ריקודי עם': 'Folk Dance Radio', 'לחיצה אחת ושומעים, שידור חי': 'Tap to listen live', 'מתחבר לשידור…': 'Connecting…', 'משדר עכשיו': 'Live now', 'ההשמעה נעצרה': 'Stopped', 'השידור לא זמין כרגע': 'The broadcast is not available right now',
        'יש להירשם למועדון על מנת לשמוע את המצעד.': 'Please join the club to listen to the dance contest.', 'כבר במועדון? התחברות': 'Already a member? Sign in',
        'עצירת הרדיו': 'Stop the radio', 'הפעלת הרדיו': 'Play the radio', 'סגירת הרדיו': 'Close the radio',
        // dances this week
        'ההרקדות השבוע': 'Dance nights this week', 'לחיצה על יום פותחת פרטים, מקום וניווט': 'Tap a day for details, place and navigation',
        'הערב': 'Tonight', 'מחר': 'Tomorrow', 'חנוכה': 'Hanukkah', '🕎 חנוכה': '🕎 Hanukkah', '🎤 חנוכה': '🎤 Hanukkah', 'המועדון שלי': 'My club', 'מרכז הספורט, אוניברסיטת ת״א': 'Sports Center, Tel Aviv University', '🎤 מיוחד': '🎤 Special', '🕎 מיוחד': '🕎 Special', '🏆 מיוחד': '🏆 Special', '⭐ מיוחד': '⭐ Special', '🏆 הערב': '🏆 Tonight', '⭐ הערב': '⭐ Tonight', 'מצעד הריקודים השנתי': 'The Annual Dance Contest', 'נשף סוף שנה בכפר המכביה': 'End-of-year dance ball at Kfar HaMaccabiah', '🕎 הערב': '🕎 Tonight', '🎤 הערב': '🎤 Tonight',
        'לוח זמנים': 'Schedule', 'ניווט': 'Navigate', 'ליומן': 'Calendar', 'ניווט בוויז': 'Navigate with Waze', 'הוספה ליומן': 'Add to calendar',
        'קהילת ההרקדה בוואטסאפ': 'Dance WhatsApp community', 'מציאת בן / בת זוג להרקדה': 'Find a dance partner', 'מרקידים:': 'Dance leaders:',
        'הרקדת חנוכה': 'Hanukkah dance night', 'הרקדת אומנים — חנוכה': 'Artists dance night — Hanukkah', 'מצעד הריקודים': 'The Dance Contest', 'מרקידים אורחים': 'Guest dance leaders',
        // activities
        'כל הפעילויות': 'All activities', 'מועדון': 'Club', 'חוג מתחילים': 'Beginners class', 'בית הספר': 'Dance school', 'למקצועות המחול': 'of dance professions',
        'בית הספר למקצועות המחול (נפתח באתר חיצוני)': 'School of dance professions (opens an external site)', 'בית הספר למקצועות המחול': 'School of dance professions', 'הריקודים שלי': 'My dances', 'איך משתמשים': 'How to use',
        'אירועים קרובים': 'Upcoming events', 'פרטים בקרוב': 'Details soon', 'דצמבר': 'December', 'פתוח להצבעה': 'Open for voting',
        'עדכונים על הרקדות ואירועים ישר לוואטסאפ': 'Updates on dance nights and events straight to WhatsApp', 'הצטרפות': 'Join', 'המועדון': 'Club',
        'יצירת קשר': 'Contact', 'מבצעים': 'Offers', 'פרטיות': 'Privacy', 'הצהרת נגישות': 'Accessibility statement', 'נגישות': 'Accessibility', 'אינסטגרם': 'Instagram', 'פייסבוק': 'Facebook', 'וואטסאפ': 'WhatsApp',
        'בית': 'Home', 'לוח': 'Calendar', 'מצעד': 'Contest', 'פרופיל': 'Profile', 'ניווט ראשי': 'Main navigation',
        // soon / events pages
        'פסטיבל כרמיאל 2027': 'Karmiel Festival 2027', 'פסטיבל כרמיאל': 'Karmiel Festival', 'התכנית בדרך': 'Program coming soon', 'קמפ בתנועה': 'Camp Bitnua', 'קמפ בתנועה 2027': 'Camp Bitnua 2027',
        'פסטיבל ריקודי העם': 'Folk dance festival', '· אילת': '· Eilat', '· קלאב הוטל אילת': '· Club Hotel Eilat', '· שלישי עד חמישי': '· Tuesday to Thursday',
        'שלושה ימים של מופעי ענק, מחול, זמר, מוזיקה, הרקדות, מתחמי אוכל וחגיגת קיץ לכל המשפחה.': 'Three days of huge shows, dance, song, music, folk dancing, food areas and a summer celebration for the whole family.',
        'תאריכים': 'Dates', 'מקום': 'Place', 'תכנית': 'Program', 'כרמיאל': 'Karmiel', 'תפורסם בקרוב באתר הפסטיבל': 'Will be published soon on the festival website',
        'לאתר הפסטיבל': 'Festival website', 'לאתר הקמפ': 'Camp website',
        'פסטיבל המוקדש לתרבות הישראלית ולריקודי העם, בשיתוף קלאב הוטל אילת. מרקידים, מדריכים וכוריאוגרפים מהמובילים בישראל, ולמעלה מ-2,500 רוקדים מהארץ ומהעולם.': "A festival dedicated to Israeli culture and folk dance, with Club Hotel Eilat. Israel's leading dance leaders, teachers and choreographers, and over 2,500 dancers from Israel and around the world.",
        'קלאב הוטל, אילת': 'Club Hotel, Eilat', 'קלאב הוטל אילת': 'Club Hotel Eilat', 'מסלולים': 'Tracks', 'מתקדמים · משתלבים · מתחילים פלוס · נוסטלגיה · נשים ועוד': 'Advanced · Intermediate · Beginners plus · Nostalgia · Women and more',
        // beginners
        'ריקודי עם מהצעד הראשון': 'Folk dance from the very first step', 'חוג חדש למתחילים': 'New class for beginners', 'איזו קבוצה הכי נוחה לך? ניפגש במעגל': 'Pick the group that suits you — see you in the circle',
        'קצת על החוג': 'About the class', 'החוג מיועד למי שרוצה להתחיל לרקוד, וגם למי שרקד בעבר ורוצה לחזור. ממפגש למפגש לומדים מגוון רחב של ריקודי עם, בלימוד יסודי וחווייתי — עם מוזיקה ישראלית משובחת.': 'The class is for anyone who wants to start dancing, and for those who danced before and want to come back. Week by week you learn a wide range of folk dances, thoroughly and with lots of fun — to great Israeli music.',
        'אין צורך ברישום מוקדם': 'No advance registration needed', 'אפשר להגיע לבד — כולם מתחילים יחד': 'You can come alone — everyone starts together', 'פינת קפה וכיבוד קל, חופשי כל הערב': 'Coffee corner and light refreshments, free all evening',
        'מומלץ להגיע בנעלי ספורט נוחות': 'Comfortable sports shoes recommended', 'פינת קפה איכותית': 'Quality coffee corner', 'מוזיקה ישראלית משובחת כל הערב': 'Great Israeli music all evening',
        'שאלות? אפשר לכתוב לנו בוואטסאפ': 'Questions? Message us on WhatsApp', 'הצטרפות לקבוצת הוואטסאפ של החוג': 'Join the class WhatsApp group', 'החוג כבר פעיל — מצטרפים בכל שבוע': 'The class is already running — join any week',
        '🎬 ריקודים שנלמדו בחוג': '🎬 Dances learned in class', 'כל הריקודים שלמדנו, לתרגול בבית': 'All the dances we learned, to practice at home', 'פלייליסט ביוטיוב': 'YouTube playlist',
        'מתי': 'When', 'איפה': 'Where', 'חניה': 'Parking', 'עלות': 'Price', 'מעגלים ושורות': 'Circles & lines',
        // dances catalog
        'ריקודי העם שחיבר גדי ביטון': 'Folk dances choreographed by Gadi Bitton', 'חיפוש לפי שם, זמר או שנה': 'Search by name, singer or year', 'מעגלים': 'Circles', 'זוגות': 'Couples', 'שורות': 'Lines',
        'כוריאוגרף': 'Choreographer', 'צורת הריקוד': 'Dance type', 'שנת חיבור': 'Year', 'מבצע השיר': 'Performer', 'משורר': 'Lyricist', 'לחן': 'Composer', 'הריקוד': 'The dance', 'הלימוד': 'The teaching', 'הקליפ': 'The clip',
        '🎤 מילות השיר': '🎤 Lyrics', 'להמשך המילים ⌄': 'Show all lyrics ⌄', 'לא נמצאו ריקודים': 'No dances found', 'לקטלוג באתר': 'Catalog on the website',
        // calendar
        'לוח שנתי': 'Yearly calendar', 'הרקדות, אירועים וחגים': 'Dance nights, events and holidays', 'הרקדות': 'Dance nights', 'אירועים': 'Events', 'חגים': 'Holidays', 'כל שבוע': 'Every week', 'הרקדות קבועות': 'Regular dance nights',
        'חנוכה (נר ראשון)': 'Hanukkah (first candle)', 'ט״ו בשבט': "Tu BiShvat", 'פורים': 'Purim', 'פסח': 'Passover', 'שביעי של פסח': 'Last day of Passover',
        'יומיים': '2 days', '5 ימים': '5 days', '6 ימים': '6 days', '8 ימים': '8 days', 'חול המועד סוכות': 'Sukkot intermediate days', 'חול המועד פסח': 'Passover intermediate days',
        'ערב חנוכה': 'Hanukkah eve', 'נר ראשון': 'First candle', 'ערב פורים': 'Purim eve', 'ליל הסדר': 'Seder night',
        'ערב ל״ג בעומר': 'Lag BaOmer eve', 'ערב יום העצמאות': 'Independence Day eve',
        'ערב ראש השנה': 'Rosh Hashanah eve', 'ערב יום כיפור': 'Yom Kippur eve', 'ערב סוכות': 'Sukkot eve',
        'ערב שמחת תורה': 'Simchat Torah eve', 'ערב פסח': 'Passover eve', 'ערב שביעי של פסח': 'Eve of the 7th day of Passover', 'ערב שבועות': 'Shavuot eve', 'ריקוד אחד': '1 dance', 'מיוחד': 'Special',
        'הכרטיס לא נמצא': 'Card not found', 'אפשר להתחבר עם מספר הטלפון, או להירשם למועדון.': 'You can sign in with your phone number, or join the club.', 'לדף הבית': 'Home page',
        'הכניסות שלי': 'My entries', 'כניסה נותרה': 'entry left',
        'מספר נייד ישראלי מתחיל ב-05 ויש בו 10 ספרות. מספר מחו"ל? יש לבחור למעלה את המדינה': 'An Israeli mobile number starts with 05 and has 10 digits. Live abroad? Choose your country above',
        'יום העצמאות': 'Independence Day', 'יום ירושלים': 'Jerusalem Day', 'יום הזיכרון לשואה ולגבורה': 'Holocaust Remembrance Day', 'ערב יום הזיכרון לשואה ולגבורה': 'Holocaust Remembrance Day eve', 'יום הזיכרון לחללי מערכות ישראל': 'Memorial Day for fallen soldiers', 'ערב יום הזיכרון לחללי מערכות ישראל': 'Memorial Day eve', 'תשעה באב': 'Tisha B’Av', 'ערב תשעה באב': 'Tisha B’Av eve', 'ל״ג בעומר': "Lag BaOmer", 'שבועות': 'Shavuot', 'ט״ו באב — חג האהבה': "Tu B'Av — Love Day", 'ראש השנה': 'Rosh Hashanah', 'ראש השנה (יום ב׳)': 'Rosh Hashanah (day 2)', 'יום כיפור': 'Yom Kippur', 'סוכות': 'Sukkot', 'שמחת תורה': 'Simchat Torah',
        'ינואר': 'January', 'פברואר': 'February', 'מרץ': 'March', 'אפריל': 'April', 'מאי': 'May', 'יוני': 'June', 'יולי': 'July', 'אוגוסט': 'August', 'ספטמבר': 'September', 'אוקטובר': 'October', 'נובמבר': 'November',
        // promos / notifications
        'הטבות לחברי המועדון': 'Member benefits', 'מבצעים והטבות לחברי המועדון יופיעו כאן בקרוב.': 'Offers and member benefits will appear here soon.', 'כדאי להפעיל התראות בפעמון ולשמוע לפני כולם.': 'Turn on notifications with the bell to hear first.',
        'התראות': 'Notifications', '🔔 הפעלת התראות': '🔔 Turn on notifications', 'השתקת ההתראות': 'Mute notifications', 'הודעות על הרקדות מיוחדות, שינויים ומבצעים — ישר לטלפון.': 'Get notified about special dance nights, changes and offers — straight to your phone.',
        'ההתראות פעילות ✓ נעדכן אותך על הרקדות מיוחדות, שינויים ומבצעים.': "Notifications are on ✓ We'll let you know about special nights, changes and offers.", 'מעולה! ההתראות הופעלו 🎉': 'Great! Notifications are on 🎉', 'ההתראות הושתקו.': 'Notifications muted.',
        'ההתראות לא אושרו. אפשר לאשר אותן בהגדרות האתר בדפדפן.': 'Notifications were not allowed. You can allow them in the browser site settings.', 'לא הצלחנו להפעיל התראות. נא לנסות שוב מאוחר יותר.': "We couldn't turn on notifications. Please try again later.",
        'הדפדפן הזה לא תומך בהתראות. אפשר להצטרף לקבוצת ההודעות בוואטסאפ.': "This browser doesn't support notifications. You can join our WhatsApp updates group.",
        'התראות באפליקציה יגיעו בעדכון הקרוב. בינתיים אפשר להצטרף לקבוצת ההודעות בוואטסאפ.': 'In-app notifications are coming in the next update. Meanwhile you can join our WhatsApp updates group.',
        'באייפון, התראות עובדות רק כשהאתר מותקן במסך הבית: יש ללחוץ על כפתור השיתוף ⬆️, לבחור "הוספה למסך הבית", לפתוח משם וללחוץ שוב על הפעמון.': 'On iPhone, notifications work only when the site is on the home screen: tap Share ⬆️, choose "Add to Home Screen", open it from there and tap the bell again.',
        'שגיאה — נא לנסות שוב.': 'Error — please try again.', 'נשמח לענות על כל שאלה': "We'd be happy to answer any question", '💬 שליחת הודעה בוואטסאפ': '💬 Message us on WhatsApp',
        // identify
        'פעם אחת, והטלפון זוכר אותך. נשלח לך קוד ב-SMS.': 'Just once, and your phone remembers you. We will text you a code.', 'שלחנו לך קוד ב-SMS': 'We texted you a code', 'שליחת קוד': 'Send code', '6 ספרות': '6 digits', '💳 יש לי כרטיס מועדון – הצמדה לטלפון': '💳 I have a club card – tap it on the phone',
        'המספר הזה לא רשום במועדון': 'This number is not registered in the club',
        'עוד לא נרשמת? להרשמה': 'Not registered yet? Sign up', 'הכרטיס לא זוהה. יש לוודא שזה הכרטיס האישי שלך.': "Card not recognized. Make sure it's your personal card.", 'שגיאת חיבור — נא לנסות שוב.': 'Connection error — please try again.',
        'הכרטיס לא משויך לכרטיסייה. אפשר לפנות אלינו לשיוך.': 'This card is not linked to a punch card. Contact us to link it.', 
        'יש להצמיד את הכרטיס לגב הטלפון...': 'Hold the card to the back of the phone...', 'יש להצמיד את הכרטיס לחלק העליון של גב הטלפון...': 'Hold the card to the top of the back of the phone...', 'יש להצמיד את הכרטיס לחלק העליון של גב הטלפון': 'Hold the card to the top of the back of the phone',
        'שגיאה בקריאת הכרטיס — נא לנסות שוב.': 'Error reading the card — please try again.', 'NFC לא נתמך במכשיר זה. אפשר להתחבר עם מספר הטלפון.': 'NFC is not supported on this device. You can use your phone number.',
        'לא ניתן להפעיל NFC כרגע. אפשר להתחבר עם מספר הטלפון.': "NFC can't be started right now. You can use your phone number.", 'לא ניתן להפעיל NFC. יש לוודא שהוא פעיל בהגדרות הטלפון ושנתת הרשאה.': "NFC can't be started. Make sure it is on in the phone settings and permission was given.",
        'באייפון מצמידים את הכרטיס לחלק העליון של גב הטלפון (בזמן שהמסך דלוק, מחוץ למסך הזה) והכרטיסייה נפתחת.': 'On iPhone, hold the card to the top of the back of the phone (screen on, outside this screen) and your card opens.',
        // registration
        'הרשמה למועדון': 'Club registration', 'מילוי פרטים פעם אחת — והכרטיס שלך מוכן': 'Fill in your details once — and join the club', 'שם מלא': 'Full name', 'טלפון': 'Phone', 'אימייל': 'Email', '(אופציונלי)': '(optional)',
        'תאריך לידה': 'Date of birth', 'תמונה': 'Photo', '📷 צילום': '📷 Take photo', '🖼️ גלריה': '🖼️ Gallery', 'הרשמה': 'Sign up', 'ישראל ישראלי': 'Israel Israeli', 'נא להזין שם מלא': 'Please enter your full name',
        'נא להזין מספר נייד תקין': 'Please enter a valid mobile number', 'נא להזין מספר טלפון תקין': 'Please enter a valid phone number', 'נא להזין תאריך לידה': 'Please enter your date of birth', 'מה מחכה לך?': 'What do you get?', 'התמונה משמשת רק לזיהוי בכניסה ולא תפורסם.': 'The photo is used only to identify you at the entrance and will not be published.', 'אני מאשר/ת לקבל ממחול ישראלי – גדי ביטון עדכונים, הודעות על הרקדות ואירועים ומבצעים ב-SMS, בוואטסאפ ובדוא"ל. אפשר לבטל בכל עת.': 'I agree to receive updates, news about dance nights and events, and offers from Israeli Dance – Gadi Bitton by SMS, WhatsApp and email. I can cancel at any time.', 'מסירת הפרטים היא מרצונך ואינה חובה לפי חוק. הפרטים ישמשו לניהול הכרטיסייה, לזיהוי בכניסה ולקשר בנושא פעילות המועדון, ולא יועברו לאחרים. פרטים נוספים ב': 'Providing your details is voluntary and not required by law. They are used to manage your punch card, identify you at the entrance and contact you about club activity, and are not passed to others. More details in the', 'כרטיסייה דיגיטלית בטלפון — רואים כמה כניסות נשארו': 'A digital punch card on your phone — see how many entries are left',
        'כניסה מהירה להרקדה עם QR אישי': 'Fast entry with a personal QR', 'עדכונים על הרקדות, מבצעים ואירועים': 'Updates on dance nights, offers and events', 'מדיניות פרטיות': 'Privacy policy', 'מספר טלפון זה כבר רשום במערכת': 'This phone number is already registered',
        'שגיאה בשליחה, נא לנסות שוב': 'Sending failed, please try again', '📸 צילום': '📸 Capture', '🔄 החלפה': '🔄 Switch', 'לא ניתן לגשת למצלמה': "Can't access the camera", 'נא למלא את הפרטים, ונוסיף אותך בהקדם': "Fill in your details and we'll add you soon",
        // card page
        '📷 צילום': '📷 Camera', '🖼️ מהגלריה': '🖼️ From gallery', 'כניסות נותרו': 'entries left', 'הצגת קוד לכניסה': 'Show entry code', 'יציאה מהמועדון ומחיקת הכרטיס': 'Leave the club and delete my card', 'הקוד שלי לכניסה': 'My entry code', 'יש להציג את הקוד למסך הכניסה': 'Show this code at the entrance',
        'אין יתרת כניסות. כדי לקבל כרטיסייה, פנו לצוות בהרקדה.': 'No entries left. To get a punch card, talk to the team at the dance night.', 'משתתף לא נמצא': 'Member not found', 'ודא שסרקת את ה-QR האישי שלך': 'Make sure you scanned your personal QR',
        'שגיאת חיבור': 'Connection error', 'נא לנסות שוב מאוחר יותר': 'Please try again later', 'הכרטיס נמחק': 'The card was deleted', 'המחיקה הסופית של הפרטים תתבצע לאחר טיפול הצוות.': 'The details will be fully deleted after the team handles it.',
        'תמונה עודכנה ✓': 'Photo updated ✓', 'שגיאה בשמירה': 'Saving failed', 'המחיקה בוטלה.': 'Deletion cancelled.', 'הכרטיס נמחק.': 'The card was deleted.', 'הכרטיס נמחק. הצוות ייצור איתך קשר לגבי היתרה.': 'The card was deleted. The team will contact you about the remaining balance.',
        'לא הצלחנו למחוק כרגע. נא לנסות שוב מאוחר יותר או לפנות אלינו.': "We couldn't delete it right now. Please try again later or contact us.", 'לא הצלחנו לשלוח את הבקשה כרגע. נא לנסות שוב מאוחר יותר או לפנות לצוות בהרקדה.': "We couldn't send the request right now. Please try again later or talk to the team at the dance night.",
        'לאישור סופי, יש לכתוב: מחק': 'To confirm, type: מחק (delete)', 'כניסה בודדת (-1)': 'Single entry (-1)', 'כניסה זוגית (-2)': 'Couple entry (-2)', '🎂 כניסת יום הולדת (חינם)': '🎂 Birthday entry (free)',
        '⭐ כניסה חופשית (1)': '⭐ Free entry (1)', '⭐ כניסה חופשית (2)': '⭐ Free entry (2)', '⭐ כניסה חופשית (3)': '⭐ Free entry (3)', 'בכל ימי ההרקדות': 'on all dance nights', '📲 הוספה למסך הבית': '📲 Add to home screen', 'אין כניסות עדיין': 'No entries yet',
        // privacy
        'עודכן לאחרונה: 17.12.2026': 'Last updated: 17.12.2026', 'שימוש באפליקציה:': 'App usage:', 'הבנת היקף השימוש באפליקציה ושיפורה.': 'Understanding how much the app is used, and improving it.',
        'מתי וכמה פעמים האפליקציה נפתחה, לצורך סטטיסטיקה פנימית של המועדון. למי שמחובר הנתון נשמר לפי מספר הכרטיסייה ונמחק יחד איתה. למי שלא מחובר הוא נשמר לפי מזהה אקראי של המכשיר, בלי שם או טלפון.': 'When and how many times the app was opened, for the club’s internal statistics. If you are signed in it is kept by your card number and deleted together with the card. If you are not signed in it is kept by a random device identifier, with no name or phone.',
        'Cloudflare – שרת קטן לשליחת קודי אימות והתראות ולספירת כניסות לאפליקציה.': 'Cloudflare – a small server that sends verification codes and notifications and counts app openings.',
        'עודכן לאחרונה: 3.12.2026': 'Last updated: 3.12.2026', 'עודכן לאחרונה: 6.12.2026': 'Last updated: 6.12.2026', 'עודכנה לאחרונה: 2.12.2026': 'Last updated: 2.12.2026',
        'בעל מאגר המידע והאחראי עליו: גדי ביטון – מחול ישראלי. מסירת הפרטים נעשית מרצונך, ואינה חובה לפי חוק. בלי שם וטלפון לא נוכל לנהל עבורך כרטיסייה.': 'Database owner and controller: Gadi Bitton – Israeli Dance. Providing your details is voluntary and not required by law. Without a name and phone number we cannot keep a punch card for you.',
        'מסמך זה מתאר כיצד האפליקציה "מחול ישראלי – גדי ביטון" (להלן: "האפליקציה"), הזמינה בכתובת club.gadibitton.co.il, אוספת ומשתמשת במידע. האפליקציה משמשת לניהול חברי מועדון, תשלומים וכניסה לאירועים.': 'This document describes how the "Machol Israeli – Gadi Bitton" app ("the app"), available at club.gadibitton.co.il, collects and uses information. The app is used to manage club members, payments and event entry.',
        'איזה מידע נאסף': 'What information is collected', 'פרטי חבר:': 'Member details:', 'שם מלא, מספר טלפון, כתובת דוא"ל, ארץ ויישוב מגורים, תאריך לידה, ימי ריקוד ותמונה, כפי שהחבר מזין בטופס ההרשמה.': 'Full name, phone number, email address, country and city of residence, date of birth, dancing days and photo, as entered by the member in the registration form.',
        'פרטי אורח:': 'Guest details:', 'שם מלא בלבד.': 'Full name only.', 'פעילות במועדון:': 'Club activity:', 'רישום כניסות לאירועים, תשלומים ומנויים, ויומן שינויים בפרטי החברים.': 'Event entries, payments and memberships, and a log of changes to member details.',
        'מידע טכני:': 'Technical information:', 'מזהה אנונימי של המכשיר לצורך התחברות לשירות, והגדרות מקומיות במכשיר.': 'An anonymous device identifier for signing in to the service, and local settings on the device.', 'התראות:': 'Notifications:',
        'אם הפעלת התראות בפעמון, נשמרת כתובת טכנית של הדפדפן לקבלת ההתראות (בלי שם או טלפון), ואם הזדהית, גם מספר הכרטיסייה. אפשר לכבות בכל עת באותו פעמון.': 'If you turned on notifications with the bell, a technical browser address for receiving them is stored (no name or phone), and if you are identified, also your card number. You can turn them off any time with the same bell.',
        'הצבעה במצעד הריקודים:': 'Dance contest voting:', 'ההצבעה לחברי מועדון בלבד. נשמרים שם, טלפון, עיר ודוא"ל (לא חובה) והריקודים שבחרת. הטלפון משמש לאימות בקוד חד-פעמי ב-SMS ולמניעת הצבעה כפולה.': 'Voting is for club members only. We keep name, phone, city, email (optional) and the dances you chose. The phone is used for a one-time SMS code and to prevent double voting.',
        'הרשאות במכשיר': 'Device permissions', 'מצלמה:': 'Camera:', 'לסריקת קוד QR בכניסה ולצילום תמונת פרופיל. התמונות מהסריקה אינן נשמרות.': 'To scan a QR code at the entrance and take a profile photo. Scan images are not stored.', 'לזיהוי תג בכניסה, אם המכשיר תומך בכך.': 'To identify a tag at the entrance, if the device supports it.',
        'לשם מה משתמשים במידע': 'What the information is used for', 'זיהוי חברים ורישום כניסה לאירועים.': 'Identifying members and recording event entry.', 'ניהול תשלומים ומנויים והפקת דוחות למארגן המועדון.': 'Managing payments and memberships and producing reports for the club organizer.',
        'יצירת קשר עם חברים בנוגע לפעילות המועדון.': 'Contacting members about club activity.', 'איננו מוכרים מידע לצדדים שלישיים ואיננו משתמשים בו לפרסום.': 'We do not sell information to third parties and do not use it for advertising.', 'איננו מוכרים מידע לצדדים שלישיים. נשלח עדכונים ודיוור רק למי שאישר זאת (בתיבת האישור בטופס ההרשמה למועדון), ואפשר להסיר את ההסכמה בכל עת: SMS בפרופיל תחת "רשימות דיוור", התראות בפעמון, וואטסאפ ביציאה מהרשימה בתוך וואטסאפ, או בפנייה אלינו.': 'We do not sell information to third parties. We send updates and marketing only to those who agreed (with the checkbox in the club registration form), and you can withdraw at any time: SMS in your profile under "Mailing lists", notifications with the bell, WhatsApp by leaving the list inside WhatsApp, or by contacting us.',
        'היכן המידע נשמר': 'Where the information is stored', 'המידע נשמר בשירות Google Firebase (Cloud Firestore) של חברת Google. הגישה למידע מוגבלת לפי כללי אבטחה, והתקשורת מוצפנת (HTTPS).': "The information is stored in Google's Firebase (Cloud Firestore) service. Access is restricted by security rules, and communication is encrypted (HTTPS).",
        'שיתוף מידע': 'Sharing information', 'המידע נגיש למארגן המועדון ולצוות שלו בלבד. ספקי שירות שמעבדים מידע עבורנו לצורך הפעלת השירות בלבד:': 'The information is available only to the club organizer and team. Service providers that process information for us, only to run the service:',
        'Google (Firebase) – אחסון המידע והתחברות.': 'Google (Firebase) – data storage and sign-in.', 'Cloudflare – שרת קטן לשליחת קודי אימות והתראות.': 'Cloudflare – a small server for sending verification codes and notifications.', 'ספק SMS (Micropay) – שליחת קודי אימות בהרשמה, בכניסה ובהצבעה למצעד.': 'SMS provider (Micropay) – sending verification codes for registration, sign-in and contest voting.',
        'האפליקציה מציגה גם תוכן של צד שלישי: סרטוני יוטיוב (במצב פרטיות מוגבר, youtube-nocookie), גופנים של Google Fonts, ושידור חי של תחנת רדיו רוקדים. השידור מתחבר רק אחרי לחיצה על כפתור הרדיו. שירותים אלה עשויים לקבל את כתובת ה-IP של המכשיר בזמן הצפייה או ההאזנה. לא נעביר מידע לגורם אחר, אלא אם נידרש לכך על פי דין.': 'The app also shows third-party content: YouTube videos (privacy-enhanced mode, youtube-nocookie), Google Fonts, and a live broadcast from the station Radio HaRokdim. The broadcast connects only after you tap the radio button. These services may receive the device IP address while viewing or listening. We will not pass information to anyone else unless required by law.',
        'שמירה ומחיקה': 'Retention and deletion', 'המידע נשמר כל עוד החבר פעיל במועדון. ניתן לבקש עיון, תיקון או מחיקה של המידע האישי בכל עת, בפנייה לפרטי הקשר שלהלן.': 'Information is kept while the member is active in the club. You may request access, correction or deletion of your personal information at any time, using the contact details below.',
        'בקשה למחיקת חשבון ונתונים': 'Requesting deletion of account and data',
        'ניתן למחוק את הכרטיסייה בעצמך, בתוך האפליקציה: "פרופיל" ← "יציאה מהמועדון ומחיקת הכרטיס". המחיקה מסירה מיד את השם, הטלפון, המייל, תאריך הלידה, התמונה והיסטוריית הכניסות. כרטיס שנותרה בו יתרת כניסות שנרכשה בתשלום מוסר ממך מיד, אך הפרטים נשמרים אצל הצוות עד להסדרת היתרה, ואז נמחקים סופית. רישומי תשלום וכניסה כלליים, שאינם כוללים פרטים מזהים, עשויים להישמר לצורכי הנהלת חשבונות.': 'You can delete your card yourself in the app: "Profile" → "Leave the club and delete my card". This immediately removes your name, phone, email, date of birth, photo and entry history. A card that still has paid entries is removed from you immediately, but the details are kept by the team until the balance is settled, and then permanently deleted. General payment and entry records without identifying details may be kept for bookkeeping.',
        'אפשר גם לשלוח בקשה למייל info@gadibitton.co.il מהמספר או המייל שנרשמת איתם, או לפנות לצוות בהרקדה. הבקשה תטופל ללא עיכוב בלתי סביר.': 'You can also email a request to info@gadibitton.co.il from the phone number or email you registered with, or talk to the team at a dance night. Requests are handled without undue delay.',
        'ילדים': 'Children', 'האפליקציה מיועדת למארגן המועדון ולחבריו. אם חבר הוא קטין, ההרשמה נעשית באחריות הורהו או אפוטרופוסו.': "The app is intended for the club organizer and its members. If a member is a minor, registration is the responsibility of their parent or guardian.",
        'שינויים במדיניות': 'Changes to this policy', 'ייתכנו עדכונים במסמך זה. הגרסה העדכנית תפורסם בכתובת זו.': 'This document may be updated. The current version will be published at this address.', 'יצירת קשר': 'Contact', 'לשאלות ולבקשות בנושא פרטיות: info@gadibitton.co.il': 'Privacy questions and requests: info@gadibitton.co.il',
        // accessibility
        'הצהרת נגישות · מחול ישראלי': 'Accessibility statement · Israeli Dance',
        'מועדון מחול ישראלי של גדי ביטון רואה חשיבות רבה במתן שירות שוויוני לכל הלקוחות, ופועל כדי שהאפליקציה והאתר club.gadibitton.co.il יהיו נגישים לאנשים עם מוגבלות, בהתאם לחוק שוויון זכויות לאנשים עם מוגבלות, התשנ"ח-1998, ולתקנות שוויון זכויות לאנשים עם מוגבלות (התאמות נגישות לשירות), התשע"ג-2013.': "Gadi Bitton's Israeli Dance Club is committed to equal service for all customers, and works to make the app and the website club.gadibitton.co.il accessible to people with disabilities, under Israel's Equal Rights for Persons with Disabilities Law, 1998, and the Equal Rights for Persons with Disabilities (Service Accessibility Adjustments) Regulations, 2013.",
        'רמת הנגישות': 'Accessibility level', 'האפליקציה הותאמה לדרישות התקן הישראלי ת"י 5568, המבוסס על הנחיות WCAG 2.0 של ארגון W3C, ברמה AA, ככל שהדבר אפשרי.': 'The app was adapted to the requirements of Israeli Standard IS 5568, based on the W3C WCAG 2.0 guidelines, at level AA, as far as possible.',
        'מה עשינו כדי להנגיש': 'What we did', 'האתר כתוב בעברית ומוגדר כך שקוראי מסך יקראו אותו בשפה הנכונה ובכיוון הנכון (מימין לשמאל).': 'The site declares its language and direction so screen readers read it correctly (Hebrew right-to-left, English left-to-right).',
        'אפשר להגדיל את התצוגה בטלפון ובמחשב (צביטה או Ctrl ו-+) בלי שהתוכן ייפגע.': 'You can zoom in on phones and computers (pinch, or Ctrl and +) without losing content.', 'ניגודיות צבעים בין טקסט לרקע לפי דרישות התקן.': 'Text and background colors meet the standard contrast requirements.',
        'אפשר לנווט בכל הכפתורים והקישורים במקלדת, ומסגרת אדומה ברורה מסמנת היכן נמצאים.': 'All buttons and links can be reached with the keyboard, and a clear red outline shows where you are.', 'לכל הכפתורים, התמונות ושדות הטופס יש תיאור טקסטואלי שקוראי מסך מקריאים.': 'All buttons, images and form fields have text descriptions that screen readers read.',
        'הודעות שגיאה בטופס ההרשמה מוקראות אוטומטית לקוראי מסך.': 'Error messages in the registration form are announced automatically to screen readers.', 'מי שהגדיר בטלפון "הפחתת תנועה" לא יראה אנימציות.': 'If "Reduce motion" is set on your phone, animations are turned off.', 'הגופן קריא ובגודל נוח, ומבנה העמודים קבוע וברור.': 'The font is readable and comfortably sized, and the page structure is consistent and clear.',
        'חלקים שעדיין אינם נגישים במלואם': 'Parts not yet fully accessible', 'סרטוני יוטיוב בקטלוג "הריקודים שלי" מוצגים מתוך יוטיוב, וכתוביות או תיאור קולי תלויים בסרטון עצמו.': 'YouTube videos in the "My dances" catalog are shown from YouTube; captions or audio description depend on each video.',
        'תוכן חיצוני שמקושר מהאפליקציה (פייסבוק, וואטסאפ, אתרי פסטיבלים) אינו בשליטתנו.': 'External content linked from the app (Facebook, WhatsApp, festival websites) is not under our control.',
        'אנחנו ממשיכים לשפר את הנגישות. אם נתקלת בקושי, נשמח לשמוע ולתקן.': "We keep improving accessibility. If you run into a difficulty, we'd be glad to hear and fix it.", 'נגישות ההרקדות במקום': 'Accessibility at the dance venues',
        'בכל מקומות ההרקדה – אולם לב הפארק ברעננה, מרכז הספורט בכפר המכביה ומרכז הספורט באוניברסיטת תל אביב – יש חניית נכים והגישה לאולם נגישה.': "All dance venues – Lev HaPark Hall in Ra'anana, the Kfar HaMaccabiah Sports Center and the Tel Aviv University Sports Center – have disabled parking and accessible entry to the hall.",
        'לכל שאלה או צורך מיוחד לפני ההגעה, אפשר לפנות אלינו ונשמח לעזור.': 'For any question or special need before you come, contact us and we will gladly help.', 'עודכנה לאחרונה: 3.12.2026': 'Last updated: 3.12.2026',
        'פנייה בנושא נגישות': 'Accessibility contact', 'רכז/ת נגישות:': 'Accessibility coordinator:', 'צוות מחול ישראלי': 'The Israeli Dance team', 'טלפון / וואטסאפ:': 'Phone / WhatsApp:', 'דוא"ל:': 'Email:', 'נשתדל לענות לכל פנייה בהקדם האפשרי.': 'We will try to answer every request as soon as possible.'
    };
    // Hebrew names → English (instructors, places) and short words used inside composed texts.
    const PHRASES = [
        ['אולם לב הפארק, יאיר שטרן 3, רעננה', "Lev HaPark Hall, 3 Yair Stern St, Ra'anana"], ['לב הפארק, יאיר שטרן 3, רעננה', "Lev HaPark, 3 Yair Stern St, Ra'anana"],
        ['מרכז הספורט, אוניברסיטת תל אביב', 'Sports Center, Tel Aviv University'], ['מרכז הספורט, כפר המכביה', 'Sports Center, Kfar HaMaccabiah'],
        ['חניה חינם · חניון חיצוני שער 9 | חניון פנימי דרך שער 4', 'Free parking · outdoor lot at gate 9 | inner lot via gate 4'],
        ['חניה חינם במלון הכפר ובחניון מרכז הספורט · יש להביא את פתק החניה לקופה', "Free parking at the hotel and the sports center lot · bring the parking ticket to the cashier"],
        ['חניה חינם בחניון מרכז הספורט ובחניון המלון · יש להביא את פתק החניה לקופה', 'Free parking at the sports center and hotel lots · bring the parking ticket to the cashier'],
        ['חניה בשפע', 'Plenty of parking'], ['חניה חינם', 'Free parking'], ['גדי ביטון · ורדית חדד · הילה בר · גלית שם טוב', 'Gadi Bitton · Vardit Hadad · Hila Bar · Galit Shem Tov'],
        ['אוניברסיטת ת״א', 'Tel Aviv University'], ['אונ׳ ת״א', 'TAU'], ['כפר המכביה', 'Kfar HaMaccabiah'], ['רעננה', "Ra'anana"], ['כרמיאל', 'Karmiel'], ['קלאב הוטל אילת', 'Club Hotel Eilat'],
        ['הרקדה עם גדי ביטון — יום', 'Folk dancing with Gadi Bitton —'], ['חוג ריקודי עם למתחילים — יום', 'Folk dance for beginners —'], ['הרקדת אומנים — חנוכה', 'Artists dance night — Hanukkah'], ['הרקדת חנוכה', 'Hanukkah dance night'],
        ['ריקודי עם שחיבר גדי ביטון', 'folk dances choreographed by Gadi Bitton'], ['כרטיסיות מכובדות', 'punch cards accepted'], ['אשראי או מזומן', 'card or cash'], ['המפגש הקרוב:', 'next session:'],
        ['כל יום', 'Every'], ['בשעה', 'at'], ['החל מ-', 'from '], ['כל שבוע', 'every week'], ['למפגש', 'per session'], ['הרקדת', 'Dance night'], ['יום', ''], ['מתוך', 'of'],
        ['ריקודים', 'dances'], ['נשארו', 'You have'], ['כניסות', 'entries left'], ['הערב', 'Tonight'], ['עד', 'until'],
        ['א׳', 'Sun'], ['ב׳', 'Mon'], ['ג׳', 'Tue'], ['ד׳', 'Wed'], ['ה׳', 'Thu'], ['ו׳', 'Fri'], ['ש׳', 'Sat'],
        ['מעגלים', 'Circles'], ['זוגות', 'Couples'], ['שורות', 'Lines'], ['חנוכה', 'Hanukkah'],
        ['מרקידים:', 'Dance leaders:'], ['גדי ביטון', 'Gadi Bitton'], ['ורדית חדד', 'Vardit Hadad'], ['הילה בר', 'Hila Bar'], ['גלית שם טוב', 'Galit Shem Tov'],
        ['יעל פרקש', 'Yael Farkash'], ['עופרה יחזקאל', 'Ofra Yehezkel'], ['אלמוג בן עמי', 'Almog Ben Ami'], ['אלמוג בין עמי', 'Almog Ben Ami'],
        ['רוקדים עם כוכבים', 'Dancing with the Stars'], ['נשף ריקודים עם זמרים', '- dance ball with live singers'], ['לב הפארק', 'Lev HaPark,'], ['לב הפארק רעננה', "Lev HaPark, Ra'anana"],
        ['מצעד הריקודים השנתי', 'The Annual Dance Contest'], ['בחרו את הריקודים האהובים עליכם השנה!', 'Choose your favorite dances of the year!'],
        ['החוג כבר פעיל — מצטרפים בכל שבוע', 'The class is already running — join any week'], ['נשף סוף שנה בכפר המכביה', 'End-of-year dance ball at Kfar HaMaccabiah'], ['מרכז הספורט, אוניברסיטת ת״א', 'Sports Center, Tel Aviv University'], ['מצעד הריקודים', 'The Dance Contest'], ['מרקידים אורחים', 'Guest dance leaders'],
        ['ינואר', 'January'], ['פברואר', 'February'], ['מרץ', 'March'], ['אפריל', 'April'], ['מאי', 'May'], ['יוני', 'June'], ['יולי', 'July'], ['אוגוסט', 'August'], ['ספטמבר', 'September'], ['אוקטובר', 'October'], ['נובמבר', 'November'], ['דצמבר', 'December']
    ].concat(Object.entries(DAYS));
    const RULES = [
        [/^נשארו (\d+) כניסות$/, 'You have $1 entries left'],
        [/^(\d+) ריקודי עם שחיבר גדי ביטון$/, '$1 folk dances choreographed by Gadi Bitton'],
        [/^(\d+) ריקודים$/, '$1 dances'],
        [/^הרקדת (\S+)$/, (m, d) => (DAYS[d] || d) + ' dance night'],
        [/^עד (\d+) (אנשים|אדם) · בימי (.+)$/, (m, n, x, days) => 'Up to ' + n + (n === '1' ? ' person' : ' people') + ' · on ' + days.split(', ').map(d => DAYS[d] || d).join(', ')]
    ];

    const HEB = /[֐-׿]/;
    const norm = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const phraseRe = PHRASES.slice().sort((a, b) => b[0].length - a[0].length)
        .map(([he, en]) => [new RegExp('(^|[^\\u0590-\\u05FF])' + esc(he) + '(?![\\u0590-\\u05FF])', 'g'), en]);
    function translate(s) {
        const n = norm(s);
        if (!n || !HEB.test(n)) return null;
        if (EXACT[n] !== undefined) return EXACT[n];
        for (const [re, rep] of RULES) if (re.test(n)) return n.replace(re, rep);
        let out = n;
        for (const [re, en] of phraseRe) out = out.replace(re, (m, pre) => pre + en);
        out = out.replace(/\s+/g, ' ').replace(/\s+([,.:])/g, '$1').trim();
        if (!HEB.test(out)) return out;
        if (window.LANDING_EN && window.LANDING_EN.tr) { const t = window.LANDING_EN.tr(n, true); if (t && !HEB.test(t)) return t; }
        return null;
    }
    window.I18N.tr = s => translate(s) || s;

    // ---------------- apply to the page (and to anything added later) ----------------
    const done = new WeakMap();
    let forceAll = false; // re-try texts that stayed Hebrew (after the dance-site translator loaded)
    function doText(node) {
        const v = node.nodeValue;
        if ((!forceAll && done.get(node) === v) || !HEB.test(v)) return;
        const t = translate(v);
        if (t != null) {
            const lead = /^\s*/.exec(v)[0], trail = /\s*$/.exec(v)[0];
            node.nodeValue = lead + t + trail;
        }
        done.set(node, node.nodeValue);
    }
    const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
    function doEl(el) {
        for (const a of ATTRS) {
            const v = el.getAttribute && el.getAttribute(a);
            if (v && HEB.test(v)) { const t = translate(v); if (t != null) el.setAttribute(a, t); }
        }
    }
    function walk(root) {
        if (root.nodeType === 3) { if (!(root.parentElement && root.parentElement.closest('[data-no-i18n]'))) doText(root); return; }
        if (root.nodeType !== 1 || root.tagName === 'SCRIPT' || root.tagName === 'STYLE') return;
        if (root.closest && root.closest('[data-no-i18n], .dn-lyrics pre')) return; // lyrics stay Hebrew
        doEl(root);
        const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        let n;
        while ((n = tw.nextNode())) {
            if (n.nodeType === 1) { if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.matches('[data-no-i18n], .dn-lyrics pre, textarea')) continue; doEl(n); }
            else if (!(n.parentElement && n.parentElement.closest('[data-no-i18n], .dn-lyrics pre, textarea, script, style'))) doText(n);
        }
    }
    // dialogs from scripts (confirm/alert/prompt) — translate the message when it is known
    ['alert', 'confirm', 'prompt'].forEach(fn => {
        const orig = window[fn];
        if (typeof orig !== 'function') return;
        window[fn] = function (msg, ...rest) { return orig.call(window, msg != null ? (translate(msg) || msg) : msg, ...rest); };
    });

    const css = document.createElement('style');
    css.textContent = [
        // things drawn for right-to-left that must point the other way in English
        '[dir=ltr] .ev-back, [dir=ltr] .back-fab, [dir=ltr] .reg-back, [dir=ltr] .cb-arrow, [dir=ltr] .soon-arrow { transform: scaleX(-1); }',
        '[dir=ltr] .dn-row, [dir=ltr] .ev-card, [dir=ltr] .day-detail, [dir=ltr] .cal-ev, [dir=ltr] .ev-info b, [dir=ltr] .bg-good b, [dir=ltr] .recent-item { text-align: left; }',
        '[dir=ltr] [style*="text-align:right"] { text-align: left !important; }',
        '[dir=ltr] body, [dir=ltr] input, [dir=ltr] select, [dir=ltr] textarea { direction: ltr; }',
        '[dir=ltr] main:not(.screen) h2 { border-right: 0; border-left: 4px solid #c8202f; padding-left: 10px; padding-right: 0; }',
        '[dir=ltr] .dn-en { text-align: right; }'
    ].join('\n');
    document.head.appendChild(css);

    // dance-site translator (places, schedule slots, instructors) — only pages whose CSP allows it
    if (document.querySelector('meta[http-equiv="Content-Security-Policy"][content*="dance.gadibitton.co.il"]')) {
        const s = document.createElement('script');
        s.src = 'https://dance.gadibitton.co.il/js/landing-en.js';
        s.onload = () => { if (document.body) { forceAll = true; walk(document.body); forceAll = false; } };
        document.head.appendChild(s);
    }
    function start() {
        if (HEB.test(document.title)) { const t = translate(document.title); if (t) document.title = t; }
        walk(document.body);
        new MutationObserver(list => {
            for (const m of list) {
                if (m.type === 'characterData') doText(m.target);
                else if (m.type === 'attributes') doEl(m.target);
                else m.addedNodes.forEach(walk);
            }
        }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
        addToggle();
    }
    document.addEventListener('DOMContentLoaded', start);

    // ---------------- עב / EN button ----------------
    function addToggle() {
        const label = EN ? 'עב' : 'EN', aria = EN ? 'עברית' : 'English';
        // more buttons (e.g. in the bar that shows on scrolling)
        document.querySelectorAll('[data-lang-toggle]').forEach(x => { x.textContent = label; x.setAttribute('aria-label', aria); x.setAttribute('lang', EN ? 'he' : 'en'); x.addEventListener('click', () => setLang(EN ? 'he' : 'en')); });
        const own = document.getElementById('btn-lang');
        if (own) { own.textContent = label; own.setAttribute('aria-label', aria); own.setAttribute('lang', EN ? 'he' : 'en'); own.addEventListener('click', () => setLang(EN ? 'he' : 'en')); return; }
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'lang-fab'; b.textContent = label; b.setAttribute('aria-label', aria); b.setAttribute('lang', EN ? 'he' : 'en'); b.setAttribute('data-no-i18n', '');
        b.style.cssText = 'position:fixed;bottom:16px;left:16px;z-index:50;background:#141414;color:#fff;border:2px solid #c9a24a;border-radius:999px;padding:8px 14px;font:700 .95rem Assistant,Arial,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)';
        b.addEventListener('click', () => setLang(EN ? 'he' : 'en'));
        document.body.appendChild(b);
    }
})();
