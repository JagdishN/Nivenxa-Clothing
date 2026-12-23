// PG-L1: words the DATABASE writes into stored names (a bill heading such as "Water charges Dec 2026", a "Deposit: " prefix) are shown in the reader's
// language. Only display changes: the stored record, every published bill and everything a person typed stay exactly as written. Anything that does not match a
// known system pattern is returned unchanged, so a heading an administrator typed ("General maintenance") is never altered.
import type { Lang } from './i18n-shared'

const LOCALE: Record<Lang, string> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WORDS = {
  water: { en: 'Water charges', te: 'నీటి ఛార్జీలు', hi: 'पानी शुल्क' },
  waterFixed: { en: 'Water fixed charges', te: 'నీటి స్థిర ఛార్జీలు', hi: 'पानी के स्थायी शुल्क' },
  deposit: { en: 'Deposit', te: 'డిపాజిట్', hi: 'जमा राशि' },
  depositRefund: { en: 'Deposit refund', te: 'డిపాజిట్ వాపసు', hi: 'जमा राशि की वापसी' },
  maintBills: { en: 'Maintenance bills', te: 'నిర్వహణ బిల్లులు', hi: 'रखरखाव बिल' },
} as const

// Ledger transaction descriptions written by the database functions (fnd_post_transaction callers). Exact texts only.
const TXN: Record<string, { te: string; hi: string }> = {
  'Resident payment': { te: 'నివాసి చెల్లింపు', hi: 'निवासी भुगतान' },
  'Vendor payment': { te: 'విక్రేతకు చెల్లింపు', hi: 'विक्रेता को भुगतान' },
  'Advance applied to dues': { te: 'ముందస్తు మొత్తం బకాయిలకు వర్తింపజేయబడింది', hi: 'अग्रिम राशि बकाया में लगाई गई' },
  'Advance refunded': { te: 'ముందస్తు మొత్తం వాపసు చేయబడింది', hi: 'अग्रिम राशि वापस की गई' },
  'Recovery instalment billed': { te: 'వసూలు వాయిదా బిల్లులో చేర్చబడింది', hi: 'वसूली की किस्त बिल में जोड़ी गई' },
  'Prepaid expense released to the period': { te: 'ముందుగా చెల్లించిన ఖర్చు ఈ కాలానికి చేర్చబడింది', hi: 'पहले से चुकाया गया खर्च इस अवधि में डाला गया' },
  'Reimbursement adjusted against bills': { te: 'తిరిగి చెల్లింపు బిల్లులకు సర్దుబాటు చేయబడింది', hi: 'प्रतिपूर्ति बिलों में समायोजित की गई' },
  'Payment reallocated: released to advance': { te: 'చెల్లింపు తిరిగి కేటాయించబడింది: ముందస్తు మొత్తంగా ఉంచబడింది', hi: 'भुगतान फिर से बाँटा गया: अग्रिम राशि में रखा गया' },
  'Payment reallocated: advance allocated to bills': { te: 'చెల్లింపు తిరిగి కేటాయించబడింది: ముందస్తు మొత్తం బిల్లులకు కేటాయించబడింది', hi: 'भुगतान फिर से बाँटा गया: अग्रिम राशि बिलों में लगाई गई' },
}
// System prefix + the person's own words (reason, label, original description), which stay as typed.
const TXN_PREFIX: [string, { te: string; hi: string }][] = [
  ['Unapplied money applied: ', { te: 'కేటాయించని డబ్బు వర్తింపజేయబడింది: ', hi: 'बिना बाँटी राशि लगाई गई: ' }],
  ['Opening balance: ', { te: 'ప్రారంభ నిల్వ: ', hi: 'शुरुआती शेष: ' }],
  ['Late charge waived: ', { te: 'ఆలస్య రుసుము మాఫీ: ', hi: 'देर शुल्क माफ़: ' }],
  ['Late charge reversed: ', { te: 'ఆలస్య రుసుము రద్దు: ', hi: 'देर शुल्क वापस लिया गया: ' }],
]
const REVERSAL = { te: 'రద్దు: ', hi: 'उलटी प्रविष्टि: ' }

/** "Dec 2026" (PostgreSQL to_char 'Mon YYYY') or "2026-12" ('YYYY-MM') in the reader's language; null if it is neither. */
function month(text: string, lang: Lang): string | null {
  const m = /^([A-Z][a-z]{2}) (\d{4})$/.exec(text), n = /^(\d{4})-(\d{2})$/.exec(text)
  const i = m ? MON.indexOf(m[1]) : n ? Number(n[2]) - 1 : -1
  if ((!m && !n) || i < 0 || i > 11) return null
  return new Date(Date.UTC(Number(m ? m[2] : n![1]), i, 1)).toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export function systemLabel(text: string | null | undefined, lang: Lang): string {
  const s = String(text ?? '')
  if (lang === 'en' || !s) return s
  let m = /^Water fixed charges (.+)$/.exec(s)
  if (m) { const mo = month(m[1], lang); if (mo) return `${WORDS.waterFixed[lang]} ${mo}` }
  m = /^Water charges (.+)$/.exec(s)
  if (m) { const mo = month(m[1], lang); if (mo) return `${WORDS.water[lang]} ${mo}` }
  // the prefix is the system's; what follows is the person's own words and stays as typed
  m = /^Deposit refund: ([\s\S]+)$/.exec(s)
  if (m) return `${WORDS.depositRefund[lang]}: ${m[1]}`
  m = /^Deposit: ([\s\S]+)$/.exec(s)
  if (m) return `${WORDS.deposit[lang]}: ${m[1]}`
  m = /^Maintenance bills (\d{4}-\d{2})$/.exec(s)
  if (m) { const mo = month(m[1], lang); if (mo) return `${WORDS.maintBills[lang]} ${mo}` }
  if (TXN[s]) return TXN[s][lang]
  for (const [p, w] of TXN_PREFIX) if (s.startsWith(p) && s.length > p.length) return w[lang] + s.slice(p.length)
  if (s.startsWith('Reversal of ') && s.length > 12) return REVERSAL[lang] + systemLabel(s.slice(12), lang)
  return s
}

const NOT_INCLUDED: Record<string, { te: string; hi: string }> = {
  'fixed water charges': { te: 'స్థిర నీటి ఛార్జీలు', hi: 'पानी के स्थायी शुल्क' },
  'metered water': { te: 'మీటర్ నీరు', hi: 'मीटर वाला पानी' },
  'common-area water': { te: 'సాధారణ ప్రాంత నీరు', hi: 'साझा क्षेत्र का पानी' },
  'charges entered by hand': { te: 'చేతితో నమోదు చేసిన ఛార్జీలు', hi: 'हाथ से दर्ज शुल्क' },
  'metered water of the flat': { te: 'ఫ్లాట్ మీటర్ నీరు', hi: 'फ़्लैट का मीटर वाला पानी' },
}
const NOTE: Record<string, { te: string; hi: string }> = {
  'the effect depends on water that has not been used or read yet, so it cannot be known in advance': { te: 'ప్రభావం ఇంకా వాడని లేదా చదవని నీటిపై ఆధారపడుతుంది, కాబట్టి ముందుగా తెలియదు', hi: 'असर उस पानी पर निर्भर है जो अभी इस्तेमाल या पढ़ा नहीं गया, इसलिए पहले से पता नहीं चल सकता' },
  'the effect could not be calculated': { te: 'ప్రభావాన్ని లెక్కించలేకపోయాము', hi: 'असर की गणना नहीं हो सकी' },
}

// Why a decided setting change became out of date (status_note, written by the approval functions). A reason a person typed is not one of these and stays as typed.
const STALE: Record<string, { te: string; hi: string }> = {
  'the approval rule became stricter after the decision': { te: 'నిర్ణయం తీసుకున్న తర్వాత ఆమోద నియమం మరింత కఠినమైంది', hi: 'निर्णय के बाद स्वीकृति नियम और सख़्त हो गया' },
  'the approval rule now needs a different person to approve it': { te: 'ఆమోద నియమం ప్రకారం ఇప్పుడు దీన్ని వేరే వ్యక్తి ఆమోదించాలి', hi: 'स्वीकृति नियम के अनुसार अब इसे किसी दूसरे व्यक्ति को स्वीकृत करना होगा' },
  'the financial impact now meets a threshold that required a second approver when it was proposed': { te: 'ఆర్థిక ప్రభావం ఇప్పుడు ప్రతిపాదన సమయంలోనే రెండో ఆమోదకుడు అవసరమయ్యే పరిమితికి చేరింది', hi: 'वित्तीय असर अब उस सीमा तक पहुँच गया है जिसके लिए प्रस्ताव के समय ही दूसरे स्वीकृतकर्ता की ज़रूरत थी' },
  'the person who approved it no longer holds a deciding role under the approval rule': { te: 'దీన్ని ఆమోదించిన వ్యక్తికి ఆమోద నియమం ప్రకారం ఇప్పుడు నిర్ణయించే పాత్ర లేదు', hi: 'जिस व्यक्ति ने इसे स्वीकृत किया था, उसके पास अब स्वीकृति नियम के तहत निर्णय लेने वाली भूमिका नहीं है' },
}
const STALE_PREFIX: [string, { te: string; hi: string }][] = [
  ['the change can no longer be applied: ', { te: 'ఈ మార్పును ఇక వర్తింపజేయలేము', hi: 'यह बदलाव अब लागू नहीं किया जा सकता' }],
  ['the live configuration refused it: ', { te: 'ప్రస్తుత అమరికలు దీన్ని తిరస్కరించాయి', hi: 'मौजूदा सेटिंग ने इसे अस्वीकार कर दिया' }],
]
const IN_ENGLISH = { te: 'వివరం (ఆంగ్లంలో)', hi: 'विवरण (अंग्रेज़ी में)' }

/** The status note of a setting change in the reader's language. The database diagnostic after a system prefix is kept, labelled as English; anything else
 *  (a reason a person typed) is returned unchanged. */
export function statusNoteText(note: string | null | undefined, lang: Lang): string {
  const s = String(note ?? '')
  if (lang === 'en' || !s) return s
  if (STALE[s]) return STALE[s][lang]
  for (const [p, w] of STALE_PREFIX) if (s.startsWith(p)) return `${w[lang]} (${IN_ENGLISH[lang]}: ${s.slice(p.length)})`
  return s
}

/** The impact note the database writes for a setting change, in the reader's language. Returns null when the note is not one of the
 *  known forms (it may carry a database diagnostic); the caller then shows its own translated summary and keeps the original, labelled as English. */
export function impactNoteText(note: string | null | undefined, lang: Lang): string | null {
  const s = String(note ?? '')
  if (lang === 'en' || !s) return s
  if (NOTE[s]) return NOTE[s][lang]
  const m = /^in ([A-Z][a-z]{2} \d{4}) flats would pay (-?[\d.]+) more and (-?[\d.]+) less in all(?:; NOT included although it applies: (.+))?$/.exec(s)
  if (!m) return null
  const mo = month(m[1], lang)
  const amt = (v: string) => Number(v).toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
  const items = m[4] ? m[4].split(', ').map((x) => NOT_INCLUDED[x]?.[lang]) : []
  if (!mo || items.some((x) => !x)) return null
  const base = lang === 'te' ? `${mo}లో ఫ్లాట్లు మొత్తంగా ${amt(m[2])} ఎక్కువ, ${amt(m[3])} తక్కువ చెల్లిస్తాయి` : `${mo} में फ़्लैट कुल मिलाकर ${amt(m[2])} अधिक और ${amt(m[3])} कम चुकाएँगे`
  if (!items.length) return base
  return base + (lang === 'te' ? '; వర్తించినా ఇందులో చేర్చబడలేదు: ' : '; लागू होने पर भी इसमें शामिल नहीं: ') + items.join(', ')
}
