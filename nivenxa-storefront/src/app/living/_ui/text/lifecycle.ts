// Words for the apartment lifecycle (package 7k): the notices while an apartment moves from its earlier records, and the administrator's activation.
import type { Dict } from '../i18n'

export const LIFECYCLE = {
  migTitle: { en: 'Your apartment is moving to the new billing system', te: 'మీ అపార్ట్‌మెంట్ కొత్త బిల్లింగ్ విధానానికి మారుతోంది', hi: 'आपका अपार्टमेंट नई बिलिंग व्यवस्था में जा रहा है' },
  migLead: { en: 'The earlier records are read-only while the opening balances are prepared and approved. New bills, payments and expenses open once the administrator activates the apartment.', te: 'ప్రారంభ నిల్వలు సిద్ధం చేసి ఆమోదించే వరకు పాత రికార్డులు చదవడానికి మాత్రమే. నిర్వాహకులు అపార్ట్‌మెంట్‌ను సక్రియం చేసిన తర్వాత కొత్త బిల్లులు, చెల్లింపులు, ఖర్చులు తెరుచుకుంటాయి.', hi: 'शुरुआती शेष तैयार और स्वीकृत होने तक पुराने रिकॉर्ड केवल पढ़ने के लिए हैं। व्यवस्थापक द्वारा अपार्टमेंट सक्रिय करने के बाद नए बिल, भुगतान और खर्च खुलेंगे।' },
  postedTitle: { en: 'Opening balances are posted: waiting for activation', te: 'ప్రారంభ నిల్వలు నమోదయ్యాయి: సక్రియం కోసం వేచి ఉంది', hi: 'शुरुआती शेष दर्ज हो गए: सक्रिय होने की प्रतीक्षा' },
  postedLead: { en: 'Nothing else can be recorded until the administrator checks the figures and activates the apartment.', te: 'నిర్వాహకులు లెక్కలు తనిఖీ చేసి అపార్ట్‌మెంట్‌ను సక్రియం చేసే వరకు ఇంకేమీ నమోదు చేయలేరు.', hi: 'व्यवस्थापक द्वारा आंकड़े जांचकर अपार्टमेंट सक्रिय करने तक और कुछ दर्ज नहीं किया जा सकता।' },
  cutoverOn: { en: 'Move date: {date}', te: 'మార్పు తేదీ: {date}', hi: 'बदलाव की तारीख: {date}' },
  openOpening: { en: 'Opening balances', te: 'ప్రారంభ నిల్వలు', hi: 'शुरुआती शेष' },
  openHistory: { en: 'Earlier records', te: 'పాత రికార్డులు', hi: 'पुराने रिकॉर्ड' },
  legacyTitle: { en: 'This apartment still uses its earlier records', te: 'ఈ అపార్ట్‌మెంట్ ఇంకా పాత రికార్డులనే ఉపయోగిస్తోంది', hi: 'यह अपार्टमेंट अभी भी अपने पुराने रिकॉर्ड इस्तेमाल करता है' },
  legacyLead: { en: 'Bills, payments and expenses continue on the earlier screens. Moving to the new system is arranged with the administrator.', te: 'బిల్లులు, చెల్లింపులు, ఖర్చులు పాత తెరలలోనే కొనసాగుతాయి. కొత్త విధానానికి మారడం నిర్వాహకులతో ఏర్పాటు చేయబడుతుంది.', hi: 'बिल, भुगतान और खर्च पुरानी स्क्रीन पर ही चलते रहेंगे। नई व्यवस्था में जाना व्यवस्थापक के साथ तय किया जाता है।' },
  // the administrator's activation on the opening balances page
  actTitle: { en: 'Activate the apartment', te: 'అపార్ట్‌మెంట్‌ను సక్రియం చేయండి', hi: 'अपार्टमेंट सक्रिय करें' },
  actLead: { en: 'The database checks the posted figures with the stored reconciliation. Activation opens the new bills, payments and expenses for this apartment only, and cannot be undone.', te: 'నమోదైన లెక్కలను డేటాబేస్ నిల్వ ఉన్న సరిపోల్చే తనిఖీతో పరిశీలిస్తుంది. సక్రియం చేస్తే ఈ అపార్ట్‌మెంట్‌కు మాత్రమే కొత్త బిల్లులు, చెల్లింపులు, ఖర్చులు తెరుచుకుంటాయి; దీన్ని వెనక్కి తీసుకోలేరు.', hi: 'डेटाबेस दर्ज आंकड़ों को संग्रहित मिलान जांच से परखता है। सक्रिय करने से केवल इसी अपार्टमेंट के लिए नए बिल, भुगतान और खर्च खुलते हैं, और इसे वापस नहीं लिया जा सकता।' },
  actApartment: { en: 'This apartment', te: 'ఈ అపార్ట్‌మెంట్', hi: 'यह अपार्टमेंट' },
  actShared: { en: 'Shared checks across all apartments', te: 'అన్ని అపార్ట్‌మెంట్లకు ఉమ్మడి తనిఖీలు', hi: 'सभी अपार्टमेंटों की साझा जांच' },
  actEnvironment: { en: 'Whole system', te: 'మొత్తం వ్యవస్థ', hi: 'पूरी व्यवस्था' },
  actEnvNote: { en: 'Other apartments that are not ready do not stop this apartment, and are not marked ready by it.', te: 'సిద్ధంగా లేని ఇతర అపార్ట్‌మెంట్లు దీన్ని ఆపవు; ఇది వాటిని సిద్ధంగా ఉన్నట్లు చూపదు.', hi: 'जो दूसरे अपार्टमेंट तैयार नहीं हैं वे इसे नहीं रोकते, और यह उन्हें तैयार नहीं दिखाता।' },
  actReasons: { en: 'Why it cannot be activated yet', te: 'ఇంకా ఎందుకు సక్రియం చేయలేరు', hi: 'अभी सक्रिय क्यों नहीं किया जा सकता' },
  actNote: { en: 'Note for the record (at least 10 characters)', te: 'రికార్డు కోసం గమనిక (కనీసం 10 అక్షరాలు)', hi: 'रिकॉर्ड के लिए टिप्पणी (कम से कम 10 अक्षर)' },
  actConfirm: { en: 'I have checked the opening balances and understand this cannot be undone', te: 'ప్రారంభ నిల్వలు తనిఖీ చేశాను; దీన్ని వెనక్కి తీసుకోలేరని అర్థమైంది', hi: 'मैंने शुरुआती शेष जांच लिए हैं और समझता/समझती हूँ कि इसे वापस नहीं लिया जा सकता' },
  actButton: { en: 'Activate', te: 'సక్రియం చేయండి', hi: 'सक्रिय करें' },
  actEffect: { en: 'The new billing system opens for this apartment. Its earlier records stay readable and can no longer be changed.', te: 'ఈ అపార్ట్‌మెంట్‌కు కొత్త బిల్లింగ్ విధానం తెరుచుకుంటుంది. పాత రికార్డులు చదవగలరు, ఇక మార్చలేరు.', hi: 'इस अपार्टमेंट के लिए नई बिलिंग व्यवस्था खुल जाएगी। पुराने रिकॉर्ड पढ़े जा सकेंगे, बदले नहीं जा सकेंगे।' },
  actDone: { en: 'Activated on {date}', te: '{date}న సక్రియం చేయబడింది', hi: '{date} को सक्रिय किया गया' },
  actUnavailable: { en: 'The activation check could not be read. Nothing has changed; try again later.', te: 'సక్రియం తనిఖీని చదవలేకపోయాం. ఏమీ మారలేదు; తర్వాత మళ్లీ ప్రయత్నించండి.', hi: 'सक्रियता जांच पढ़ी नहीं जा सकी। कुछ नहीं बदला; बाद में फिर कोशिश करें।' },
  ready: { en: 'Ready', te: 'సిద్ధం', hi: 'तैयार' },
  notReady: { en: 'Not ready', te: 'సిద్ధంగా లేదు', hi: 'तैयार नहीं' },
  pass: { en: 'Passed', te: 'సరైనది', hi: 'सही' },
  fail: { en: 'Failed', te: 'విఫలమైంది', hi: 'विफल' },
} satisfies Dict
