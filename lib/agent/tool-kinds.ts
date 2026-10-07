// Which tools only look. Everything else changes something (or saves, or gets a message ready), so
// "I've added it" after one is about something real. A new tool counts as a change until it's listed
// here: never a false "I haven't actually done that".

export const READ_ONLY_TOOLS = new Set([
  "make_plan",
  "list_events",
  "find_free_slots",
  "list_emails",
  "read_email",
  "find_contact",
  "reach_outs",
  "web_search",
  "list_reminders",
  "spending_summary",
  "find_files",
  "plan_week",
  "reply_options",
  "newsletters",
  "read_attachment",
  "recall_decisions",
  "read_journal",
  "upcoming_trips",
  "list_protected_time",
  "show_lists",
  "upcoming_birthdays",
  "list_place_reminders",
  "list_promises",
  "meeting_prep",
  "list_routines",
  "get_weather",
])

export const changesSomething = (tool: string) => !READ_ONLY_TOOLS.has(tool)
