// The part of the offline answerer that the trainer (scripts/train-intent.mjs)
// and the app must agree on exactly: features, the rules on top of the
// classifier, and the parsers for maths, units and look-ups. No imports, so
// Node runs it directly and the reported numbers are what the app does.

// ---- Features ----

// Date words become one token, so "kal ka schedule" and "Friday's schedule"
// teach the model the same thing and it generalises to dates it never saw.
const DATE_WORDS =
  /\b(today|tonight|tomorrow|tomorow|tmrw|tmr|yesterday|aaj|aj|kal|parso|parson|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thurs|fri|sat|sun|somvar|somwar|mangalvar|mangalwar|budhvar|budhwar|guruvar|guruwar|shukravar|shukrawar|shanivar|shaniwar|ravivar|raviwar|itwar|itvaar|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|weekend)(s)?\b/g

const IS_DATE_WORD = new RegExp(DATE_WORDS.source, "i")

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9ऀ-ॿ\s]/g, " ")
    .replace(/(.)\1{2,}/g, "$1$1")
    .replace(DATE_WORDS, " zdate ")
    .replace(/\d+/g, " 0 ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Words, word pairs and character trigrams: trigrams absorb Hinglish spelling variety ("kya"/"kyaa"). */
export function features(text: string): string[] {
  const words = normalize(text).split(" ").filter(Boolean)
  const out = new Set<string>(["bias:len" + Math.min(words.length, 12)])
  for (const w of words) out.add(`w:${w}`)
  for (let i = 0; i + 1 < words.length; i++) out.add(`b:${words[i]} ${words[i + 1]}`)
  for (const w of words) {
    const padded = `<${w}>`
    for (let i = 0; i + 3 <= padded.length; i++) out.add(`c:${padded.slice(i, i + 3)}`)
  }
  return [...out]
}

// Where a person's name sits: "with Rahul", "from Priya", "Rahul ke saath", "Priya ne".
const NAME_AFTER = /\b(?:with|from|meet|meeting|see|seeing)\s+([a-z]+)/g
const NAME_BEFORE = /\b([a-z]+)\s+(?:ke saath|ke sath|se|ka|ki|ne)\b/g

/** Words that are probably names, so an unfamiliar name isn't mistaken for an unfamiliar request. */
export function nameWords(text: string): Set<string> {
  const t = normalize(text)
  return new Set([...t.matchAll(NAME_AFTER), ...t.matchAll(NAME_BEFORE)].map((m) => m[1]))
}

// A place in a weather question: "in Pune", "for new delhi tomorrow", "Pune mein", "in Paris, Texas".
const PLACE_AFTER =
  /\b(?:in|at|for)\s+([a-z][a-z .-]{1,40}?(?:,\s*[a-z][a-z .-]{1,30}?)?)(?=\s+(?:today|tonight|tomorrow|this|next|on|right now|now|later|aaj|kal|parso|ka|ki|ke|mein|me)\b|\s*[?.!,]|\s*$)/i
const PLACE_BEFORE = /^\W*(?:(?:aaj|aj|kal|parso)\s+)?([a-z][a-z .-]{1,30}?)\s+(?:mein|me|mai|ka|ki|ke)\b/i
// "Pune me" is Hinglish for "in Pune"; "give me the weather" is not. Only Hinglish questions use PLACE_BEFORE.
const HINGLISH_WEATHER = /\b(mausam|kaisa|kaisi|kya|hai|hoga|hogi|rahega|barish|baarish|thand|garmi|batao)\b/i
const NOT_PLACES = /^(the|my|a|an|today|tomorrow|aaj|kal|parso|weather|mausam|this|next|morning|evening|night|afternoon|week|weekend|here|there|outside|kya|kaisa|kaisi)$/i
// Hindi words that mean the "place" is a phrase ("Luke jaha hai waha ka mausam"), not a city.
const NOT_PLACE_WORDS = /\b(hai|hain|jaha|jahan|waha|wahan|yaha|yahan|kaha|kahan|mera|meri|mere|apne|uske|iske|hamare|tumhare|ghar|office)\b/i

/** The city a weather question names, if any, with its region when one is given ("Paris, Texas"). */
export function placeIn(text: string): string | undefined {
  for (const re of HINGLISH_WEATHER.test(text) ? [PLACE_AFTER, PLACE_BEFORE] : [PLACE_AFTER]) {
    const m = re.exec(text.trim())
    const [city, rawRegion] = (m?.[1] ?? "")
      .trim()
      .replace(/[\s,]+(today|tomorrow|aaj|kal)$/i, "")
      .split(/\s*,\s*/)
    // "in Pune, will it rain" has no region; "in Paris, Texas" does.
    const region = rawRegion && rawRegion.split(/\s+/).length <= 3 && !NOT_PLACES.test(rawRegion) && !NOT_PLACE_WORDS.test(rawRegion) && !/\b(and|or|what|how|will|is|it|any|weather|mausam)\b/i.test(rawRegion) ? rawRegion : undefined
    const place = region ? `${city}, ${region}` : city
    if (!city || city.split(/\s+/).length > 3 || NOT_PLACES.test(city) || NOT_PLACE_WORDS.test(city)) continue
    if (!/^(the|my|a|an|this|next)\b/i.test(place) && !/\b(weather|mausam|rain|barish|baarish|temperature)\b/i.test(place)) return place
  }
  return undefined
}

/**
 * Words the model never saw in training (names and places aside). A small
 * classifier is confidently wrong about words it has never seen ("kal mausam
 * kaisa hai" looked like a calendar question when "mausam" was unknown), so any
 * unknown word means "don't answer offline".
 */
export function unknownWords(text: string, known: Set<string>, extra: string[] = []): string[] {
  const exempt = new Set([...nameWords(text), ...extra.flatMap((e) => normalize(e).split(" "))])
  return normalize(text)
    .split(" ")
    .filter((w) => w && w !== "0" && w !== "zdate" && !known.has(w) && !exempt.has(w))
}

// ---- Rules on top of the classifier ----

// Each intent needs a word that actually supports it. The classifier scores
// word overlap, so "when's my next pay day" looks like "when's my next
// meeting" and "what can I do in Hong Kong" like "what can you do"; this rule
// is what stops those. Checked on the raw text.
const EVIDENCE: Record<string, RegExp> = {
  calendar_day:
    /\b(am i|i am|i'?m|hoon|hu|my|mera|meri)\b.*\b(busy|packed|booked)\b|\b(busy|packed|booked)\b.*\b(am i|hoon|hu)\b|\b(calendar|schedule|agenda|plans?|planned|meetings?|events?|appointments?|on my plate|what do i have|what have i got|what am i doing|what'?s happening|meri meetings?|mera din)\b|^\W*(aaj|aj|kal|parso|\w+ ko)\s+(ka |ki |ke )?(kya|kya kya)\s+(hai|plan hai)\b/i,
  next_event: /\b(meetings?|meet|events?|calls?|appointments?|milna|seeing)\b|\b(coming up|up next|next thing|after this|aage kya|next kya)\b/i,
  free_time: /\b(free|available|open slots?|slots?|gaps?|khaali|khali|fit in|squeeze)\b/i,
  unread_email: /\b(e-?mails?|mails?|inbox|emailed|mailed)\b/i,
  greeting: /^\W*(hi+|hello+|hey+|yo|hola|namaste|namaskar|pranam|good (morning|afternoon|evening)|morning)\b|\b(how are you|how's it going|how is it going|kaise ho|kaisi ho|kya haal)\b/i,
  help: /\b(what can you|what (things|kinds?|sorts?|types?) of (things|questions|tasks)|what can i ask|how can you help|can you help me\W*$|i need help\W*$|^\W*help( me)?\W*$|who are you|what are you|what is vaani|kaun ho|kya (kya )?kar sakt|kaise madad|capabilit|your features|how does this work|how do i use (you|this|vaani)|give me (some )?examples)\b/i,
  thanks: /\b(thanks?|thank you|thank u|thx|ty|thanku|shukriya|dhanyavaa?d|appreciate|grateful|much obliged)\b/i,
  weather: /\b(weather|rain|raining|rainy|temperature|temp|forecast|mausam|barish|baarish|thand|thandi|garmi|sunny|cloudy|humid|humidity|umbrella|snow|snowing|hot|cold|degrees)\b/i,
  // A real question about the clock or calendar date, not any sentence containing "time".
  datetime:
    /\b(what'?s|what is|whats|tell me) (the )?(time|date|day)\b|\bwhat (time|day|date)\b|\btime (is it|now|please|right now)\b|\b(today'?s|tomorrow'?s|todays|tomorrows) date\b|\b(which|what) day\b|\bday of the (week|month)\b|\b(today|tomorrow) is (which|what) day\b|\bkitne baje\b|\b(kya|kitna) time\b|\btime kya (hua|hai|ho gaya)\b|\bkaun ?sa din\b|\b(kya|kaun si) (date|tarikh|taarikh|tareekh)\b/i,
}
// Other domains that share words with calendar questions ("what time is boarding
// scheduled", "aaj ke liye kya alarm scheduled hai"), commands to call or text,
// and writes the router's patterns don't cover ("take work off my calendar").
const NOT_OURS =
  /\b(alarms?|timers?|reminders?|weather|temperature|forecast|mausam|rain|uv|boarding|flights?|trains?|pay ?days?|pay ?checks?|salary|songs?|music|playlist|news|world|stocks?|traffic|roads?|streets?|highways?|route|rasta|raasta|sadak)\b|^\W*(call|text|message|ring|dial|phone)\b|\btake .{0,30}\b(off|from|out of)\b|\bmail me\b/i
const VETO: Record<string, RegExp> = {
  weather: /\b(sunrise|sunset|uv|pollen|air quality|aqi|alarms?|timers?|reminders?|climate change|global warming|season|khatam|ac|thermostat|room|indoors?|inside|fridge|oven|body|average|dauraan|during|usually|typically|normally|melt|ummid|expect|kab hota|history|record|saal|years?|yearly|annual|kitne din|hoti hai|hota hai)\b/i,
  // Another place's time, time zones, or date arithmetic this doesn't do.
  datetime:
    /\b(in|at) (?!the (morning|evening|afternoon|night))[a-z]|\b(zone|timezone|cst|est|pst|gmt|utc|ist|from now|ago|until|till|left|since|remaining|alarms?|timers?|meetings?|calls?|events?|appointments?|free|busy|flights?|trains?|boarding|open|close|closing|sunset|sunrise|birthday|holiday|leap|daylight|minutes?|seconds?|hours?|split|mera|meri|my)\b/i,
}

export function hasEvidence(intent: string, text: string): boolean {
  const t = text.trim()
  if (intent === "weather" || intent === "datetime") return EVIDENCE[intent].test(t) && !VETO[intent].test(t)
  return !NOT_OURS.test(t) && (EVIDENCE[intent]?.test(t) ?? false)
}

// ---- Maths: the whole question must parse, or there is no answer ----

export interface MathAnswer {
  expression: string
  value: number
}

const MATH_PREFIX =
  /^(please |ok |okay |hey vaani |vaani )*(what is|whats|what's|what are|calculate|compute|how much is|how much are|tell me|solve|find|work out|i need to know|can you tell me|can you calculate|could you calculate|do you know|the answer to|the result of|the value of|what does|what do|what|the)\s+/i
const POLITE = /^(please|pls|ok|okay|hey|hi|vaani|hey vaani)[,\s]+/i
const MATH_SUFFIX = /\s*(for me|please|equals?|equal to|=|\?|is|come to|make|kitna (hota )?hai|kitne (hote )?hain|kya (hota )?hai|batao|bata do|kitna hua|hota hai)\s*$/i

type Tok = { t: "num"; v: number } | { t: "op"; v: string }

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}
const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100000, lakhs: 100000, million: 1000000, crore: 10000000 }
const NUMBER_RUN = new RegExp(`\\b(?:${[...Object.keys(SMALL), ...Object.keys(SCALE)].join("|")})(?:[\\s-]+(?:${[...Object.keys(SMALL), ...Object.keys(SCALE)].join("|")}))*\\b`, "g")

/**
 * "seventeen" -> "17", "two hundred fifty" -> "250", "1.5 lakh" stays as is. Speech often writes numbers as words.
 * A run that isn't one number ("twenty twenty", "one two three") is left as words, so it doesn't parse.
 */
function numberWords(s: string): string {
  return s.replace(NUMBER_RUN, (run) => {
    let total = 0
    let current = 0
    // What came before: a word may follow a scale, or be a unit after a tens ("twenty five").
    let last: "none" | "tens" | "small" | "scale" = "none"
    for (const w of run.split(/[\s-]+/)) {
      if (w in SMALL) {
        const unitAfterTens = last === "tens" && SMALL[w] >= 1 && SMALL[w] <= 9
        if (last !== "none" && last !== "scale" && !unitAfterTens) return run
        current += SMALL[w]
        last = SMALL[w] >= 20 && SMALL[w] % 10 === 0 ? "tens" : "small"
      } else if (w === "hundred") {
        current = (current || 1) * 100
        last = "scale"
      } else {
        total += (current || 1) * SCALE[w]
        current = 0
        last = "scale"
      }
    }
    return String(total + current)
  })
}

/** Commas only as thousands separators: "12,450" or the Indian "1,20,000". "2,5" is a decimal comma or a list, not 25. */
function validGrouping(n: string): boolean {
  return !n.includes(",") || /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(n) || /^\d{1,2}(,\d{2})*,\d{3}(\.\d+)?$/.test(n)
}

function tokenizeMath(input: string): Tok[] | null {
  let s = ` ${numberWords(input.toLowerCase())} `
  // Command forms first: "add 4 and 5", "sum of 4 and 5", "subtract 4 from 9", "multiply 4 by 5", "divide 9 by 3".
  s = s
    .replace(/\b(?:add|sum of|total of)\s+([\d.,]+)\s+(?:and|to|plus)\s+([\d.,]+)/g, " $1 + $2 ")
    .replace(/\bsubtract\s+([\d.,]+)\s+from\s+([\d.,]+)/g, " $2 - $1 ")
    .replace(/\b(?:multiply|product of)\s+([\d.,]+)\s+(?:by|and|with)\s+([\d.,]+)/g, " $1 * $2 ")
    .replace(/\bdivide\s+([\d.,]+)\s+by\s+([\d.,]+)/g, " $1 / $2 ")
    .replace(/\b(?:square ?root of|sqrt of|sqrt|root of)\s*/g, " √ ")
    .replace(/%\s*of\b|\bper ?cent of\b/g, " %of ")
    .replace(/\b(?:multiplied by|times|into|guna)\b|[×x](?=\s*[\d(])/g, " * ")
    .replace(/\b(?:divided by|over)\b|÷/g, " / ")
    .replace(/\bplus\b/g, " + ")
    .replace(/\bminus\b/g, " - ")
    .replace(/\b(?:to the power of|raised to)\b|\*\*/g, " ^ ")
    .replace(/\bsquared\b/g, " ^ 2 ")
    .replace(/\bcubed\b/g, " ^ 3 ")
  const out: Tok[] = []
  const re = /\s*(?:(\d[\d,]*(?:\.\d+)?|\.\d+)|(%of|[-+*/^()√]))\s*/y
  s = s.trim()
  let i = 0
  while (i < s.length) {
    re.lastIndex = i
    const m = re.exec(s)
    if (!m || m.index !== i || m[0].length === 0) return null
    if (m[1] !== undefined) {
      if (!validGrouping(m[1])) return null
      const clean = m[1].replace(/,/g, "")
      if (!/^\d*\.?\d+$/.test(clean)) return null
      out.push({ t: "num", v: Number(clean) })
    } else out.push({ t: "op", v: m[2] })
    i = re.lastIndex
  }
  return out
}

/** "18% of 2450", "456 plus 781", "square root of 10500", "5 guna 3 kitna hota hai". */
export function parseMath(text: string): MathAnswer | null {
  let q = numberWords(text.trim().toLowerCase().replace(/[’`]/g, "'").replace(/[?!.]+$/, ""))
  for (let i = 0; i < 3; i++) q = q.replace(POLITE, "").replace(MATH_PREFIX, "").replace(MATH_SUFFIX, "").trim()
  if (!/\d/.test(q) || q.length > 80) return null
  // "10-4", "50-50", "24/7", "9/11" or "25/12/2026" on their own are slang, a
  // score, a name or a date, not a sum; "0x10" is hex.
  if (/^\d+\s*-\s*\d+$/.test(text.trim()) && !/\s-\s/.test(text)) return null
  if (/^\d+(?:[-/]\d+)+$/.test(q) || /\b0x[0-9a-f]/i.test(q)) return null
  const toks = tokenizeMath(q)
  if (!toks || !toks.some((t) => t.t === "op" && t.v !== "(" && t.v !== ")")) return null
  let pos = 0
  const peek = () => toks[pos]
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v
  const parts: string[] = []
  function primary(): number {
    const tok = peek()
    if (!tok) throw 0
    if (tok.t === "num") {
      pos++
      return tok.v
    }
    if (tok.v === "(") {
      pos++
      const v = expr()
      if (!isOp(")")) throw 0
      pos++
      return v
    }
    throw 0
  }
  // A minus sign binds looser than a power: "-2 squared" is -(2²) = -4.
  function unary(): number {
    if (isOp("-")) {
      pos++
      return -unary()
    }
    return power()
  }
  function root(): number {
    if (isOp("√")) {
      pos++
      const v = root()
      if (v < 0) throw 0
      return Math.sqrt(v)
    }
    return primary()
  }
  function power(): number {
    const base = root()
    if (isOp("^")) {
      pos++
      return base ** unary()
    }
    return base
  }
  function term(): number {
    let v = unary()
    while (isOp("*") || isOp("/") || isOp("%of")) {
      const op = peek()!.v
      pos++
      const r = unary()
      if (op === "/" && r === 0) throw 0
      v = op === "*" ? v * r : op === "/" ? v / r : (v / 100) * r
    }
    return v
  }
  function expr(): number {
    let v = term()
    while (isOp("+") || isOp("-")) {
      const op = peek()!.v
      pos++
      const r = term()
      v = op === "+" ? v + r : v - r
    }
    return v
  }
  try {
    const value = expr()
    if (pos !== toks.length || !Number.isFinite(value) || Math.abs(value) > 1e15) return null
    for (const [i, t] of toks.entries()) {
      // A minus with no number or ")" before it is a sign: written against its number ("-2", not "- 2").
      const sign = t.t === "op" && t.v === "-" && (i === 0 || (toks[i - 1].t === "op" && toks[i - 1].v !== ")"))
      parts.push(t.t === "num" ? fmt(t.v) : sign ? "−" : t.v === "%of" ? "% of" : t.v === "*" ? "×" : t.v === "/" ? "÷" : t.v)
    }
    const expression = parts.join(" ").replace(/\( /g, "(").replace(/ \)/g, ")").replace(/√ /g, "√").replace(/− /g, "-").replace(/ % of/g, "% of")
    return { expression, value }
  } catch {
    return null
  }
}

export function fmt(n: number): string {
  if (n === 0) return "0"
  // Below 1, four significant digits, so 0.00001234 isn't shown as 0; very small numbers in scientific notation.
  if (Math.abs(n) < 1e-9) return n.toPrecision(4).replace(/\.?0+e/, "e")
  if (Math.abs(n) < 1) return n.toLocaleString("en-IN", { maximumSignificantDigits: 4 })
  return (Math.round(n * 1e4) / 1e4).toLocaleString("en-IN", { maximumFractionDigits: 4 })
}

// ---- Units ----

type Dim = "length" | "mass" | "volume" | "speed" | "temperature"
const UNITS: Record<string, { dim: Dim; toBase: number; name: [string, string] }> = {}
function unit(dim: Dim, toBase: number, name: [string, string], aliases: string[]) {
  for (const a of aliases) UNITS[a] = { dim, toBase, name }
}
unit("length", 0.001, ["millimetre", "millimetres"], ["mm", "millimeter", "millimeters", "millimetre", "millimetres"])
unit("length", 0.01, ["centimetre", "centimetres"], ["cm", "cms", "centimeter", "centimeters", "centimetre", "centimetres"])
unit("length", 1, ["metre", "metres"], ["m", "meter", "meters", "metre", "metres"])
unit("length", 1000, ["kilometre", "kilometres"], ["km", "kms", "kilometer", "kilometers", "kilometre", "kilometres"])
unit("length", 0.0254, ["inch", "inches"], ["inch", "inches"])
unit("length", 0.3048, ["foot", "feet"], ["ft", "foot", "feet"])
unit("length", 0.9144, ["yard", "yards"], ["yd", "yds", "yard", "yards"])
unit("length", 1609.344, ["mile", "miles"], ["mi", "mile", "miles"])
unit("mass", 0.001, ["gram", "grams"], ["g", "gm", "gms", "gram", "grams", "gramme", "grammes"])
unit("mass", 1, ["kilogram", "kilograms"], ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms"])
unit("mass", 0.45359237, ["pound", "pounds"], ["lb", "lbs", "pound", "pounds"])
unit("mass", 0.028349523125, ["ounce", "ounces"], ["oz", "ounce", "ounces"])
unit("mass", 1000, ["tonne", "tonnes"], ["tonne", "tonnes", "metric ton", "metric tons"])
unit("volume", 0.001, ["millilitre", "millilitres"], ["ml", "millilitre", "millilitres", "milliliter", "milliliters"])
unit("volume", 1, ["litre", "litres"], ["l", "litre", "litres", "liter", "liters", "ltr"])
unit("volume", 3.785411784, ["US gallon", "US gallons"], ["gallon", "gallons", "gal"])
unit("volume", 0.946352946, ["US quart", "US quarts"], ["quart", "quarts", "qt"])
unit("volume", 0.473176473, ["US pint", "US pints"], ["pint", "pints", "pt"])
unit("volume", 0.2365882365, ["US cup", "US cups"], ["cup", "cups"])
unit("volume", 0.01478676478125, ["tablespoon", "tablespoons"], ["tablespoon", "tablespoons", "tbsp"])
unit("volume", 0.00492892159375, ["teaspoon", "teaspoons"], ["teaspoon", "teaspoons", "tsp"])
unit("speed", 1, ["km/h", "km/h"], ["km/h", "kmph", "kph", "kilometres per hour", "kilometers per hour"])
unit("speed", 1.609344, ["mph", "mph"], ["mph", "miles per hour"])
unit("speed", 3.6, ["m/s", "m/s"], ["m/s", "metres per second", "meters per second"])
unit("temperature", 0, ["°C", "°C"], ["c", "°c", "celsius", "celcius", "celsisus", "centigrade", "degrees celsius", "degree celsius", "degrees c"])
unit("temperature", 0, ["°F", "°F"], ["f", "°f", "fahrenheit", "farenheit", "degrees fahrenheit", "degree fahrenheit", "degrees f"])
unit("temperature", 0, ["K", "K"], ["k", "kelvin", "kelvins"])

const UNIT_NAMES = Object.keys(UNITS)
  .sort((a, b) => b.length - a.length)
  .map((u) => u.replace(/[/.°]/g, (c) => `\\${c}`))
  .join("|")
const U = `(${UNIT_NAMES})`
const N = "(-?\\d[\\d,]*(?:\\.\\d+)?|a|an|one)"
const UNIT_PATTERNS = [
  // "5 feet in inches", "convert 100 f to c", "32 degrees fahrenheit in celsius"
  new RegExp(`^(?:convert\\s+)?${N}\\s*(?:degrees?\\s+)?${U}\\s+(?:in|to|into|in to|as)\\s+(?:degrees?\\s+)?${U}$`, "i"),
  // "how many teaspoons are in two cups" (digits only), "how many inches in a foot"
  new RegExp(`^how many\\s+${U}\\s+(?:are\\s+)?(?:there\\s+)?in\\s+(?:${N}\\s*)?${U}$`, "i"),
  // Hinglish: "5 km kitne miles hote hain", "5 km mein kitne miles"
  new RegExp(`^${N}\\s*${U}\\s+(?:mein|me|mai)?\\s*kitne\\s+${U}(?:\\s+(?:hote|hota))?(?:\\s+(?:hain|hai))?$`, "i"),
]

export interface UnitAnswer {
  from: { value: number; unit: string }
  to: { value: number; unit: string }
}

function toNumber(s: string | undefined): number | null {
  if (!s) return 1
  if (/^(a|an|one)$/i.test(s)) return 1
  if (!validGrouping(s.replace(/^-/, ""))) return null
  const n = Number(s.replace(/,/g, ""))
  return Number.isFinite(n) ? n : null
}

function convertTemp(v: number, from: string, to: string): number {
  const c = from === "°C" ? v : from === "°F" ? ((v - 32) * 5) / 9 : v - 273.15
  return to === "°C" ? c : to === "°F" ? (c * 9) / 5 + 32 : c + 273.15
}

/** "5 feet in inches", "how many cups in 4 quarts", "100 F to C". */
export function parseUnits(text: string): UnitAnswer | null {
  let q = text.trim().replace(/[’`]/g, "'").replace(/[?!.]+$/, "").toLowerCase()
  for (let i = 0; i < 3; i++) q = q.replace(POLITE, "").replace(MATH_PREFIX, "").replace(/\s*(please|for me)\s*$/i, "").trim()
  for (const [i, re] of UNIT_PATTERNS.entries()) {
    const m = re.exec(q)
    if (!m) continue
    // "how many <to> in <n> <from>" puts the target unit first.
    const [value, fromName, toName] = i === 1 ? [toNumber(m[2]), m[3], m[1]] : [toNumber(m[1]), m[2], m[3]]
    const from = UNITS[fromName]
    const to = UNITS[toName]
    if (value === null || !from || !to || from.dim !== to.dim || from === to) return null
    const result = from.dim === "temperature" ? convertTemp(value, from.name[0], to.name[0]) : (value * from.toBase) / to.toBase
    const label = (u: typeof from, v: number) => (u.dim === "temperature" || u.dim === "speed" ? u.name[0] : Math.abs(v) === 1 ? u.name[0] : u.name[1])
    return { from: { value, unit: label(from, value) }, to: { value: result, unit: label(to, result) } }
  }
  return null
}

// ---- Look-ups: Wikipedia for "who/what is X", Wiktionary for word meanings ----

/** `definite`: asked with "the" ("the amusement park"), so it may mean a specific one, not the topic. */
export type Lookup = { kind: "wiki"; entity: string; who: boolean; definite: boolean } | { kind: "define"; word: string }

const PERSONAL = /\b(vaani|i|me|my|mine|myself|we|us|our|you|your|yours|yourself|tum|tumhara|aap|aapka|aapki|mera|meri|mere|mujhe|hum|humara|it|this|that|these|those|he|she|they|him|her|them|his|its|their|here|there)\b/i
// Words that make "what is X" about the moment (not an article), or about Vaani's own data.
const LIVE =
  /\b(time|date|day|today|tomorrow|tonight|now|current|currently|latest|recent|new|next|last|weather|temperature|forecast|rain|mausam|news|score|price|prices|rate|rates|traffic|status|update|updates|schedule|calendar|meeting|meetings|email|emails|mail|inbox|plan|plans|agenda|event|events|reminder|alarm|timer|balance|order|deal|answer|problem|matter|point|difference|best|worst|top|cheapest|nearest|open|closed|happening|going on|up|plural|synonym|opposite|antonym|spelling|clock|say|says|plus|minus|times|divided|multiplied|percent|sum|square|root|squared|cubed)\b/i

// "What's cooking", "what's good", "what is sup": greetings, not topics.
const IDIOMS =
  /^(cooking|good|gud|popping|poppin|sup|crackin|cracking|shaking|shakin|good with you|new with you|wrong|wrong with you|the move|the deal|the word|the story|the buzz|the scene|the vibe|the tea|the haps|the craic|the plan|the game plan|the 411|going down|the good word)$/i

function cleanEntity(raw: string): string | null {
  if (IDIOMS.test(raw.trim().replace(/[?!.,]+$/, ""))) return null
  const e = raw
    .trim()
    .replace(/[?!.,]+$/, "")
    .replace(/^(a|an|the)\s+/i, "")
    .trim()
  if (!/^[a-z0-9][a-z0-9 .'&-]{0,60}$/i.test(e)) return null
  const words = e.split(/\s+/)
  if (words.length > 5 || e.length < 2) return null
  if (PERSONAL.test(e) || LIVE.test(e) || IS_DATE_WORD.test(e)) return null
  // Relations need reasoning or go stale: "the capital of France", "the CEO of Google".
  if (/\b(of|in|on|for|to|with|about|from|between|by|and|or|vs|versus|like)\b/i.test(e)) return null
  if (/\d/.test(e) && !/^[a-z]/i.test(e)) return null
  return e
}

/** "who is Virat Kohli", "what is a black hole", "Taj Mahal ke baare mein batao", "what does ataraxy mean". */
export function parseLookup(text: string): Lookup | null {
  const t = text.trim().replace(/[’`]/g, "'").replace(/\s+/g, " ").replace(/[?!.]+$/, "")
  const define = [
    /^(?:what does|what do) (?:the word )?"?([a-z-]{2,30})"? mean$/i,
    /^(?:what is|what's|whats) the (?:meaning|definition) of (?:the word )?"?([a-z-]{2,30})"?$/i,
    /^(?:define|meaning of|definition of|define the word) "?([a-z-]{2,30})"?$/i,
    /^"?([a-z-]{2,30})"? (?:ka|ki) (?:matlab|meaning|arth) (?:kya )?(?:hai|hota hai)$/i,
    /^"?([a-z-]{2,30})"? (?:means|meaning) (?:kya )?(?:hai|hota hai)$/i,
  ]
  for (const re of define) {
    const m = re.exec(t)
    if (m && !PERSONAL.test(m[1]) && !LIVE.test(m[1])) return { kind: "define", word: m[1].toLowerCase() }
  }
  const wiki: [RegExp, boolean][] = [
    [/^(?:who is|who's|whos|who was|who are|who were) (.+)$/i, true],
    [/^(?:what is|what's|whats|what are|what was|what were) (.+)$/i, false],
    [/^(?:tell me about|tell me something about|who or what is|search wikipedia for|look up) (.+)$/i, false],
    [/^(.+?) (?:kaun hai|kaun tha|kaun thi|kaun hain|kaun the|kon hai|kon tha|kon thi)$/i, true],
    [/^(.+?) (?:ke|ki) (?:baare|bare|baray) (?:mein|me|mai) (?:batao|bataiye|bata do|btao|bataao)$/i, false],
    [/^(.+?) kya (?:hota|hoti) hai$/i, false],
  ]
  for (const [re, who] of wiki) {
    const m = re.exec(t)
    if (!m) continue
    // "Who is the PM of India" changes over time: never answered from a page intro.
    // "Who is Rahul" is almost always someone the user knows, not a Wikipedia page.
    if (who && (/^(the|a|an)\s/i.test(m[1].trim()) || !/\S\s+\S/.test(m[1].trim()))) return null
    const entity = cleanEntity(m[1])
    return entity ? { kind: "wiki", entity, who, definite: /^the\s/i.test(m[1].trim()) } : null
  }
  return null
}

// ---- The decision ----

/** Intents the classifier learns. Maths, units and look-ups are recognised by parsers instead. */
export const CLASSIFIER_INTENTS = ["calendar_day", "next_event", "free_time", "unread_email", "weather", "datetime", "greeting", "help", "thanks", "other"] as const
export type OfflineIntent = Exclude<(typeof CLASSIFIER_INTENTS)[number], "other"> | "math" | "units" | "lookup"

export interface Verdict {
  intent: string
  confidence: number
}

/**
 * Whether to answer offline, and as what. `verdict` is the classifier's output,
 * `known` the words it trained on, `writes` whether the router sees a change.
 * Parsers go first (a sum that parses is a sum); the classifier next; a
 * Wikipedia or dictionary look-up last, when nothing else claimed it.
 */
export function decide(
  text: string,
  verdict: Verdict,
  opts: { threshold: number; known: Set<string>; writes: boolean },
): { intent: OfflineIntent; confidence: number } | null {
  const t = text.trim()
  if (!t || t.length > 160 || opts.writes || /[ऀ-෿]/.test(t)) return null
  if (parseMath(t)) return { intent: "math", confidence: 1 }
  if (parseUnits(t)) return { intent: "units", confidence: 1 }
  const { intent, confidence } = verdict
  if (intent !== "other" && confidence >= opts.threshold && hasEvidence(intent, t)) {
    // Weather needs a named city: there's no location to assume.
    const place = intent === "weather" ? placeIn(t) : undefined
    if (intent === "weather" && !place) return null
    if (unknownWords(t, opts.known, place ? [place] : []).length === 0) return { intent: intent as OfflineIntent, confidence }
  }
  // Last: an encyclopedia or dictionary question, when nothing above claimed it.
  // parseLookup refuses anything personal, live or relational on its own.
  if (parseLookup(t)) return { intent: "lookup", confidence: 1 }
  return null
}
