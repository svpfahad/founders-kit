# Relay (an optional extra)

**Not needed to use the kit.** Run the kit without Relay for a week first. Then, if you want replies answered in minutes instead of at the next autopilot run, start at [Set it up](#set-it-up). It takes about 30 to 45 minutes.

Relay is a small program that stays running on your Mac. It watches your outreach mail and starts Claude only when a real person writes back.

**It starts in watch mode: it sends nothing, changes nothing on your calendar, and writes the answers as drafts for you to read.** Live mode, which you switch on yourself, has been tested only with made-up mailboxes and never yet with a real one. The kit works without Relay, so if you are unsure, leave Relay out or leave it in watch mode.

## What it does, and what it does not

It does:

- watch your Gmail, and the university mailbox (Outlook on the web) if you sign in to it;
- have Claude write an answer to a reply, and book, move or cancel a call;
- send a prepared email list, when you run that command yourself.

It does not:

- read or write LinkedIn or WhatsApp;
- look into Spam: it reads only the inbox. The autopilot looks into Gmail's Spam in every full run;
- find new people, or hold a call;
- run while your Mac is asleep or switched off;
- promise that every answer is right. You answer for what goes out in your name.

## What you need

- The kit already set up (HQ, or `/setup-kit` in Claude Code).
- A Mac with Node 24 or newer and Google Chrome.
- Gmail with 2-Step Verification on. Your calls are booked in that account's Google Calendar.
- A paid Claude plan and **Claude Code for Terminal**. The Claude desktop app alone is not enough for Relay. Install it from [Anthropic's setup page](https://code.claude.com/docs/en/setup).

## Set it up

**Terminal** is an app on your Mac where you type commands. Press Command and Space, type `Terminal`, press Return. Paste one line at a time, press Return, and wait until it stops.

The `./relay` commands work only inside the `relay` folder. If you closed Terminal, type `cd ~/founders-kit/relay` first. If one says "Permission denied", type `chmod +x relay` once and try again.

Never paste a password into a chat, with Claude or anyone else. You type it yourself, only where these steps say.

**1. Get Relay ready (3 minutes).** If your kit folder is not `founders-kit` in your home folder, change the first line.

```
cd ~/founders-kit
node scripts/render.mjs
cd relay
npm ci --ignore-scripts
```

**2. Gmail (5 minutes).**

1. Open [Google's app passwords page](https://myaccount.google.com/apppasswords), signed in to the Gmail you use for outreach.
2. Type the name `Relay`, press **Create**. Google shows 16 letters. An app password is a separate password for one program, which you can cancel at any time.
3. Run `./relay setup gmail` and paste the letters when asked. You are asked twice. Nothing shows while you paste. That is normal.

The password is kept in your Mac's Keychain (the Mac's own password store), nowhere else.

**3. Sign Claude in (5 minutes).**

1. Run `./relay claude`.
2. It prints one line that ends with `claude auth login`. Copy that whole line, paste it, press Return, and follow what it says.
3. Run `./relay claude` again. It should say `signed in`.

This is Claude Code's own sign-in. Relay never asks for, reads or keeps your Claude password or a token.

**4. The university mailbox (5 minutes, optional).** Skip it if nobody writes to your university address.

Outlook has to be set to English (in Outlook: **Settings**, **General**, **Language**). Relay cannot read it in another language.

1. Run `./relay browser open`. A Chrome window opens that belongs to Relay alone, separate from your own Chrome.
2. Sign in to Outlook with your university account. When it asks **Stay signed in?**, choose **Yes**.
3. When your inbox shows, run `./relay browser done`.

**5. Calendar (5 minutes).** Relay cannot make new Google Meet links by itself, so give it a few. Create them at [meet.google.com](https://meet.google.com) (**New meeting**, **Create a meeting for later**). Then run these two commands, with your own links in place of the made-up ones:

```
./relay calendar pool add https://meet.google.com/aaa-bbbb-ccc https://meet.google.com/ddd-eeee-fff
./relay calendar free
```

The second command should list free call times. A link is used again only after its call is over.

**6. Test everything (2 minutes).** Nothing is sent.

```
./relay check
```

Every line should start with `ok` or `--`. A `FAIL` line says what to do.

**7. Start it (1 minute).**

```
./relay install
```

From now on it runs by itself and starts again when you log in. If macOS asks whether `node` may open the folder with your outreach files, choose **Allow**.

## Let it watch first

Leave it in watch mode for a few days and read what it would have sent.

| To see | Run |
|---|---|
| Is it running, what mode, is Claude signed in | `./relay status` |
| Every reply it noticed | `./relay events --all` |
| Things it needs you to do | `./relay notes` |
| You have read a mail that looked like a request to stop, and it was none | `./relay notes close <id>` (the note gives the id) |
| The drafts | `open ~/.relay/outbox` |
| The background log | `open ~/.relay/logs/watch.log` |
| All commands | `./relay help` |

When the drafts sound like you:

```
./relay mode live
```

In live mode it really sends and really books. You don't see a message before it goes out. The autopilot reads a thread again before it writes, so it does not answer what Relay already answered.

In live mode a reply that arrived more than 3 days ago (Relay was off, or your Mac was) is not answered. You get one note and answer it yourself.

## Sending from the university mailbox (off unless you turn it on)

Normally everything leaves from Gmail with your university address in Cc, and an answer to a message in the university mailbox is a draft file in `~/.relay/outbox` that you send yourself from Outlook. To let Relay send that answer, all three are needed:

1. In your kit settings, set `email.sendFromUniversity` to `true`. Then run `node scripts/render.mjs` in the kit folder.
2. Do the two-message test once. It sends two real emails, both between your own two addresses: `./relay outlook test --send`. Relay has to be running (step 7) and not paused. The test has to say that it is done.
3. Relay is in live mode.

Relay sends at most 5 messages a day from the university mailbox. This limit is fixed. A call that is booked and not yet confirmed counts as one of them.

With sending on, Relay can also book, move and cancel calls for people who answered that mailbox. First it fills in an answer in Outlook and throws it away, to see that one could still be sent: if you wrote there after their message, or have a draft open there, it changes nothing on your calendar. It moves or cancels only in a conversation you wrote in.

`./relay outlook test` (without `--send`) fills in an answer in Outlook, checks it and throws it away. Nothing is sent.

Opening a message is a real open: if your Outlook always sends read receipts, a sender who asked for one gets it when Relay reads it.

## Pause it

| You want | Do this |
|---|---|
| Stop all sending, booking and Claude runs for a while | **Pause** in HQ. Replies are still noted. |
| Keep drafts, send nothing | `./relay mode watch` |
| Stop it completely for now | `./relay uninstall` (start again with `./relay install`). This also sets watch mode, so run `./relay mode live` again when you want that |

Relay reads `dashboard-control.md` in your outreach folder. When that file is missing, unclear or says PAUSED, it sends nothing and starts no Claude run. Without HQ, you pause by changing `Autopilot: RUNNING` to `Autopilot: PAUSED` in that file, or by typing `STOP` (or `توقف`) on a line of its own above `## Notes from the founder`.

## Remove it completely

1. In the `relay` folder: `./relay uninstall`
2. Sign Claude out for Relay: `CLAUDE_CONFIG_DIR="$HOME/.relay/claude-config" claude auth logout`
3. Delete the Gmail password from your Mac: `security delete-generic-password -s relay -a gmail-app-password`
4. Cancel it at Google: [app passwords](https://myaccount.google.com/apppasswords), remove `Relay`.
5. Delete Relay's data, including its university sign-in: in Finder choose **Go**, **Go to Folder**, type `~/.relay`, and move that folder to the Trash. Do the same with `/Users/Shared/relay-wake` if it is there. Then empty the Trash.

Your outreach folder and the calls in your calendar stay.

## What data stays where

| Where | What |
|---|---|
| `~/.relay` on your Mac | What arrived (sender, subject), drafts, what was sent and the text of answers that left, saved university messages, the notes for you and who may have asked you to stop, Relay's Chrome sign-in, Claude's sign-in and run records, your Meet links |
| Your Mac's Keychain | The Gmail app password |
| Your outreach folder | `bookings.csv` and `queue/sent-log.csv`, as the autopilot writes them |
| Anthropic | When a reply arrives, what Claude reads to answer it is sent to Anthropic under your own Claude account |

These files hold other people's names, addresses and messages. Don't share them or put them in this kit folder.

## People it never writes to

For your supervisor, a friend, or anyone else who must never get mail from Relay, there is the list `neverWriteTo` in your kit settings. It takes addresses (`name@example.com`) and whole domains (`@example.com`). Ask Claude in your kit folder to add them, then run `node scripts/render.mjs` there.

- Their mail starts no Claude run.
- Nothing is sent or booked for them (your witness is still added to a call that is not recorded), and they are left out of Cc. An answer to a message they are on is kept as a draft for you.
- Your witness's address and the programme's confirmation address are always on the list. Your own addresses never are.

## Do not contact

To leave a person alone, write `DO NOT CONTACT` in any cell of their row, in any table (`.csv`) of your outreach folder that has their email address on that row. Relay then sends that person nothing, books nothing and never starts Claude for their reply. You get a note instead. `./relay blocked` shows who is blocked and where each mark is. To lift it, take the words out.

- A line such as `- DO NOT CONTACT Name (Organisation, name@example.com)` in `autopilot-state.md` counts too. It blocks that person only.
- With `; whole organisation` before the closing bracket it blocks everyone there: the people your tables list under that organisation, and every address at its mail domain (never the domain of a free service such as gmail.com).
- When a reply asks not to be contacted, Relay writes that line itself, sends nothing, and leaves you a note. When it cannot tell whether they speak for everyone there, it blocks the whole organisation. It never blocks the whole of your university or of a free mail service this way.
- When that reply comes from an address on none of your lists and exactly one listed person has the same name, that person is marked too. Read the note: it says whom Relay marked.
- Relay reads other ways of saying it as well, in English and Arabic, and leans towards blocking. A time limit in the words ("not before Sunday") is not understood.
- Without the words `whole organisation`, an organisation's name alone blocks no person.
- A mark that names nobody blocks nobody: `./relay check` fails on it and tells you where it is.
- A file that cannot be read stops every send until it is fixed.

## Other rules it keeps

- Every email and draft ends with the line `Note: My AI agent sent this email automatically on my behalf.` Drafts carry it too, also one you send yourself.
- Your university address is in Cc on every email.
- A mail counts as outreach when you wrote to somebody in your lists or sent logs. A subject alone does not make it one.
- When someone writes again before the answer has left, that answer is not sent.
- It does not answer someone who asks what you hold about them, where you got their address, or to delete their data, and books nothing for them. You get their words in a note and answer yourself. In the university mailbox that conversation stays yours from then on. Relay finds such a question by its words, in English and Arabic, and Claude is told the same. Another wording or language can slip past both, so read your replies.
- In its answers Relay copies in only people you already wrote to in that thread, and colleagues at the sender's own firm. It names the others in a note.
- Sent by itself, in live mode: an answer to somebody in your lists or sent logs. From Gmail also to somebody on no list who is a colleague at the firm of a listed person in that thread, or whom that person (or such a colleague) named before that address wrote or you wrote to it. Everybody else gets a draft and a note, whatever name they show. In the university mailbox everybody on no list gets a draft.
- A mail of yours that went to somebody else, such as a forward, is not taken as your answer. When Relay cannot tell, it leaves a note.
- When the words of any mail someone sent since your last one look like a request to stop, in English or Arabic, nothing is answered or booked, and you get a note with their words. Until you close that note, everything to that address is kept as a draft and no time is booked or moved for them, in every conversation and in both mailboxes; a call can still be cancelled, unless the mail that asks for it follows the stop words in the same conversation. Close it with `./relay notes close <id>`. Relay does not answer that mail afterwards either: answer it yourself, and cancel a call yourself if they ask. If two people of one conversation are held, closing the note frees both. The autopilot does not know these notes. It reads your mail and decides by its own rules, so look at such a note the same day. This is a word match and it marks nobody. An ordinary sentence can match it, and then it waits for you. A request in words Relay does not know rests on Claude alone, and so does the "do not contact" mark: Claude sets it after reading the mail, and you check.
- A plain no to a call, in any of those mails, stops a new booking. It does not stop a cancellation or a move.
- When the answer goes to somebody else than the person who wrote, their mail is not closed as answered: you get a note.
- An earlier mail of theirs with hidden or unread text keeps the answer as a draft. In the university mailbox this lasts until Relay has sent an answer there, so answer such a conversation yourself.
- If you write from a third address, ask Claude in your kit folder to add it to `ownAddresses` in `relay/relay.config.template.json`, then run `node scripts/render.mjs` there. A new copy of the kit replaces that file, so add it again then.
- When a reply quotes your mail without `>` marks, Relay does not read what stands under the quote. If that part holds lines you did not write, the answer is kept as a draft and no call is changed. A banner or signature that their mail program put inside the quote counts too, apart from the usual "sent from outside" warning line.
- Before it books, moves or cancels a call, it checks that nothing newer arrived from that person.
- One person per email, never one of your own addresses, no leftover placeholder such as `[first name]`, no offer of a phone or WhatsApp call.
- A daily email limit, counted from Gmail's Sent folder, so what you send by hand counts too.
- It does not answer a thread your side already answered, and at most 3 times per thread in 24 hours.
- Gmail can put emails with several people into one thread. Relay reads and answers only the emails of the person who wrote.
- With **Offer questions in writing** switched on, somebody who can't do a call, or who sends answers, gets no answer from Relay: the autopilot does that in its next run.
- A reply that looks unusual (an unknown thread, many addresses, a mailing list) is kept as a draft for you.
- When Claude cannot work (usage limit, sign-in, no internet), replies wait, Relay tries again every 30 minutes, and you get one note.
- When the connection breaks while an email is leaving and Relay cannot find it in Sent, it says so: look in Sent before you send anything again.
- Call days, hours, length and notice come from your kit settings. A time it cannot check against your calendar is never offered.
- Claude, when Relay starts it, has only Relay's own tools: no files, no web, none of your other Claude connections.

## Send a prepared email list (optional)

`./relay queue plan --rows 1-50` shows what would go out from `queue/send-queue.csv`. `./relay queue send --rows 1-50 --max 30` sends it (in watch mode: drafts only). Do not run it while the autopilot is sending the same list.

## After you change settings or update the kit

Run this too after you update Node: the background watcher starts the exact Node it was installed with (`./relay check` says so when that one is gone).

```
cd ~/founders-kit
node scripts/render.mjs
cd relay
npm ci --ignore-scripts
./relay install
```

After you change settings in HQ, the running watcher ends and starts again by itself. Until then it sends nothing. A settings file that is broken or missing also means: nothing is sent.

Never edit `relay.config.json` or `prompts/reply-handler.md` by hand: they are written again each time. The files with `.template.` in the name are their source.

## For someone changing the code

`src/` is the code, `test/` the tests. `npm test` and `npm run typecheck` use scratch folders, fake passwords and a stand-in for Claude; the Outlook tests need Google Chrome. Every test file imports `./env.ts` first. In a test run Relay refuses to start without a scratch folder, and refuses the Keychain, mail, calendar, browser, launchd and Claude unless a fake is put in (`src/testrun.ts`).
