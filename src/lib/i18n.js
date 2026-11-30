/**
 * i18n.js — spoken and on-screen strings.
 *
 * Two separate jobs, which is why this isn't just a label table:
 *   t()      → short on-screen labels (bilingual, Indic script + English hint)
 *   phrase() → full sentences for the read-back, which must sound natural
 *              when spoken aloud, not like a UI string read by a robot
 */

export const UI = {
  'hi-IN': {
    tabBol: 'बोलें',
    tabKhata: 'खाता',
    tabYaad: 'याद दिलाएँ',
    secLanguage: 'भाषा',
    secVoice: 'आवाज़',
    secSecurity: 'सुरक्षा',
    secAbout: 'ऐप के बारे में',
    amount: 'रकम',
    secTrend: 'रुझान',
    tabHome: 'होम',
    tabHisaab: 'हिसाब',
    secToday: 'आज',
    secPerformance: 'कारोबार',
    secOutstanding: 'बाकी',
    secActivity: 'गतिविधि',
    tabHistory: 'इतिहास',
    tabAnalytics: 'विश्लेषण',
    secData: 'डेटा',
    secDemo: 'डेमो',
    save: 'सहेजें',
    titleSettings: 'सेटिंग',
    tapToSpeak: 'बोलने के लिए दबाएँ',
    listening: 'सुन रहे हैं…',
    thinking: 'समझ रहे हैं…',
    confirm: 'सही है?',
    yes: 'हाँ, सही है',
    no: 'नहीं',
    saved: 'खाते में लिख दिया',
    undo: 'वापस लें',
    totalOutstanding: 'कुल बाकी',
    youGaveToday: 'आज उधार दिया',
    collectedToday: 'आज वसूल हुआ',
    owes: 'बाकी',
    settled: 'हिसाब साफ़',
    credit: 'उधार',
    payment: 'जमा',
    addManually: 'टाइप करके लिखें',
    newCustomer: 'नया ग्राहक',
    dayEnd: 'दिन का हिसाब',
    remind: 'याद दिलाएँ',
    sendWhatsApp: 'WhatsApp भेजें',
    recordVoice: 'अपनी आवाज़ में',
    whoIsThis: 'कौन?',
    days: 'दिन'
  },
  'kn-IN': {
    tabBol: 'ಮಾತಾಡಿ',
    tabKhata: 'ಖಾತೆ',
    tabYaad: 'ನೆನಪಿಸಿ',
    secLanguage: 'ಭಾಷೆ',
    secVoice: 'ಧ್ವನಿ',
    secSecurity: 'ಭದ್ರತೆ',
    secAbout: 'ಆ್ಯಪ್ ಬಗ್ಗೆ',
    amount: 'ಮೊತ್ತ',
    secTrend: 'ಪ್ರವೃತ್ತಿ',
    tabHome: 'ಮುಖಪುಟ',
    tabHisaab: 'ಲೆಕ್ಕ',
    secToday: 'ಇಂದು',
    secPerformance: 'ವ್ಯಾಪಾರ',
    secOutstanding: 'ಬಾಕಿ',
    secActivity: 'ಚಟುವಟಿಕೆ',
    tabHistory: 'ಇತಿಹಾಸ',
    tabAnalytics: 'ವಿಶ್ಲೇಷಣೆ',
    secData: 'ಡೇಟಾ',
    secDemo: 'ಡೆಮೊ',
    save: 'ಉಳಿಸಿ',
    titleSettings: 'ಸೆಟ್ಟಿಂಗ್ಸ್',
    tapToSpeak: 'ಮಾತಾಡಲು ಒತ್ತಿ',
    listening: 'ಕೇಳುತ್ತಿದ್ದೇವೆ…',
    thinking: 'ಅರ್ಥ ಮಾಡಿಕೊಳ್ಳುತ್ತಿದೆ…',
    confirm: 'ಸರಿಯಾಗಿದೆಯೇ?',
    yes: 'ಹೌದು, ಸರಿ',
    no: 'ಇಲ್ಲ',
    saved: 'ಖಾತೆಗೆ ಸೇರಿಸಲಾಗಿದೆ',
    undo: 'ರದ್ದು',
    totalOutstanding: 'ಒಟ್ಟು ಬಾಕಿ',
    youGaveToday: 'ಇಂದು ಸಾಲ ಕೊಟ್ಟದ್ದು',
    collectedToday: 'ಇಂದು ವಸೂಲಾದದ್ದು',
    owes: 'ಬಾಕಿ',
    settled: 'ಲೆಕ್ಕ ಮುಗಿದಿದೆ',
    credit: 'ಸಾಲ',
    payment: 'ಜಮಾ',
    addManually: 'ಟೈಪ್ ಮಾಡಿ',
    newCustomer: 'ಹೊಸ ಗ್ರಾಹಕ',
    dayEnd: 'ದಿನದ ಲೆಕ್ಕ',
    remind: 'ನೆನಪಿಸಿ',
    sendWhatsApp: 'WhatsApp ಕಳುಹಿಸಿ',
    recordVoice: 'ನಿಮ್ಮ ಧ್ವನಿಯಲ್ಲಿ',
    whoIsThis: 'ಯಾರು?',
    days: 'ದಿನ'
  },
  'ta-IN': {
    tabBol: 'பேசுங்க',
    tabKhata: 'கணக்கு',
    tabYaad: 'நினைவூட்டு',
    secLanguage: 'மொழி',
    secVoice: 'குரல்',
    secSecurity: 'பாதுகாப்பு',
    secAbout: 'ஆப் பற்றி',
    amount: 'தொகை',
    secTrend: 'போக்கு',
    tabHome: 'முகப்பு',
    tabHisaab: 'சுருக்கம்',
    secToday: 'இன்று',
    secPerformance: 'வணிகம்',
    secOutstanding: 'பாக்கி',
    secActivity: 'செயல்பாடு',
    tabHistory: 'வரலாறு',
    tabAnalytics: 'பகுப்பாய்வு',
    secData: 'தரவு',
    secDemo: 'டெமோ',
    save: 'சேமி',
    titleSettings: 'அமைப்புகள்',
    tapToSpeak: 'பேச அழுத்தவும்',
    listening: 'கேட்கிறோம்…',
    thinking: 'புரிந்துகொள்கிறோம்…',
    confirm: 'சரியா?',
    yes: 'ஆம், சரி',
    no: 'இல்லை',
    saved: 'கணக்கில் எழுதிவிட்டோம்',
    undo: 'திரும்பப் பெறு',
    totalOutstanding: 'மொத்த பாக்கி',
    youGaveToday: 'இன்று கடன் கொடுத்தது',
    collectedToday: 'இன்று வசூலானது',
    owes: 'பாக்கி',
    settled: 'கணக்கு முடிந்தது',
    credit: 'கடன்',
    payment: 'செலுத்தியது',
    addManually: 'தட்டச்சு செய்யவும்',
    newCustomer: 'புதிய வாடிக்கையாளர்',
    dayEnd: 'நாள் கணக்கு',
    remind: 'நினைவூட்டு',
    sendWhatsApp: 'WhatsApp அனுப்பு',
    recordVoice: 'உங்கள் குரலில்',
    whoIsThis: 'யார்?',
    days: 'நாள்'
  },
  'en-IN': {
    tabBol: 'Speak',
    tabKhata: 'Ledger',
    tabYaad: 'Remind',
    secLanguage: 'Language',
    secVoice: 'Voice',
    secSecurity: 'Security',
    secAbout: 'About',
    amount: 'Amount',
    secTrend: 'Trend',
    tabHome: 'Home',
    tabHisaab: 'Summary',
    secToday: 'Today',
    secPerformance: 'Business',
    secOutstanding: 'Outstanding',
    secActivity: 'Activity',
    tabHistory: 'History',
    tabAnalytics: 'Analytics',
    secData: 'Data',
    secDemo: 'Demo',
    save: 'Save',
    titleSettings: 'Settings',
    tapToSpeak: 'Hold to speak',
    listening: 'Listening…',
    thinking: 'Understanding…',
    confirm: 'Is this right?',
    yes: 'Yes, correct',
    no: 'No',
    saved: 'Written to the ledger',
    undo: 'Undo',
    totalOutstanding: 'Total outstanding',
    youGaveToday: 'Credit given today',
    collectedToday: 'Collected today',
    owes: 'owes',
    settled: 'All settled',
    credit: 'Credit',
    payment: 'Paid',
    addManually: 'Type instead',
    newCustomer: 'New customer',
    dayEnd: "Day's summary",
    remind: 'Remind',
    sendWhatsApp: 'Send on WhatsApp',
    recordVoice: 'In your own voice',
    whoIsThis: 'Who is this?',
    days: 'days'
  }
}

/** English hint shown under the Indic label, so anyone can navigate. */
export const UI_HINT = {
  tabBol: 'Speak',
  tabKhata: 'Ledger',
  tabYaad: 'Remind',
  totalOutstanding: 'Total outstanding',
  youGaveToday: 'Given today',
  collectedToday: 'Collected today',
  dayEnd: "Day's summary"
}

export function t (lang, key) {
  return UI[lang]?.[key] ?? UI['en-IN'][key] ?? key
}

/* ------------------------------------------------------------------ *
 * Spoken sentences
 * ------------------------------------------------------------------ */

/**
 * The read-back. This is the single most important string in the product:
 * it is what lets an owner who can't read the screen still catch a mistake
 * before it becomes a dispute.
 */
export function readBackEntry (lang, { type, amount, customerName }) {
  const a = Math.round(amount)
  switch (lang) {
    case 'hi-IN':
      return type === 'credit'
        ? `${customerName} के नाम ${a} रुपये उधार. सही है?`
        : `${customerName} ने ${a} रुपये जमा किए. सही है?`
    case 'kn-IN':
      return type === 'credit'
        ? `${customerName} ಅವರ ಹೆಸರಿಗೆ ${a} ರೂಪಾಯಿ ಸಾಲ. ಸರಿಯಾಗಿದೆಯೇ?`
        : `${customerName} ಅವರು ${a} ರೂಪಾಯಿ ಕೊಟ್ಟಿದ್ದಾರೆ. ಸರಿಯಾಗಿದೆಯೇ?`
    case 'ta-IN':
      return type === 'credit'
        ? `${customerName} பெயரில் ${a} ரூபாய் கடன். சரியா?`
        : `${customerName} ${a} ரூபாய் கொடுத்தார். சரியா?`
    default:
      return type === 'credit'
        ? `${a} rupees credit for ${customerName}. Is this right?`
        : `${customerName} paid ${a} rupees. Is this right?`
  }
}

export function spokenBalance (lang, name, balance) {
  const a = Math.abs(Math.round(balance))
  if (balance <= 0) {
    return {
      'hi-IN': `${name} का हिसाब साफ़ है.`,
      'kn-IN': `${name} ಅವರ ಲೆಕ್ಕ ಮುಗಿದಿದೆ.`,
      'ta-IN': `${name} கணக்கு முடிந்தது.`,
      'en-IN': `${name} has nothing outstanding.`
    }[lang]
  }
  return {
    'hi-IN': `${name} के ${a} रुपये बाकी हैं.`,
    'kn-IN': `${name} ಅವರಿಂದ ${a} ರೂಪಾಯಿ ಬಾಕಿ ಇದೆ.`,
    'ta-IN': `${name} இடம் ${a} ரூபாய் பாக்கி.`,
    'en-IN': `${name} owes ${a} rupees.`
  }[lang]
}

export function spokenTotal (lang, total, count) {
  const a = Math.round(total)
  return {
    'hi-IN': `आज कुल ${a} रुपये बाकी हैं, ${count} लोगों से.`,
    'kn-IN': `ಒಟ್ಟು ${a} ರೂಪಾಯಿ ಬಾಕಿ ಇದೆ, ${count} ಜನರಿಂದ.`,
    'ta-IN': `மொத்தம் ${a} ரூபாய் பாக்கி, ${count} பேரிடம்.`,
    'en-IN': `Total outstanding is ${a} rupees from ${count} people.`
  }[lang]
}

export function spokenSaved (lang) {
  return {
    'hi-IN': 'लिख दिया.',
    'kn-IN': 'ಬರೆದಾಯಿತು.',
    'ta-IN': 'எழுதிவிட்டேன்.',
    'en-IN': 'Written.'
  }[lang]
}

export function spokenNotUnderstood (lang) {
  return {
    'hi-IN': 'समझ नहीं आया. फिर से बोलिए.',
    'kn-IN': 'ಅರ್ಥವಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಹೇಳಿ.',
    'ta-IN': 'புரியவில்லை. மீண்டும் சொல்லுங்கள்.',
    'en-IN': "I didn't catch that. Please say it again."
  }[lang]
}

/** The reminder sent on WhatsApp — polite, because the relationship matters. */
export function reminderMessage (lang, { shopName, customerName, amount, days }) {
  const a = Math.round(amount)
  switch (lang) {
    case 'kn-IN':
      return `ನಮಸ್ಕಾರ ${customerName}, ${shopName} ಇಂದ. ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ ₹${a} ಬಾಕಿ ಇದೆ (${days} ದಿನಗಳಿಂದ). ಅನುಕೂಲವಾದಾಗ ಕೊಡಿ. ಧನ್ಯವಾದ 🙏`
    case 'ta-IN':
      return `வணக்கம் ${customerName}, ${shopName} இலிருந்து. உங்கள் கணக்கில் ₹${a} பாக்கி உள்ளது (${days} நாட்களாக). வசதிப்படும்போது கொடுங்கள். நன்றி 🙏`
    case 'en-IN':
      return `Hello ${customerName}, this is ${shopName}. There is ₹${a} outstanding on your account (${days} days). Please pay whenever convenient. Thank you 🙏`
    default:
      return `नमस्ते ${customerName} जी, ${shopName} से. आपके खाते में ₹${a} बाकी हैं (${days} दिन से). जब सुविधा हो तब दे दीजिएगा. धन्यवाद 🙏`
  }
}
