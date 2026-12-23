# Founders Kit: the guide

This is a page to look things up. You don't have to read it from top to bottom. Not set up yet? Go to the [quick start](../README.md#quick-start).

- [The first three days](#the-first-three-days)
- [A normal day](#a-normal-day)
- [When someone is annoyed](#when-someone-is-annoyed)
- [A call is booked at a bad time](#a-call-is-booked-at-a-bad-time)
- [Stop it at once](#stop-it-at-once)
- [Setting it up well](#setting-it-up-well)
- [Channels and limits](#channels-and-limits)
- [What it costs](#what-it-costs)
- [Permissions](#permissions)
- [The people you write to](#the-people-you-write-to)
- [Where the data is](#where-the-data-is)
- [The programme's own rules](#the-programmes-own-rules)
- [Updating](#updating)
- [When something is wrong](#when-something-is-wrong)
- [Without HQ](#without-hq)
- [Relay, an optional extra](#relay-an-optional-extra)
- [Removing everything](#removing-everything)

Words used on this page:

- **HQ**: the dashboard on your Mac.
- **The autopilot**: the scheduled task in the Claude app that does the work. It is called "Outreach autopilot", and its short name is `stage02-autopilot`.
- **A run**: one start of the autopilot. A quick run only looks for replies and answers them. A full run also writes to new people and does the work after calls.
- **The engine**: HQ's word for the Claude app and Chrome. Both must be open.
- **The outreach folder**: the folder with your lists, notes and call scripts. You choose it during setup.
- **`~`**: your home folder. Finder hides folders whose name starts with a dot. To open one, choose **Go**, **Go to Folder**, and type its name, for example `~/.founders-kit`.

## The first three days

- **The first reply comes.** The autopilot answers it at its next run. It may offer times or book a call. You see it in HQ under **Updates**. Read the conversation in Gmail.
- **You want to answer yourself.** Answer in Gmail. The autopilot looks first, and does not answer when your message is the last one. Then type a note in HQ: "I answer (name) myself." Otherwise it can send a reminder later. When it may write to the person again, type: "Go on with (name)."
- **Someone says no.** You do nothing. [This is what happens](#the-people-you-write-to).
- **Someone is annoyed.** [Do this](#when-someone-is-annoyed).
- **A call is at a bad time.** [Move it](#a-call-is-booked-at-a-bad-time).
- **The Mac was asleep.** Some runs were missed. One run starts when the Mac wakes up. You do nothing.
- **You want it to stop.** [Stop it at once](#stop-it-at-once).

On the first day, read every message in Gmail's **Sent** folder.

## A normal day

**Morning (about 5 minutes).** Open HQ. On **Home**, look at two things:

1. The next call, at the top. Is its script there?
2. **Needs you**. When it says "Nothing needs you.", you are done.

**Evening (about 5 minutes).** Look at **Needs you** again, and open your university mail. The autopilot normally reads only Gmail, and in every full run it also looks for real answers in Gmail's **Spam**. If someone answered only to your university address, type a note in HQ with the name and what the person said.

**Updates** is news: a reply, a booking, a script that is ready. You don't have to do anything with it.

You don't need the screens **Chats** and **Tasks** for the kit. They show what runs in your Claude app.

### What "Needs you" means

It holds only what you must do yourself.

- **A question with Yes and No.** Yes does what the question says, once, and nothing more. No means it is not done, and you are not asked again.
- **A task**, such as "Sign in to Gmail in Chrome". Do it, then press **Done** if the row has that button.
- **A task that starts with "Decide" or "Say".** Answer in your own words: open **Outreach**, type under **Tell the autopilot**, press **Send note**. **Done** alone is no answer here.

The autopilot reads your answers and notes at its next run. You can type a note at any time, for example: "Don't write to anyone at Example Company."

<img src="pictures/home.png" width="720" alt="HQ's Home screen with made-up people: the next call at the top, under it what to do after your calls and what needs you, and on the right the interviews so far.">

### Before a call

The evening before, check that the script is there. HQ calls it a **Brief**.

You don't have to remind anybody. The autopilot sends one short reminder in the last hour and a half before each call (a little earlier if it runs only every 2 hours), and one more in the morning when the call is at 12:00 or later. It can't do that while the Mac sleeps. If you move a call, move its event in your calendar: the reminder goes by that.

1. About 10 minutes before the call, press **Brief** in HQ. You see what to say from hello to goodbye, with 5 to 7 questions for this person.
2. Read it once. Skip what you would never say.
3. Look for a warning about recording next to the call.
4. Press the join button, for example **Join on Meet**.

**During the call, go through the brief step by step.** Press **Start** when you begin to talk. **Space** goes to the next step, **Shift** and **Space** together go back. If time is short, press **Only ★**: it skips the questions without a star. **Question list** shows the questions without your notes, so use that one when you share your screen. **Esc** takes you back to HQ. In the question list, press **Back** under the questions first. Open the brief again within 5 minutes and you are at the same step.

For paper, print the PDF. It is in `interviews/briefs` in your outreach folder.

**HQ says "No script yet"?** Type a note: "The script for (name) is missing." If the call is soon, open `interview-guide.md` in your outreach folder and use its questions.

**Your fixed lines.** Hello, about you, recording, the form and goodbye are nearly the same in every call. They are in `interviews/prep-kit/fixed-lines.md` in your outreach folder, in English and Arabic. The scripts take them from there, word for word. Change them until you would really say them.

### Decide how you will record

Do this before your first call. A free Google account has no record button in Google Meet: [Google lists recording](https://support.google.com/meet/answer/9308681) only for some paid plans. You need something that records the sound and also gives you the text. There are two ways:

- **Wispr Flow.** Choose it on the screen **How it runs**. It must also be connected in your Claude app.
- **Another app on your Mac or phone** that records and writes a transcript.

Test it for one minute with a friend. Check that both voices are in the text.

### During the call: recording

Always ask first, even if the person agreed by email:

> Is it OK if I record the call? It is only for my program. My supervisors and I may look at it, and I use an AI assistant to write it up.

If you use Wispr Flow, say "the app Wispr Flow and an AI assistant". Never say that only you or only your supervisors see it. Claude reads the transcript, and the whole transcript goes into the portal.

**They say yes.** Press record, then ask once more: "Okay, it's recording now. Still fine with you?" The autopilot uses a recording only when it finds a yes in it, or in the person's messages. If it finds none, or a condition such as "but not my name", it uses nothing and asks you. Answer with a note, for example: "Sara agreed to be recorded." Keep the sound file until the programme has accepted the interview. The programme may ask for it.

**They say no.** That is fine. Don't ask again and don't record. The call goes ahead, and you take notes.

- They said no before the call, and you set up a witness: the autopilot has invited the witness. HQ shows "Do not record this call." Introduce the witness at the start.
- They said no before the call, and you have no witness: HQ shows "They said no to recording. Do not record this call." and asks you who should join.
- They say no during the call, or take their yes back: stop the recording and delete it. Then type a note in HQ: "The call with (name) was not recorded, and no witness was there."

A witness is someone from your programme who joins a call that is not recorded. A call with a witness gets no portal entry and no confirmation form from the kit. Ask the programme early whether it accepts this, who can be your witness, and how these interviews count.

**No recording and no witness.** The autopilot submits nothing and sends no form. It asks you to find out from the programme whether the call counts with a signed form. If the programme says yes, write that in a note, and put your own notes of the call into the `interviews` folder. The file name must hold the call's number from `interview-tracker.csv`, for example `07-my-notes.txt`.

### If they ask how long you keep it

Give an answer that is true. If you will do it, you can say:

> I keep it until the programme has accepted my interviews. Then I delete my copies. The programme keeps what is in its portal.

If you don't know yet, say so, ask the programme, and write to the person afterwards.

### When somebody can't do a call

Some people would help but never find 15 minutes. The autopilot can send them 5 to 7 questions, and they answer in writing. This is off at the start, because not every programme counts such an interview.

1. Ask your programme three things. Does an interview in writing count? What do I enter in the portal for it? Do you want the signed confirmation form for it?
2. It counts: open **Health**, **Setup**, **Edit setup** in HQ. On the screen **Programme and calls** switch on **Offer questions in writing**. Save, and press **Update them** on **Home**.
3. Type a note in HQ with what the programme said about the portal and the form. Until then the autopilot keeps these interviews out of the portal. It sends a confirmation form for them only if your note says that the programme wants one.

What happens then:

- The call stays the first ask. First messages and follow-ups add that a few questions in writing are fine too.
- Whoever can't do a call gets the questions in the same conversation, and one reminder if no answer comes.
- Answers that stay general get 2 or 3 more questions, once. If they are still general, the interview doesn't count.
- You find the questions and answers in the `interviews` folder, in a file such as `07-answers.md`.
- The autopilot never submits an interview in writing, also if it submits your calls. You read the draft in the portal and press Submit.
- Somebody sends a voice message or a file: the autopilot doesn't open it. It asks you to.
- Before you switch this off again, wait until nobody has open questions. With the switch off, the autopilot no longer treats their answers as an interview.

### When nobody came

Wait 10 minutes in the call. Then press **Didn't come** in HQ. At its next run the autopilot writes down that this call did not happen and offers the person three new times. It doesn't ask why.

- Don't write to the person as well. If you already did, that is fine: the autopilot sees it and doesn't offer times twice.
- The chat with the person is yours, for example on WhatsApp, or you agreed the call in person: the autopilot only writes it down, and you offer the new time.
- You pressed it by mistake: press **Undo**. HQ shows it until the next run starts. After that, type a note: "(Name) did come to the call." If the message with the new times is already out, write to the person yourself.

### After the call

What happens depends on two choices you made on the screen **How it runs**.

**Where the transcript comes from**

- **You add it.** Put the transcript into the `interviews` folder inside your outreach folder: a text, Word, PDF or subtitle file. Put the person's name in the file name. A sound file alone does not work.
- **Wispr Flow.** The autopilot takes the transcript from there. Wispr Flow must be connected to your Claude account.

**Private talk is taken out first.** A recording can hold more than the interview: what you said to somebody in the room while you were muted, small talk before the greeting, private things about you, the other person or your families. The autopilot takes that out before it writes anything, and says on top of the transcript that something was left out. Every question and answer stays word for word, also what speaks against your idea. Your own file or recording stays as it is. Muting yourself in the call does not mute the recording, and the autopilot can miss something. So pause the recording when you talk to somebody else.

**Who presses Submit in the portal**

*You do (the normal choice):*

1. Press **Prepare the entry** in HQ. Without the click, the autopilot does it by itself in a later full run.
2. The autopilot writes the notes, fills in the draft in the portal, and stops.
3. Open the draft in the portal. Compare it with the transcript. Correct it, and look for private talk that is still in it.
4. Press **Submit** in the portal.
5. The autopilot sees this in a later full run and emails the confirmation form to the person.

*The autopilot does:*

1. Press **Send the form** in HQ, or wait for a later full run.
2. The autopilot writes the notes, submits the entry and emails the confirmation form. You don't see the entry before it is submitted. Read [the programme's own rules](#the-programmes-own-rules) before you choose this.

In both cases, press the button only when the call took place and is over. HQ shows **Undo** until the next run starts.

The person fills in what is still open, signs the form with the date, and emails it to the address you typed in during the setup. If it does not come back, the autopilot reminds them once, after 5 days.

## When someone is annoyed

1. Type a note in HQ, on **Outreach**: "Do not contact (name) at (organisation)." Press **Send note**. It counts from the next run. If you are worried, press **Pause** too.
2. Write one short email yourself:

> Dear Dr. (name),
>
> I am sorry for the message. My AI agent sent it for my student interviews. You will not get another one.
>
> (your name)

3. Don't explain more, and don't ask for anything.
4. If the person is at KFUPM or in the programme, tell the programme yourself, before they hear it from someone else.

If the person also asks where you got the address, or wants their data deleted, read [the part about that](#when-someone-asks-about-their-data) first.

## A call is booked at a bad time

- **Move it.** Type a note in HQ: "Move the call with (name). I can do Tuesday after 4 pm." The autopilot writes to the person and changes the calendar in a later full run.
- **The call is in less than three hours.** Write to the person yourself, in the same conversation.
- **Keep a time free.** Put it into the Google Calendar of your Gmail address. That is the calendar the autopilot looks at before it books. An all-day entry blocks the whole day.

By itself it books on Sunday to Thursday, between 09:00 and 22:00 Riyadh time, at least 18 hours ahead. Several calls can fall on one day. You change the days and hours in **Edit setup**.

## Stop it at once

After **Pause**, new runs do nothing. A run that is already working is told to look at the pause before each message, and to stop sending. One message can still go out. To end that run too:

1. Press **Pause** in HQ, then **Until I resume**.
2. In the Claude app, click **Code**, then **Scheduled** (some versions say **Routines**).
3. Click the task "Outreach autopilot", then the newest row under **History**.
4. Press the stop button.

If HQ does not open, switch the task's **Status** to **Paused** on the page from step 3. That works without HQ.

A message that is already sent cannot be taken back this way.

## Setting it up well

What you type on the setup screens goes into the autopilot's instructions. Ten more minutes here save you many odd messages.

### Good answers

The examples are made up: a student with a project about water filters for farms.

| Question | Weak | Good | Why |
|---|---|---|---|
| Research topic | "my new membrane" | "how farms get and treat water today" | People can talk about their own work. They can only be polite about your idea. |
| Who counts | "companies in Saudi Arabia" | "anyone who runs, supplies or repairs farm water systems" | The autopilot must be able to say yes or no to a person. |
| Groups of people | "customers" | "date farms, greenhouse operators" | Clear examples lead to better searches. |
| What not to mention before a call | (one vague word) | "the membrane idea itself" | If people know your idea, they answer about the idea. |
| Assumptions | "water is important" | "small farms lose crops because their water is too salty" | An interview must be able to prove it wrong. |

Everything about you must be true. It is in every message.

The sending amount starts at **Careful**, 50 emails a day. First emails and reminders stop at 40, so that answers and confirmations always have room. Raise it only when the messages sound right.

**Never write to.** On the screen **Programme and calls** you can list addresses the autopilot must never write to: your supervisor, your teachers, friends. One on each line. For everybody at one place, write @ and the domain, for example `@example.org`. The search looks at university staff pages, so it can find your own teachers. If you want nobody at KFUPM, write `@kfupm.edu.sa`. Your own address keeps working.

**The folder for your files.** Keep the one HQ suggests, or choose a folder of its own. HQ does not accept Desktop, Documents or Downloads themselves. It must not lie inside the kit's folder. Keep it out of iCloud, Dropbox and OneDrive too: they can change a file while the autopilot reads it.

**One Mac only.** Set the kit up on one Mac. On two Macs, two autopilots would write to the same people.

To change an answer later: HQ, **Health**, **Setup**, **Edit setup**. Then look at **Home**: if it says that the instructions have changed, press **Update them**.

### The interview guide and "how I talk"

Claude goes through these with you in the setup chat. They are plain text files in your outreach folder, and you can change them there at any time. To do it with Claude, open the kit's folder in the Claude app's **Code** tab and type:

```
/setup-kit
```

- **The interview guide** (`interview-guide.md`). One rule matters most: ask what people have already done, not what they would do.
- **How I talk** (`interviews/prep-kit/how-i-talk.md`). Write sentences you really say, with your small habits. The call scripts copy this. After a good call, add two or three lines from it.
- **Your fixed lines** (`interviews/prep-kit/fixed-lines.md`). Hello, recording, the form, goodbye. [More about them](#before-a-call).

### The first people

- Write to people you know well yourself: a professor, a relative in the field, a former manager. They should hear from you, not from the autopilot. Put them under **Never write to**, or tell Claude in the setup chat.
- Claude shows you the first list, with the page where it found each address. Say who should go. If people don't fit, say why, so that the next search is better.
- Most strangers will not answer. That is normal. Ask each person you interview: "Who else should I talk to?"

## Channels and limits

You switch Email, LinkedIn and WhatsApp on and off in HQ, on **Outreach**. A switch counts from the next run. Apollo is in **Edit setup**, on the screen **How it runs**. After you save there, press **Update them** on **Home**.

| Channel | At the start | What the autopilot does there |
|---|---|---|
| Email | On | First emails, up to two reminders, replies, confirming calls, a reminder before each call. Your university address is always in Cc. Every email ends with a line that says your AI agent sent it. |
| LinkedIn | Off | Invitations, messages and replies. While it is off, the autopilot opens LinkedIn only to read answers from people it wrote to there before. |
| WhatsApp | Off | One first contact (two short messages), only to people who gave you their number or asked for WhatsApp. After that the chat is yours. |
| Apollo | Off | A website with work addresses of people in companies. The autopilot uses credits your account already has and never buys any. Leave it off if you have no account. |

First emails are in English. If you want Arabic, tell Claude in the setup chat. Answers are in the language the person wrote in.

Calls are on Google Meet, or on the other person's own Zoom or Teams link.

### The numbers

| | Careful | Normal | Never more than |
|---|---|---|---|
| Emails in 24 hours | 50 | 100 | 200 |
| New LinkedIn contacts a day | 7 | 15 | 20 |

The email limit holds back first emails and reminders to people who don't answer. Answers, confirmations and the reminder before a call can go above it, but never above 200.

**Why not more email?** [Google says](https://support.google.com/mail/answer/22839) that Gmail can stop your sending when you send more than 500 emails in a day, or when many emails go to addresses that don't work. A blocked account also stops your other email. Fewer and more personal messages are safer.

**Why is LinkedIn off?** [LinkedIn does not allow](https://www.linkedin.com/help/linkedin/answer/a1341387) bots, browser extensions or AI agents that automate activity there. An account that uses them can be restricted. A low number makes a warning less likely, but it does not make automated use allowed. If your LinkedIn account matters to you, leave the switch off and write there by hand.

**Why is WhatsApp off?** [WhatsApp does not allow](https://faq.whatsapp.com/5957850900902049) automated messages either, and can ban your number. If you need this number, leave the switch off and write yourself.

### When a warning appears

**Gmail says you reached a limit**

1. Leave it alone. The autopilot stops email for 3 hours, and for 24 hours if the notice comes back. Google says that sending works again within 1 to 24 hours.
2. Choose **Careful** in **Edit setup**, save, and press **Update them** on **Home**.
3. If many emails came back as undeliverable, tell the autopilot to check the addresses first.

**LinkedIn shows a warning or a security check**

1. Switch LinkedIn off in HQ.
2. Type a note: "LinkedIn sent me a warning. Do not open LinkedIn at all until I write that it is fine." The switch alone stops the writing, but not the reading. After the note, the autopilot does not open LinkedIn any more.
3. Open LinkedIn yourself and read the notice.
4. Leave the switch off.

The autopilot does the same by itself when it sees the warning first.

## What it costs

The kit uses your paid Claude plan. There is no separate bill for the kit.

[Claude plans have limits](https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work): on most plans one that resets every five hours, and one that resets every week. The autopilot, the call scripts and your own chats all count towards the same limits. You see how much is used in HQ under **Health**, **Plan usage**, and in the Claude app under **Settings**, **Usage**.

Three things decide how much the kit uses:

- **The timetable.** Between 08:00 and 21:59, every 30 minutes is 28 runs a day, every hour is 14, every 2 hours is 7.
- **The model.** The autopilot uses Sonnet, which costs less of your plan than Opus. The call scripts use Opus.
- **Full runs.** A full run costs roughly ten times as much as a quick run with no new replies. As a rough guide, a quick run takes about a minute and a full run 7 to 25 minutes. The kit starts with 2 hours between full runs.

Nobody can tell you in advance how many days your plan lasts. **On a small plan, start with the timetable Every 2 hours and 4 hours between full runs.** Look at the usage after two days. Raise it only if there is room.

**To make it cheaper**, in this order:

1. Raise **Time between full runs** to 4 hours or more. This saves the most. You find it on **Check and save**, under **Settings you were not asked about**.
2. Choose the timetable **Every hour** or **Every 2 hours**.
3. Switch off channels you don't need.
4. Pause the autopilot when you have enough calls booked.

HQ tells you when a change also needs a message to Claude, because the timetable sits in the Claude app.

**When the plan's limit is reached**, the autopilot stops until the limit resets, and so do your own chats. The five-hour limit comes back the same day. The weekly limit can take days. Replies wait in Gmail. Look there yourself, and answer people who have a call soon.

**Usage credits** are different: if they are switched on in your Claude account, work goes on after the limit and [costs extra money](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans). In the Claude app, look under **Settings**, **Usage**. Keep them off, or set a monthly limit.

## Permissions

### What you are asked

| Who asks | For what | Without it |
|---|---|---|
| macOS | HQ may read your Desktop or Documents folder. It asks only if your project folder is in there. | HQ cannot show your outreach files |
| macOS | HQ may read your calendar | HQ cannot compare your calls with your calendar. This is optional: you can start without it. HQ keeps its copy of your calendar on this Mac. |
| The Claude app, in the setup chat | It may run a command, open a page or change a file | The setup stops there. If you are not sure, ask "What does this do?" first. |
| The Claude app, in a run | It may use Chrome or a file | The run stops and waits for your answer |
| Chrome | The Claude extension may read and control pages | The autopilot cannot use Gmail or the portal |

You can change the macOS answers in **System Settings**, **Privacy & Security**, under **Files & Folders** and **Calendars**.

These are two different things: the autopilot books with **Google Calendar** in Chrome, and HQ only reads the **Calendar app** on your Mac. If your Google calendar is not in it yet, open **Calendar**, choose **Calendar**, **Add Account**, and add it.

### What "Auto" means

Each scheduled task has a permission mode. In **Manual**, Claude asks you before most steps. Nobody is there to answer during a run, so the run stops and waits. In **Auto**, Claude sends emails and changes your calendar without asking you each time, and a second check looks at risky steps and blocks some of them. If it blocks several in a row, Claude asks you after all, and the run waits.

[Anthropic says](https://code.claude.com/docs/en/permission-modes) that Auto reduces questions but does not guarantee safety.

### The risks in plain words

- **It acts as you.** Claude uses your Chrome, where you are signed in. It can open every site you are signed in to there.
- **It sees what is on the page.** Claude takes pictures of the pages it works on. In Gmail it opens only conversations with people on your lists, but the subject lines of other emails can be visible.
- **Others may try to trick it.** An email or web page can hold hidden text that gives Claude orders. The kit tells Claude never to follow such text, and Claude has its own protection. [Anthropic says](https://support.claude.com/en/articles/12902428-use-claude-in-chrome-safely) that the risk is not zero.
- **It can be wrong.** A wrong name, a wrong detail, a bad moment.

What you can do:

1. Use a [Chrome profile only for the kit](../README.md#what-you-need), and install the Claude extension only there. Sign in only to Gmail, Google Calendar, the portal and, if you use it, LinkedIn. Never to your bank, health or government accounts. If you already installed the extension in your normal profile, remove it there.
2. Stay at the Mac for the first run after **Start sending**.
3. Never paste a password or a code into a chat or a note. You sign in yourself, on the site itself.
4. If the autopilot does something strange, [stop it](#stop-it-at-once) first and look for the reason afterwards.

## The people you write to

They are real people, and they give you their time for free.

- **Be honest.** Every message must be true: who you are, and why you ask. Every email says in its last line that your AI agent sent it. If someone asks by email whether an AI writes, the autopilot says yes, and that you do the interview yourself. LinkedIn and WhatsApp messages don't have this line. If someone asks there, the autopilot does not answer and asks you. Tell them the truth.
- **A plain no.** The autopilot thanks the person and asks once whether a colleague would talk. Then it stops.
- **"Don't contact me", in any words.** It sends nothing more, not even a goodbye, and marks the person. If it can't tell who the person speaks for, it leaves the whole organisation alone. It can misread a message, so read the replies in Gmail yourself.
- **Silence.** People who never answered get up to two short reminders: the first after 3 days or more, the second 4 days or more after that. People who answered and then went quiet get one a day later, and one 2 days after that. People who missed their call are offered new times, and hear from the autopilot again after 2 days.
- **You can mark someone yourself.** Send a note in HQ: "Do not contact (name) at (organisation)." For people you know before you start, use **Never write to** in the setup.
- **Where addresses come from.** Normally from a page where the organisation itself shows them. The page is in the column `source_url` of `prospects.csv`, in your outreach folder. There are two exceptions: someone names a colleague at the same organisation, or you switched on Apollo, which has its own database. The autopilot is told never to guess an address. Don't add private addresses or lists you got from someone else.

### When someone asks about their data

People can ask what you hold about them, where you got it, or that you delete it. The autopilot never answers such a message. It tells you under **Needs you**. If you use Relay, also look at its own list: `./relay notes`, in the kit's `relay` folder. Answer yourself, within a few days.

1. **Where you got it:** look at `source_url` in `prospects.csv`. If it is empty, look at the note in the same row, for example "named by" a colleague.
2. **Delete it:** press **Pause** and wait until no run is working. Then remove the person's rows from the lists in your outreach folder (the `.csv` files), their notes, transcript and script, and their emails from Gmail. Press **Resume** afterwards.
3. **Keep one line:** in `autopilot-state.md`, under the heading "Standing facts", write `- DO NOT CONTACT (name) (organisation)`. In another place the line may not count, and the autopilot can find the person again. Tell them that you keep this line.
4. **The portal:** if the person is in it, ask the programme.

The Claude app's records on your Mac can still hold the person's messages. [Here is where they are](#where-the-data-is).

### The law

This is general information, not legal advice. Saudi Arabia has a Personal Data Protection Law (PDPL). Names and email addresses are personal data. In broad terms, the law expects a clear and lawful reason for keeping data, no more data than you need, good protection, and deletion when you no longer need it. People have the right to know what you hold, and to have it corrected or deleted. With this kit, data about people goes to companies outside Saudi Arabia, such as Google and Anthropic, and the law has rules for that. Don't assume that a student project is outside the law.

Before you start, ask the programme three questions:

1. May I use these services for the interviews?
2. What must I tell people?
3. How long do I keep recordings?

The authority SDAIA [explains the law here](https://sdaia.gov.sa/en/Research/Pages/DataProtection.aspx). If the link does not open, search for "SDAIA Personal Data Protection". That is the name of the page.

## Where the data is

**On your Mac**

- Your lists, notes, transcripts and scripts: in the outreach folder.
- Your settings: in `~/.founders-kit`. HQ's own data: in `~/Library/Application Support/HQ`.
- The kit's own folder: after the setup it holds a few files made from your settings, with your name, your addresses and your project. The setup switches `git push` off there, so git uploads nothing. If someone else wants the kit, send them the link to the repository, never your copy of the folder.
- A record of every run and chat: in `~/.claude/projects`. It holds names, emails and transcripts too. The Claude app [normally keeps these records](https://code.claude.com/docs/en/claude-directory), however old they are.
- Relay's data, if you use it: in `~/.relay`. It holds who wrote to you, saved university messages, drafts and Relay's sign-ins. [The whole list](../relay/README.md#what-data-stays-where).
- If iCloud keeps your Desktop and Documents folders online, a folder in there is also in iCloud. The folder that HQ suggests is directly in your home folder, so it is not in iCloud.

**With others**

- **Anthropic** gets what Claude reads. On Pro, Max and Ultra plans it is [kept for 30 days, or for 5 years](https://code.claude.com/docs/en/data-usage) if you allow Anthropic to use your data to improve its models. You choose this in your [privacy settings](https://claude.ai/settings/data-privacy-controls).
- **Google** has your emails, your calendar and the Meet calls.
- **The portal** gets each person's name, organisation, role, work email, phone number if you have it, your notes and the whole transcript. The programme can read them.
- **Wispr Flow**, if you use it, processes and stores data [in the United States](https://docs.wisprflow.ai/articles/3467817258-security-and-compliance-faq).
- **LinkedIn, WhatsApp or Apollo**, if you switch them on, see what the autopilot does there.
- **A witness** gets the calendar invitation and sees who the call is with.

**When the stage is over**, first ask the programme what you must keep. Then follow [Removing everything](#removing-everything).

## The programme's own rules

The kit knows no programme's rules. Ask yours what it accepts, above all for text that an AI wrote. Whatever it says, never pass on text that you have not read.

That is why you press **Submit** yourself, unless you choose otherwise. Before you submit an entry, check four things (about 10 minutes):

1. Name, organisation, role and date are right.
2. Every number and every quote is in the transcript.
3. The conclusion is what **you** think after the call.
4. Nothing is missing that surprised you.

If you let the autopilot submit, you still answer for every word, and you may be asked about it. If you are not sure that the programme accepts help from AI in this form, ask before you start.

## Updating

About 10 minutes. Your answers and lists stay, because they are not in the kit's folder.

**1. Get the new version.**

- **ZIP:** download it again. Give the new folder the same name, `founders-kit`, and drag it to your home folder. Finder asks what to do: choose **Replace**. Do this only if you have put no files of your own in the kit's folder.
- **GitHub Desktop:** press **Fetch origin**, then **Pull origin**.
- **git in Terminal:**

```
cd ~/founders-kit
```

```
git pull
```

**2. Go to the kit's folder, if you are not there yet:**

```
cd ~/founders-kit
```

**3. Run the setup again.** It builds the new HQ and ends with a line that starts with "Done.":

```
bash setup.sh
```

**4. Look at Home in HQ.** If it says "The autopilot's instructions have changed.", press **Update them**. If there is also **Copy the message for Claude**, press it and paste the message into the Claude app.

**5. Only if you use Relay:** do the steps under [After you change settings or update the kit](../relay/README.md#after-you-change-settings-or-update-the-kit) on Relay's page. A new ZIP in place of the old folder removes what Relay had installed. Without these steps Relay stops, and nothing tells you.

If macOS asks again about your calendar or a folder, choose **Allow**.

**Without HQ,** the setup ends with another line. If it says that the autopilot's instructions changed, do what it says: type `/setup-kit` in the Claude app. Step 4 is not for you.

If you move the kit's folder later, run `bash setup.sh` once in its new place. HQ remembers where the kit is.

## When something is wrong

Two checks find most problems. Go to the kit's folder first:

```
cd ~/founders-kit
```

This one checks your Mac and your settings, and changes nothing. Look for lines with `FIX`:

```
bash setup.sh --check
```

This one checks HQ after it is installed. It also marks what to do with `FIX`:

```
bash hq/scripts/doctor.sh
```

| What you see | Why | What to do |
|---|---|---|
| GitHub says the page is not found | The link has a mistake in it, or the page was moved | Copy the whole link again, or ask the person who sent it to you. |
| "Node 24 or newer is needed" | Node is missing or old | Install the LTS version from [nodejs.org](https://nodejs.org/en/download). Open a **new** Terminal window. Run the setup again. |
| "Apple's Command Line Tools are needed", "Python 3 is needed", or "HQ needs Swift 6.2 or newer" | Apple's tools are missing or old | Update macOS to 15.6 or newer. Then run `xcode-select --install`, or update the tools in **System Settings**, **General**, **Software Update**. |
| "The kit is in Downloads" | HQ needs a place that stays | Move the folder to your home folder. Run the setup there. |
| The setup says that your account cannot install HQ | Only an administrator of the Mac can install apps | Ask the person who manages the Mac, or [use the kit without HQ](#without-hq). |
| The task's row in the list of first steps gets no tick | The permission mode or the folder is not set | In the Claude app: **Code**, **Scheduled**, the task, **Edit**. Set the mode to **Auto** and the folder to your outreach folder. |
| "The engine is not running" | The Claude app is closed | Press **Start engine**. Keep the app open. |
| "The autopilot is late", or runs are missed | The Mac was asleep, or the lid was closed | Connect power, leave the lid open, and turn on **Keep computer awake** in the Claude app's settings. A start a few minutes after the planned time is normal. |
| A run stands still for a long time | Claude waits for a permission | Open the run in the Claude app under **Scheduled** and read the question. If you understand it and it is about the kit, allow it always. If it names something you don't know, say no and ask Claude what it was. To avoid it next time: on the task's page press **Edit** and set the permission mode to **Auto**. |
| "Sign in to ..." or Chrome is "not connected" | You were signed out, Chrome is closed, or the extension is off | Open Chrome and sign in yourself. Click the Claude icon and check that you are signed in there too. |
| HQ cannot read your calendar | macOS does not allow it | **System Settings**, **Privacy & Security**, **Calendars**: switch HQ on. |
| Runs start, but nothing is sent | Paused, a channel is off, a limit is reached, or no new people are left | Open **Outreach** in HQ. Read the text of the last run and look at the channel switches. |

Three things people wonder about:

- **You finish the setup late in the evening and nothing happens.** Runs start between 08:00 and 21:59. To avoid the wait for the test run, open the task under **Scheduled** in the Claude app and press **Run now**.
- **Runs come at the wrong hours every day.** The timetable uses your Mac's clock, and the kit expects Riyadh time. Check **System Settings**, **General**, **Date & Time**.
- **A run starts at an odd time.** When the Mac wakes up, the Claude app makes up for the last missed run, once. To prevent this at night, press **Pause** and choose the line that starts with **Until 07:00**.

Still stuck? Open the kit's folder in the Claude app's **Code** tab. Describe what you see, and paste the line that starts with `FIX` or `Stopped`.

## Without HQ

You can use the kit without the dashboard, for example when HQ cannot be built on your Mac, or your account has no administrator rights. You then set up everything in a talk with Claude.

1. In Terminal, go to the kit's folder:

```
cd ~/founders-kit
```

2. Run the checks. You need Node and Apple's Command Line Tools here too ([step 3](../README.md#quick-start) says how to get them): the autopilot uses the Python that comes with the tools. Without an administrator account, ask the person who manages the Mac to install both.

```
bash setup.sh --without-hq
```

3. In the Claude app, click **Code**, choose the kit's folder and type:

```
/setup-kit
```

Nothing is sent until you switch the task on yourself in the Claude app. Claude tells you when it is ready.

What is different: there is no **Needs you** list and there are no buttons. Read the part "Waiting on the founder" in `autopilot-state.md`, in your outreach folder, once a day. When somebody didn't come to a call, write a line in the same file, under "Do first": `- [ ] (name) did not come to the call`. The next full run offers new times.

**To pause without HQ:** open `dashboard-control.md` in your outreach folder with TextEdit. Change `Autopilot: RUNNING` to `Autopilot: PAUSED` and save. The same file has the switches for the channels, `ON` or `OFF`. If you use HQ, use its buttons instead. A pause that you write into this file still counts there, and only **Resume** in HQ ends it.

## Relay, an optional extra

Relay watches your mail and starts Claude only when a real reply arrives, so replies are answered sooner. It needs more steps in Terminal, a Gmail app password that you type yourself, and its own sign-in to Claude. It starts in a mode that sends nothing. Use the kit without it for the first week, then decide. [Relay's own page](../relay/README.md) has the steps.

## Removing everything

Keep this order, so that nothing is working while you delete.

1. **Delete the task.** In the Claude app: **Code**, **Scheduled**, "Outreach autopilot", **Delete**. This puts its chats into the app's archive. It does not delete them.
2. **Remove Relay**, if you use it. The steps are [on its page](../relay/README.md#remove-it-completely).
3. **Remove HQ.** Go to the kit's folder:

```
cd ~/founders-kit
```

The next command removes the app and HQ's own data. Your outreach folder stays, except for three small files that belong to HQ. It can ask whether you have stopped the autopilot. You did that in step 1: type `yes` and press Return. At the end it says "HQ is removed.":

```
bash hq/scripts/uninstall.sh --all
```

4. **Save what the programme needs**, such as transcripts and signed forms.
5. **Delete the chats.** In the Claude app, look at the **Code** tab's archived sessions and delete those of the autopilot and of the kit's setup.
6. **Delete the folders.** First look inside your outreach folder and take out everything that is not from the kit. Then in Finder choose **Go**, **Go to Folder**, and open each place below. Move the folder to the Trash. At the end, empty the Trash. This cannot be undone.
   - your outreach folder
   - `~/.founders-kit`
   - `~/.claude/scheduled-tasks/stage02-autopilot` (the task's old instructions)
   - in `~/.claude/projects`: every folder with the name of your outreach folder or of `founders-kit` in it. Leave the others alone: they belong to your other work in Claude.
   - `~/founders-kit`
   - in Downloads: the confirmation forms (PDF files) of the people you interviewed
7. **Clean up Chrome.** Remove the kit's Chrome profile, or the Claude extension.
8. **Clean up online.** Delete emails, calendar entries and recordings you no longer need. If you used Wispr Flow, delete the recordings and transcripts there. For Anthropic's copies, search **Settings** on claude.ai for **Delete sessions stored by Anthropic**.
