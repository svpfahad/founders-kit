# Founders Kit

**First step (2 minutes):** read [What you need](#what-you-need). You don't have to check everything by hand: the setup checks your Mac and says what is missing.

This kit runs the outreach for the customer interviews of a founder programme. It finds people who fit your project, writes to them in your name, answers their replies, books calls on your calendar and reminds people before the call. For each call it prepares a script. After the call it writes the notes and prepares the entry for the portal. You hold the interviews. The emails, the answers and the bookings go out without asking you first.

**What it does not do:** it does not hold interviews, it cannot promise that people answer, and it can make mistakes in your name.

**Who made it:** a student, for other students. It is not made by, checked by or connected with KFUPM or any founder programme.

## What you need

| You need | Good to know |
|---|---|
| A Mac with macOS 15.6 or newer | Apple menu, **About This Mac**, shows the version. You need about 3 GB of free space. |
| An account on that Mac that may install apps (an administrator) | Without it you can [use the kit without HQ](docs/guide.md#without-hq). HQ is the kit's dashboard. |
| A paid Claude plan and the [Claude desktop app](https://claude.com/download) | Open the app, sign in, click **Code**. If it asks you to upgrade, you have no paid plan yet. |
| [Google Chrome](https://www.google.com/chrome/) | The kit works in Chrome, in a profile of its own. See below. |
| A Gmail account, its Google Calendar, and the programme's portal | You can sign in to all three in Chrome. You also have your university address. |

**Make a Chrome profile only for the kit (5 minutes).** Claude can open every site you are signed in to in the profile it uses. In Chrome, click your picture at the top right, then **Add Chrome profile**. In the new profile, install [Claude in Chrome](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome) and sign in to Gmail, Google Calendar and the portal, but not to your bank, Absher or health accounts. HQ's links open in the profile you used last, so click a window of the kit's profile first.

## Quick start

Plan about two hours. Part of it is waiting for downloads, and you can stop after any step.

**1. Get the kit (5 minutes).** On this page click the green **Code** button, then **Download ZIP**. Double-click the file. If you already see a folder, skip the double-click. Other ways, better for updates: [GitHub Desktop](https://docs.github.com/en/desktop/adding-and-cloning-repositories/cloning-and-forking-repositories-from-github-desktop), or `git clone` if you already use git.

**2. Move the folder to a lasting place (1 minute).** In Finder choose **Go**, then **Home**. Drag the kit's folder there and name it `founders-kit`. Don't leave it in Downloads: the setup stops there.

**3. Install two free tools (15 to 40 minutes, mostly waiting).** HQ and the autopilot need both.

- **Node:** on [nodejs.org](https://nodejs.org/en/download) get the macOS installer of the version marked LTS, and open it. It can ask for your Mac's password. That is normal for an installer.
- **Apple's Command Line Tools:** press Command and Space, type `Terminal`, press Return. Terminal is an app where you type commands. Paste this line and press Return:

```
xcode-select --install
```

A window opens. Click **Install** and wait until it is finished. If Terminal says the tools are already installed, go on.

Your Mac may say "Possible malware, Paste blocked". [macOS can show this](https://support.apple.com/en-us/127377) when someone who rarely uses Terminal pastes a command. Compare the line with the one on this page. If it is the same, click **Paste Anyway**, or type the line yourself. Never do this for a command from someone you don't know.

**4. Go to the kit's folder.** Close Terminal and open it again. Terminal shows no answer when this works:

```
cd ~/founders-kit
```

If it says "no such file or directory", the folder has another name or place. Type `cd` and a space, drag the kit's folder from Finder into the Terminal window, and press Return.

**5. Run the setup (5 to 10 minutes).** It checks your Mac, builds HQ and opens it:

```
bash setup.sh
```

Many lines appear. That is normal. If a line starts with `FIX`, do what the `How:` line under it says, then run the same command again. Your own Mac builds HQ, so it is not in the App Store. If macOS asks whether HQ may open a folder, choose **Allow**.

<img src="docs/pictures/first-setup-screen.png" width="640" alt="HQ's first setup screen, step 1 of 5: your name, what you study, and your two email addresses.">

**6. Answer the setup screens (10 to 15 minutes).** Five short screens, then a summary. Press **Save and set up**. HQ then shows a list of first steps.

**7. Follow the list (30 to 60 minutes).** Most rows tick themselves. You tick one: that you are signed in. For the calendar you choose: **Allow calendar** or **Go on without it**. Another row gives you a message for Claude. Paste it in the Claude app, in the **Code** tab, in a new session. Claude then makes the scheduled task, prepares your interview questions, shows you the first people, and shows you three first emails.

- In this chat Claude asks before it runs a command, opens a page or changes a file. That is normal. If you are not sure, ask "What does this do?" before you allow it. This chat sends no messages.
- Two settings only you can make, and the row is not ticked without them. In the Claude app open **Code**, **Scheduled**, the task, then **Edit**. Choose your outreach folder, and set the permission mode to **Auto**. [What Auto means](docs/guide.md#what-auto-means).

**8. Wait for the test run, then press "Start sending".** First read [Before you press start](#before-you-press-start), just below. The test run comes at the next planned time, between 08:00 and 22:00. It sends nothing. To start it now, open the task in the Claude app and press **Run now**. Nothing is sent before you press **Start sending**. Stay at your Mac for the first run after it, in case Claude or Chrome asks you something.

## Before you press start

1. **Messages go out in your name, and you don't see them first.** You check the first list of people and three emails. After that the autopilot writes to the others, finds new people by itself, answers replies and books calls. On the first day, read every message in Gmail's **Sent** folder. You answer for what they say.
2. **Every email says that an AI sent it.** The last line is "Note: My AI agent sent this email automatically on my behalf." You can't switch it off.
3. **Your Google Calendar must be complete.** The autopilot can book a call into any gap. Enter your lectures and exams first.
4. **LinkedIn is off.** [LinkedIn does not allow tools that automate activity](https://www.linkedin.com/help/linkedin/answer/a1341387) and can restrict accounts that use them. Email works without it.
5. **Your Mac must be on and awake, with the Claude app and Chrome open.** Nothing runs while the Mac sleeps or the lid is closed.
6. **It uses your Claude plan.** Every run counts towards the same limits as your own chats. On a small plan, start with the timetable **Every 2 hours** and 4 hours between full runs. You find the second one on the last setup screen, under **Settings you were not asked about**. Look at the usage after two days before you raise it. [What it costs](docs/guide.md#what-it-costs).
7. **Ask the programme first.** May you use these services, what must you tell people, and is help from AI accepted? [The questions](docs/guide.md#the-law).

## Stop everything

In HQ, on **Home**, press **Pause** at the top, then **Until I resume**. New runs then do nothing. A run that is already working looks at this before each message and stops sending. One message can still go out. [How to end it at once](docs/guide.md#stop-it-at-once).

## Where your data is

Your settings are in `~/.founders-kit` (`~` means your home folder). Your lists and notes are in the outreach folder you choose. HQ, the Claude app and, if you use it, Relay also keep copies on your Mac. Nothing of it goes into this page on GitHub.
Anthropic, Google, the programme's portal and, if you use it, Wispr Flow also get data about the people you talk to. [All the places](docs/guide.md#where-the-data-is).

**Don't upload or share these folders.** They hold other people's names, addresses and messages.

## More

- [The guide](docs/guide.md): the first days, calls, limits, cost, problems
- [Someone is annoyed](docs/guide.md#when-someone-is-annoyed)
- [Something is wrong](docs/guide.md#when-something-is-wrong)
- [Update the kit](docs/guide.md#updating) or [remove everything](docs/guide.md#removing-everything)
- [Relay](relay/README.md): an optional extra that watches your mail. Leave it for later.
