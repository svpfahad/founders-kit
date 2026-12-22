#!/bin/bash
# Checks that HQ is installed and healthy, and says what to do for each problem.
set -uo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$HOME/Library/Application Support/HQ"
# The port HQ uses on this Mac: the usual one, or the one that was set in HQ's config.json.
PORT="$(sed -n 's/^ *"port": *\([0-9][0-9]*\),*$/\1/p' "$DATA/config.json" 2> /dev/null | head -1)"
PORT="${PORT:-47821}"
PROBLEMS=0

ok() { printf '  OK    %s\n' "$*"; }
bad() { printf '  FIX   %s\n' "$*"; PROBLEMS=$((PROBLEMS + 1)); }
note() { printf '  NOTE  %s\n' "$*"; }

echo "HQ check"

NODE="$(command -v node || true)"
if [ -n "$NODE" ] && [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -ge 24 ]; then ok "Node $("$NODE" -v)"
else bad "Node 24 or newer is missing. Get it from nodejs.org, or run: brew install node"; fi

APP_BIN="/Applications/HQ.app/Contents/MacOS/HQ"
# True when HQ.app carries the same version as the installed server: they are built together.
app_goes_with_server() {
  local app server
  app="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "/Applications/HQ.app/Contents/Info.plist" 2> /dev/null || true)"
  server="$(sed -n "s/^export const VERSION = '\([0-9.]*\)';.*/\1/p" "$DATA/app/server/src/config.ts" 2> /dev/null | head -1)"
  [ -n "$app" ] && [ "$app" = "$server" ]
}
if [ ! -x "$APP_BIN" ]; then bad "HQ.app is not installed. Run: bash setup.sh"
# An HQ.app of another version may not know "--self-check" and would open instead, so compare the
# versions first. (The word itself cannot be searched for: Swift keeps short words out of the program's text.)
elif ! app_goes_with_server; then bad "HQ.app is not the version that goes with its server. Run: bash setup.sh"
elif "$APP_BIN" --self-check > /dev/null 2>&1; then ok "HQ.app is in Applications and passes its own check (links, calendar rules)"
else bad "HQ.app fails its own check. Run: bash setup.sh"; fi

if [ -f "$DATA/app/server/src/index.ts" ] && [ -f "$DATA/app/web/dist/index.html" ]; then ok "Server and screens are installed"
else bad "The server or the screens are missing. Run: bash setup.sh"; fi

if cmp -s "$REPO/tools/mark-check.py" "$DATA/app/tools/mark-check.py"; then ok "The autopilot's tracker check is installed"
else bad "The autopilot's tracker check is missing or older than this folder's. Run: bash setup.sh"; fi

if [ -f "$DATA/token" ]; then
  PERMS="$(stat -f '%Lp' "$DATA/token")"
  if [ "$PERMS" = "600" ]; then ok "The secret token is readable by you only"
  else bad "The token file has permissions $PERMS. Run: chmod 600 \"$DATA/token\""; fi
else note "No token yet: it is created the first time HQ starts"; fi

LISTEN="$(lsof -nP -iTCP:$PORT -sTCP:LISTEN 2> /dev/null | awk 'NR > 1 { print $9 }' | sort -u | tr '\n' ' ')"
if [ -z "$LISTEN" ]; then note "The server is not running. Open HQ to start it."
elif [ "$LISTEN" = "127.0.0.1:$PORT " ]; then ok "The server listens on this Mac only ($LISTEN)"
else bad "Port $PORT is open as: $LISTEN. It must be 127.0.0.1 only. Quit HQ and tell Claude."; fi

if [ -n "$LISTEN" ] && [ -f "$DATA/token" ] && [ -n "$NODE" ]; then
  # The program on the port has to prove it holds the token before the token is sent to it.
  PROOF="$("$NODE" --input-type=module -e '
    import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
    import { readFileSync } from "node:fs";
    const [file, port] = process.argv.slice(1);
    const nonce = randomBytes(32).toString("hex");
    try {
      const token = readFileSync(file, "utf8").trim();
      const res = await fetch(`http://127.0.0.1:${port}/api/hello?nonce=${nonce}`, { redirect: "error", signal: AbortSignal.timeout(4000) });
      const answer = Buffer.from(String((await res.json()).proof ?? ""));
      const expected = Buffer.from(createHmac("sha256", token).update("hq-hello-v1:" + nonce).digest("hex"));
      console.log(answer.length === expected.length && timingSafeEqual(answer, expected) ? "ours" : "other");
    } catch {
      console.log("other");
    }
  ' "$DATA/token" "$PORT" 2> /dev/null)"
  if [ "$PROOF" = "ours" ]; then
    ok "The program on port $PORT proved it is HQ's own server"
    # The token goes to curl on its input, never on its command line, where other accounts could see it.
    CODE="$(printf 'Authorization: Bearer %s\n' "$(cat "$DATA/token")" | curl -s -o /dev/null -w '%{http_code}' -m 5 -H @- "http://127.0.0.1:$PORT/api/meta")"
    if [ "$CODE" = "200" ]; then ok "The server answers HQ"
    else bad "The server answered $CODE. Look at: $HOME/Library/Logs/HQ/server.log"; fi
    NOAUTH="$(curl -s -o /dev/null -w '%{http_code}' -m 5 "http://127.0.0.1:$PORT/api/meta")"
    if [ "$NOAUTH" = "401" ]; then ok "The server refuses requests without the token"
    else bad "The server answered $NOAUTH without the token. Quit HQ and tell Claude."; fi
  else
    bad "A program answers on port $PORT but could not prove it is HQ. Nothing was sent to it. Quit that program, then open HQ."
  fi
fi

# ps, not pgrep: pgrep leaves out its own parent programs, and this check may be started from inside the Claude app.
RUNNING="$(ps -axo comm=)"
if grep -qx '/Applications/Claude.app/Contents/MacOS/Claude' <<< "$RUNNING"; then ok "The Claude app (the engine) is running"
else bad "The Claude app is closed, so scheduled tasks do not run. Open it, or press Start engine in HQ."; fi

if grep -q 'Google Chrome.app/Contents/MacOS/Google Chrome$' <<< "$RUNNING"; then ok "Chrome is running"
else note "Chrome is closed. The autopilot needs it for LinkedIn and email."; fi

# The outreach folder, from the kit's settings file. Empty when there is none.
CONFIG="${KIT_CONFIG:-$HOME/.founders-kit/config.json}"
STAGE02=""
if command -v node > /dev/null; then
  STAGE02="$(node -e '
    const fs = require("fs"), os = require("os");
    try {
      let folder = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).outreachFolder;
      if (folder === "~" || folder.startsWith("~/")) folder = os.homedir() + folder.slice(1);
      if (folder.startsWith("/")) process.stdout.write(folder);
    } catch {}
  ' "$CONFIG" 2> /dev/null || true)"
fi
if [ -n "$STAGE02" ]; then ok "The kit's settings are read (outreach folder: $STAGE02)"
elif [ ! -e "$CONFIG" ]; then note "Setup is not finished: the kit's settings file is not written yet ($CONFIG). Finish setup in HQ."
else bad "The kit's settings file is missing or broken ($CONFIG). Run setup."; fi
TASK_SKILL="$HOME/.claude/scheduled-tasks/stage02-autopilot/SKILL.md"

# The two files other programs write for HQ. Node reads them, so odd characters cannot break this script.
if [ -n "$NODE" ]; then
  # Node prints one known word and whole numbers only: nothing from either file is printed as it is.
  CAL="$("$NODE" -e '
    const fs = require("fs");
    try {
      const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      if (!["full", "not-asked", "denied", "restricted", "write-only"].includes(d.access)) throw new Error("shape");
      const events = Array.isArray(d.events) ? d.events : [];
      const age = Math.round((Date.now() - Date.parse(d.writtenAt)) / 60000);
      const marked = events.every((e) => e !== null && typeof e === "object" && typeof e.mine === "boolean");
      const mine = marked ? events.filter((e) => e.mine).length : -1;
      console.log([d.access, events.length, Number.isFinite(age) && age >= 0 ? Math.min(age, 999999) : -1, mine].join(" "));
    } catch (e) { console.log(e.code === "ENOENT" ? "missing" : "broken"); }
  ' "$DATA/calendar.json" 2> /dev/null)"
  read -r CAL_STATE CAL_EVENTS CAL_AGE CAL_MINE <<< "$CAL"
  case "$CAL_STATE" in
    missing) note "No calendar file yet. Open HQ: it reads your Mac calendar when it starts." ;;
    full)
      if [ "$CAL_MINE" = "-1" ]; then bad "The calendar file comes from an older HQ.app, so HQ cannot tell your own events from invitations. Run: bash setup.sh"
      elif [ "$CAL_AGE" -ge 0 ] && [ "$CAL_AGE" -le 20 ]; then ok "HQ reads your Mac calendar ($CAL_EVENTS events, $CAL_MINE made by you, read $CAL_AGE min ago)"
      elif [ "$CAL_AGE" -ge 0 ]; then note "The calendar was last read $CAL_AGE min ago ($CAL_EVENTS events). Open HQ to refresh it."
      else note "The calendar file does not say when it was read. Open HQ to refresh it."; fi ;;
    not-asked) note "macOS has not asked about your calendar yet. Open HQ and choose Allow." ;;
    denied | restricted | write-only) bad "HQ may not read your calendar. Switch HQ on in System Settings, Privacy & Security, Calendars." ;;
    *) bad "calendar.json cannot be read. Quit HQ and open it again." ;;
  esac

  FEED="$("$NODE" -e '
    const fs = require("fs");
    try {
      const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      if (d.version !== 1 || !Array.isArray(d.needs) || !Array.isArray(d.updates)) throw new Error("shape");
      const when = typeof d.updated === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}$/.test(d.updated) ? d.updated.replace(" ", "_") : "unknown";
      console.log(["ok", Math.min(d.needs.length, 9999), Math.min(d.updates.length, 9999), when].join(" "));
    } catch (e) { console.log(e.code === "ENOENT" ? "missing" : "broken"); }
  ' "$STAGE02/dashboard-feed.json" 2> /dev/null)"
  read -r FEED_STATE FEED_NEEDS FEED_UPDATES FEED_WHEN <<< "$FEED"
  case "$FEED_STATE" in
    missing) note "No dashboard-feed.json yet. The autopilot writes it at its next run with something new." ;;
    ok)
      if [ "$FEED_WHEN" = "unknown" ]; then ok "The autopilot's feed is readable ($FEED_NEEDS needs, $FEED_UPDATES updates; it does not say when it was written)"
      else ok "The autopilot's feed is readable ($FEED_NEEDS needs, $FEED_UPDATES updates, written ${FEED_WHEN/_/ })"; fi ;;
    *) bad "dashboard-feed.json cannot be read. HQ shows the autopilot's notes instead. The autopilot rewrites the file at its next run." ;;
  esac
fi

if [ ! -f "$REPO/scripts/autopilot-step0.md" ]; then
  note "HQ's step for the autopilot is not written yet. This happens when setup is finished."
elif [ -f "$TASK_SKILL" ] && LC_ALL=C grep -q '<!-- hq-controls:start' "$TASK_SKILL"; then
  # The lines from HQ's start marker to its end marker, compared with the step this folder would install.
  if LC_ALL=C awk '/<!-- hq-controls:start/ { on = 1 } on { print } /<!-- hq-controls:end -->/ { on = 0 }' "$TASK_SKILL" | cmp -s - "$REPO/scripts/autopilot-step0.md"; then
    ok "The autopilot's instructions have HQ's current step (controls, portal check, calendar check, feed)"
  else bad "The autopilot's instructions have an older HQ step. Run: bash setup.sh"; fi
else note "The autopilot's instructions have no HQ step: pause, notes and the feed do not work without it."; fi

if [ -f "$HOME/Library/LaunchAgents/com.founderskit.hq.plist" ]; then ok "HQ opens when you log in"
else note "HQ does not open at login yet. It sets that up the first time it opens (the switch is in HQ, Health, Settings)."; fi

echo
if [ "$PROBLEMS" = 0 ]; then echo "No problems found."; else echo "$PROBLEMS to fix (the FIX lines above)."; fi
exit "$PROBLEMS"
