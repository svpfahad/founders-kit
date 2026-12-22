#!/bin/bash
# Removes HQ from this Mac. The autopilot's instructions are not changed: the autopilot has to be
# stopped in the Claude app first, and this asks you to say that it is.
#   scripts/uninstall.sh          keeps your HQ preferences and its log of actions
#   scripts/uninstall.sh --all    also deletes HQ's own data folder
# Your project files are never deleted. The kit folder stays too.
# Run as a program it removes HQ. Sourced (the kit's tests) it only defines its functions.

DATA="$HOME/Library/Application Support/HQ"
APP_ROOT="$DATA/app"
OURS="$DATA/.founders-kit-hq"
PLIST="$HOME/Library/LaunchAgents/com.founderskit.hq.plist"
TASK_DIR="$HOME/.claude/scheduled-tasks/stage02-autopilot"
APPS="${KIT_APPS_DIR:-/Applications}"
INSTALLED_APP="$APPS/HQ.app"
APP_ID="com.founderskit.hq"

say() { printf '%s\n' "$*"; }
fail() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }

# The id of an app, empty when it has none that can be read.
id_of() {
  [ -f "$1/Contents/Info.plist" ] || return 0
  /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist" 2> /dev/null || true
}

# HQ.app of someone else is never touched, nor the data folder that goes with it.
check_installed_app() {
  local found
  [ -e "$INSTALLED_APP" ] || return 0
  found="$(id_of "$INSTALLED_APP")"
  [ "$found" = "$APP_ID" ] || fail "There is another app at $INSTALLED_APP (its id is '${found:-unknown}'). Nothing was changed. If this is a broken HQ, move it to the Trash and run setup again."
}

# A folder called HQ may belong to another program: it is used only when it is new, empty or HQ's.
data_is_ours() {
  [ -e "$DATA" ] || return 0
  [ -d "$DATA" ] || return 1
  [ -e "$OURS" ] && return 0
  [ -z "$(ls -A "$DATA" 2> /dev/null | grep -v '^\.DS_Store$')" ] && return 0
  grep -q '"appRoot"' "$DATA/config.json" 2> /dev/null
}

# A path as it stands in a search pattern.
literal() { printf '%s' "$1" | sed 's/[][(){}.*+?^$|\\]/\\&/g'; }
# HQ by the full path of its program, and only this user's: another program that is called HQ, and the
# HQ of another account of this Mac, are left alone.
hq_pattern() { printf '^%s( |$)' "$(literal "$INSTALLED_APP/Contents/MacOS/HQ")"; }
# The outreach folder, from the kit's settings file. Empty when there is none.
outreach_folder() {
  local config="${KIT_CONFIG:-$HOME/.founders-kit/config.json}"
  command -v node > /dev/null || return 0
  node -e '
    const fs = require("fs"), os = require("os");
    try {
      let folder = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).outreachFolder;
      if (folder === "~" || folder.startsWith("~/")) folder = os.homedir() + folder.slice(1);
      if (folder.startsWith("/")) process.stdout.write(folder);
    } catch {}
  ' "$config" 2> /dev/null || true
}

main() {
  local mine=1 answer="" folder left="" f
  set -uo pipefail
  [ "$(id -u)" -ne 0 ] || fail "run this as yourself, not as the system administrator (without sudo)."

  # Another app called HQ shares the app's place and data folder: nothing of it is quit or removed.
  check_installed_app
  data_is_ours || mine=0

  # HQ's step in the autopilot's instructions is what lets the autopilot be paused. So the task has to
  # be stopped before HQ goes, and only the person at this Mac can do that, in the Claude app.
  if [ -e "$TASK_DIR/SKILL.md" ] || [ -L "$TASK_DIR/SKILL.md" ]; then
    say "HQ can only be removed once the autopilot is stopped: in the Claude app, open the Code tab, go to its"
    say "scheduled tasks, and delete the task stage02-autopilot or switch it off. (This script cannot see whether you have.)"
    printf 'If you have done that already, type yes and press Return: '
    read -r answer || true
    if [ "$answer" != "yes" ]; then
      say ""
      say "Stopped. Nothing was changed. Run this again once the autopilot is stopped."
      exit 1
    fi
  fi

  say "1  Quitting HQ"
  osascript -e "tell application id \"$APP_ID\" to quit" > /dev/null 2>&1 || true
  sleep 2
  pkill -U "$(id -u)" -f "$(hq_pattern)" > /dev/null 2>&1 || true
  pkill -U "$(id -u)" -f "$(literal "$APP_ROOT/server/src/index.ts")" > /dev/null 2>&1 || true

  say "2  Removing the open-at-login entry"
  launchctl bootout "gui/$(id -u)" "$PLIST" > /dev/null 2>&1 || true
  rm -f "$PLIST"

  say "3  Removing HQ.app"
  # Only where this account may remove it whole: a half-removed app could not be removed later.
  if [ -w "$APPS" ]; then
    rm -rf "$INSTALLED_APP" "$APPS"/.HQ.app.new* "$APPS"/.HQ.app.old*
  fi

  # The autopilot's instructions are left as they are, HQ's step included. Without HQ's control file
  # that step counts as paused, so a task that is still there does nothing.
  say "4  Removing the files HQ and the autopilot share"
  folder="$(outreach_folder)"
  if [ -n "$folder" ]; then
    for f in dashboard-control.md dashboard-ack.md dashboard-feed.json; do
      if [ -f "$folder/$f" ]; then rm -f "$folder/$f"; say "   Removed $f"; fi
    done
  else
    say "   The kit's settings file could not be read, so dashboard-control.md, dashboard-ack.md and dashboard-feed.json stay in the outreach folder."
    say "   Delete dashboard-control.md there yourself: without it, the autopilot counts as paused."
  fi

  say "5  Removing the installed server and screens"
  if [ "$mine" = 0 ]; then
    say "   Left $DATA alone: it belongs to another program."
  else
    # calendar.json is a copy of your Mac calendar that HQ made for itself: it goes too.
    rm -rf "$APP_ROOT" "$APP_ROOT.new" "$APP_ROOT.old" "$DATA/config.json" "$DATA/previous" "$DATA/previous.new" "$DATA/calendar.json" "$DATA/.installing"
    if [ "${1:-}" = "--all" ]; then
      rm -rf "$DATA" "$HOME/Library/Logs/HQ"
      say "   Also deleted HQ's data folder and logs."
    elif [ -d "$DATA" ]; then
      touch "$OURS"
      say "   Kept your HQ preferences in: $DATA"
    fi
  fi

  if [ -e "$INSTALLED_APP" ]; then left="$INSTALLED_APP"; fi
  if [ "$mine" = 1 ] && [ -e "$APP_ROOT" ]; then left="${left:+$left and }$APP_ROOT"; fi
  say ""
  if [ -n "$left" ]; then
    say "HQ is not fully removed: this account could not delete $left."
    say "Delete it with an administrator account of this Mac (move it to the Trash), then run this again."
    exit 1
  fi
  say "HQ is removed. The Claude app and your project files are as they were."
  if [ -e "$TASK_DIR/SKILL.md" ]; then
    say "The autopilot's instructions still have HQ's step, so the autopilot does nothing until HQ is installed again,"
    say "or until setup writes its instructions again without HQ."
  fi
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
