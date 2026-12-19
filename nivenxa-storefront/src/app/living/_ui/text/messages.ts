// Messages that originate in the database or the API, translated in the app by their STABLE CODE (never by matching wording):
//  - READINESS: readiness items and publish blockers ({code, severity, message, flat_no?, serial?, count?, amount?}); the code picks the sentence, the structured fields fill it.
//  - REASON: the API's stable error reasons (ApiError.reason).
//  - FUND / EXPENSE_CATEGORY / INCOME_CATEGORY: names of SYSTEM-defined records by their code. Names an apartment typed itself are shown as typed.
// An unknown code falls back to the database's own sentence (see lib/living/messages.ts), so nothing is ever blank.
import type { Dict } from '../i18n'

export const READINESS = {
  period_missing: { en: 'The billing period for this month has not been opened.', te: 'ఈ నెల బిల్లింగ్ కాలం ఇంకా తెరవబడలేదు.', hi: 'इस महीने की बिलिंग अवधि अभी खोली नहीं गई है।' },
  period_closed: { en: 'This period is already closed; it can no longer be prepared.', te: 'ఈ కాలం ఇప్పటికే మూసివేయబడింది; దీన్ని ఇక సిద్ధం చేయలేరు.', hi: 'यह अवधि पहले ही बंद है; इसे अब तैयार नहीं किया जा सकता।' },
  rule_missing: { en: 'The water billing rule is not set.', te: 'నీటి బిల్లింగ్ నియమం సెట్ చేయలేదు.', hi: 'पानी बिलिंग का नियम तय नहीं है।' },
  legacy_rule_missing: { en: 'The water billing rule is not set.', te: 'నీటి బిల్లింగ్ నియమం సెట్ చేయలేదు.', hi: 'पानी बिलिंग का नियम तय नहीं है।' },
  no_billable_flats: { en: 'The apartment has no flats to bill.', te: 'అపార్ట్‌మెంట్‌లో బిల్లు వేయాల్సిన ఫ్లాట్లు లేవు.', hi: 'अपार्टमेंट में बिल करने लायक कोई फ़्लैट नहीं है।' },
  reading_missing: { en: 'Flat {flat}: no meter reading for this month.', te: 'ఫ్లాట్ {flat}: ఈ నెల మీటర్ రీడింగ్ లేదు.', hi: 'फ़्लैट {flat}: इस महीने की मीटर रीडिंग नहीं है।' },
  meter_reading_missing: { en: 'Meter {serial} has no reading for this month.', te: 'మీటర్ {serial}కు ఈ నెల రీడింగ్ లేదు.', hi: 'मीटर {serial} की इस महीने की रीडिंग नहीं है।' },
  no_consumption: { en: 'No water use was recorded for the month.', te: 'ఈ నెల నీటి వినియోగం నమోదు కాలేదు.', hi: 'इस महीने पानी की खपत दर्ज नहीं हुई।' },
  cost_missing: { en: 'No water supply cost was recorded for the month.', te: 'ఈ నెల నీటి సరఫరా ఖర్చు నమోదు కాలేదు.', hi: 'इस महीने पानी आपूर्ति का खर्च दर्ज नहीं हुआ।' },
  double_recovery: { en: 'An expense is linked to water billing and also has a maintenance recovery plan: it would be collected twice.', te: 'ఒక ఖర్చు నీటి బిల్లింగ్‌కు జోడించబడింది, దానికి నిర్వహణ వసూలు ప్రణాళిక కూడా ఉంది: అది రెండుసార్లు వసూలవుతుంది.', hi: 'एक खर्च पानी बिलिंग से जुड़ा है और उसकी रखरखाव वसूली योजना भी है: वह दो बार वसूल होगा।' },
  estimated_readings: { en: '{count} reading(s) are estimates.', te: '{count} రీడింగ్(లు) అంచనాలు.', hi: '{count} रीडिंग अनुमानित हैं।' },
  settings_missing: { en: 'The apartment’s money records are not open for this month.', te: 'ఈ నెలకు అపార్ట్‌మెంట్ డబ్బు రికార్డులు తెరవబడలేదు.', hi: 'इस महीने के लिए अपार्टमेंट के पैसे के रिकॉर्ड नहीं खुले हैं।' },
  no_charges: { en: 'The period has no charges yet.', te: 'ఈ కాలానికి ఇంకా ఛార్జీలు లేవు.', hi: 'इस अवधि में अभी कोई शुल्क नहीं है।' },
  calculation_blocked: { en: 'The calculation was refused. See the detail below.', te: 'లెక్కింపు తిరస్కరించబడింది. కింది వివరాలు చూడండి.', hi: 'गणना अस्वीकार हुई। नीचे विवरण देखें।' },
  period_draft: { en: 'This period is a draft.', te: 'ఈ కాలం ముసాయిదా.', hi: 'यह अवधि मसौदा है।' },
  period_calculated: { en: 'This period has been calculated.', te: 'ఈ కాలం లెక్కించబడింది.', hi: 'इस अवधि की गणना हो चुकी है।' },
  period_published: { en: 'This period is already published.', te: 'ఈ కాలం ఇప్పటికే ప్రచురించబడింది.', hi: 'यह अवधि पहले ही प्रकाशित है।' },
  period_collection: { en: 'This period is being collected.', te: 'ఈ కాలం వసూలు దశలో ఉంది.', hi: 'इस अवधि की वसूली चल रही है।' },
  recovery_due: { en: '{count} recovery instalment(s) fall due this month ({amount}).', te: 'ఈ నెల {count} వసూలు వాయిదా(లు) చెల్లించాలి ({amount}).', hi: 'इस महीने {count} वसूली किस्त(ें) देय हैं ({amount})।' },
  recovery_schedule_missing: { en: '{count} expense(s) marked for recovery have no plan yet.', te: 'వసూలుకు గుర్తించిన {count} ఖర్చు(ల)కు ఇంకా ప్రణాళిక లేదు.', hi: 'वसूली के लिए चिह्नित {count} खर्च की अभी योजना नहीं है।' },
  water_status: { en: 'Water billing for this month: {status}.', te: 'ఈ నెల నీటి బిల్లింగ్: {status}.', hi: 'इस महीने की पानी बिलिंग: {status}।' },
  no_tariff: { en: 'No water rate is in force for this month.', te: 'ఈ నెలకు నీటి రేటు అమలులో లేదు.', hi: 'इस महीने के लिए कोई पानी दर लागू नहीं है।' },
  nonmetered_basis_missing: { en: 'A flat has no meter, but the water rates do not say how to bill flats without one.', te: 'ఒక ఫ్లాట్‌కు మీటర్ లేదు, కానీ మీటర్ లేని ఫ్లాట్లకు ఎలా బిల్లు వేయాలో నీటి రేట్లలో లేదు.', hi: 'एक फ़्लैट में मीटर नहीं है, पर पानी की दरों में बिना मीटर वाले फ़्लैट का बिल तरीका नहीं है।' },
  common_estimate_needed: { en: 'Common-area water applies but there is no common meter: an authorised manager must enter an estimate.', te: 'సాధారణ ప్రాంత నీరు వర్తిస్తుంది కానీ సాధారణ మీటర్ లేదు: అధికారం ఉన్న మేనేజర్ అంచనా నమోదు చేయాలి.', hi: 'साझा क्षेत्र का पानी लागू है पर साझा मीटर नहीं है: अधिकृत प्रबंधक को अनुमान दर्ज करना होगा।' },
  meter_fault_estimate: { en: 'Meter {serial} is confirmed faulty: its water charge is estimated under the broken-meter rules.', te: 'మీటర్ {serial} పాడైనట్లు నిర్ధారించబడింది: దాని నీటి ఛార్జీ పాడైన మీటర్ నియమాల ప్రకారం అంచనా.', hi: 'मीटर {serial} ख़राब होने की पुष्टि है: उसका पानी शुल्क ख़राब मीटर नियमों से अनुमानित है।' },
  utility_estimate_available: { en: 'A broken shared meter has an authorised estimate that can be entered as an estimated reading.', te: 'పాడైన ఉమ్మడి మీటర్‌కు అధికారిక అంచనా ఉంది, దాన్ని అంచనా రీడింగ్‌గా నమోదు చేయవచ్చు.', hi: 'ख़राब साझा मीटर का अधिकृत अनुमान है, जिसे अनुमानित रीडिंग के रूप में दर्ज किया जा सकता है।' },
  maintenance_not_calculated: { en: 'The maintenance bills have not been calculated.', te: 'నిర్వహణ బిల్లులు ఇంకా లెక్కించలేదు.', hi: 'रखरखाव के बिलों की गणना नहीं हुई है।' },
  maintenance_stale: { en: 'The maintenance bills were calculated before something changed. Calculate again.', te: 'ఏదో మారక ముందు నిర్వహణ బిల్లులు లెక్కించబడ్డాయి. మళ్లీ లెక్కించండి.', hi: 'कुछ बदलने से पहले रखरखाव बिलों की गणना हुई थी। फिर से गणना करें।' },
  water_not_calculated: { en: 'The water bills have not been calculated.', te: 'నీటి బిల్లులు ఇంకా లెక్కించలేదు.', hi: 'पानी के बिलों की गणना नहीं हुई है।' },
  water_stale: { en: 'The water bills were calculated before a reading, cost, rate or meter changed. Calculate again.', te: 'రీడింగ్, ఖర్చు, రేటు లేదా మీటర్ మారక ముందు నీటి బిల్లులు లెక్కించబడ్డాయి. మళ్లీ లెక్కించండి.', hi: 'रीडिंग, खर्च, दर या मीटर बदलने से पहले पानी बिलों की गणना हुई थी। फिर से गणना करें।' },
  already_published: { en: 'This month has already been published.', te: 'ఈ నెల ఇప్పటికే ప్రచురించబడింది.', hi: 'यह महीना पहले ही प्रकाशित हो चुका है।' },
  // labels used with readiness items
  readinessTitle: { en: 'Readiness', te: 'సిద్ధత', hi: 'तैयारी' },
  sevBlocker: { en: 'Must fix', te: 'సరిచేయాలి', hi: 'ठीक करना ज़रूरी' },
  sevWarning: { en: 'Check', te: 'పరిశీలించండి', hi: 'जाँचें' },
  sevInfo: { en: 'For information', te: 'సమాచారం కోసం', hi: 'जानकारी के लिए' },
  ready: { en: 'Ready to calculate', te: 'లెక్కించడానికి సిద్ధం', hi: 'गणना के लिए तैयार' },
  toFixN: { en: '{n} thing(s) to fix first', te: 'ముందుగా {n} సరిచేయాలి', hi: 'पहले {n} चीज़ें ठीक करनी हैं' },
  detail: { en: 'Detail from the records', te: 'రికార్డుల నుండి వివరం', hi: 'रिकॉर्ड से विवरण' },
  fixSetRule: { en: 'Set the billing rule', te: 'బిల్లింగ్ నియమం సెట్ చేయండి', hi: 'बिलिंग नियम तय करें' },
  fixReading: { en: 'Enter the reading', te: 'రీడింగ్ నమోదు చేయండి', hi: 'रीडिंग दर्ज करें' },
  fixCost: { en: 'Enter the supply cost', te: 'సరఫరా ఖర్చు నమోదు చేయండి', hi: 'आपूर्ति खर्च दर्ज करें' },
  fixReadings: { en: 'Check the readings', te: 'రీడింగ్‌లు పరిశీలించండి', hi: 'रीडिंग जाँचें' },
  fixExpense: { en: 'Review the expense', te: 'ఖర్చును సమీక్షించండి', hi: 'खर्च की समीक्षा करें' },
  fixEstimates: { en: 'Review the estimates', te: 'అంచనాలను సమీక్షించండి', hi: 'अनुमानों की समीक्षा करें' },
  fixAddCharge: { en: 'Add a charge', te: 'ఛార్జీ జోడించండి', hi: 'शुल्क जोड़ें' },
  fixCharges: { en: 'Review the charges', te: 'ఛార్జీలను సమీక్షించండి', hi: 'शुल्कों की समीक्षा करें' },
  fixSchedule: { en: 'Plan the recovery', te: 'వసూలు ప్రణాళిక వేయండి', hi: 'वसूली की योजना बनाएँ' },
  fixPreview: { en: 'See the preview', te: 'ముందుచూపు చూడండి', hi: 'पूर्वावलोकन देखें' },
  fixWater: { en: 'Open water billing', te: 'నీటి బిల్లింగ్ తెరవండి', hi: 'पानी बिलिंग खोलें' },
  fixTariff: { en: 'Set the water rates', te: 'నీటి రేట్లు సెట్ చేయండి', hi: 'पानी की दरें तय करें' },
  fixFaults: { en: 'Open meter faults', te: 'మీటర్ లోపాలు తెరవండి', hi: 'मीटर ख़राबी खोलें' },
  fixCalculate: { en: 'Calculate', te: 'లెక్కించండి', hi: 'गणना करें' },
  fixRecords: { en: 'Open the records', te: 'రికార్డులు తెరవండి', hi: 'रिकॉर्ड खोलें' },
  wsNone: { en: 'not started', te: 'ప్రారంభం కాలేదు', hi: 'शुरू नहीं' },
  wsDraft: { en: 'in preparation', te: 'సిద్ధమవుతోంది', hi: 'तैयारी में' },
  wsCalculated: { en: 'calculated', te: 'లెక్కించబడింది', hi: 'गणना हो चुकी' },
  wsPublished: { en: 'published', te: 'ప్రచురించబడింది', hi: 'प्रकाशित' },
  wsCollection: { en: 'being collected', te: 'వసూలవుతోంది', hi: 'वसूली में' },
  wsClosed: { en: 'closed', te: 'మూసివేయబడింది', hi: 'बंद' },
} satisfies Dict

export const REASON = {
  not_allowed: { en: 'You are not allowed to do that.', te: 'మీకు దీనికి అనుమతి లేదు.', hi: 'आपको इसकी अनुमति नहीं है।' },
  not_found: { en: 'That record was not found.', te: 'ఆ రికార్డు కనబడలేదు.', hi: 'वह रिकॉर्ड नहीं मिला।' },
  invalid_request: { en: 'Some details are not valid. Check them and try again.', te: 'కొన్ని వివరాలు సరిగా లేవు. పరిశీలించి మళ్లీ ప్రయత్నించండి.', hi: 'कुछ विवरण सही नहीं हैं। जाँचकर फिर कोशिश करें।' },
  duplicate_or_idempotency_conflict: { en: 'That has already been done.', te: 'అది ఇప్పటికే జరిగింది.', hi: 'यह पहले ही हो चुका है।' },
  overlapping_record: { en: 'That overlaps an existing record.', te: 'అది ఉన్న రికార్డుతో ఢీకొంటుంది.', hi: 'यह किसी मौजूदा रिकॉर्ड से टकराता है।' },
  state_not_allowed: { en: 'The record is not in a state that allows that.', te: 'రికార్డు ప్రస్తుత స్థితిలో అది చేయలేరు.', hi: 'रिकॉर्ड की मौजूदा स्थिति में यह नहीं हो सकता।' },
  limit_exceeded: { en: 'That would go beyond what the records allow.', te: 'అది రికార్డులు అనుమతించే పరిమితిని దాటుతుంది.', hi: 'यह रिकॉर्ड की अनुमति से आगे जाएगा।' },
  stale_calculation: { en: 'The figures changed in the meantime. Check them again and confirm.', te: 'ఈలోపు అంకెలు మారాయి. మళ్లీ పరిశీలించి నిర్ధారించండి.', hi: 'इस बीच आँकड़े बदल गए। फिर से देखकर पुष्टि करें।' },
  cycle_published: { en: 'That billing month has already been published. Recovery can start in the next open month; confirm to continue.', te: 'ఆ బిల్లింగ్ నెల ఇప్పటికే ప్రచురించబడింది. వసూలు తదుపరి తెరిచిన నెల నుండి మొదలవుతుంది; కొనసాగించడానికి నిర్ధారించండి.', hi: 'वह बिलिंग महीना पहले ही प्रकाशित है। वसूली अगले खुले महीने से शुरू हो सकती है; जारी रखने के लिए पुष्टि करें।' },
  database_error: { en: 'Something went wrong. Please try again.', te: 'ఏదో పొరపాటు జరిగింది. దయచేసి మళ్లీ ప్రయత్నించండి.', hi: 'कुछ गड़बड़ हुई। कृपया फिर कोशिश करें।' },
  network: { en: 'Could not reach the server. Check your connection and try again.', te: 'సర్వర్‌ను చేరలేకపోయాం. కనెక్షన్ చూసి మళ్లీ ప్రయత్నించండి.', hi: 'सर्वर तक नहीं पहुँच सके। कनेक्शन जाँचकर फिर कोशिश करें।' },
  sign_in_again: { en: 'Please sign in again.', te: 'దయచేసి మళ్లీ సైన్ ఇన్ చేయండి.', hi: 'कृपया फिर से साइन इन करें।' },
  inEnglish: { en: 'Detail', te: 'వివరం (ఆంగ్లంలో)', hi: 'विवरण (अंग्रेज़ी में)' },
} satisfies Dict

export const FUND = {
  OPERATING: { en: 'Operating fund', te: 'నిర్వహణ నిధి', hi: 'परिचालन निधि' },
  RESERVE: { en: 'Reserve fund', te: 'రిజర్వ్ నిధి', hi: 'आरक्षित निधि' },
} satisfies Dict

export const EXPENSE_CATEGORY = {
  CAPITAL_ASSET: { en: 'Capital purchase or replacement', te: 'మూలధన కొనుగోలు లేదా మార్పిడి', hi: 'पूँजीगत ख़रीद या बदलाव' },
  ELECTRICITY: { en: 'Common electricity', te: 'ఉమ్మడి విద్యుత్', hi: 'साझा बिजली' },
  EVENT: { en: 'Events and festivals', te: 'కార్యక్రమాలు, పండుగలు', hi: 'कार्यक्रम और त्योहार' },
  GARDEN: { en: 'Garden and landscaping', te: 'తోట, పరిసరాలు', hi: 'बगीचा और भू-सज्जा' },
  HOUSEKEEPING: { en: 'Housekeeping and cleaning', te: 'హౌస్‌కీపింగ్, శుభ్రత', hi: 'हाउसकीपिंग और सफ़ाई' },
  INSURANCE: { en: 'Insurance', te: 'బీమా', hi: 'बीमा' },
  LIFT: { en: 'Lift maintenance', te: 'లిఫ్ట్ నిర్వహణ', hi: 'लिफ़्ट रखरखाव' },
  MAINTENANCE_REPAIR: { en: 'Repairs and maintenance', te: 'మరమ్మతులు, నిర్వహణ', hi: 'मरम्मत और रखरखाव' },
  OTHER: { en: 'Other', te: 'ఇతర', hi: 'अन्य' },
  SECURITY: { en: 'Security services', te: 'భద్రతా సేవలు', hi: 'सुरक्षा सेवाएँ' },
  STATUTORY: { en: 'Statutory and professional fees', te: 'చట్టబద్ధ, వృత్తిపరమైన ఫీజులు', hi: 'वैधानिक और पेशेवर शुल्क' },
  WATER_SUPPLY: { en: 'Water supply and tankers', te: 'నీటి సరఫరా, ట్యాంకర్లు', hi: 'पानी आपूर्ति और टैंकर' },
} satisfies Dict

export const INCOME_CATEGORY = {
  BANK_INTEREST: { en: 'Bank interest', te: 'బ్యాంకు వడ్డీ', hi: 'बैंक ब्याज' },
  DEPOSIT_DEDUCTION: { en: 'Deduction from a refundable deposit', te: 'తిరిగి ఇచ్చే డిపాజిట్ నుండి మినహాయింపు', hi: 'वापसी योग्य जमा से कटौती' },
  DONATION: { en: 'Donation', te: 'విరాళం', hi: 'दान' },
  FACILITY: { en: 'Hall or facility hire', te: 'హాల్ లేదా సౌకర్యం అద్దె', hi: 'हॉल या सुविधा का किराया' },
  FESTIVAL: { en: 'Festival or event contribution', te: 'పండుగ లేదా కార్యక్రమ చందా', hi: 'त्योहार या कार्यक्रम योगदान' },
  MISC: { en: 'Other', te: 'ఇతర', hi: 'अन्य' },
  SCRAP: { en: 'Scrap sale', te: 'పాత సామాన్ల అమ్మకం', hi: 'कबाड़ बिक्री' },
  SPONSORSHIP: { en: 'Sponsorship', te: 'ప్రాయోజకత్వం', hi: 'प्रायोजन' },
} satisfies Dict

// Refusals written by the application itself (not by a database function), sent as details.explanationCode so the screen can translate them (lib/living/messages.ts errorText).
export const APP_EXPLAIN = {
  file_too_large: { en: 'The file is larger than 5 MB.', te: 'ఫైల్ 5 MB కంటే పెద్దది.', hi: 'फ़ाइल 5 MB से बड़ी है।' },
  file_wrong_type: { en: 'Only PDF, JPEG or PNG files are accepted.', te: 'PDF, JPEG లేదా PNG ఫైళ్లు మాత్రమే అంగీకరించబడతాయి.', hi: 'केवल PDF, JPEG या PNG फ़ाइलें स्वीकार की जाती हैं।' },
  file_empty: { en: 'The file is empty.', te: 'ఫైల్ ఖాళీగా ఉంది.', hi: 'फ़ाइल ख़ाली है।' },
  file_missing: { en: 'Choose a file to attach.', te: 'జోడించడానికి ఒక ఫైల్ ఎంచుకోండి.', hi: 'जोड़ने के लिए एक फ़ाइल चुनें।' },
} satisfies Dict

// The Living error page and "page not found" page (app/living/error.tsx, app/living/not-found.tsx).
export const STATUS_PAGE = {
  errorTitle: { en: 'Something went wrong', te: 'ఏదో పొరపాటు జరిగింది', hi: 'कुछ गड़बड़ हो गई' },
  errorLead: { en: 'This page could not be shown. Please try again.', te: 'ఈ పేజీని చూపించలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.', hi: 'यह पेज नहीं दिखाया जा सका। कृपया फिर कोशिश करें।' },
  errorRef: { en: 'If it keeps happening, contact support and quote this reference: {ref}', te: 'ఇది మళ్లీ మళ్లీ జరిగితే, సహాయ బృందాన్ని సంప్రదించి ఈ సూచన సంఖ్య చెప్పండి: {ref}', hi: 'अगर यह बार-बार हो, तो सहायता से संपर्क करें और यह संदर्भ बताएँ: {ref}' },
  tryAgain: { en: 'Try again', te: 'మళ్లీ ప్రయత్నించండి', hi: 'फिर कोशिश करें' },
  goHome: { en: 'Go to Living home', te: 'Living హోమ్‌కు వెళ్లండి', hi: 'Living होम पर जाएँ' },
  notFoundTitle: { en: 'Page not found', te: 'పేజీ కనబడలేదు', hi: 'पेज नहीं मिला' },
  notFoundLead: { en: 'This page does not exist, or the record it refers to is not available to you.', te: 'ఈ పేజీ లేదు, లేదా ఇది సూచించే రికార్డు మీకు అందుబాటులో లేదు.', hi: 'यह पेज मौजूद नहीं है, या जिस रिकॉर्ड की बात है वह आपके लिए उपलब्ध नहीं है।' },
} satisfies Dict
