import type { MessageKey } from './en'
// DRAFT translation: prepared for the proof of concept and NOT yet reviewed by a native Hindi speaker. Review before any release.
export const hi: Record<MessageKey, string> = {
  'app.name': 'निवेंक्सा लिविंग',
  'nav.home': 'होम', 'nav.maintenance': 'रखरखाव', 'nav.water': 'पानी', 'nav.payments': 'भुगतान', 'nav.ledger': 'खाता', 'nav.profile': 'प्रोफ़ाइल',
  'login.title': 'साइन इन', 'login.email': 'ईमेल पता', 'login.sendCode': 'कोड भेजें', 'login.code': '6 अंकों का कोड', 'login.verify': 'सत्यापित करें और साइन इन करें',
  'login.error.email': 'सही ईमेल पता दर्ज करें।', 'login.error.code': 'अपने ईमेल में आया 6 अंकों का कोड दर्ज करें।',
  'select.apartment': 'अपना अपार्टमेंट चुनें', 'select.flat': 'अपना फ़्लैट चुनें', 'select.none': 'आप अभी किसी अपार्टमेंट के सदस्य नहीं हैं।',
  'dash.title': 'आपका फ़्लैट', 'dash.outstanding': 'बकाया', 'dash.totalDue': 'कुल बिल', 'dash.period': 'बिलिंग अवधि', 'dash.due': 'देय तिथि', 'dash.lastPayment': 'अंतिम भुगतान', 'dash.noPeriod': 'अभी कोई बिल प्रकाशित नहीं हुआ है।',
  'status.unpaid': 'अदा नहीं किया', 'status.partial': 'आंशिक भुगतान', 'status.paid': 'अदा किया', 'status.not_billed': 'बिल नहीं',
  'maint.title': 'रखरखाव', 'maint.summary': 'वर्तमान रखरखाव बिल', 'maint.empty': 'अभी दिखाने के लिए कुछ नहीं है।',
  'water.title': 'पानी', 'water.summary': 'पानी का बिल', 'water.empty': 'बिल प्रकाशित होने पर पानी का विवरण यहाँ दिखेगा।',
  'pay.title': 'भुगतान इतिहास', 'pay.empty': 'कोई भुगतान दर्ज नहीं है।', 'pay.receipt': 'रसीद',
  'ledger.title': 'फ़्लैट खाता', 'ledger.opening': 'प्रारंभिक शेष', 'ledger.closing': 'अंतिम शेष', 'ledger.bill': 'बिल', 'ledger.payment': 'भुगतान', 'ledger.advanceNote': 'ऋणात्मक शेष का अर्थ है कि अग्रिम राशि जमा है।',
  'profile.title': 'प्रोफ़ाइल', 'profile.language': 'भाषा', 'profile.signOut': 'साइन आउट', 'profile.role': 'भूमिका',
  'role.admin': 'प्रशासक', 'role.treasurer': 'कोषाध्यक्ष', 'role.owner': 'निवासी',
  'error.generic': 'कुछ गलत हो गया। कृपया फिर प्रयास करें।', 'error.unauthenticated': 'कृपया फिर से साइन इन करें।', 'error.forbidden': 'आपको इसकी अनुमति नहीं है।',
  'common.retry': 'फिर प्रयास करें', 'common.loading': 'लोड हो रहा है', 'common.demoBanner': 'प्रदर्शन डेटा: यह आपका वास्तविक खाता, बिल या भुगतान नहीं है।', 'common.demo': 'प्रदर्शन डेटा',
}
