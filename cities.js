// dateField(): a birth date that is typed (31/12/1980) or picked from the calendar button.
// Country + city fields: type two letters and pick the city (register.html, and the member form in admin.html).
// Localities: Israel's official list on data.gov.il (2026-12). A town must be one on this list (cityName); add a missing one here.
(function () {
    const CITIES = 'אבו גוש|אבו סנאן|אבו קרינאת (יישוב)|אבו תלול|אבטין|אבטליון|אביאל|אביבים|אביגדור|אביגיל|אביה|אביחיל|אביטל|אביעזר|אבירים|אבן יהודה|אבן מנחם|אבן ספיר|אבן שמואל|אבני איתן|אבני חפץ|אבשלום|אדורה|אדוריים|אדירים|אדמית|אדרת|אובנת|אודים|אודם|אוהד|אום אל-פחם|אום אל-קוטוף|אום בטין|אומן|אומץ|אופקים|אור הגנוז|אור הנר|אור יהודה|אור עקיבא|אורה|אורות|אורטל|אורים|אורנים|אורנית|אושה|אזור|אחווה|אחוזם|אחוזת ברק|אחיה|אחיהוד|אחיטוב|אחיסמך|אחיעזר|איבי הנחל|איבים|אייל|איילת השחר|אילון|אילות|אילניה|אילת|אירוס|איתמר|איתן|איתנים|אכסאל|אל סייד|אל-עזי|אל-עריאן|אל-רום|אלומה|אלומות|אלון|אלון הגליל|אלון מורה|אלון שבות|אלוני אבא|אלוני הבשן|אלוני יצחק|אלונים|אלי-עד|אליאב|אליכין|אליפז|אליפלט|אליקים|אלישיב|אלישמע|אלמגור|אלמוג|אלעד|אלעזר|אלפי מנשה|אלקוש|אלקנה|אמונים|אמירים|אמנון|אמציה|אניעם|אסיף|אספר|אעבלין|אפיק|אפיקים|אפק|אפרת|ארבל|ארגמן|ארז|אריאל|ארסוף|אשבול|אשבל|אשדוד|אשדות יעקב (איחוד)|אשדות יעקב (מאוחד)|אשחר|אשכולות|אשל הנשיא|אשלים|אשקלון|אשרת|אשתאול|אתגר|באקה אל-גרביה|באר אורה|באר גנים|באר טוביה|באר יעקב|באר מילכה|באר שבע|בארות יצחק|בארותיים|בארי|בוסתן הגליל|בועיינה-נוג\'ידאת|בוקעאתא|בורגתה|בחן|בטחה|ביצרון|ביר אל-מכסור|ביר הדאג\'|ביריה|בית אורן|בית אל|בית אלעזרי|בית אלפא|בית אריה|בית ברל|בית ג\'ן|בית גוברין|בית גמליאל|בית דגן|בית הגדי|בית הלוי|בית הלל|בית העמק|בית הערבה|בית השיטה|בית זיד|בית זית|בית זרע|בית חוגלה|בית חורון|בית חירות|בית חלקיה|בית חנן|בית חנניה|בית חשמונאי|בית יהושע|בית יוסף|בית ינאי|בית יצחק-שער חפר|בית יתיר|בית לחם הגלילית|בית מאיר|בית נחמיה|בית ניר|בית נקופה|בית עובד|בית עוזיאל|בית עזרא|בית עריף|בית צבי|בית קמה|בית קשת|בית רבן|בית רימון|בית שאן|בית שמש|בית שערים|בית שקמה|ביתן אהרן|ביתר עילית|בלפוריה|בן זכאי|בן עמי|בן שמן (כפר נוער)|בן שמן (מושב)|בני ברק|בני דקלים|בני דרום|בני דרור|בני יהודה|בני נצרים|בני עטרות|בני עי"ש|בני ציון|בני ראם|בניה|בנימינה-גבעת עדה|בסמ"ה|בסמת טבעון|בענה|בצרה|בצת|בקוע|בקעות|בר גיורא|בר יוחאי|בר כוכבא|ברוכין|ברור חיל|ברוש|ברוש הבקעה|ברכה|ברכיה|ברעם|ברק|ברקאי|ברקן|ברקת|בת הדר|בת חן|בת חפר|בת ים|בת עין|בת שלמה|בתרון|ג\'דיידה-מכר|ג\'ולס|ג\'לג\'וליה|ג\'סר א-זרקא|ג\'ש (גוש חלב)|ג\'ת|גאולי תימן|גאולים|גאליה|גבולות|גבים|גבע|גבע בנימין|גבע כרמל|גבעולים|גבעון החדשה|גבעות|גבעות בר|גבעות הרואה|גבעות עדן|גבעת אבני|גבעת אלה|גבעת ברנר|גבעת השלושה|גבעת זאב|גבעת ח"ן|גבעת חיים (איחוד)|גבעת חיים (מאוחד)|גבעת יואב|גבעת יערים|גבעת ישעיהו|גבעת כ"ח|גבעת ניל"י|גבעת עוז|גבעת שמואל|גבעת שמש|גבעת שפירא|גבעתי|גבעתיים|גברעם|גבת|גדות|גדיש|גדעונה|גדרה|גודר|גונן|גורן|גורנות הגליל|גזית|גזר|גיאה|גיבתון|גיזו|גילון|גילת|גינוסר|גיניגר|גינתון|גיתה|גיתית|גלאון|גלגל|גליל ים|גלעד (אבן יצחק)|גמזו|גן הדרום|גן השומרון|גן חיים|גן יאשיה|גן יבנה|גן נר|גן שורק|גן שלמה|גן שמואל|גנות|גנות הדר|גני הדר|גני טל|גני יוחנן|גני מודיעין|גני עם|גני תקווה|גנים|געש|געתון|גפן|גרופית|גשור|גשר|גשר הזיו|גת (קיבוץ)|גת רימון|דאלית אל-כרמל|דבורה|דבוריה|דביר|דברת|דגניה א\'|דגניה ב\'|דוב"ב|דולב|דור|דורות|דחי|דייר אל-אסד|דייר חנא|דייר ראפאת|דימונה|דישון|דליה|דלתון|דמיידה|דן|דפנה|דקל|דריג\'את|האון|הבונים|הגושרים|הדר עם|הוד השרון|הודיה|הודיות|הושעיה|הזורע|הזורעים|החותרים|היוגב|הילה|המעפיל|הסוללים|העוגן|הר אדר|הר בזק|הר גילה|הר עמשא|הראל|הרדוף|הרצליה|הררית|ורד יריחו|ורדון|זבדיאל|זוהר|זיקים|זיתן|זכרון יעקב|זכריה|זמר|זמרת|זנוח|זרועה|זרזיר|זרחיה|ח\'ואלד|חבצלת השרון|חבר|חברון|חגור|חגי|חגלה|חד-נס|חדיד|חדרה|חוג\'ייראת (ד\'הרה)|חולדה|חולון|חולית|חולתה|חומש|חוסן|חוסנייה|חופית|חוקוק|חורה|חורפיש|חורשים|חזון|חיבת ציון|חיננית|חיפה|חירות|חלוץ|חלץ|חמאם|חמד|חמדיה|חמדת|חמרה|חניאל|חניתה|חנתון|חספין|חפץ חיים|חפצי-בה|חצב|חצבה|חצור הגלילית|חצור-אשדוד|חצרים|חרב לאת|חרוצים|חריש|חרמש|חרשה|חרשים|חשמונאים|טבריה|טובא-זנגריה|טורעאן|טייבה|טייבה (בעמק)|טירה|טירת יהודה|טירת כרמל|טירת צבי|טל מנשה|טל שחר|טל-אל|טללים|טלמון|טמרה|טמרה (יזרעאל)|טנא|טפחות|יאנוח-ג\'ת|יבול|יבנאל|יבנה|יגור|יגל|יד בנימין|יד השמונה|יד חנה|יד מרדכי|יד נתן|יד רמב"ם|ידידה|יהוד-מונוסון|יהל|יובל|יובלים|יודפת|יונדב|יונתן|יושיביה|יזרעאל|יחיעם|יטבתה|ייט"ב|יכיני|ינוב|ינון|יסוד המעלה|יסודות|יסעור|יעד|יעל|יעף|יערה|יפיע|יפית|יפעת|יפתח|יצהר|יציץ|יקום|יקיר|יקנעם (מושבה)|יקנעם עילית|יראון|ירדנה|ירוחם|ירושלים|ירחיב|ירכא|ירקונה|ישע|ישעי|ישרש|יתד|כאבול|כאוכב אבו אל-היג\'א|כברי|כדורי|כדים|כדיתה|כוכב השחר|כוכב יאיר-צור יגאל|כוכב יעקב|כוכב מיכאל|כורזים|כחל|כחלה|כיסופים|כישור|כליל|כלנית|כמאנה|כמהין|כמון|כנות|כנף|כנפי שחר|כנרת (מושבה)|כנרת (קבוצה)|כסיפה|כסלון|כסרא-סמיע|כעביה-טבאש-חג\'אג\'רה|כפר אביב|כפר אדומים|כפר אוריה|כפר אחים|כפר ביאליק|כפר ביל"ו|כפר בלום|כפר בן נון|כפר ברא|כפר ברוך|כפר גדעון|כפר גלים|כפר גליקסון|כפר גלעדי|כפר דניאל|כפר האורנים|כפר החורש|כפר המכבי|כפר הנגיד|כפר הנוער הדתי|כפר הנשיא|כפר הס|כפר הרא"ה|כפר הרי"ף|כפר ויתקין|כפר ורבורג|כפר ורדים|כפר זוהרים|כפר זיתים|כפר חב"ד|כפר חושן|כפר חיטים|כפר חיים|כפר חנניה|כפר חסידים א\'|כפר חסידים ב\'|כפר חרוב|כפר טרומן|כפר יאסיף|כפר ידידיה|כפר יהושע|כפר יונה|כפר יחזקאל|כפר יעבץ|כפר כמא|כפר כנא|כפר מונש|כפר מימון|כפר מל"ל|כפר מנדא|כפר מנחם|כפר מסריק|כפר מצר|כפר מרדכי|כפר נטר|כפר סאלד|כפר סבא|כפר סילבר|כפר סירקין|כפר עבודה|כפר עזה|כפר עציון|כפר פינס|כפר קאסם|כפר קיש|כפר קרע|כפר ראש הנקרה|כפר רוזנואלד (זרעית)|כפר רופין|כפר רות|כפר שמאי|כפר שמואל|כפר שמריהו|כפר תבור|כפר תפוח|כרכום|כרם ביבנה (ישיבה)|כרם בן זמרה|כרם בן שמן|כרם מהר"ל|כרם רעים|כרם שלום|כרמי יוסף|כרמי עוז|כרמי צור|כרמי קטיף|כרמיאל|כרמיה|כרמים|כרמל|לבון|לביא|לבנים|להב|להבות הבשן|להבות חביבה|להבים|לוד|לוזית|לוחמי הגיטאות|לוטם|לוטן|לח"י|לימן|לכיש|לפיד|לפידות|לקיה|לשם|מאור|מאיר שפיה|מבוא ביתר|מבוא דותן|מבוא חורון|מבוא חמה|מבוא מודיעים|מבואות ים|מבואות יריחו|מבועים|מבטחים|מבקיעים|מבשרת ציון|מג\'ד אל-כרום|מג\'דל שמס|מגאר|מגדים|מגדל|מגדל העמק|מגדל עוז|מגדלים|מגידו|מגל|מגן|מגן שאול|מגרון|מגשימים|מדרך עוז|מדרשת בן גוריון|מדרשת רופין|מודיעין עילית|מודיעין-מכבים-רעות|מולדת|מוצא עילית|מוקייבלה|מורן|מורשת|מזור|מזכרת בתיה|מזרע|מזרעה|מחולה|מחנה הילה|מחנה טלי|מחנה יהודית|מחנה יוכבד|מחנה יפה|מחנה יתיר|מחנה מרים|מחנה תל נוף|מחניים|מחסיה|מטולה|מטע|מי עמי|מיטב|מיטל|מייסר|מיצר|מירב|מירון|מישר|מיתר|מכורה|מכחול|מכמורת|מכמנים|מלאה|מלאכי השלום|מלילות|מלכיה|מנוחה|מנוף|מנות|מנחמיה|מנרה|מנשית זבדה|מסד|מסדה|מסילות|מסילת ציון|מסלול|מסעדה|מסעודין אל-עזאזמה|מעברות|מעגלים|מעגן|מעגן מיכאל|מעוז|מעוז חיים|מעון|מעונה|מעיליא|מעין ברוך|מעין צבי|מעלה אדומים|מעלה אפרים|מעלה גלבוע|מעלה גמלא|מעלה החמישה|מעלה לבונה|מעלה מכמש|מעלה עירון|מעלה עמוס|מעלות-תרשיחא|מענית|מעש|מפלסים|מצובה|מצוקי ארץ|מצליח|מצפה|מצפה אבי"ב|מצפה אילן|מצפה זיף|מצפה יריחו|מצפה נטופה|מצפה רמון|מצפה שלם|מצר|מקווה ישראל|מרגליות|מרום גולן|מרחב עם|מרחביה (מושב)|מרחביה (קיבוץ)|מרכז שפירא|משאבי שדה|משגב דב|משגב עם|משהד|משואה|משואות יצחק|משכיות|משמר איילון|משמר דוד|משמר הירדן|משמר הנגב|משמר העמק|משמר השבעה|משמר השרון|משמר יהודה|משמרות|משמרת|משען|מתן|מתת|מתתיהו|נאות גולן|נאות הכיכר|נאות מרדכי|נאות סמדר|נאעורה|נבטים|נגבה|נגוהות|נהורה|נהלל|נהריה|נוב|נוגה|נוה צוף|נווה|נווה אבות|נווה אור|נווה אטי"ב|נווה אילן|נווה איתן|נווה גדיד|נווה דניאל|נווה זוהר|נווה זיו|נווה חריף|נווה ים|נווה ימין|נווה ירק|נווה מבטח|נווה מיכאל|נווה שלום|נועה|נועם|נוף איילון|נוף הגליל|נופי פרת|נופים|נופית|נופך|נוקדים|נורדיה|נורית|נזר שומרון|נחושה|נחל עוז|נחלה|נחליאל|נחלים|נחם|נחף|נחשולים|נחשון|נחשונים|נטועה|נטור|נטע|נטעים|נטף|ניין|ניל"י|ניצן|ניצן ב\'|ניצנה (קהילת חינוך)|ניצני סיני|ניצני עוז|ניצנים|ניר אליהו|ניר בנים|ניר גלים|ניר דוד (תל עמל)|ניר ח"ן|ניר יפה|ניר יצחק|ניר ישראל|ניר משה|ניר עוז|ניר עם|ניר עציון|ניר עקיבא|ניר צבי|נירים|נירית|נמרוד|נס הרים|נס עמים|נס ציונה|נעורים|נעלה|נעמ"ה|נען|נערן|נצר חזני|נצר סרני|נצרת|נריה|נשר|נתיב הגדוד|נתיב הל"ה|נתיב העשרה|נתיב השיירה|נתיבות|נתניה|סאג\'ור|סאסא|סביון|סגולה|סואעד (חמירה)|סולם|סוסיה|סופה|סח\'נין|סחלב|סלמה|סלעית|סמר|סנסנה|סעד|סעוה|סער|ספיר|סתריה|ע\'ג\'ר|עבדון|עברון|עגור|עדי|עדי עד|עדנים|עוזה|עוזייר|עולש|עומר|עופר|עופרה|עוצם|עוקבי (בנו עוקבה)|עזוז|עזר|עזריאל|עזריה|עזריקם|עטרת|עיבל|עידן|עיילבון|עיינות|עילוט|עין איילה|עין אל-אסד|עין גב|עין גדי|עין דור|עין הבשור|עין הוד|עין החורש|עין המפרץ|עין הנצי"ב|עין העמק|עין השופט|עין השלושה|עין ורד|עין זיוון|עין חוד|עין חצבה|עין חרוד (איחוד)|עין חרוד (מאוחד)|עין יהב|עין ייט"ב|עין יעקב|עין כרם-בי"ס חקלאי|עין כרמל|עין מאהל|עין נקובא|עין עירון|עין צורים|עין קנייא|עין ראפה|עין שמר|עין שריד|עין תמר|עינת|עיר אובות|עכו|עלומים|עלי|עלי זהב|עלמה|עלמון|עמוקה|עמיחי|עמינדב|עמיעד|עמיעוז|עמיקם|עמיר|עמנואל|עמקה|ענב|עספיא|עפולה|עץ אפרים|עצמון שגב|עראבה|עראמשה|ערב אל נעים|ערד|ערוגות|ערערה|ערערה-בנגב|עשהאל|עשרת|עתלית|עתניאל|פארן|פדואל|פדויים|פדיה|פוריה עילית|פוריה-כפר עבודה|פוריה-נווה עובד|פוריידיס|פורת|פטיש|פלך|פלמחים|פני חבר|פני קדם|פסגות|פסוטה|פעמי תש"ז|פצאל|פקיעין (בוקייעה)|פקיעין חדשה|פרדס חנה-כרכור|פרדסיה|פרוד|פרזון|פרי גן|פרשים|פתח תקווה|פתחיה|צאלים|צביה|צבעון|צובה|צוחר|צופיה|צופים|צופית|צופר|צוקי ים|צוקים|צור הדסה|צור יצחק|צור משה|צור נתן|צוריאל|צורית|ציפורי|צלפון|צנדלה|צפריה|צפרירים|צפת|צרופה|צרעה|קבוצת יבנה|קדומים|קדימה-צורן|קדם ערבה|קדמה|קדמת צבי|קדר|קדרון|קדרים|קוממיות|קורנית|קטורה|קיסריה|קלחים|קליה|קלנסווה|קלע|קציר|קצר א-סר|קצרין|קרית אונו|קרית ארבע|קרית אתא|קרית ביאליק|קרית גת|קרית טבעון|קרית ים|קרית יערים|קרית מוצקין|קרית מלאכי|קרית נטפים|קרית ענבים|קרית עקרון|קרית שלמה|קרית שמונה|קרן יער|קרני שומרון|קשת|ראמה|ראס אל-עין|ראס עלי|ראש העין|ראש פינה|ראש צורים|ראשון לציון|רבבה|רבדים|רביבים|רביד|רגבה|רגבים|רהט|רווחה|רוויה|רוח מדבר|רוחמה|רומאנה|רומת הייב|רועי|רותם|רחוב|רחובות|רחלים|ריחאניה|ריחן|ריינה|רימונים|רינתיה|רכסים|רם-און|רמות|רמות השבים|רמות מאיר|רמות מנשה|רמות נפתלי|רמלה|רמת גן|רמת דוד|רמת הכובש|רמת הנשיא טראמפ|רמת השופט|רמת השרון|רמת יוחנן|רמת ישי|רמת מגשימים|רמת צבי|רמת רזיאל|רמת רחל|רנן|רעים|רעננה|רקפת|רשפון|רשפים|רתמים|שא-נור|שאר ישוב|שבות רחל|שבי דרום|שבי ציון|שבי שומרון|שבלי-אום אל-גנם|שגב-שלום|שדה אילן|שדה אליהו|שדה אליעזר|שדה בוקר|שדה דוד|שדה ורבורג|שדה יואב|שדה יעקב|שדה יצחק|שדה משה|שדה נחום|שדה נחמיה|שדה ניצן|שדה עוזיהו|שדה צבי|שדות ים|שדות מיכה|שדי אברהם|שדי חמד|שדי תרומות|שדמה|שדמות דבורה|שדמות מחולה|שדרות|שואבה|שובה|שובל|שוהם|שומרה|שומריה|שוקדה|שורש|שורשים|שושנת העמקים|שזור|שחר|שחרות|שחרית|שיבולים|שיזף|שיטים|שייח\' דנון|שילה|שילת|שירה|שכניה|שלווה|שלווה במדבר|שלוחות|שלומי|שלומית|שמיר|שמעה|שמרת|שמשית|שני|שניר|שעב|שעל|שעלבים|שער אפרים|שער הגולן|שער העמקים|שער מנשה|שער שומרון|שפיים|שפיר|שפר|שפרעם|שקד|שקף|שרונה|שריגים (לי-און)|שריד|שרשרת|שתולה|שתולים|תאשור|תדהר|תובל|תומר|תושיה|תימורים|תירוש|תל אביב-יפו|תל יוסף|תל יצחק|תל מונד|תל עדשים|תל ציון|תל קציר|תל שבע|תל תאומים|תלם|תלמי אליהו|תלמי אלעזר|תלמי ביל"ו|תלמי יוסף|תלמי יחיאל|תלמי יפה|תלמים|תמרה|תמרת|תנובות|תעוז|תפרח|תקומה|תקוע|תראבין א-צאנע(ישוב)|תרום'.split('|');
    // Shown first when several names match
    const BIG = 'ירושלים|תל אביב-יפו|חיפה|ראשון לציון|פתח תקווה|אשדוד|נתניה|באר שבע|בני ברק|חולון|רמת גן|אשקלון|רחובות|בת ים|בית שמש|כפר סבא|הרצליה|חדרה|מודיעין-מכבים-רעות|נצרת|לוד|רמלה|רעננה|גבעתיים|הוד השרון|קרית אתא|קרית גת|קרית אונו|קרית מוצקין|קרית ביאליק|קרית ים|נהריה|ראש העין|רמת השרון|עפולה|אילת|עכו|טבריה|כרמיאל|נס ציונה|יבנה|אור יהודה|יהוד-מונוסון|צפת|גבעת שמואל|דימונה'.split('|');
    const ISO = 'AD AE AF AG AI AL AM AO AR AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GF GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MQ MR MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PR PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WS XK YE ZA ZM ZW'.split(' ');
    // Same letters however they are typed: קריית/קרית, פתח תקוה/תקווה, spaces, dashes and quotes
    const norm = s => String(s || '').replace(/[^\u05d0-\u05eaa-z0-9]/gi, '').replace(/יי/g, 'י').replace(/וו/g, 'ו');
    const KEYS = CITIES.map(norm);
    // The first part of a double name: יהוד → יהוד-מונוסון, תל אביב → תל אביב-יפו (only when one town starts that way)
    const HEADS = {};
    CITIES.forEach((c, i) => { if (c.includes('-')) { const h = norm(c.split('-')[0]); HEADS[h] = HEADS[h] === undefined ? i : -1; } });

    // What a person typed → the town's name as it is on the official list, or '' when it is not a town on the list.
    // Same letters however typed (קריית/קרית, spaces, dashes, quotes), "ק." for קרית, and "קיבוץ"/"מושב" in front.
    const SHORT = { 'תא': 'תל אביב-יפו', 'בש': 'באר שבע', 'רג': 'רמת גן', 'פת': 'פתח תקווה', 'ראשלצ': 'ראשון לציון', 'raanana': 'רעננה', 'שהם': 'שוהם' };
    window.cityName = function (typed) {
        const t = String(typed || '').trim();
        const tries = [t, t.replace(/^ק\s*[.']\s*/, 'קרית '), t.replace(/^(קיבוץ|מושב|קבוץ)\s+/, '')];
        const short = SHORT[norm(t).toLowerCase()]; if (short) return short;
        for (const x of tries) {
            const q = norm(x); if (q.length < 2) continue;
            const i = KEYS.indexOf(q); if (i >= 0) return CITIES[i];
            if (HEADS[q] >= 0) return CITIES[HEADS[q]];
        }
        return '';
    };

    function countries(select, value) {
        let he = null, shown = null;
        try {
            he = new Intl.DisplayNames(['he'], { type: 'region' });
            shown = window.I18N && I18N.en ? new Intl.DisplayNames(['en'], { type: 'region' }) : he;
        } catch (e) { /* old browser: Israel and "other" only */ }
        const list = he ? ISO.map(c => [he.of(c), shown.of(c)]).sort((a, b) => a[1].localeCompare(b[1])) : [['אחר', 'אחר']];
        list.unshift(['ישראל', window.I18N && I18N.en ? 'Israel' : 'ישראל']);
        if (value && !list.some(x => x[0] === value)) list.push([value, value]);
        list.forEach(x => select.add(new Option(x[1], x[0])));
        select.value = value || 'ישראל';
    }

    // input: an <input type="date">. It keeps the value (yyyy-mm-dd) and becomes the calendar button; people type in the new
    // text field next to it (id + '-text').
    window.dateField = function (input) {
        if (!document.getElementById('date-css')) {
            const st = document.createElement('style'); st.id = 'date-css';
            st.textContent = '.date-wrap{display:flex;gap:8px;align-items:stretch}.date-wrap>input[type=text]{flex:1;min-width:0;text-align:start}' +
                '.date-pick{position:relative;flex:none;width:52px;border:1.5px solid #ddd5c7;border-radius:14px;background:#fff;display:flex;align-items:center;justify-content:center;font-size:1.3rem;overflow:hidden}' +
                '.date-pick:focus-within{outline:3px solid #c8202f;outline-offset:2px}' +
                '.date-pick input[type=date]{position:absolute;inset:0;width:100%!important;height:100%;min-width:0;margin:0;padding:0;border:0;opacity:0;cursor:pointer}' +
                '.date-pick input::-webkit-calendar-picker-indicator{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;cursor:pointer}';
            document.head.appendChild(st);
        }
        const text = document.createElement('input'), wrap = document.createElement('div'), pick = document.createElement('div');
        text.type = 'text'; text.id = input.id + '-text'; text.inputMode = 'numeric'; text.maxLength = 10; text.autocomplete = 'bday';
        text.placeholder = '31/12/1980'; text.dir = 'ltr';
        ['aria-required', 'aria-describedby'].forEach(a => { if (input.hasAttribute(a)) text.setAttribute(a, input.getAttribute(a)); });
        const label = document.querySelector('label[for="' + input.id + '"]');
        if (label) label.htmlFor = text.id; else text.setAttribute('aria-label', 'תאריך לידה');
        wrap.className = 'date-wrap'; pick.className = 'date-pick'; pick.append('📅');
        input.before(wrap); pick.append(input); wrap.append(text, pick);
        input.setAttribute('aria-label', 'בחירה מלוח שנה'); input.removeAttribute('aria-required');
        const today = new Date(), iso = (y, m, d) => y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
        input.min = (today.getFullYear() - 110) + '-01-01'; input.max = iso(today.getFullYear() - 3, today.getMonth() + 1, today.getDate());   // same limits as newMember() on the server
        const show = () => { text.value = input.value.split('-').reverse().join('/'); text.classList.remove('error'); };
        if (input.value) show();
        let last = text.value;
        text.addEventListener('input', () => {
            let v = text.value;
            const iso8 = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v);   // filled in by the browser
            if (iso8) v = iso8[3] + '/' + iso8[2] + '/' + iso8[1];
            else if (v.length > last.length) {   // add the slashes while typing, never while deleting
                v = v.replace(/[^\d]+/g, '/').replace(/^\//, '');
                if (/^\d{5,8}$/.test(v)) v = v.slice(0, 2) + '/' + v.slice(2, 4) + '/' + v.slice(4);
                v = v.replace(/^(\d)\//, '0$1/').replace(/^([4-9])$/, '0$1').replace(/^(\d\d)(?=\d|$)/, '$1/')
                    .replace(/^(\d\d\/)(\d)\//, '$10$2/').replace(/^(\d\d\/)([2-9])$/, '$10$2').replace(/^(\d\d\/\d\d)(?=\d|$)/, '$1/');
            }
            text.value = last = v.slice(0, 10);
            const m = /^(\d\d)\/(\d\d)\/(\d{4}|\d\d)$/.exec(text.value);
            if (m && m[3].length === 2) m[3] = (iso('20' + m[3], m[2], m[1]) <= input.max ? '20' : '19') + m[3];   // 80 = 1980, 05 = 2005
            const s = m ? iso(m[3], m[2], m[1]) : '';
            const ok = m && new Date(+m[3], m[2] - 1, +m[1]).getDate() === +m[1] && +m[2] >= 1 && +m[2] <= 12 && s >= input.min && s <= input.max;
            input.value = ok ? s : '';
            if (ok) text.classList.remove('error');
        });
        text.addEventListener('blur', () => { if (input.value) { show(); last = text.value; } });   // a 2-digit year becomes the full year
        input.addEventListener('change', () => { show(); last = text.value; });
        input.addEventListener('click', () => { try { input.showPicker(); } catch (e) { /* opens by itself */ } });
    };

    // input: the city field; select: the country field next to it (suggestions are for Israel only)
    window.cityField = function (input, select, value) {
        if (!document.getElementById('city-css')) {
            const st = document.createElement('style'); st.id = 'city-css';
            st.textContent = '.city-list{border:1px solid #ddd5c7;border-radius:12px;margin-top:6px;overflow:hidden;background:#fff}.city-list[hidden]{display:none}' +
                '.city-list button{display:block;width:100%;padding:12px 14px;border:0;border-bottom:1px solid #f0eae0;background:#fff;color:#1d1b19;font:inherit;font-size:1rem;text-align:start;cursor:pointer}' +
                '.city-list button:last-child{border-bottom:0}.city-list button:active,.city-list button:hover{background:#f6f1e7}';
            document.head.appendChild(st);
        }
        countries(select, value);
        input.autocomplete = 'off';
        const box = document.createElement('div'); box.className = 'city-list'; box.hidden = true;
        input.after(box);
        function suggest() {
            const q = norm(input.value);
            const found = select.value !== 'ישראל' || q.length < 2 ? [] : CITIES.map((c, i) => {
                const at = KEYS[i].indexOf(q);
                // starts with it, then a later word that starts with it
                const rank = at === 0 ? 0 : at > 0 && c.split(/[ -]/).some(w => norm(w).startsWith(q)) ? 2 : 9;
                return [rank + (BIG.includes(c) ? 0 : 1), c];
            }).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, 6).map(x => x[1]);
            box.textContent = '';
            found.forEach(c => { const b = document.createElement('button'); b.type = 'button'; b.textContent = c; box.appendChild(b); });
            box.hidden = !found.length || (found.length === 1 && found[0] === input.value.trim());
        }
        input.addEventListener('input', suggest);
        select.addEventListener('change', () => { box.hidden = true; });
        box.addEventListener('pointerdown', e => e.preventDefault());   // keep the field focused until the click
        box.addEventListener('click', e => {
            const b = e.target.closest('button'); if (!b) return;
            input.value = b.textContent; box.hidden = true; input.classList.remove('error');
        });
        input.addEventListener('blur', () => setTimeout(() => { if (!box.contains(document.activeElement)) box.hidden = true; }, 200));
        // A name that is a town on the list is written the list's way (קריית אונו → קרית אונו, ת"א → תל אביב-יפו)
        input.addEventListener('change', () => { const c = select.value === 'ישראל' && cityName(input.value); if (c) { input.value = c; input.classList.remove('error'); } });
    };
})();
