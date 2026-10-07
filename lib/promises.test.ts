import { describe, expect, it } from "vitest"
import { dueFrom, soundsLikePromise, spokenDue } from "./promises"

// Thursday 1 October 2026.
const THU = "2026-10-01"

describe("when it's due, from the words used", () => {
  it.each([
    ["He'll test it tonight", THU],
    ["by EOD", THU],
    ["aaj shaam tak", THU],
    ["I'll send it tomorrow", "2026-10-02"],
    ["kal bhej dunga", "2026-10-02"],
    ["कल भेज दूंगा", "2026-10-02"],
    ["day after tomorrow", "2026-10-03"],
    ["by Friday", "2026-10-02"],
    ["on Monday", "2026-10-05"],
    ["by thu", THU],
    ["in 3 days", "2026-10-04"],
    ["next week", "2026-10-05"],
    ["by the end of the week", "2026-10-02"],
    ["by 5 Oct", "2026-10-05"],
    ["October 12th", "2026-10-12"],
    ["before 2026-10-20", "2026-10-20"],
    ["sometime soon", undefined],
  ])("%s", (text, due) => expect(dueFrom(text, THU)).toBe(due))

  it("'next Thursday' said on a Thursday is a week on; a date already well past is next year's", () => {
    expect(dueFrom("next Thursday", THU)).toBe("2026-10-08")
    expect(dueFrom("Thursday", THU)).toBe(THU)
    expect(dueFrom("by 3 March", THU)).toBe("2027-03-03")
  })
})

describe("is it a promise?", () => {
  it.each([
    ["He'll test it tonight.", true],
    ["She will share the designs by Friday.", true],
    ["Rahul promised the deck.", true],
    ["Woh kal bhej dega", true],
    ["He won't be able to make it.", false],
    ["She can't do Friday.", false],
    ["They're fine with it.", false],
  ])("%s", (text, yes) => expect(soundsLikePromise(text)).toBe(yes))
})

describe("said aloud", () => {
  it("near days by name, others with the date", () => {
    expect(spokenDue(THU, THU)).toBe("today")
    expect(spokenDue("2026-10-02", THU)).toBe("tomorrow")
    expect(spokenDue("2026-09-30", THU)).toBe("yesterday")
    expect(spokenDue("2026-10-05", THU)).toBe("Monday")
    expect(spokenDue("2026-09-28", THU)).toBe("last Monday")
    expect(spokenDue("2026-10-20", THU)).toBe("Tuesday 20 October")
  })
})
