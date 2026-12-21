// Living resident screens in English, Telugu and Hindi. The chosen language is kept in a cookie (no account change, no tracking).
// Money, dates and flat numbers are formatted the same in every language; only the words change. Every key exists in all three languages
// (checked by tests/unit/living-i18n.test.ts). The Telugu and Hindi wording needs a native speaker's review before release.
export type Lang = 'en' | 'te' | 'hi'
export const LANGS: { code: Lang; native: string; english: string; letter: string }[] = [{ code: 'en', native: 'English', english: 'English', letter: 'A' }, { code: 'te', native: 'తెలుగు', english: 'Telugu', letter: 'అ' }, { code: 'hi', native: 'हिन्दी', english: 'Hindi', letter: 'अ' }]
export const LANG_COOKIE = 'nx_living_lang'


type Entry = Record<Lang, string>
export const DICT = {
  notAvailable: { en: 'Your flat’s bills are not available yet. If this does not change after your apartment publishes its first bill, ask your admin.', te: 'మీ ఫ్లాట్ బిల్లులు ఇంకా అందుబాటులో లేవు. మీ అపార్ట్‌మెంట్ మొదటి బిల్లు ప్రచురించిన తర్వాత కూడా ఇలాగే ఉంటే, మీ అడ్మిన్‌ని అడగండి.', hi: 'आपके फ़्लैट के बिल अभी उपलब्ध नहीं हैं। अगर अपार्टमेंट का पहला बिल जारी होने के बाद भी ऐसा ही रहे, तो अपने एडमिन से पूछें।' },
  nothingOwed: { en: '✓ Nothing owed', te: '✓ చెల్లించవలసినది ఏమీ లేదు', hi: '✓ कुछ भी बकाया नहीं' },
  noBillYet: { en: 'No bill has been published for your flat yet.', te: 'మీ ఫ్లాట్‌కు ఇంకా ఏ బిల్లూ ప్రచురించలేదు.', hi: 'आपके फ़्लैट का अभी तक कोई बिल जारी नहीं हुआ है।' },
  lastPayment: { en: 'Last payment {amount} on {date}', te: 'చివరి చెల్లింపు {amount}, {date} న', hi: 'आख़िरी भुगतान {amount}, {date} को' },
  receipt: { en: 'Receipt {no}', te: 'రసీదు {no}', hi: 'रसीद {no}' },
  totalYouOwe: { en: 'Total you owe', te: 'మీరు చెల్లించవలసిన మొత్తం', hi: 'आपका कुल बकाया' },
  billsOverdue: { en: '{n} bill(s) past the due date', te: '{n} బిల్లు(లు) గడువు తేదీ దాటాయి', hi: '{n} बिल की अंतिम तारीख़ निकल चुकी है' },
  dueBy: { en: 'Due by {date}', te: '{date} లోపు చెల్లించాలి', hi: '{date} तक देय' },
  monthBill: { en: '{month} bill', te: '{month} బిల్లు', hi: '{month} का बिल' },
  paidForBill: { en: 'Paid or credited for that bill', te: 'ఆ బిల్లుకు చెల్లించినది లేదా జమ అయినది', hi: 'उस बिल के लिए भुगतान या जमा' },
  stillOwedBill: { en: 'Still owed for that bill', te: 'ఆ బిల్లుకు ఇంకా చెల్లించవలసినది', hi: 'उस बिल का बाक़ी' },
  earlierUnpaid: { en: 'Earlier months still unpaid ({n} bill(s))', te: 'గత నెలల బకాయి ({n} బిల్లు(లు))', hi: 'पिछले महीनों का बाक़ी ({n} बिल)' },
  otherOwed: { en: 'Other amounts owed (adjustments, opening balance)', te: 'ఇతర బకాయిలు (సర్దుబాట్లు, ప్రారంభ నిల్వ)', hi: 'अन्य बकाया राशि (समायोजन, शुरुआती शेष)' },
  otherCredited: { en: 'Other amounts credited (adjustments, opening balance)', te: 'ఇతర జమలు (సర్దుబాట్లు, ప్రారంభ నిల్వ)', hi: 'अन्य जमा राशि (समायोजन, शुरुआती शेष)' },
  lateCharges: { en: 'Late charges', te: 'ఆలస్య రుసుము', hi: 'विलंब शुल्क' },
  payments: { en: 'Payments', te: 'చెల్లింపులు', hi: 'भुगतान' },
  accountHistory: { en: 'Account history', te: 'ఖాతా చరిత్ర', hi: 'खाते का इतिहास' },
  heldForYou: { en: 'Held for you', te: 'మీ కోసం ఉంచినవి', hi: 'आपके लिए रखी गई राशि' },
  advanceHeld: { en: 'Advance held for your next bills', te: 'మీ తదుపరి బిల్లుల కోసం ముందస్తు చెల్లింపు', hi: 'अगले बिलों के लिए अग्रिम राशि' },
  advanceHint: { en: 'Money you paid ahead. It is used for your next bills; it is not subtracted from the amount above again.', te: 'మీరు ముందుగా చెల్లించిన డబ్బు. ఇది మీ తదుపరి బిల్లులకు వాడబడుతుంది; పై మొత్తం నుండి మళ్ళీ తీసివేయబడదు.', hi: 'आपने पहले से जो पैसा दिया है। यह आपके अगले बिलों में लगेगा; ऊपर की राशि से दोबारा नहीं घटाया जाता।' },
  owedBack: { en: 'Owed back to your flat', te: 'మీ ఫ్లాట్‌కు తిరిగి ఇవ్వవలసినది', hi: 'आपके फ़्लैट को लौटाई जाने वाली राशि' },
  owedBackHint: { en: 'Money you spent for the apartment that has not been repaid or used for a bill yet.', te: 'అపార్ట్‌మెంట్ కోసం మీరు ఖర్చు చేసిన డబ్బు; ఇంకా తిరిగి ఇవ్వలేదు లేదా బిల్లుకు వాడలేదు.', hi: 'अपार्टमेंट के लिए आपका ख़र्च किया पैसा, जो अभी लौटाया नहीं गया या किसी बिल में नहीं लगा।' },
  depositsHeld: { en: 'Refundable deposits held', te: 'తిరిగి ఇచ్చే డిపాజిట్లు', hi: 'वापसी योग्य जमा राशि' },
  depositsHint: { en: 'Deposits the apartment holds for you. They are returned to you, not used for bills. They are not income of the apartment.', te: 'అపార్ట్‌మెంట్ మీ కోసం ఉంచిన డిపాజిట్లు. ఇవి మీకు తిరిగి ఇవ్వబడతాయి, బిల్లులకు వాడబడవు. ఇవి అపార్ట్‌మెంట్ ఆదాయం కాదు.', hi: 'अपार्टमेंट आपके लिए जो जमा राशि रखता है। यह आपको लौटाई जाती है, बिलों में नहीं लगती। यह अपार्टमेंट की आय नहीं है।' },
  recentPayments: { en: 'Recent payments', te: 'ఇటీవలి చెల్లింపులు', hi: 'हाल के भुगतान' },
  paymentReceived: { en: 'Payment received', te: 'చెల్లింపు అందింది', hi: 'भुगतान मिला' },
  paymentReversed: { en: 'Payment reversed', te: 'చెల్లింపు రద్దు చేయబడింది', hi: 'भुगतान वापस लिया गया' },
  noPayments: { en: 'No payments recorded yet.', te: 'ఇంకా ఏ చెల్లింపూ నమోదు కాలేదు.', hi: 'अभी तक कोई भुगतान दर्ज नहीं हुआ।' },
  totalConfirmed: { en: 'Total payments confirmed: {amount}', te: 'నిర్ధారించిన మొత్తం చెల్లింపులు: {amount}', hi: 'पुष्टि किए गए कुल भुगतान: {amount}' },
  myBills: { en: 'My bills', te: 'నా బిల్లులు', hi: 'मेरे बिल' },
  notLinked: { en: 'Your account is not linked to a flat yet', te: 'మీ ఖాతా ఇంకా ఏ ఫ్లాట్‌కూ అనుసంధానం కాలేదు', hi: 'आपका खाता अभी किसी फ़्लैट से जुड़ा नहीं है' },
  askAdminLink: { en: 'Ask your admin to link it.', te: 'అనుసంధానం చేయమని మీ అడ్మిన్‌ని అడగండి.', hi: 'इसे जोड़ने के लिए अपने एडमिन से कहें।' },
  billsUnavailable: { en: 'Your bills are not available yet.', te: 'మీ బిల్లులు ఇంకా అందుబాటులో లేవు.', hi: 'आपके बिल अभी उपलब्ध नहीं हैं।' },
  billsUnavailableHint: { en: 'If this does not change after your apartment publishes its first bill, ask your admin.', te: 'మొదటి బిల్లు ప్రచురించిన తర్వాత కూడా ఇలాగే ఉంటే, మీ అడ్మిన్‌ని అడగండి.', hi: 'अगर पहला बिल जारी होने के बाद भी ऐसा रहे, तो अपने एडमिन से पूछें।' },
  allPaid: { en: 'Every published bill of your flat is paid.', te: 'మీ ఫ్లాట్ ప్రచురించిన అన్ని బిల్లులు చెల్లించబడ్డాయి.', hi: 'आपके फ़्लैट के सभी जारी बिल चुका दिए गए हैं।' },
  stillOwedOnBills: { en: 'Still owed on these bills: {amount}. Amounts owed that are not on a bill, if any, are on the home page.', te: 'ఈ బిల్లులపై ఇంకా బకాయి: {amount}. బిల్లులో లేని బకాయిలు ఏవైనా ఉంటే, అవి హోమ్ పేజీలో ఉంటాయి.', hi: 'इन बिलों पर बाक़ी: {amount}। जो बकाया किसी बिल में नहीं है, वह होम पेज पर दिखता है।' },
  statusPaid: { en: 'Paid', te: 'చెల్లించారు', hi: 'चुकाया गया' },
  statusOverdue: { en: 'Overdue', te: 'గడువు దాటింది', hi: 'समय निकल गया' },
  statusNotDue: { en: 'Not yet due', te: 'ఇంకా గడువు రాలేదు', hi: 'अभी देय नहीं' },
  statusUnpaid: { en: 'Unpaid', te: 'చెల్లించలేదు', hi: 'बकाया' },
  kindRecovery: { en: 'Shared expense instalment', te: 'ఉమ్మడి ఖర్చు వాయిదా', hi: 'साझा ख़र्च की किस्त' },
  kindAdjustment: { en: 'Adjustment', te: 'సర్దుబాటు', hi: 'समायोजन' },
  kindWater: { en: 'Water', te: 'నీరు', hi: 'पानी' },
  dueByShort: { en: 'due by {date}', te: '{date} లోపు', hi: '{date} तक' },
  charge: { en: 'Charge', te: 'చార్జీ', hi: 'शुल्क' },
  amount: { en: 'Amount', te: 'మొత్తం', hi: 'राशि' },
  total: { en: 'Total', te: 'మొత్తం', hi: 'कुल' },
  paidOrCredited: { en: 'Paid or credited', te: 'చెల్లించినది లేదా జమ', hi: 'भुगतान या जमा' },
  stillOwed: { en: 'Still owed', te: 'ఇంకా బకాయి', hi: 'बाक़ी' },
  waterMeters: { en: 'Water meter readings', te: 'నీటి మీటర్ రీడింగులు', hi: 'पानी मीटर रीडिंग' },
  units: { en: 'units', te: 'యూనిట్లు', hi: 'यूनिट' },
  estimated: { en: 'estimated', te: 'అంచనా', hi: 'अनुमानित' },
  language: { en: 'Language', te: 'భాష', hi: 'भाषा' },
} satisfies Record<string, Entry>
export type Key = keyof typeof DICT

/** The words for a key in a language, with {name} placeholders filled in. */
export function tr(lang: Lang, key: Key, vars: Record<string, string | number> = {}): string {
  return DICT[key][lang].replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}
export const makeT = (lang: Lang) => (key: Key, vars?: Record<string, string | number>) => tr(lang, key, vars)
/** Month names in the reader's language (Intl knows Telugu and Hindi month names). */
export const LOCALE: Record<Lang, string> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' }
