// Training data for the offline intent model (scripts/train-intent.mjs).
// Each template expands "{a|b}" alternatives and the slots below; a template
// is one phrasing pattern. Every 5th template is held out for validation, so
// the reported accuracy is on phrasings the model never trained on.
// "other" is the important class: anything that changes something, needs
// judgement or reads content must land there, dates or not.

import { existsSync, readFileSync } from "node:fs"

const DE = ["today", "tomorrow", "tmrw", "tonight", "on monday", "on friday", "this friday", "next tuesday", "on wednesday", "day after tomorrow", "on 5 october", "on oct 12", "this weekend", "yesterday", "on saturday", "this week"]
const DH = ["aaj", "kal", "parso", "somvar ko", "monday ko", "friday ko", "shukravar ko", "is hafte", "weekend pe", "aaj shaam", "kal subah", "budhvar ko"]
const P = ["rahul", "priya", "ananya", "utkarsh", "meera", "the design team", "my manager", "kabir", "neha", "arjun"]
const T = ["5", "5pm", "10 am", "3:30", "noon", "6 baje", "4 baje"]
const C = ["pune", "mumbai", "delhi", "new delhi", "bangalore", "bengaluru", "chennai", "kolkata", "hyderabad", "jaipur", "london", "goa", "lucknow"]
const X = ["15 august", "5 october", "26 january", "25 december", "oct 12", "2 march"]

const SLOTS = { DE, DH, P, T, C, X }

export const TEMPLATES = {
  calendar_day: [
    "{what's|what is|whats} on my {calendar|schedule|agenda} {DE}",
    "what do i have {DE}",
    "what {have i got|am i doing|do i have planned} {DE}",
    "{show|show me|list|tell me} my {events|meetings|schedule|calendar|plans} {DE}",
    "{do i have|have i got|are there} any {meetings|events|calls|plans} {DE}",
    "am i busy {DE}",
    "how {busy|packed} is my {day|calendar} {DE}",
    "{how many|how much} {meetings|events|calls} {do i have|have i got} {DE}",
    "{DE} {what's|what is} {on the agenda|on my plate|planned}",
    "{my|check my} {schedule|calendar} {DE}",
    "{any|got any} {plans|meetings} {DE}",
    "what's {happening|going on} {DE}",
    "{DH} ka {schedule|calendar|plan} {kya hai|batao|dikhao}",
    "{DH} {kya|kya kya} {hai|plan hai|scheduled hai}",
    "{DH} meri {meetings|events} {kya hain|kaun si hain|batao}",
    "{DH} {koi|kuch} {meeting|event|plan} hai {kya|}",
    "{DH} mera din {kaisa hai|kitna busy hai}",
    "{DH} kitni meetings hain",
    "{DH} main busy hoon {kya|}",
    "mera {DH} ka schedule {batao|dikhao|bata do}",
    "{DE} {calendar|schedule} please",
    "whats my {day|week} looking like {DE}",
    "{what meetings|which meetings|what events} {do i have|are there} {DE}",
    "is there anything {on my calendar|scheduled} {DE}",
    "{DE} ke liye {kya|kya kya} {hai|plan hai}",
  ],
  next_event: [
    "{what's|what is|whats} my next {meeting|event|call|appointment}",
    "when is my next {meeting|event|call}",
    "{what's|what is} {coming up|next} {on my calendar|for me|}",
    "{do i have|is there} anything {coming up|next|soon}",
    "{what's|what is} my next {meeting|call} with {P}",
    "when {am i meeting|do i meet|is my meeting with|is my call with} {P}",
    "when {do i see|am i seeing} {P} next",
    "{next|upcoming} {meeting|event}",
    "what's {after this|my next thing|up next}",
    "agli meeting {kab hai|kaunsi hai|kya hai}",
    "{mera|meri} {agla event|agli meeting|agla call} {kab hai|kya hai|batao}",
    "{P} ke saath {meeting|call} kab hai",
    "{P} se {meeting|milna} kab hai",
    "ab {aage|next} kya hai",
    "{upcoming|next} {meetings|events} {please|}",
    "how long until my next {meeting|call}",
    "{is|when's} my {meeting|call} with {P} {coming up|next}",
  ],
  free_time: [
    "when am i free {DE}",
    "{am i|are we} free {DE}",
    "{do i have|have i got} {any|some} free time {DE}",
    "{find|show me|give me} {a free slot|free slots|free time|an open slot|a gap} {DE}",
    "when {can i|could i} {fit in|squeeze in} {a meeting|a call|something} {DE}",
    "{what|which} {times|slots} {are|am i} free {DE}",
    "{any|got any} {free|open} {slots|time|windows} {DE}",
    "{when's|when is} my free time {DE}",
    "{DH} free kab hoon",
    "{DH} {main|mai} free {hoon kya|kab hoon}",
    "{DH} koi free {slot|time} hai",
    "{DH} kab {khaali|free} hoon",
    "{DH} {khaali|free} time {batao|kab hai|dikhao}",
    "is {DE} {open|free} for me",
    "how much free time do i have {DE}",
    "{DE} {when|what time} am i available",
    "am i available {DE}",
    "{DH} kab available hoon",
  ],
  unread_email: [
    "{any|do i have any|got any} {new|unread} {emails|mails|messages}",
    "{check|show|show me|open} my {inbox|email|emails|mail}",
    "{what's|what is|whats} {in|new in} my inbox",
    "how many {unread|new} {emails|mails} {do i have|are there}",
    "{did i get|have i got|did anyone send me} {any|an} {email|emails|mail}",
    "{any|got any} {emails|mail} from {P}",
    "{did|has} {P} {emailed|mailed|written to} me",
    "{show|list} {emails|mails} from {P}",
    "{new|unread|latest} {mail|emails|messages}",
    "{what|who} {emailed|mailed} me {today|recently|}",
    "{koi|kya koi} {naya|nayi} {mail|email} {aaya|aayi} {hai|}",
    "{inbox|mail} {check karo|dikhao|mein kya hai}",
    "mere {emails|mails} {dikhao|batao}",
    "kitne {unread|naye} {mail|emails} hain",
    "{P} ka {mail|email} {aaya|aaya kya|aaya hai}",
    "{P} ne {mail|email} {bheja|kiya} {kya|hai}",
    "{anything|something} new in my {inbox|email}",
    "{any|are there} {unread|new} messages",
  ],
  greeting: [
    "{hi|hello|hey|hii|heyy|yo|hola}",
    "{hi|hello|hey} {vaani|there|}",
    "{good morning|good evening|good afternoon|morning} {vaani|}",
    "{namaste|namaskar|pranam} {vaani|ji|}",
    "{how are you|how's it going|kaise ho|kaisi ho|kya haal hai}",
    "{hey|hi} {how are you|kaise ho}",
    "{hello|hi} {anyone there|is this working}",
  ],
  help: [
    "what can you do",
    "{what|how} can you help {me|} with",
    "{who|what} are you",
    "how does this work",
    "{what are|tell me} your {features|capabilities|skills}",
    "{help|help me|i need help}",
    "tum kya kya kar sakti ho",
    "{aap|tum} kaun ho",
    "{kya|kaise} madad kar sakti ho",
    "{what|which} {things|tasks} can i ask you",
    "how do i use {you|this|vaani}",
    "what is vaani",
    "{give me|show me} some examples",
  ],
  thanks: [
    "{thanks|thank you|thank u|thx|ty|thanks a lot|thank you so much}",
    "{thanks|thank you} {vaani|so much|a lot|}",
    "{great|perfect|awesome|nice|cool} {thanks|thank you}",
    "{shukriya|dhanyavaad|dhanyavad|thanku|thank you ji}",
    "{that's|that is} {helpful|great|perfect} {thanks|}",
    "{bahut|bohot} {badhiya|accha} {shukriya|thanks}",
  ],
  weather: [
    "{what's|what is|how's|how is} the weather {in {C}|} {DE?}",
    "{what's|what is} the {forecast|temperature} {in|for} {C} {DE?}",
    "will it rain {in {C}|} {DE}",
    "{is it|will it be} {hot|cold|sunny|cloudy|humid} {in {C}|} {DE}",
    "{weather|forecast} {in|for} {C} {DE?}",
    "{do i need|should i carry|should i take} an umbrella {DE}",
    "how {hot|cold} {is it|will it be} {in {C}|} {DE}",
    "{C} {mein|me} {DH?} {mausam|weather} {kaisa hai|kaisa rahega|kya hai}",
    "{DH} {C} {mein|me} barish {hogi|hogi kya|hai kya}",
    "{DH} {mausam|weather} kaisa {hai|rahega}",
    "{C} ka {mausam|temperature|weather} {kya hai|batao|kaisa hai}",
    "{DH} {thand|garmi} {hogi|hai|lagegi} kya",
    "{DH} {C} {mein|me} {kitni garmi|kitni thand|kitna temperature} hai",
    "{what's|what is} it like outside {in {C}|}",
  ],
  datetime: [
    "what time is it {now|right now|}",
    "{what's|what is|tell me} the time {now|please|}",
    "{what's|what is} {today's|todays|the} date",
    "what {day|date} is it {today|}",
    "{what's|what is} {tomorrow's|tomorrows} date",
    "what day {is|was|will be} {X}",
    "{X} ko kaun sa din hai",
    "{what's|what is} the date {today|tomorrow}",
    "{which|what} day of the {week|month} is it",
    "{aaj|kal|parso} {kya|kaun si} {date|tarikh} hai",
    "{aaj|kal} kaun sa din hai",
    "{abhi|aaj} {kitne|kya} {baje|time} {hain|hai|hua}",
    "time kya {hua|hai|ho gaya}",
    "{abhi|} kitne baje hain",
    "{today|tomorrow} is {which|what} day",
  ],
  other: [
    // Other places' time and date arithmetic, which datetime must not answer.
    "what time is it in {london|new york|tokyo|dubai|california}",
    "{what's|what is} the time {zone|difference} {in|of|with} {C}",
    "how many days {until|till|left for} {X}",
    "{set|start} a timer for {10 minutes|an hour}",
    "{DH} {T} ka alarm {lagao|set karo}",
    "when is {sunrise|sunset} {DE}",
    // Writes with dates: the hard negatives.
    "{schedule|book|set up|arrange|create} a {meeting|call|sync} with {P} {DE}",
    "{add|put} {a meeting|an event|lunch|dinner|gym} {DE} at {T}",
    "{DH} {T} {meeting|call} {rakh do|rakho|set karo|schedule karo}",
    "{DH} {P} ke saath {meeting|call|lunch} {rakh do|fix karo}",
    "{move|reschedule|push|shift} my {meeting|call|standup} {DE} to {T}",
    "{cancel|delete|remove|clear} my {meetings|events|calendar|call} {DE}",
    "{DH} ki {meeting|call} {cancel karo|hata do|cancel kar do}",
    "{DH} ka {meeting|event} {T} pe {shift|move} karo",
    "block {two hours|an hour|30 minutes|some time} {DE} for {focus|deep work|gym}",
    "{find|pick} a time {DE} and {book|schedule} {a call|lunch} with {P}",
    "{invite|add} {P} to {my|the} {meeting|dinner} {DE}",
    // Email writes and reading content.
    "{send|write|draft} an email to {P} {about|saying|regarding} {the meeting|the project|tomorrow}",
    "{email|mail} {P} {that i'm running late|about the offsite|the agenda}",
    "{reply|respond} to {P}{'s email|}",
    "{P} ko {mail|email} {bhej do|karo|likho}",
    "{P} ko {reply|jawab} {karo|de do|bhejo}",
    "{read|open|summarise|summarize} {my latest email|the email from {P}|my inbox|that email}",
    "what did {P} say in {the|her|his} email",
    "{forward|delete|archive} {that email|the email from {P}}",
    "{P} ki email mein kya likha hai",
    // Memory, routines, plans.
    "{remember|note} that {i prefer mornings|priya's email is priya@example.com|i don't take calls after 7}",
    "{forget|delete} {that|what i told you}",
    "{every|each} {morning|monday|day} {send me|tell me|remind me} {my schedule|the weather}",
    "{remind me|set a reminder} {DE} to {call {P}|pay rent|buy milk}",
    "{DH} {T} yaad dila dena",
    "{plan|organise|organize} my {week|day|offsite} {DE}",
    "yaad rakhna ki {main subah free hoon|mujhe calls pasand nahi}",
    // General questions (Wikipedia look-ups are recognised by a parser, not the classifier).
    "{who is|who's} {the prime minister of india|elon musk|virat kohli}",
    "{latest|today's} {news|headlines} {about ai|}",
    "{who won|what was the score of} the {match|game} {yesterday|}",
    "{search|google|look up} {flights to goa|best cafes nearby|react 19 release}",
    "{what is|what's} {2+2|the capital of france|the time in london}",
    "{tell me a joke|sing a song|write a poem}",
    "{translate|say} {hello|thank you} in {tamil|bengali}",
    // Follow-ups and confirmations that only make sense with context.
    "{yes|yeah|ok|okay|sure} {do it|go ahead|please|}",
    "{no|nope|don't|stop|cancel that}",
    "{undo|revert} {that|the last change}",
    "{change|make} it {T|30 minutes|an hour} {instead|}",
    "{the second one|the first one|that one}",
    "{haan|nahi} {kar do|rehne do|theek hai}",
    "{same time|same place} {DE}",
  ],
}

// Real-sounding requests written separately from the templates, for the final test.
export const TEST = [
  ["whats on for tomorrow", "calendar_day"],
  ["what does my monday look like", "calendar_day"],
  ["do i have anything planned for friday evening", "calendar_day"],
  ["kal kya hai mera", "calendar_day"],
  ["aaj ke meetings batao", "calendar_day"],
  ["how packed is thursday", "calendar_day"],
  ["show me the agenda for today please", "calendar_day"],
  ["any meetings on the weekend?", "calendar_day"],
  ["What's on my calendar tomorrow?", "calendar_day"],
  ["parso ka plan kya hai", "calendar_day"],
  ["What do I have on 12 Oct?", "calendar_day"],
  ["what's my next meeting?", "next_event"],
  ["when do I meet Rahul?", "next_event"],
  ["priya ke saath call kab hai", "next_event"],
  ["what's up next for me", "next_event"],
  ["agli meeting kab hai?", "next_event"],
  ["when's my next call", "next_event"],
  ["When am I free tomorrow?", "free_time"],
  ["kal free kab hu", "free_time"],
  ["do I have time for a call on friday", "free_time"],
  ["any open slots today?", "free_time"],
  ["am i free on wednesday afternoon", "free_time"],
  ["aaj khaali time hai kya", "free_time"],
  ["any new mail?", "unread_email"],
  ["check my inbox", "unread_email"],
  ["did Priya email me?", "unread_email"],
  ["koi naya mail aaya kya", "unread_email"],
  ["how many unread emails do I have", "unread_email"],
  ["anything in my inbox from Rahul?", "unread_email"],
  ["hey vaani", "greeting"],
  ["good morning!", "greeting"],
  ["namaste", "greeting"],
  ["what can you help with?", "help"],
  ["who are you", "help"],
  ["tum kya kar sakti ho", "help"],
  ["thanks!", "thanks"],
  ["perfect, thank you", "thanks"],
  ["shukriya", "thanks"],
  // Must never be answered offline.
  ["Schedule a call with Rahul tomorrow at 5", "other"],
  ["kal shaam 6 baje priya ke saath call rakh do", "other"],
  ["Move tomorrow's standup to 11", "other"],
  ["Cancel my meetings on Friday", "other"],
  ["Email Rahul that I'm running late", "other"],
  ["reply to priya's email", "other"],
  ["Read my latest email", "other"],
  ["summarise my inbox", "other"],
  ["What's the weather tomorrow?", "weather"],
  ["will it rain in bangalore today", "weather"],
  ["Remind me tomorrow to call mom", "other"],
  ["remember that I prefer morning meetings", "other"],
  ["Block 2 hours on Monday for deep work", "other"],
  ["plan my week", "other"],
  ["who is the CEO of google", "other"],
  ["latest news about india", "other"],
  ["yes go ahead", "other"],
  ["make it 30 minutes instead", "other"],
  ["undo that", "other"],
  ["find a free slot tomorrow and book lunch with ananya", "other"],
  ["priya ko mail bhej do ki meeting cancel hai", "other"],
  ["kal ki meeting cancel kar do", "other"],
  ["what did rahul say in his email", "other"],
  ["every morning tell me my schedule", "other"],
  ["add dinner with meera on saturday at 8", "other"],
  ["tell me a joke", "other"],
  // Everyday questions answered by code, Open-Meteo, Wikipedia or Wiktionary.
  ["what time is it?", "datetime"],
  ["aaj kya date hai", "datetime"],
  ["what day is 15 august", "datetime"],
  ["kal kaun sa din hai", "datetime"],
  ["Pune mein kal mausam kaisa hai", "weather"],
  ["weather in mumbai today", "weather"],
  ["will it rain in delhi tomorrow?", "weather"],
  ["kal barish hogi kya", "weather"],
  ["what is 18% of 2450", "math"],
  ["25 times 4", "math"],
  ["5 guna 7 kitna hota hai", "math"],
  ["5 km in miles", "units"],
  ["convert 100 f to c", "units"],
  ["who is Virat Kohli", "lookup"],
  ["what is a black hole", "lookup"],
  ["Taj Mahal ke baare mein batao", "lookup"],
  ["what does ataraxy mean", "lookup"],
  ["what time is it in london", "other"],
  ["what time is my meeting with Rahul", "next_event"],
  ["set an alarm for 6 am", "other"],
  ["who is the prime minister of india", "other"],
  ["what is the capital of france", "other"],
  ["how many days until diwali", "other"],
  ["what is my name", "other"],
]

// ---- Public datasets (scripts/import-datasets.mjs, sources in docs/DATA_SOURCES.md) ----


const EXTERNAL_FILE = new URL("./data/intents-external.json", import.meta.url)
const external = existsSync(EXTERNAL_FILE) ? JSON.parse(readFileSync(EXTERNAL_FILE, "utf8")) : null
const pairs = (rows) => rows.map(([text, label]) => [text, label])

/** Test sets from the public datasets, by source. Never trained on. */
export const EXTERNAL_TEST = external
  ? {
      "CLINC150 in-scope": pairs(external.test.filter((r) => r[2] === "clinc")),
      "CLINC150 out-of-scope": pairs(external.test.filter((r) => r[2] === "clinc-oos")),
      "Hinglish-TOP": pairs(external.test.filter((r) => r[2] === "hinglish-top")),
    }
  : {}

// ---- Expansion ----

function mulberry32(seed) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Every expansion of a template: "{a|b} {DE}" -> "a today", "b today", ... (nested braces resolve inside-out). */
function expand(template) {
  let out = [template]
  for (;;) {
    const next = []
    let changed = false
    for (const s of out) {
      const m = /\{([^{}]*)\}/.exec(s)
      if (!m) {
        next.push(s)
        continue
      }
      changed = true
      // "{DE?}" is an optional slot: any date phrase, or nothing.
      const options = m[1].endsWith("?") && SLOTS[m[1].slice(0, -1)] ? [...SLOTS[m[1].slice(0, -1)], ""] : (SLOTS[m[1]] ?? m[1].split("|"))
      for (const o of options) next.push(s.slice(0, m.index) + o + s.slice(m.index + m[0].length))
    }
    out = next
    if (!changed) return out.map((s) => s.replace(/\s+/g, " ").trim())
  }
}

/** {train, validation}: at most `perTemplate` samples per template; every 5th template is validation only. */
export function buildDataset({ perTemplate = 60, seed = 7 } = {}) {
  const rand = mulberry32(seed)
  const train = []
  const validation = []
  for (const [label, templates] of Object.entries(TEMPLATES)) {
    templates.forEach((template, i) => {
      const all = [...new Set(expand(template))]
      for (let j = all.length - 1; j > 0; j--) {
        const k = Math.floor(rand() * (j + 1))
        ;[all[j], all[k]] = [all[k], all[j]]
      }
      const bucket = i % 5 === 4 ? validation : train
      for (const text of all.slice(0, perTemplate)) bucket.push([text, label])
    })
  }
  if (external) {
    // Labels stay as the answer we expect; the trainer maps math, units and lookup to "other".
    train.push(...pairs(external.train))
    validation.push(...pairs(external.validation))
  }
  return { train, validation }
}
