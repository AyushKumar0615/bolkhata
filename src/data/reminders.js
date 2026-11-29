/**
 * reminders.js — reminder history.
 *
 * Deliberately built on the existing append-only audit store rather than a
 * new object store: no schema version bump, no migration, and reminder
 * events get the same immutability as financial ones.
 *
 * On honesty: Bolkhata opens a `wa.me` deep link. That hands the message to
 * WhatsApp with the text pre-filled — it does not send it, and it gives us
 * no delivery receipt. So we only ever record `reminder.opened`, and the UI
 * says "WhatsApp khola gaya", never "bhej diya". Claiming delivery we
 * cannot observe would be the kind of lie that costs a shopkeeper a
 * customer relationship.
 */

import { appendAudit, listAudit } from './repository.js'

export const CHANNELS = { WHATSAPP: 'whatsapp', COPIED: 'copied' }

/** Record that the owner opened or copied a reminder. Never "sent". */
export function logReminderOpened ({ shopId, customerId, channel, amountPaise, template, days }) {
  return appendAudit({
    shopId,
    action: 'reminder.opened',
    entityType: 'customer',
    entityId: customerId,
    meta: { channel, amountPaise, template, days }
  })
}

/** Every reminder event for a shop, newest first. */
export async function listReminderHistory (shopId, limit = 200) {
  const rows = await listAudit(shopId, 1000)
  return rows.filter((r) => r.action === 'reminder.opened').slice(0, limit)
}

/** customerId → { at, channel, amountPaise } for the most recent reminder. */
export async function lastRemindedMap (shopId) {
  const history = await listReminderHistory(shopId, 1000)
  const map = new Map()
  for (const row of history) {
    if (!map.has(row.entityId)) {
      map.set(row.entityId, { at: row.at, ...row.meta })
    }
  }
  return map
}

/* ------------------------------------------------------------------ *
 * Templates
 * ------------------------------------------------------------------ */

/**
 * Three tones for the same facts. A shopkeeper's relationship with a
 * customer who is a week late is not the relationship with one who is two
 * months late, and one template cannot serve both.
 */
export const TEMPLATES = [
  {
    id: 'gentle',
    label: 'Narmi se',
    hint: 'Pehli baar yaad dilane ke liye',
    build: (lang, v) => ({
      'kn-IN': `ನಮಸ್ಕಾರ ${v.name}, ${v.shop} ಇಂದ. ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ ₹${v.amount} ಬಾಕಿ ಇದೆ. ಅನುಕೂಲವಾದಾಗ ಕೊಟ್ಟರೆ ಸಾಕು. ಧನ್ಯವಾದ 🙏`,
      'ta-IN': `வணக்கம் ${v.name}, ${v.shop} இலிருந்து. உங்கள் கணக்கில் ₹${v.amount} பாக்கி உள்ளது. வசதிப்படும்போது கொடுத்தால் போதும். நன்றி 🙏`,
      'en-IN': `Hello ${v.name}, this is ${v.shop}. There is ₹${v.amount} outstanding on your account. Please pay whenever convenient. Thank you 🙏`,
      'hi-IN': `नमस्ते ${v.name} जी, ${v.shop} से. आपके खाते में ₹${v.amount} बाकी हैं. जब सुविधा हो तब दे दीजिएगा. धन्यवाद 🙏`
    }[lang])
  },
  {
    id: 'reminder',
    label: 'Seedha',
    hint: 'Din ginti ke saath',
    build: (lang, v) => ({
      'kn-IN': `ನಮಸ್ಕಾರ ${v.name}, ${v.shop}. ₹${v.amount} ಬಾಕಿ ${v.days} ದಿನಗಳಿಂದ ಇದೆ. ಈ ವಾರ ಕೊಡಲು ಸಾಧ್ಯವೇ? ಧನ್ಯವಾದ 🙏`,
      'ta-IN': `வணக்கம் ${v.name}, ${v.shop}. ₹${v.amount} பாக்கி ${v.days} நாட்களாக உள்ளது. இந்த வாரம் கொடுக்க முடியுமா? நன்றி 🙏`,
      'en-IN': `Hello ${v.name}, ${v.shop} here. ₹${v.amount} has been outstanding for ${v.days} days. Could you settle it this week? Thank you 🙏`,
      'hi-IN': `नमस्ते ${v.name} जी, ${v.shop} से. ₹${v.amount} ${v.days} दिन से बाकी हैं. इस हफ़्ते दे पाएंगे? धन्यवाद 🙏`
    }[lang])
  },
  {
    id: 'festival',
    label: 'Tyohaar',
    hint: 'Tyohaar se pehle hisaab saaf',
    build: (lang, v) => ({
      'kn-IN': `ನಮಸ್ಕಾರ ${v.name}, ${v.shop} ಇಂದ. ಹಬ್ಬದ ಮೊದಲು ಲೆಕ್ಕ ಮುಗಿಸುತ್ತಿದ್ದೇವೆ. ನಿಮ್ಮ ₹${v.amount} ಬಾಕಿ ಇದೆ. ಧನ್ಯವಾದ 🙏`,
      'ta-IN': `வணக்கம் ${v.name}, ${v.shop}. பண்டிகைக்கு முன் கணக்கை முடிக்கிறோம். உங்கள் ₹${v.amount} பாக்கி உள்ளது. நன்றி 🙏`,
      'en-IN': `Hello ${v.name}, ${v.shop} here. We are closing accounts before the festival. ₹${v.amount} is outstanding on yours. Thank you 🙏`,
      'hi-IN': `नमस्ते ${v.name} जी, ${v.shop} से. त्योहार से पहले हिसाब साफ़ कर रहे हैं. आपके ₹${v.amount} बाकी हैं. धन्यवाद 🙏`
    }[lang])
  }
]

export function buildReminder (templateId, lang, vars) {
  const tpl = TEMPLATES.find((t) => t.id === templateId) || TEMPLATES[0]
  return tpl.build(lang, vars) || TEMPLATES[0].build('hi-IN', vars)
}
