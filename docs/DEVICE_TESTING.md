# Testing everything (web and iPhone)

Every feature added on 7 and 8 October 2026, in the order to try them. Each line says what to do and what should happen. Tick it, or note what went wrong with the time it happened.

## Before you start

- **Web:** open Vaani, connect your Google account, and turn on browser notifications (the bell, top right → "Notify this browser").
- **iPhone:** pair it (web: the **Have the Vaani iPhone app?** card at the top of the Agent tab, or Agent → Settings → Your iPhone → **Connect iPhone**; scan the QR code with the app, or type the 6-digit code), allow notifications when the "Let Vaani Tell You" page asks, and keep WhatsApp installed.
- **A second person to test with:** a second email address of yours (or a friend's), saved in Google Contacts with a phone number, called "Test Friend" below. Talk links, replies and WhatsApp go to them, not to real people.
- **Test emails:** some features read your inbox. Send the emails below from Test Friend's address to yours; Vaani reads bills and tickets every couple of hours, so give it time (or ask in chat, which reads at once).

## 1. Reaching people (web chat)

- [ ] **Tell someone something:** "Tell Test Friend the demo moved to 5." → an approval card with what Vaani will say; approve → an email with a talk link goes out (and WhatsApp opens if you chose it). Open the link as Test Friend and talk to Vaani → you get a "Talked to Test Friend" update with what they said.
- [ ] **Check back:** "Tell Test Friend the build is pushed, and check back in 10 minutes if they haven't replied." Don't answer as Test Friend → 10 minutes later Vaani reaches them again.
- [ ] **Replies come back:** answer one of Vaani's emails from Test Friend's inbox → an update "Test Friend replied" (web bell, iPhone notification).
- [ ] **One message, many people:** "Tell Test Friend and <another contact> the review moved to Friday." → one approval for both, one report back.
- [ ] **Find a time:** "Find a time with Test Friend next week for the launch plan." → their link offers your free times; pick one as Test Friend → after your yes, the event is in your calendar with them invited and a Meet link.
- [ ] **WhatsApp in your words:** "WhatsApp Test Friend that I'm running late." → a green "Send to …" button (iPhone chat: a link) opens WhatsApp with the message ready. With no number saved: Vaani asks for it. Try "98123 45678" as the number → the link has +91 in front.

## 2. Your day (web chat)

- [ ] **Change the day:** "Clear my afternoon and move everything to tomorrow." → one card with each meeting's new time; approve → moved; Undo puts them back.
- [ ] **Protected time:** "Keep 2 hours for deep work every weekday morning." → approve once → blocks appear on the next days; put a meeting on one → the block moves.
- [ ] **Weekly planning:** "Plan my week." → busy days flagged, what's due, prep hours suggested; one card to approve. Sunday 6 pm: "Plan your week?" notification (web and iPhone) opens the chat on it.
- [ ] **Meeting prep pack (iPhone):** a meeting with Test Friend starting in 20 minutes → 15 minutes before, "In 15 minutes: …" with who's coming, your last email with them, open promises. Tap → chat offers a fuller prep.
- [ ] **After-meeting check-in:** 10 minutes after that meeting ends → "How did it go?" (web and iPhone). Answer in chat: "We agreed to launch on the 20th; Test Friend sends the deck."
- [ ] **What did we decide:** "What did we decide in <that meeting>?" → your answer, with the day.
- [ ] **Leave-by alert (iPhone):** Settings → Assistant → Leave-By Alerts on (the location prompt appears now). A meeting at a real address (e.g. "Indiranagar, Bengaluru") an hour or two away → "Leave by …" arrives about 10 minutes before you need to go; tap → Maps directions.
- [ ] **Evening wrap-up:** at 9 pm (to try it sooner, set Settings → Assistant → Wrap-Up Time a few minutes ahead; it takes 5 pm to 11:30 pm) → notification; tap → a minute on today and tomorrow, ending "Anything worth keeping from today?"

## 3. Email (web chat)

- [ ] **Smart replies:** "Help me reply to Test Friend's email." → 2–3 choices (yes / not yet / a question); pick one → it's in the message box as "Send this reply…"; send → approval card.
- [ ] **Follow-ups:** email Test Friend a question from Gmail, don't answer it for 3 days → "No reply from Test Friend" with a follow-up waiting for your OK (on the iPhone: **Send Follow-Up** button).
- [ ] **Read a PDF:** Test Friend emails you a PDF (a contract, a fee notice). "What does the PDF Test Friend sent say about payment?" → an answer from the file. A scanned PDF → it says it can't read scans.
- [ ] **Find a file:** "Find the PDF Test Friend sent." → a list; each opens in Gmail. (Drive: Agent → Settings → Find files → allow Drive, after enabling the Drive API in Google Cloud.)
- [ ] **Newsletters:** "Unsubscribe me from newsletters I never open." → a list of bulk senders (how many, how many unread); approve one → unsubscribed (or the link given to you).

## 4. Bills, money, trips (from your inbox)

Send these from Test Friend to yourself, then wait a couple of hours (or ask in chat).

- [ ] **Bill:** subject "Your credit card statement", body "Total amount due Rs. 4,200. Payment due date <a date 2 days from now>." → on Today (web and iPhone) as a bill; a reminder the day before. Then send "Thank you, payment received" from the same sender → it's settled.
- [ ] **Delivery:** subject "Your Amazon order is out for delivery" → "Your parcel arrives today" update.
- [ ] **Renewal:** "Your Netflix subscription renews on <date>, ₹649 will be charged" → a heads-up to cancel before then.
- [ ] **Spending:** two "Rs 450 debited from your account to SWIGGY via UPI" style emails → "How much did I spend this week?" → total, by category (web: bars). Weekly summary: Agent → Automations → Weekly spending (off by default).
- [ ] **Split a bill:** "Split dinner ₹2,400 with Test Friend and <another contact>." → shares of ₹800; it asks for your UPI ID once ("arpit@okhdfc"); then a Send button per person with your UPI ID and a pay link. Ask again later → it doesn't ask for the UPI ID.
- [ ] **Ticket:** a booking email ("PNR 4521873690, Train 12007, departs <tomorrow> 06:00 from Chennai Central, Coach C4 seat 42") → "Found: …, add it to your calendar?" for your OK; "When's my train?" → a ticket card (web) with Copy PNR. Before it leaves: a reminder that says what to take (ID, ticket); iPhone: **Copy PNR** button.

## 5. Reminders, lists, promises, people

- [ ] **Repeating reminder:** "Remind me to drink water every day at <2 minutes from now>." → on time (web and iPhone); iPhone **Snooze 10 Minutes** brings it back, **Done** clears it. "Cancel the water reminder" → gone.
- [ ] **Reminder at a place (iPhone):** Settings → Assistant → Places → save "Home" while there. "Remind me to buy milk when I get home." → leave and come back → the reminder.
- [ ] **Lists:** "Add milk and eggs to my shopping list" → no "I haven't actually done that" note; "what's on my shopping list?" → checkboxes (web), tick one; "send the shopping list to Test Friend" → WhatsApp ready. iPhone Today: tap to tick off.
- [ ] **Promises:** "I promised Test Friend the deck by Friday." → on Today; on Friday a reminder. "Test Friend said they'd send the designs by tomorrow" → when it's late, a nudge to them waits for your OK.
- [ ] **Birthdays:** a Google contact with today's birthday and a number → morning call mentions it, a notification (iPhone: **Send Wish** opens WhatsApp with it ready), web chat "whose birthday is this week?" → card with Wish.
- [ ] **Stay in touch:** "Keep in touch with Test Friend every day" (to test it soon) → the next day with no email or conversation between you: "Say hi to Test Friend?" (iPhone: **Say Hi** opens WhatsApp). Agent → People → Stay in touch lists them with Stop.
- [ ] **Journal:** "Add to my journal: finished the deck today." → "Added to your journal" (and no false "haven't done that" note). Agent → Today → Journal shows it; add a line there. "When did I last mention the deck?" → found with the day.

## 6. iPhone app

- [ ] **Permission page:** right after pairing, "Let Vaani Tell You" once. Not Now never shows it again.
- [ ] **Today's "For You":** a late bill above a birthday today above an older update; See All lists everything; ticking a promise done removes it.
- [ ] **Siri:** "What's next in Vaani" → the next meeting; "Add to my list in Vaani" → asks what, then adds (check on the web); "Ask Vaani" → asks your question; "Brief me with Vaani" → the briefing.
- [ ] **Widgets:** long-press the home screen → add "Vaani Today" (next meeting, what's due, to-dos, next trip) and "Morning call". They update after a change.
- [ ] **Record a meeting:** Talk → Record a Meeting, talk for 3+ minutes (two pieces), Finish → notes with decisions and who does what; any promises appear on Today. Also on the web: Agent → Today → Record a meeting.
- [ ] **Things You Can Ask:** Chat → empty chat → "Things You Can Ask" → pick one → it's in the message box with the keyboard up.
- [ ] **Hindi voice:** Talk, say "kal shaam ko kya hai?" → the Hindi reply is read by the Hindi voice (Settings → Voice → Hindi shows which).
- [ ] **Offline:** with Today loaded, Airplane Mode on, close and reopen → Today still shows ("Offline: showing Today as of …" at the top). Tick a list item and mark a promise done; Airplane Mode off, pull to refresh → both done on the web too.
- [ ] **Settings → Assistant:** Reminders, Evening, Money and Notifications grouped; each switch saves (check the same setting on the web).
- [ ] **Largest text size** (iOS Settings → Accessibility → Display & Text Size → Larger Text, max): Today, Assistant and the chat still read and scroll. **VoiceOver:** each Today row reads as one line; switches say their names.

## 7. Notifications (web and iPhone)

- [ ] **Web bell:** a number for new updates; open it → the list (newest first); the number clears; "Notification settings" opens Agent → Settings.
- [ ] **A kind switched off** (e.g. Birthdays, on web or iPhone): no notification, but still in the bell and on Today.
- [ ] **Quiet hours** over the current time: a new reply update doesn't push until they end; a repeating reminder still does.
- [ ] **Bundle into the wrap-up:** replies and birthdays don't push; the evening wrap-up names them ("Today's updates: …").
- [ ] **iOS notifications turned off** (iOS Settings → Vaani): Today and Settings → Assistant show "Notifications Are Off — Turn On".

## 8. Web screens

- [ ] **Agent panel tabs:** Today (waiting-for-OK first when there is any), People, Automations, Settings; arrow keys move between tabs; it remembers the last one.
- [ ] **Things you can ask:** on an empty chat, by area; a pick fills the message box without sending. (Open by default on the demo.)
- [ ] **News on the morning call:** Agent → Automations → Morning call → news topics ("AI", "cricket") → the next call has a headline for each, naming the source. (iPhone: Briefing Options.)
- [ ] **Keyboard and screen reader:** first Tab → "Skip to message box"; with VoiceOver (Cmd+F5 on a Mac) a finished reply is read once.
- [ ] **Loading:** panels show grey placeholder rows, not "Loading…".
- [ ] **Metrics page** (/metrics): approval rate, cost on a paid plan, "Told you on her own".

## If something's off

Note the time, what you did, and what you saw (a screenshot helps). For the iPhone, say whether the app was open, in the background, or closed.
