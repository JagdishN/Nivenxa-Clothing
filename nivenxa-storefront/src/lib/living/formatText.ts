// Words used by the shared formatters in format.ts (payment methods, payment status, balance meaning, relative days), in English, Telugu and Hindi.
// Kept in lib (not app/_ui/text) because format.ts is library code; it is registered in app/living/_ui/text/index.ts so the same three-language test covers it.
// The Telugu and Hindi wording needs a native speaker's review before release (R8).
import type { Lang } from './i18n-shared'

type Entry = Record<Lang, string>
export const FMT = {
  cash: { en: 'Cash', te: 'నగదు', hi: 'नकद' },
  upi: { en: 'UPI', te: 'యూపీఐ', hi: 'यूपीआई' },
  bank_transfer: { en: 'Bank transfer', te: 'బ్యాంక్ బదిలీ', hi: 'बैंक ट्रांसफ़र' },
  cheque: { en: 'Cheque', te: 'చెక్కు', hi: 'चेक' },
  other: { en: 'Other', te: 'ఇతరం', hi: 'अन्य' },
  advance: { en: 'Advance', te: 'ముందస్తు చెల్లింపు', hi: 'अग्रिम' },
  paid: { en: 'Paid', te: 'చెల్లించారు', hi: 'चुकाया गया' },
  partial: { en: 'Partial', te: 'పాక్షికం', hi: 'आंशिक' },
  unpaid: { en: 'Unpaid', te: 'చెల్లించలేదు', hi: 'बकाया' },
  not_billed: { en: 'Not billed', te: 'బిల్లు వేయలేదు', hi: 'बिल नहीं बना' },
  statusPaid: { en: 'Bill status: paid', te: 'బిల్లు స్థితి: చెల్లించారు', hi: 'बिल की स्थिति: चुकाया गया' },
  amountDue: { en: 'Amount due {amount}', te: 'చెల్లించవలసిన మొత్తం {amount}', hi: 'देय राशि {amount}' },
  advanceAvailable: { en: 'Advance available {amount}', te: 'అందుబాటులో ఉన్న ముందస్తు చెల్లింపు {amount}', hi: 'उपलब्ध अग्रिम राशि {amount}' },
  owesYou: { en: 'Association owes you {amount}', te: 'సంఘం మీకు ఇవ్వవలసినది {amount}', hi: 'संघ को आपको {amount} देने हैं' },
  owesSubject: { en: 'Association owes {who} {amount}', te: 'సంఘం {who}కి ఇవ్వవలసినది {amount}', hi: 'संघ को {who} को {amount} देने हैं' },
  owesBreakdown: { en: '({advance} advance + {reimbursement} reimbursement)', te: '({advance} ముందస్తు + {reimbursement} తిరిగి చెల్లింపు)', hi: '({advance} अग्रिम + {reimbursement} प्रतिपूर्ति)' },
  resident: { en: 'resident', te: 'నివాసి', hi: 'निवासी' },
  today: { en: 'Today, {time}', te: 'ఈరోజు, {time}', hi: 'आज, {time}' },
  yesterday: { en: 'Yesterday, {time}', te: 'నిన్న, {time}', hi: 'कल, {time}' },
  meterFlaggedGrace: { en: 'Meter flagged since {date}: billed at the last working month’s amount while within the grace period.', te: '{date} నుండి మీటర్ లోపం నమోదైంది: గ్రేస్ కాలంలో ఉన్నందున చివరిగా సరిగా పనిచేసిన నెల మొత్తం వేశారు.', hi: '{date} से मीटर में ख़राबी दर्ज: छूट अवधि में होने के कारण आख़िरी सही महीने की राशि ली गई।' },
  meterFlaggedEscalated: { en: 'Meter still flagged since {date}: an increased charge (step {step}) applied.', te: '{date} నుండి మీటర్ ఇంకా లోపంలో ఉంది: పెరిగిన ఛార్జీ (దశ {step}) వేశారు.', hi: '{date} से मीटर अब भी ख़राब: बढ़ा हुआ शुल्क (चरण {step}) लगाया गया।' },
  meterFlaggedNoRules: { en: 'Meter flagged since {date}: not charged yet, because the rules for faulty meters have not been entered.', te: '{date} నుండి మీటర్ లోపం నమోదైంది: లోపం ఉన్న మీటర్ల నియమాలు నమోదు కానందున ఇంకా ఛార్జీ వేయలేదు.', hi: '{date} से मीटर ख़राब दर्ज है: ख़राब मीटर के नियम दर्ज नहीं हैं, इसलिए अभी शुल्क नहीं लगाया गया।' },
  mergedFlatReason: { en: 'Flat {flat} (merged): {reason}', te: 'ఫ్లాట్ {flat} (కలిపినది): {reason}', hi: 'फ़्लैट {flat} (मिलाया गया): {reason}' },
} satisfies Record<string, Entry>
export type FmtKey = keyof typeof FMT
export const fmtWord = (lang: Lang, key: FmtKey, vars: Record<string, string | number> = {}) =>
  FMT[key][lang].replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
/** Locale for dates in the reader's language: Intl knows Telugu and Hindi month and weekday names. Amounts stay in en-IN everywhere. */
export const DATE_LOCALE: Record<Lang, string> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' }

/** The billing library explains an estimated water charge in English; show its known sentences in the reader's language (anything else is left as written). */
export function waterFallbackText(reason: string, lang: Lang): string {
  if (lang === 'en') return reason
  const one = (part: string): string => {
    const g = /^Meter flagged since (\S+) — billed at last working month's amount while within the grace period\.$/.exec(part)
    if (g) return fmtWord(lang, 'meterFlaggedGrace', { date: g[1] })
    const e = /^Meter still flagged since (\S+) — escalated charge \(step (\d+)\) applied\.$/.exec(part)
    if (e) return fmtWord(lang, 'meterFlaggedEscalated', { date: e[1], step: e[2] })
    const n = /^Meter flagged since (\S+) — not charged yet: the rules for faulty meters have not been entered\.$/.exec(part)
    if (n) return fmtWord(lang, 'meterFlaggedNoRules', { date: n[1] })
    return part
  }
  // a merged flat's reason is appended as "Flat X (merged): <sentence>"
  return reason.split(/ (?=Flat \S+ \(merged\): )/).map((p) => {
    const m = /^Flat (\S+) \(merged\): (.*)$/.exec(p)
    return m ? fmtWord(lang, 'mergedFlatReason', { flat: m[1], reason: one(m[2]) }) : one(p)
  }).join(' ')
}
