// A zero-token router: plain code decides whether a turn is simple enough for
// the small model. The big model's free quota is the scarcest resource, so it's
// saved for turns that change things, plan, or read untrusted content.
// When in doubt the answer is "heavy"; the eval suite checks the trade-off.

import type { VaaniUIMessage } from "./types"

export type Route = "light" | "heavy"

// Anything that writes, plans, or acts on someone else's words.
const HEAVY =
  /\b(schedule (a|an|me|my|it|this|that|the|call|meeting|time)|scheduling|book|create|add|set ?up|move|reschedul\w*|postpone|cancel\w*|delete|remove|erase|wipe|send|reply|respond|draft|write|forward|remind\w*|remember|forget|routine|every|daily|weekly|plan|organi[sz]e|invite|read|summari[sz]e|open|do what|rakh\w*|bhej\w*|hata\w*|badal\w*|kar do|kar de|likh\w*|yaad|jawab|mat|ko (?:mail|e-?mail|message|msg|call|reply|invite)\w*)\b/i
// Simple look-ups the small model handles well.
const LIGHT =
  /\b(what'?s|what is|what do i have|show|list|any|how many|when am i free|free (slot|time)|am i free|weather|rain|temperature|forecast|news|latest|score|price|who is|calendar|schedule for|kya hai|kab|kitne|batao|mausam|khabar)\b/i
// Indic scripts: the big model is noticeably better at them.
const INDIC = /[ऀ-෿]/

/** A request that writes, plans or acts on content: never a candidate for a canned answer. */
export const changesSomething = (text: string) => HEAVY.test(text)

export function routeTurn(messages: VaaniUIMessage[]): { route: Route; reason: string } {
  const last = messages.at(-1)
  if (!last) return { route: "heavy", reason: "empty" }
  // Resuming after an approval: the decision is made; the model only reports back.
  if (last.role === "assistant") return { route: "light", reason: "reporting an approved action" }
  const text = last.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join(" ")
    .trim()
  if (text.length > 160) return { route: "heavy", reason: "long request" }
  if (INDIC.test(text)) return { route: "heavy", reason: "Indic script" }
  if (HEAVY.test(text)) return { route: "heavy", reason: "changes something or reads content" }
  if (/\b(and then|then|after that|also)\b|;/.test(text)) return { route: "heavy", reason: "multi-step" }
  if (LIGHT.test(text)) return { route: "light", reason: "simple look-up" }
  return { route: "heavy", reason: "unclear, so the stronger model" }
}

export const routerEnabled = () => process.env.VAANI_ROUTER !== "off"

// ---- Tool selection ----
// Every tool schema is sent on every model call. The planning, routine and
// meeting-prep tools add ~1.1K tokens, so they're only offered when the
// request is about them. The core set can still do anything a user asks.

const CORE = ["list_events", "find_free_slots", "create_event", "update_event", "delete_event", "list_emails", "read_email", "find_contact", "send_email", "get_weather", "web_search", "remember", "forget"]
// `devanagari`: the same rules for Hindi and Marathi in their own script. Plain substrings, not \b
// (JavaScript's word boundaries are ASCII-only). They lean broad: an extra tool costs a little,
// a missing one means she can't do what was asked.
const OPTIONAL: { tools: string[]; when: RegExp; devanagari: RegExp }[] = [
  {
    tools: ["make_plan", "propose_changes"],
    when: /\b(plan|organi[sz]e|offsite|trip|and then|after that|also)\b|\b(and|aur|phir)\b.{0,80}\b(email|mail|send|block|add|schedule|move|delete|cancel|book|invite|rakh|bhej|hata)/i,
    devanagari: /योजना|प्लान|उसके बाद|आणि नंतर|(और|फिर|तथा|साथ ही|आणि|मग).{0,80}(मेल|भेज|रख|हटा|बदल|कैंसल|रद्द|बुक|ब्लॉक|शेड्यूल|जोड़|पाठव|ठेव)/,
  },
  {
    tools: ["create_routine", "list_routines", "delete_routine"],
    when: /\b(every|daily|weekly|each (day|morning|evening|week)|routines?|recurring|har (din|subah|shaam|hafte|roz)|roz|rozana)\b/i,
    devanagari: /हर (दिन|रोज़|रोज|सुबह|शाम|हफ्ते|हफ़्ते|सप्ताह|महीने)|रोज़|रोजाना|रोज़ाना|प्रतिदिन|दररोज|दर (आठवड्याला|दिवशी)|रोज सकाळी|रूटीन|दिनचर्या/,
  },
  {
    tools: ["meeting_prep"],
    when: /\b(prep|prepare|brief(ing)?|ready for|get ready|context for|before (my|the) (meeting|call|review|1:1))\b/i,
    devanagari: /तैयारी|तैयार कर|तयारी|प्रेप|ब्रीफ/,
  },
  // Repeating reminders for the user.
  {
    tools: ["set_reminder", "list_reminders", "cancel_reminder"],
    when: /\b(remind\w*|reminders?|tablets?|medicines?|meds|pills?|drink water)\b.{0,60}\b(every|daily|each|weekdays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|roz|har)\b|\b(every|daily|each)\b.{0,40}\bremind\w*|\breminders?\b/i,
    devanagari: /रोज़? .{0,30}याद|हर .{0,30}याद|दवा|गोली/,
  },
  // Staying in touch with people the user names.
  {
    tools: ["keep_in_touch"],
    when: /\b(keep in touch|stay in touch|haven'?t (talked|spoken) to|remind me to (call|message|text) \w+ every|catch up with \w+ (every|regularly)|check on \w+ every)\b/i,
    devanagari: /संपर्क में|बात नहीं हुई|हालचाल/,
  },
  // The week ahead: a plan for one card.
  {
    tools: ["plan_week", "make_plan", "propose_changes"],
    when: /\b(plan (my|your|the|this|next) week|week ahead|weekly plan|my week look|how('s| is) my week|plan (the )?week)\b/i,
    devanagari: /हफ्ते की (योजना|प्लानिंग)|पूरे हफ्ते|आने वाला हफ्ता/,
  },
  // Headlines on the morning call.
  {
    tools: ["news_topics"],
    when: /\b(my news|news (about|on|topics?)|headlines? (about|on)|in (my|the) (morning )?(call|briefing)|add .{1,30} to my (news|briefing))\b/i,
    devanagari: /खबर|ख़बर|न्यूज़/,
  },
  // Bulk mail: who sends it, and unsubscribing.
  {
    tools: ["newsletters", "unsubscribe"],
    when: /\b(unsubscribe|newsletters?|promotions?|promotional|spam(my)?|clean ?up (my )?(inbox|email|mail)|too many emails|junk mail|marketing emails?)\b/i,
    devanagari: /अनसब्सक्राइब|न्यूज़लेटर|फालतू (मेल|ईमेल)/,
  },
  // Spending from bank alerts.
  {
    tools: ["spending_summary"],
    when: /\b(spen[dt]|spending|expenses?|kharch\w*|how much (did|have) i (pay|paid|spend)|money (went|summary)|budget this week)\b/i,
    devanagari: /खर्च|पैसे कहाँ|कितना खर्च/,
  },
  // Files: email attachments, and Drive when allowed.
  {
    tools: ["find_files", "read_attachment"],
    when: /\b(find|where('s| is)|search|look for|dhundh\w*)\b.{0,40}\b(pdf|file|files|doc|document|attachment|sheet|spreadsheet|slides|deck|presentation|invoice|receipt|resume|cv|contract|photo|image|boarding pass)\b|\b(pdf|attachment)\b|\b(summari[sz]e|read|what does|what's in)\b.{0,40}\b(file|doc|document|contract|report|invoice|deck|presentation|agreement|proposal)\b/i,
    devanagari: /फाइल|फ़ाइल|पीडीएफ|दस्तावेज़|अटैचमेंट/,
  },
  // Decisions and notes from meetings and conversations.
  {
    tools: ["note_decision", "recall_decisions"],
    when: /\b(decid\w*|decision|agreed|what did (we|i|they|\w+) (say|discuss|talk|agree)|discussed|talked about|last (meeting|call|time)|notes? (from|about|on|that)|note that|minutes of|takeaways?|follow-?ups?|went (well|badly|fine|ok))\b/i,
    devanagari: /तय (हुआ|किया)|फैसला|क्या (बात|कहा) हुई|नोट कर|मीटिंग में/,
  },
  // Tickets: trains, flights, buses, shows.
  {
    tools: ["upcoming_trips"],
    when: /\b(pnr|train|flight|bus|ticket|tickets|boarding|trip|journey|itinerary|seat number|berth|coach|movie|show ?time|platform)\b/i,
    devanagari: /ट्रेन|फ्लाइट|टिकट|पीएनआर|यात्रा|सफर|बस/,
  },
  // Protected time: a block every day, kept clear of meetings.
  {
    tools: ["protect_time", "list_protected_time", "stop_protected_time"],
    when: /\b(focus|deep work|study|protect(ed)? (time|my)|block (out )?(\d+|an?|one|two|three) hours?|keep (\d+|an?|one|two|three) hours?|hours? (for|of) (study|focus|work|reading|gym|practice)|every (day|morning|evening|weekday).{0,40}(hours?|minutes?)|no meetings (before|after))\b/i,
    devanagari: /पढ़ाई|पढाई|फोकस|घंटे (पढ़|के लिए)|अभ्यास/,
  },
  // Lists: shopping, to-do, any named one.
  {
    tools: ["add_to_list", "show_lists", "check_off_list", "share_list"],
    when: /\b(lists?|shopping|groceries|grocery|to-?dos?|todo|my tasks|tick (it )?off|cross (it )?off|got the|sabzi|saman|samaan|kirana)\b/i,
    devanagari: /सूची|लिस्ट|सामान|किराना|यादी/,
  },
  // Splitting a bill with people.
  {
    tools: ["split_expense"],
    when: /\b(split|splitwise|share the (bill|cost|amount)|divide (the |it )?(bill|cost|amount)?|each (owes|pays)|who owes|hisaab|hissa|baant)\b/i,
    devanagari: /बांट|बाँट|हिस्सा|हिसाब|वाटून/,
  },
  // The journal: adding a line, or reading it back.
  {
    tools: ["journal_entry", "read_journal"],
    when: /\b(journal|diary|worth (keeping|remembering) (from )?today|today was|my day was|aaj ka din)\b/i,
    devanagari: /डायरी|जर्नल|आज का दिन|आजचा दिवस/,
  },
  // A WhatsApp message in the user's words.
  {
    tools: ["whatsapp_message"],
    when: /\b(whatsapp|whats app|wa msg|text|message|msg|sms|tell|let \w+ know)\b/i,
    devanagari: /व्हाट्सएप|मैसेज|संदेश|बता दो|बोल दो|सांग/,
  },
  // Help answering an email: a few replies to pick from.
  {
    tools: ["reply_options"],
    when: /\b(help me (reply|respond|answer|write back)|how (should|do|can) i (reply|respond|answer)|what (should|do|can) i (say|reply|write)( back)?|reply options|draft (a |some )?repl(y|ies)|suggest (a )?repl(y|ies)|quick repl(y|ies)|kya (likhu|jawab du|reply karu))\b/i,
    devanagari: /क्या जवाब|क्या लिखूं|रिप्लाई कैसे|उत्तर काय/,
  },
  // Birthdays from contacts.
  {
    tools: ["upcoming_birthdays"],
    when: /\b(birthdays?|b'?days?|bday|janamdin|janmadin)\b/i,
    devanagari: /जन्मदिन|बर्थडे|वाढदिवस/,
  },
  // A reminder for a place, not a time: "when I get home", "jab office pahunchu".
  {
    tools: ["remind_at_place", "list_place_reminders", "cancel_place_reminder"],
    when: /\b(when (i|we) (reach|get to|get home|get back|arrive|leave|am at|'m at|get there)|(once|as soon as) (i|we) (reach|get|arrive|leave)|on (my )?way (home|to)|place reminders?|reminders? (at|for) (home|office|work|the gym)|pahunch\w*|jab (main )?(ghar|office)|nikal\w*)\b/i,
    devanagari: /पहुंच|पहुँच|जब (मैं )?(घर|ऑफिस|दफ्तर)|निकलूं|निकलते/,
  },
  // Promises: noting one, asking what's owed or overdue, marking one done.
  {
    tools: ["track_promise", "list_promises", "update_promise"],
    when: /\b(promis\w*|owes? me|i owe|owe \w+|committed|said (he|she|they|i)'?d|(he|she|they)'ll (send|share|do|get|finish)|i'll (send|share|do|get|finish)|waiting on|pending from|overdue|follow-?ups?|deadline|due (today|tomorrow|this week)|what do (people|they) owe|vaada|wada)\b/i,
    devanagari: /वादा|वायदा|बकाया|पेंडिंग|देना है|भेजना है|वचन/,
  },
  // The day changed: move or cancel what's left of it in one go.
  {
    tools: ["change_day"],
    when: /\b(sick|unwell|ill|not feeling well|fever|emergency|day off|off today|clear (my|the) (day|calendar|schedule|morning|afternoon|evening)|(move|reschedule|push|shift|cancel|postpone) (all|everything|every meeting|my (whole|entire) day|all my|the rest of)|(can'?t|cannot|won'?t) (make|do) (it|anything|any of) today|tabiyat|bimar|chutti)\b/i,
    devanagari: /बीमार|तबियत|तबीयत|छुट्टी|सब (मीटिंग|कुछ) (कैंसल|रद्द|आगे|शिफ्ट)|सारी मीटिंग|पूरा दिन|आजारी|सुट्टी/,
  },
  // The same message to several people ("tell the team", "ask Priya and Rahul"): one card for all of them.
  {
    tools: ["propose_changes"],
    when: /\b(tell|ask|remind\w*|message|msg|text|whatsapp|ping|inform|let)\b.{0,60}\b(team|everyone|everybody|all of (them|us)|both|group|each of|guys|sab(ko|se)?|dono)\b|\b(tell|ask|remind|message|ping|inform)\s+[A-Z][a-z]+\s*(,|and|&|aur)\s*[A-Z][a-z]+/i,
    devanagari: /(सबको|सभी को|टीम|दोनों|सब लोगों|सगळ्यांना).{0,40}(बता|पूछ|याद|मैसेज|बोल|कह|सांग|विचार)|(बता|पूछ|याद|मैसेज|बोल|कह|सांग|विचार).{0,40}(सबको|सभी को|टीम|दोनों|सगळ्यांना)/,
  },
  // What came of reaching someone: "did Priya get back?", "what did Rahul say?", "don't follow up with him".
  {
    tools: ["reach_outs", "cancel_check_back"],
    when: /\b(get back|got back|gets back|heard back|hear back|replied|responded|answered|what did \w+ (say|tell|reply|answer)|did \w+ (say|reply|answer|respond|open|see|read|get)|check(ed|ing)? back|follow(ed|ing)?[ -]?up|conversations?|talk links?|links? (i|you|she|vaani) sent|reached out|kya (bola|kaha)|jawab (aaya|diya|bheja))\b/i,
    devanagari: /जवाब|क्या (बोला|कहा)|बताया|फॉलो|चेक बैक|लिंक|उत्तर|काय (म्हणाला|म्हणाली)/,
  },
  // Reaching someone for the user (a talk link by email or WhatsApp).
  {
    tools: ["call_contact"],
    when: /\b(find (a |some )?(time|slot)s?( to meet)? with|when (is|are|can) \w+ (free|meet)|set up (a )?(time|meeting|call|chat) with|meet(ing)? with \w+ (sometime|some time|whenever|next week|this week)|remind\w*|tell|ask|let (him|her|them|\w+) know|message|msg|text|whatsapp|reach( out)?|contact|call|talk to|speak to|ping|inform|follow ?up|check with|check(ing)? back|pass (it|this|that) on|batao|bata do|bol\w*|puch\w*|yaad dila\w*)\b/i,
    devanagari: /समय निकाल|टाइम (तय|फिक्स|निकाल)|कब फ्री|मिलने का समय|बता|बोल|कह|पूछ|याद दिला|मैसेज|मेसेज|संदेश|व्हाट्स|वॉट्स|कॉल|फ़ोन|फोन|संपर्क|सांग|विचार|कळव|आठवण/,
  },
]

// "Call Yagnik and tell him the changes are pushed" asks her to pass on a message, not to book a call.
const PASS_ON = /\b(call|phone|ring|tell|inform|message|msg|text|whatsapp|ping|ask|let (him|her|them|\w+) know|pass (it|this|that) on|batao|bata do|bol(o|na| do)|puch(o|na| lo)|kaho|keh do)\b/i
// Anything about a time, a day or a reminder for the user themselves leaves the choice to the model.
const SCHEDULING =
  /\b(schedule|book|set ?up|invite|calendar|appointment|slot|block|add (a |an |the )?(meeting|event|call)|meeting (at|on|for|with)|(at|by|around) \d{1,2}(:\d\d)?|\d{1,2}(:\d\d)? ?(am|pm|baje)|o'?clock|remind me|reminder|me to (call|text|message|ask|tell|ring|phone)|today|tonight|tomorrow|next (week|month)|this (evening|afternoon|morning|weekend)|(mon|tues|wednes|thurs|fri|satur|sun)day|kal|parso)\b/i

/**
 * The request is a message to pass on to someone, with nothing about scheduling: a meeting isn't
 * what was asked for, whatever the model makes of "call". A meeting proposed for it is sent back.
 */
export function passesOnMessage(text: string): boolean {
  return PASS_ON.test(text) && !SCHEDULING.test(text)
}

/** Why a meeting proposal was sent back for a message to pass on. */
export const NOT_A_MEETING =
  "They asked you to pass on a message to someone, not to schedule a meeting. Use call_contact (find_contact first for their email and number) with the message in full, as you'd say it to them."

/**
 * Which tools to offer for a request given as plain text (what the user said, with the turns just
 * before it, so "Both" after "email or WhatsApp?" still gets the reach-out tool), plus tools
 * already in play. Hindi and Marathi (Devanagari) have their own keywords; other Indian scripts
 * (Bengali, Tamil, Telugu...) have none yet, so they get every optional tool.
 */
export function selectToolsForText(text: string, all: string[], used: Set<string> = new Set()): string[] {
  const otherScript = /[\u0980-\u0DFF]/.test(text)
  const picked = new Set([...CORE, ...OPTIONAL.filter((o) => otherScript || o.when.test(text) || o.devanagari.test(text)).flatMap((o) => o.tools)])
  return all.filter((t) => picked.has(t) || used.has(t))
}

/**
 * Which tools to offer the model for this request. Tools already used in the
 * conversation stay available so an approval can resume them.
 */
export function selectTools(messages: VaaniUIMessage[], all: string[]): string[] {
  const lastUser = [...messages].reverse().find((m) => m.role === "user")
  const text = (lastUser?.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join(" ")
  const used = new Set(messages.flatMap((m) => m.parts.flatMap((p) => (p.type.startsWith("tool-") ? [p.type.slice(5)] : []))))
  return selectToolsForText(text, all, used)
}
