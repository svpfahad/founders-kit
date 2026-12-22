/**
 * Every sentence the first-run setup can show, in one place. None of them ever holds anything a
 * person typed. (The sentences beside a field come from scripts/kit-config.mjs.)
 */

export const KIT_NOT_FOUND = 'HQ cannot find the kit\'s folder, so nothing can be saved here. Run "bash setup.sh" again from where the kit is now.';
export const KIT_DAMAGED = 'HQ cannot use the kit\'s folder, so nothing can be saved here. Run "bash setup.sh" again in the kit\'s folder.';

/* Why a saved file must be looked at again. */
export const FILE_BROKEN = 'Your settings file is damaged, so HQ cannot use it. Fill in the screens again and save.';
export const WITHOUT_HQ = 'These settings were made for use without HQ. Save them here to connect the autopilot to HQ.';

/* The autopilot while HQ has no settings it can use. */
export const PAUSED_UNREADABLE = 'HQ cannot read your settings, so it paused the autopilot.';
export const PAUSED_TO_CORRECT = 'HQ cannot use your settings until you correct them, so it paused the autopilot.';
export const NOT_PAUSED = 'HQ could not pause the autopilot. Switch its task off in the Claude app.';

/* Refused requests. */
export const SETUP_NEEDED = 'Finish the setup first.';
export const BAD_REQUEST = 'HQ did not understand that request.';
export const TOO_LARGE = 'That is more text than HQ accepts in one request.';
export const BUSY = 'HQ is still saving. Wait a moment, then try again.';
export const RESTARTING = 'HQ is starting again. Wait a few seconds.';
export const SETTINGS_UNREADABLE = 'HQ cannot read your settings file just now, so it changes nothing. If this stays, open the kit\'s folder in the Claude app and type /setup-kit.';
export const FOLDER_IN_USE = 'Your lists are in the old folder. To move them, open the kit\'s folder in the Claude app, type /setup-kit and say that you want to move the project folder.';

/* Saving. */
export const SETTINGS_FOLDER_LINK = 'Your settings folder is a link to another place, so nothing was saved. Make .founders-kit a real folder, then save again.';
export const SETTINGS_FILE_LINK = 'Your settings file is a link to another place, so nothing was saved. Remove the link, then save again.';
export const SETTINGS_NOT_WRITTEN = 'HQ could not write your settings file, so nothing was saved. Check that your home folder is not full or locked, then try again.';
export const FOLDER_WAITING = 'macOS is asking whether HQ may use your project files folder. Click Allow, then save again.';
export const FOLDER_DENIED = 'macOS did not let HQ use your project files folder. Allow HQ in System Settings, Privacy & Security, Files & Folders.';
export const RENDER_SLOW = 'Making the autopilot\'s instructions took too long, so nothing was saved. If macOS is asking about a folder, click Allow, then save again.';
export const RENDER_FAILED = 'HQ could not make the autopilot\'s instructions, so nothing was saved. Run "bash setup.sh" in the kit\'s folder, then save again.';
export const PAUSE_NOT_WRITTEN = 'HQ could not write its pause note into your project files folder, so nothing was saved. Check that folder, then save again.';
export const notPutBack = (backup: string): string =>
  `Saving failed and HQ could not put your earlier settings back. They are in the file ${backup} in the folder .founders-kit.`;

/* The scheduled task and Start sending. */
export const NO_TASK = 'The task is not in the Claude app yet. Copy the message for Claude first.';
export const NO_INSTRUCTIONS = 'HQ has not made the instructions yet. Open Edit setup and save again.';
export const TASK_TOP_UNREADABLE = 'HQ could not read the top of the task\'s instructions, so nothing was changed. Ask Claude to look.';
export const TASK_NO_BACKUP = 'HQ could not make a backup first, so nothing was changed.';
export const notReady = (title: string): string => `Finish the rows above first: ${title}.`;

/* Health and the banners while setup is needed. */
export const CALENDAR_LATER = 'HQ reads your calendar after setup.';

export const finishMessage = (kitRoot: string): string =>
  `Please finish the setup of my Founders Kit. Read ${kitRoot}/.claude/skills/setup-kit/SKILL.md and follow the part "After HQ's setup screens".`;
export const refreshMessage = (kitRoot: string): string =>
  `Refresh my Founders Kit autopilot. Read ${kitRoot}/.claude/skills/setup-kit/SKILL.md and follow the part "Refresh".`;

/* The checklist. */
export const TITLES = {
  claude: 'The Claude app is open',
  chrome: 'Chrome is open',
  accounts: 'You are signed in, in Chrome',
  calendar: 'HQ may read your calendar',
  task: 'The autopilot\'s task is ready',
  people: 'First people to write to',
  'first-run': 'The autopilot\'s first run',
  start: 'Start sending',
} as const;

export const CLAUDE_OPEN = 'Open.';
export const CLAUDE_CLOSED = 'Open the Claude app. The autopilot runs inside it.';
export const CHROME_LINKED = 'Open, and linked to Claude.';
export const CHROME_UNLINKED = 'Open. HQ does not see Claude in Chrome connected yet: check that the extension is installed.';
export const CHROME_CLOSED = 'Open Google Chrome. The autopilot works in it.';
export const accountsToDo = (linkedin: boolean): string =>
  `Install Claude in Chrome and sign in to it. In the same Chrome, sign in to ${linkedin ? 'Gmail, the portal and LinkedIn' : 'Gmail and the portal'}. HQ cannot see this, so tick it yourself.`;
export const ACCOUNTS_DONE = 'You ticked this.';
export const CALENDAR_OK = 'HQ can read your calendar.';
export const CALENDAR_DENIED =
  'Not allowed, so HQ cannot compare your calls with your calendar. To allow it later: System Settings, Privacy & Security, Calendars.';
export const CALENDAR_SKIPPED = 'HQ goes on without your calendar, so it cannot compare your calls with it. You can allow it later on the Health screen.';
export const CALENDAR_NONE = 'This copy of HQ does not read the calendar, so it cannot compare your calls with it. Nothing to do here.';
export const TASK_MISSING = 'Copy the message for Claude, paste it into a new chat in the Claude app, and let Claude make the task.';
export const TASK_OFF = 'The task is there but switched off. Switch it on in the Claude app.';
export const TASK_OLD = 'The task has other instructions than your settings. Update the instructions.';
export const TASK_OK = 'Ready: the task is on and has your instructions.';
export const TASK_ASKS =
  'In the Claude app open Code, Scheduled, this task, then Edit. Set the permission mode to Auto and the folder to your outreach folder. Until then every run stops and waits for you.';
export const TASK_TIMING = 'Its timetable or model is not what your settings say. Copy the message for Claude to set them.';
export const PEOPLE_WAIT = 'Claude adds them in the same chat that makes the task. Nothing to do here.';
export const peopleDone = (count: number): string => (count === 1 ? '1 person is in your lists.' : `${count} people are in your lists.`);
export const RUN_AFTER_TASK = 'Comes after the task is ready.';
export const runNext = (when: string): string => `Next run: ${when}. It only reports that it is there. Nothing is sent while paused.`;
export const RUN_WAITING = 'Waiting for the first run. It only reports that it is there. Nothing is sent while paused.';
export const runSeen = (when: string): string => `The autopilot answered: ${when}.`;
export const START_LOCKED = 'Finish the rows above first.';
export const START_READY = 'Everything is ready.';
export const START_DONE = 'Sending is on.';
export const START_PAUSED = 'You started it, and it is paused now. Press Resume on Home to go on.';
