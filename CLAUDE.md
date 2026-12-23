# Founders Kit

This folder helps a student in a founder programme run customer interviews: an autopilot that finds people, writes to them and books calls, a prepared script for every call, and HQ, a dashboard on the Mac. You are probably running on that student's own Mac. They are "the founder" here: may be anyone, may never have programmed.

If they want to set something up, change a setting or get going again, use the skill `/setup-kit`.

## Map

- `README.md`: quick start. `docs/guide.md`: daily use, updating, problems, privacy.
- `setup.sh`: checks the Mac, builds and opens HQ. Safe to run again.
- `kit.config.example.json`: every setting, with made-up values.
- `scripts/kit-config.mjs`: the one place that knows what a valid setting is. `scripts/render.mjs`: turns settings into the files the kit uses.
- `outreach/`: the autopilot's instructions as templates and `templates/`, what a new outreach folder starts with. `autopilot.template.md` is what every run reads. A run opens the others only when it needs them: `new-people`, `after-call`, `no-recording`, `no-show`, `whats-due`, `whatsapp`, `written-answers`, `feed`, and `find-people` for its helpers. `whats-due.py` works out who is due for a nudge, a follow-up or a reminder.
- `hq/`: the dashboard (server, screens, Mac app). `relay/`: the optional mail watcher, with its own README.

## Where the founder's data is

Not in this folder. The settings are in `~/.founders-kit/config.json`, and the lists, transcripts and call scripts are in the outreach folder that the settings name (`outreachFolder`). HQ and Relay keep their own data in `~/Library/Application Support/HQ` and `~/.relay`.

- These hold real people's names and addresses. Never copy any of it into this folder, never commit it, and never put it in an example or a test. Made-up people use `@example.com`.
- Never open the folders listed under `neverRead` in the settings, and never write to anyone in `neverWriteTo`.
- Never ask for, print or store a password, a token or a code.
- Never send a message or an email from here, and don't press Submit in the portal. Only the autopilot sends, and only while the founder has it running.
- `dashboard-control.md` is HQ's: read it, don't edit it.

## Templates and rendered files

- A file with `.template.` in its name is the source. Edit that one.
- The same name without `.template` is made by the renderer: `relay/relay.config.json`, `relay/prompts/reply-handler.md`, `hq/scripts/autopilot-step0.md`, and in the outreach folder `.kit/autopilot-SKILL.md` (HQ's step, then `autopilot.template.md`), `.kit/new-people.md`, `.kit/after-call.md`, `.kit/no-recording.md`, `.kit/no-show.md`, `.kit/whats-due.md`, `.kit/whats-due.py`, `.kit/whats-due.json`, `.kit/whatsapp.md`, `.kit/written-answers.md`, `.kit/feed.md` and `.kit/find-people.md`. Never edit these.
- Everything under `outreach/templates/` is copied once, when it is missing in the outreach folder. After that the file is the founder's, and a new version of the kit doesn't change it.
- After a change to a template or a setting: `node scripts/render.mjs` (with `--check` it only checks). Then the scheduled task needs the new text: `/setup-kit`, part "Refresh".
- `hq/scripts/autopilot-step0.template.md` must keep its first and last line, the two `hq-controls` marks. The texts point at each other by name: the headings AFTER EACH CALL, CALENDAR CHECK, NO RECORDING and BOOKING in `autopilot.template.md`, THE CLICK in `after-call`, THE MARK and NO RECORDING AND NO WITNESS in `no-recording`, THE GATE in `new-people`, the part numbers of `written-answers`, `whats-due` and `no-show`, WHAT A YES ALLOWS and CATCH UP in `feed`. Change both sides or neither.
- Keep the main text short (at most 33,500 characters with HQ and the example's switches): a detail that only some runs need belongs in one of the other files.
- A message that depends on time belongs in `whats-due.py`, with a test, and not only in a sentence: a run can overlook a sentence, but it does what a list names. The marks in the status cell are the script's only memory, so a new mark goes into THE LISTS in `autopilot.template.md` and into the script.

## Updating the kit

Get the new version (`git pull`, or a new ZIP over the old folder), run `bash setup.sh`, then "Refresh". The founder's data stays as it is.

## Tests

```
node --test "scripts/test/*.test.mjs"
(cd hq/server && npm ci --ignore-scripts && npm test && npm run typecheck)
(cd hq/web && npm ci --ignore-scripts && npm test && npm run typecheck)
(cd relay && npm ci --ignore-scripts && npm test && npm run typecheck)
```

Tests use scratch folders, never the founder's data. `KIT_CONFIG` points the scripts at another settings file. Port 47821 belongs to the HQ that is running: leave it alone. The installers (`setup.sh`, `hq/scripts/install.sh`, `relay install`) change this Mac: run them only when the founder asks.

## Writing

Plain words, "you" on screens and in docs, never "he" or "she" for the founder. "Timetable", not "cron"; "settings", not "config".
