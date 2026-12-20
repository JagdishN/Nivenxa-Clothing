import type { Dict } from '../i18n'

// Words for the moments around a press: the page is still loading, the answer did not come, the apartment is no longer the one shown.
export const GUARD = {
  stillLoading: { en: 'The page is still loading. Nothing was sent. Press again in a moment.', te: 'పేజీ ఇంకా లోడ్ అవుతోంది. ఏమీ పంపలేదు. కొద్దిసేపట్లో మళ్లీ నొక్కండి.', hi: 'पेज अभी लोड हो रहा है। कुछ भेजा नहीं गया। थोड़ी देर में फिर दबाएँ।' },
  readyNow: { en: 'The page is ready. Please press again.', te: 'పేజీ సిద్ధంగా ఉంది. దయచేసి మళ్లీ నొక్కండి.', hi: 'पेज तैयार है। कृपया फिर दबाएँ।' },
  noAnswer: { en: 'No answer came from the server, so it is not known whether this was saved. What you entered is still here. Check the list first, then try again.', te: 'సర్వర్ నుండి సమాధానం రాలేదు, కాబట్టి ఇది సేవ్ అయిందో లేదో తెలియదు. మీరు నమోదు చేసినది ఇక్కడే ఉంది. ముందుగా జాబితాను చూసి, తర్వాత మళ్లీ ప్రయత్నించండి.', hi: 'सर्वर से जवाब नहीं आया, इसलिए पता नहीं कि यह सहेजा गया या नहीं। आपका भरा हुआ यहीं है। पहले सूची देखें, फिर कोशिश करें।' },
  otherApartment: { en: 'Nothing was saved. That page was for another apartment; you are now working in {name}. Open the page again.', te: 'ఏమీ సేవ్ కాలేదు. ఆ పేజీ మరో అపార్ట్‌మెంట్‌ది; మీరు ఇప్పుడు {name}లో పని చేస్తున్నారు. పేజీని మళ్లీ తెరవండి.', hi: 'कुछ सहेजा नहीं गया। वह पेज किसी दूसरे अपार्टमेंट का था; अभी आप {name} में काम कर रहे हैं। पेज फिर से खोलें।' },
  notSaid: { en: 'Nothing was saved, because the page was not ready when the button was pressed. Please try again.', te: 'బటన్ నొక్కినప్పుడు పేజీ సిద్ధంగా లేనందున ఏమీ సేవ్ కాలేదు. దయచేసి మళ్లీ ప్రయత్నించండి.', hi: 'बटन दबाते समय पेज तैयार नहीं था, इसलिए कुछ सहेजा नहीं गया। कृपया फिर कोशिश करें।' },
  lostTitle: { en: 'The apartment you were working in cannot be opened', te: 'మీరు పని చేస్తున్న అపార్ట్‌మెంట్‌ను తెరవలేము', hi: 'जिस अपार्टमेंट में आप काम कर रहे थे वह नहीं खुल सकता' },
  lostBody: { en: 'You may no longer be a member of {lost}, or it no longer uses these screens. Nothing was saved there. You can go on in your home apartment, {home}.', te: 'మీరు ఇక {lost} సభ్యులు కాకపోవచ్చు, లేదా అది ఇక ఈ పేజీలను ఉపయోగించదు. అక్కడ ఏమీ సేవ్ కాలేదు. మీ సొంత అపార్ట్‌మెంట్ {home}లో కొనసాగవచ్చు.', hi: 'हो सकता है आप अब {lost} के सदस्य न हों, या वह अब ये स्क्रीन इस्तेमाल न करता हो। वहाँ कुछ सहेजा नहीं गया। आप अपने मूल अपार्टमेंट {home} में आगे बढ़ सकते हैं।' },
  lostUnnamed: { en: 'that apartment', te: 'ఆ అపార్ట్‌మెంట్', hi: 'उस अपार्टमेंट' },
  goHomeApartment: { en: 'Go on in {home}', te: '{home}లో కొనసాగండి', hi: '{home} में आगे बढ़ें' },
  badNumber: { en: 'Enter a number for “{what}”. Enter 0 if there is nothing. Nothing was saved.', te: '“{what}” కోసం సంఖ్య నమోదు చేయండి. ఏమీ లేకపోతే 0 ఇవ్వండి. ఏమీ సేవ్ కాలేదు.', hi: '“{what}” के लिए संख्या भरें। कुछ न हो तो 0 भरें। कुछ सहेजा नहीं गया।' },
} satisfies Dict
