// Languages Vaani can listen and speak in. One table drives Whisper hints,
// voice selection, spoken approval questions and yes/no parsing.

export type LangCode = "auto" | "en" | "hi" | "ta" | "te" | "bn" | "mr"

export interface Lang {
  code: LangCode
  label: string
  native: string
  /** ISO-639-1 code passed to Whisper; undefined lets Whisper detect. */
  whisper?: string
  /** BCP-47 prefix for speechSynthesis voices. */
  voice?: string
  /** Unicode block of the script, for recognising replies. */
  script?: RegExp
  suggestion?: string
  ask?: string
  yes: string[]
  no: string[]
}

export const LANGS: Record<LangCode, Lang> = {
  auto: { code: "auto", label: "Auto", native: "Auto", yes: [], no: [] },
  en: { code: "en", label: "English", native: "English", whisper: "en", voice: "en", ask: "Should I go ahead? Say yes or no.", yes: [], no: [] },
  hi: {
    code: "hi",
    label: "Hindi / Hinglish",
    native: "हिन्दी",
    whisper: "hi",
    voice: "hi",
    script: /[ऀ-ॿ]/,
    ask: "Karun? Haan ya na boliye.",
    yes: [],
    no: [],
  },
  ta: {
    code: "ta",
    label: "Tamil",
    native: "தமிழ்",
    whisper: "ta",
    voice: "ta",
    script: /[஀-௿]/,
    suggestion: "நாளை என் காலெண்டரில் என்ன இருக்கிறது?",
    ask: "செய்யட்டுமா? ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.",
    yes: ["ஆம்", "ஆமாம்", "சரி", "செய்", "செய்யுங்கள்", "aam", "aama", "aamaam", "sari", "seiyungal"],
    no: ["இல்லை", "வேண்டாம்", "illai", "illa", "vendam", "venda"],
  },
  te: {
    code: "te",
    label: "Telugu",
    native: "తెలుగు",
    whisper: "te",
    voice: "te",
    script: /[ఀ-౿]/,
    suggestion: "రేపు నా క్యాలెండర్‌లో ఏముంది?",
    ask: "చేయమంటారా? అవును లేదా వద్దు అని చెప్పండి.",
    yes: ["అవును", "సరే", "చేయి", "చేయండి", "avunu", "sare", "cheyyi", "cheyandi"],
    no: ["వద్దు", "లేదు", "కాదు", "vaddu", "ledu", "kaadu"],
  },
  bn: {
    code: "bn",
    label: "Bengali",
    native: "বাংলা",
    whisper: "bn",
    voice: "bn",
    script: /[ঀ-৿]/,
    suggestion: "কাল আমার ক্যালেন্ডারে কী আছে?",
    ask: "করব? হ্যাঁ বা না বলুন।",
    yes: ["হ্যাঁ", "হাঁ", "ঠিক আছে", "করো", "করুন", "hyan", "haan", "thik ache", "koro"],
    no: ["না", "থাক", "করো না", "naa", "thak"],
  },
  mr: {
    code: "mr",
    label: "Marathi",
    native: "मराठी",
    whisper: "mr",
    voice: "mr",
    script: /[ऀ-ॿ]/,
    suggestion: "उद्या माझ्या कॅलेंडरमध्ये काय आहे?",
    ask: "करू का? हो किंवा नाही सांगा.",
    yes: ["हो", "होय", "ठीक आहे", "कर", "करा", "ho", "hoy", "theek aahe", "kara"],
    no: ["नाही", "नको", "nahi", "nako"],
  },
}

export const LANG_OPTIONS: LangCode[] = ["auto", "en", "hi", "ta", "te", "bn", "mr"]

export const isLangCode = (v: unknown): v is LangCode => typeof v === "string" && v in LANGS

/**
 * The language a reply is written in, from its script. Devanagari is Hindi
 * unless the user chose Marathi; Latin is English or Roman Hinglish.
 */
export function detectLang(text: string, preferred: LangCode = "auto"): LangCode {
  for (const code of ["ta", "te", "bn"] as const) if (LANGS[code].script!.test(text)) return code
  if (LANGS.hi.script!.test(text)) return preferred === "mr" ? "mr" : "hi"
  return "en" // Latin script: English or Roman Hinglish, both spoken by an Indian English voice
}
