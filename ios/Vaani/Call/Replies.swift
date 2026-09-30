import Foundation

/// Understanding short spoken answers on the call. Plain word matching: the
/// questions are narrow, so there's nothing a model would do better here.
nonisolated enum Replies {
    enum Snooze: Equatable {
        case go
        case later(minutes: Int)
    }

    private static let numbers: [String: Int] = [
        "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
        "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "twenty five": 25, "thirty": 30, "forty": 40, "forty five": 45, "sixty": 60, "ninety": 90,
    ]

    private static func words(_ text: String) -> String {
        " " + text.lowercased().replacingOccurrences(of: "[^a-z0-9 ]", with: " ", options: .regularExpression).split(separator: " ").joined(separator: " ") + " "
    }

    private static func has(_ text: String, _ phrases: [String]) -> Bool {
        phrases.contains { text.contains(" \($0) ") }
    }

    /// Minutes mentioned: "10", "ten minutes", "half an hour", "an hour".
    static func minutes(in text: String) -> Int? {
        let t = words(text)
        if has(t, ["half an hour", "half hour"]) { return 30 }
        if has(t, ["an hour", "one hour", "1 hour"]) { return 60 }
        if let m = t.range(of: #" (\d{1,3}) "#, options: .regularExpression), let n = Int(t[m].trimmingCharacters(in: .whitespaces)) { return n }
        for (word, n) in numbers.sorted(by: { $0.key.count > $1.key.count }) where t.contains(" \(word) ") { return n }
        return nil
    }

    /// "Yes, go ahead" / "call me back in 10 minutes" / nil when it's unclear.
    static func snooze(_ text: String?, defaultMinutes: Int) -> Snooze? {
        guard let text, !text.isEmpty else { return nil }
        let t = words(text)
        let later = has(t, ["later", "snooze", "call back", "call me back", "call me in", "not now", "in a bit", "in a while", "minutes", "minute", "sleep", "few more", "hour", "wait"])
        if later {
            let m = minutes(in: text) ?? defaultMinutes
            return .later(minutes: min(120, max(1, m)))
        }
        if has(t, ["yes", "yeah", "yep", "ready", "go", "go ahead", "sure", "start", "okay", "ok", "tell me", "now", "fine", "alright", "all right", "please", "continue", "i m up", "im up", "awake", "morning"]) { return .go }
        return nil
    }

    enum GoodTime: Equatable {
        case yes
        case no
        /// They said when, too: "no, call me at 7:30".
        case later(Date)
    }

    /// "Is this a good time for your briefing?" A time in the answer means "call me then" only
    /// when it's a no ("not now, call me at 7:30"), not in a yes ("go ahead, I've a meeting at 9").
    static func goodTime(_ text: String?, now: Date = .now) -> GoodTime? {
        guard let text, !text.isEmpty else { return nil }
        let t = words(text)
        let no = has(t, ["no", "nope", "not now", "not really", "not a good time", "not good", "not great", "not ready", "bad time", "later", "busy", "call me back", "call back", "snooze", "in a bit", "in a while", "not yet", "nah", "sleep", "sleeping", "driving", "can t", "cant", "cannot", "wait", "hold on", "give me", "few more", "call me at", "call me in", "call me around", "ring me"])
        let yes = has(t, ["yes", "yeah", "yep", "yup", "sure", "go", "go ahead", "ready", "okay", "ok", "fine", "good", "it is", "perfect", "please", "start", "tell me", "now", "alright", "all right", "absolutely", "of course", "morning", "i m up", "im up", "awake"])
        if no || !yes, let when = callBack(text, now: now) { return .later(when) }
        if no { return .no }
        if yes { return .yes }
        return nil
    }

    /// "When should I call you back?" "Never", "don't call back", "skip today".
    static func noCallBack(_ text: String?) -> Bool {
        guard let text else { return false }
        return has(words(text), ["never", "don t call", "dont call", "do not call", "don t call back", "no call back", "no need", "skip today", "skip it", "not today", "don t bother", "dont bother", "forget it"])
    }

    private static let hourWords: [String: Int] = ["one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "noon": 12]
    private static let minuteWords: [String: Int] = ["o five": 5, "oh five": 5, "ten": 10, "fifteen": 15, "twenty": 20, "twenty five": 25, "thirty": 30, "forty": 40, "forty five": 45, "fifty": 50, "fifty five": 55]

    /// When to call back: "in 20 minutes", "half an hour", "at 7", "7:30", "seven thirty", "8 pm".
    /// A button sends "time HH:mm". Nil if there's no time in it. Always in the next 16 hours.
    /// `bareMinutes`: the answer to "when?" can be just a number ("twenty"), meaning minutes.
    static func callBack(_ text: String?, now: Date = .now, calendar: Calendar = .current, bareMinutes: Bool = false) -> Date? {
        guard let text, !text.isEmpty else { return nil }
        if text.hasPrefix("time "), let at = clock(Int(text.dropFirst(5).prefix(2)) ?? -1, Int(text.suffix(2)) ?? 0, pm: nil, h24: true, now: now, calendar: calendar) { return at }
        let t = words(text)

        // Relative: "in 20 minutes", "an hour", "two hours", "half an hour", "a few minutes".
        if has(t, ["half an hour", "half hour", "thirty minutes"]) { return now.addingTimeInterval(30 * 60) }
        if has(t, ["an hour and a half", "hour and a half"]) { return now.addingTimeInterval(90 * 60) }
        if has(t, ["a few minutes", "few minutes", "a few more minutes", "few more minutes", "a few more", "few more mins", "a couple of minutes", "couple of minutes", "a couple more minutes", "couple more minutes"]) { return now.addingTimeInterval(5 * 60) }
        if let m = t.range(of: #" (\d{1,3}|an|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|twenty five|thirty|forty|forty five|sixty|ninety) (more )?(minute|minutes|min|mins|hour|hours|hr|hrs) "#, options: .regularExpression) {
            let parts = t[m].split(separator: " ").map(String.init)
            let pair = parts.count > 2 ? "\(parts[0]) \(parts[1])" : ""
            let n = Int(parts[0]) ?? numbers[pair] ?? numbers[parts[0]] ?? 1 // "an hour", "a minute"
            let isHour = parts.last!.hasPrefix("h")
            let minutes = isHour ? n * 60 : n
            guard minutes > 0, minutes <= 960 else { return nil }
            return now.addingTimeInterval(Double(minutes) * 60)
        }

        // A clock time: "7:30", "7 30", "at 7", "seven thirty", "8 pm", "noon".
        // "am" only right after a number ("7 am"), so "I am free at 7" isn't read as the morning.
        let am = t.range(of: #" (\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty) (am|a m) "#, options: .regularExpression) != nil
        let pm: Bool? = has(t, ["pm", "p m", "evening", "tonight", "afternoon"]) ? true : am || has(t, ["morning"]) ? false : nil
        if let m = t.range(of: #" (\d{1,2})[: ]?(\d{2}) "#, options: .regularExpression) {
            let digits = t[m].filter(\.isNumber)
            let h = Int(digits.dropLast(2)) ?? -1, mm = Int(digits.suffix(2)) ?? 0
            if mm < 60, let at = clock(h, mm, pm: pm, h24: h > 12, now: now, calendar: calendar) { return at }
        }
        if let m = t.range(of: #" (at|by|around|about) (\d{1,2}) "#, options: .regularExpression) ?? t.range(of: #" (\d{1,2}) (am|pm|a m|p m|o clock|oclock) "#, options: .regularExpression) {
            let h = Int(t[m].filter(\.isNumber)) ?? -1
            if let at = clock(h, 0, pm: pm, h24: h > 12, now: now, calendar: calendar) { return at }
        }
        for (word, h) in hourWords.sorted(by: { $0.key.count > $1.key.count }) {
            for (mw, mm) in minuteWords.sorted(by: { $0.key.count > $1.key.count }) where t.contains(" \(word) \(mw) ") {
                if let at = clock(h, mm, pm: pm, h24: false, now: now, calendar: calendar) { return at }
            }
            if has(t, ["at \(word)", "\(word) o clock", "\(word) oclock", "\(word) am", "\(word) pm", "around \(word)", "by \(word)"]) || (word == "noon" && t.contains(" noon ")) {
                if let at = clock(h, 0, pm: word == "noon" ? true : pm, h24: false, now: now, calendar: calendar) { return at }
            }
        }
        if bareMinutes {
            var bare = t.trimmingCharacters(in: .whitespaces)
            if bare.hasPrefix("in ") { bare.removeFirst(3) }
            if let n = Int(bare) ?? numbers[bare], (1...90).contains(n) { return now.addingTimeInterval(Double(n) * 60) }
        }
        return nil
    }

    /// The next time the clock shows h:mm (am or pm as said, or whichever comes first), within 16 hours.
    private static func clock(_ h: Int, _ m: Int, pm: Bool?, h24: Bool, now: Date, calendar: Calendar) -> Date? {
        guard (0...23).contains(h), (0...59).contains(m) else { return nil }
        var hours: [Int]
        if h24 {
            hours = [h]
        } else {
            guard (1...12).contains(h) else { return nil }
            let am = h % 12, pmHour = h % 12 + 12
            hours = pm == true ? [pmHour] : pm == false ? [am] : [am, pmHour]
        }
        let candidates = hours.flatMap { hour -> [Date] in
            [0, 1].compactMap { day in
                calendar.date(byAdding: .day, value: day, to: calendar.startOfDay(for: now)).flatMap { calendar.date(bySettingHour: hour, minute: m, second: 0, of: $0) }
            }
        }
        return candidates.filter { $0 > now.addingTimeInterval(60) && $0 <= now.addingTimeInterval(16 * 3600) }.min()
    }

    /// "Quick, but skip the weather" -> (.quick, skip: ["weather"]).
    static func length(_ text: String?) -> (length: BriefingLength?, skip: Set<String>, only: Set<String>?) {
        guard let text, !text.isEmpty else { return (nil, [], nil) }
        let t = words(text)
        var length: BriefingLength?
        if has(t, ["quick", "short", "brief", "fast", "summary", "30 seconds", "thirty seconds", "just the highlights", "highlights", "headlines", "rush", "hurry"]) { length = .quick }
        else if has(t, ["detail", "detailed", "details", "long", "everything", "full", "all of it", "in depth", "longer", "whole"]) { length = .detailed }
        else if has(t, ["standard", "normal", "usual", "regular", "medium", "default", "the usual"]) { length = .standard }

        let names: [String: [String]] = [
            "today": ["calendar", "meetings", "meeting", "schedule", "day", "agenda"],
            "inbox": ["email", "emails", "mail", "inbox", "messages"],
            "weather": ["weather", "forecast", "rain"],
        ]
        var skip = Set<String>()
        var only: Set<String>?
        for (id, words) in names {
            for w in words {
                if has(t, ["skip the \(w)", "skip \(w)", "no \(w)", "without \(w)", "without the \(w)", "not the \(w)", "leave out the \(w)", "don t need the \(w)", "dont need the \(w)"]) { skip.insert(id) }
                if has(t, ["just the \(w)", "just my \(w)", "only the \(w)", "only my \(w)", "just \(w)", "only \(w)"]) { only = (only ?? []).union([id]) }
            }
        }
        return (length, skip, only)
    }

    /// "No, that's all" at the end of the call.
    static func isDone(_ text: String?) -> Bool {
        guard let text else { return true }
        let t = words(text)
        if t.trimmingCharacters(in: .whitespaces).isEmpty { return true }
        let asks = has(t, ["reply", "send", "email", "mail", "move", "schedule", "reschedule", "cancel", "book", "tell", "remind", "add", "draft", "write", "create", "delete", "push", "decline", "accept", "block"])
        return !asks && has(t, ["no", "nope", "nothing", "that s all", "thats all", "that s it", "thats it", "bye", "goodbye", "no thanks", "no thank you", "i m good", "im good", "all good", "done", "nah", "not now", "thank you", "thanks"])
            && t.split(separator: " ").count <= 6
    }

    // MARK: The live conversation

    private static let yesWords: Set<String> = ["yes", "yeah", "yep", "yup", "sure", "ok", "okay", "go", "ahead", "do", "it", "send", "confirm", "confirmed", "please", "haan", "ha", "correct", "right", "perfect", "absolutely", "definitely", "of", "course", "sounds", "good", "great", "that's", "thats", "fine", "alright", "all", "move", "book", "cancel", "delete", "s", "thanks", "thank", "you"]
    private static let yesCore: Set<String> = ["yes", "yeah", "yep", "yup", "sure", "ok", "okay", "go", "send", "confirm", "confirmed", "haan", "ha", "correct", "right", "perfect", "absolutely", "definitely", "course", "good", "fine", "alright", "do"]
    // Apostrophes are gone by now: "don't" arrives as "don t".
    private static let noWords: Set<String> = ["no", "nope", "nah", "don", "t", "dont", "do", "not", "cancel", "stop", "wait", "never", "mind", "nahi", "leave", "it", "forget", "hold", "on", "skip", "that", "please", "thanks", "thank", "you"]
    private static let noCore: Set<String> = ["no", "nope", "nah", "don", "dont", "not", "cancel", "stop", "wait", "never", "nahi", "leave", "forget", "hold", "skip"]

    /// A plain yes or no to "Shall I go ahead?"; nil when it's anything more ("yes, but make it 12").
    static func confirmation(_ text: String?) -> Bool? {
        guard let text else { return nil }
        let t = words(text).split(separator: " ").map(String.init)
        guard !t.isEmpty, t.count <= 6, !text.contains(where: \.isNumber) else { return nil }
        let set = Set(t)
        // "Yes, cancel it" is a yes (to cancelling); a no has no yes-word in it.
        if !set.isDisjoint(with: noCore), set.isSubset(of: noWords.union(["i", "said"])), set.isDisjoint(with: ["yes", "yeah", "yep", "sure", "haan"]) { return false }
        if !set.isDisjoint(with: yesCore), set.isSubset(of: yesWords.union(["i", "said"])), !set.contains("not"), !set.contains("don"), !set.contains("dont") { return true }
        return nil
    }

    /// "Bye", "that's all", "hang up": the end of the conversation.
    static func isGoodbye(_ text: String?) -> Bool {
        guard let text else { return false }
        let t = words(text)
        return has(t, ["bye", "goodbye", "good bye", "hang up", "end the call", "end call", "that s all", "thats all", "that s it", "thats it", "i m done", "im done", "talk later", "talk to you later", "see you", "nothing else", "no thanks", "no thank you", "that will be all"])
            && t.split(separator: " ").count <= 8
    }

    enum Command: Equatable { case repeatThat, next, previous, pause, resume, slower, faster }

    /// Things said to the call itself, handled on the phone: "repeat that", "skip", "slower".
    static func command(_ text: String?) -> Command? {
        guard let text else { return nil }
        let t = words(text)
        guard t.split(separator: " ").count <= 5 else { return nil }
        if has(t, ["repeat that", "say that again", "repeat", "come again", "pardon", "what did you say", "sorry what"]) { return .repeatThat }
        if has(t, ["skip", "next", "skip this", "skip that", "next one", "move on"]) { return .next }
        if has(t, ["go back", "previous", "back", "last one"]) { return .previous }
        if has(t, ["pause", "hold on", "one sec", "one second", "wait a second", "just a sec"]) { return .pause }
        if has(t, ["continue", "go on", "carry on", "resume", "keep going", "never mind", "nevermind", "nothing", "sorry go on"]) { return .resume }
        if has(t, ["slower", "slow down", "speak slower"]) { return .slower }
        if has(t, ["faster", "speed up", "speak faster", "quicker"]) { return .faster }
        return nil
    }
}
