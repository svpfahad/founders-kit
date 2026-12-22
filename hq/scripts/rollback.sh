#!/bin/bash
# Puts back the HQ version that the last scripts/install.sh replaced.
# Your data, your preferences and the autopilot's instructions are not touched.
# Run as a program it rolls back. Sourced (the kit's tests) it only defines its functions.

DATA="$HOME/Library/Application Support/HQ"
APP_ROOT="$DATA/app"
PREVIOUS="$DATA/previous"
HALF="$DATA/.installing"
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

# A path as it stands in a search pattern.
literal() { printf '%s' "$1" | sed 's/[][(){}.*+?^$|\\]/\\&/g'; }
# HQ by the full path of its program, and only this user's: another program that is called HQ, and the
# HQ of another account of this Mac, are left alone.
hq_pattern() { printf '^%s( |$)' "$(literal "$INSTALLED_APP/Contents/MacOS/HQ")"; }
hq_running() { pgrep -U "$(id -u)" -f "$(hq_pattern)" > /dev/null; }
server_running() { pgrep -U "$(id -u)" -f "$(literal "$APP_ROOT/server/src/index.ts")" > /dev/null; }
stop_server() { pkill -U "$(id -u)" -f "$(literal "$APP_ROOT/server/src/index.ts")" > /dev/null 2>&1 || true; }

# Quits HQ and waits until it is gone. Replacing the app under a running copy would leave the old
# program running with the new files. False when HQ is still running at the end.
quit_hq() {
  local tries
  osascript -e 'with timeout of 5 seconds' -e "tell application id \"$APP_ID\" to quit" -e 'end timeout' > /dev/null 2>&1 || true
  for tries in 1 2 3 4 5 6 7 8 9 10; do hq_running || return 0; sleep 0.5; done
  pkill -U "$(id -u)" -f "$(hq_pattern)" > /dev/null 2>&1 || true
  for tries in 1 2 3 4 5 6 7 8 9 10; do hq_running || return 0; sleep 0.5; done
  return 1
}

# HQ's server stops with HQ. This waits for that, and stops one that stayed behind, so the new HQ
# finds its port free.
server_gone() {
  local tries
  for tries in 1 2 3 4 5 6; do server_running || return 0; sleep 0.5; done
  stop_server
  sleep 1
}

# A name beside HQ.app that nothing has yet. What another administrator of this Mac left behind cannot be
# deleted, and a fixed name would then stop every later run.
beside() { local name; name="$(mktemp -d "$APPS/.HQ.app.$1.XXXXXX")" && rmdir "$name" && printf '%s' "$name"; }
clean_beside() { rm -rf "$APPS"/.HQ.app.new* "$APPS"/.HQ.app.old* 2> /dev/null || true; }

# True when the program and the description of two apps are the same.
same_app() { cmp -s "$1/Contents/MacOS/HQ" "$2/Contents/MacOS/HQ" && cmp -s "$1/Contents/Info.plist" "$2/Contents/Info.plist"; }

main() {
  local kept app_changes=0 was_running=0 new old
  set -euo pipefail
  [ "$(id -u)" -ne 0 ] || fail "run this as yourself, not as the system administrator (without sudo)."

  # ---- Every check comes first, then HQ quits, and only then is anything replaced. ----
  check_installed_app
  [ -f "$PREVIOUS/app/server/src/index.ts" ] || fail "There is no earlier version to put back ($PREVIOUS is empty)."
  [ -w "$APPS" ] || fail "This account may not change the apps of this Mac. Use an account that is an administrator of it."
  if [ -d "$PREVIOUS/HQ.app" ]; then
    kept="$(id_of "$PREVIOUS/HQ.app")"
    [ "$kept" = "$APP_ID" ] || fail "The kept copy is not HQ (its id is '${kept:-unknown}'). Nothing was changed."
    [ -d "$INSTALLED_APP" ] && same_app "$PREVIOUS/HQ.app" "$INSTALLED_APP" || app_changes=1
  fi

  clean_beside
  rm -rf "$APP_ROOT.new"
  rsync -a "$PREVIOUS/app/" "$APP_ROOT.new/"
  if [ "$app_changes" = 1 ]; then
    new="$(beside new)"
    if ! ditto --noextattr --norsrc "$PREVIOUS/HQ.app" "$new"; then
      rm -rf "$new" "$APP_ROOT.new"
      fail "HQ.app could not be copied into $APPS (the reason is above). Nothing was replaced."
    fi
  fi
  if hq_running; then was_running=1; fi
  if [ "$app_changes" = 1 ] && [ "$was_running" = 1 ]; then
    if ! quit_hq; then
      rm -rf "$new" "$APP_ROOT.new"
      fail "HQ did not quit, so nothing was replaced. Quit it from its menu (HQ, Quit HQ), then run this again."
    fi
    server_gone
  fi

  # Until this is through, the version that was kept stays the one to go back to (see install.sh).
  touch "$HALF"
  say "1 of 2  Putting back the earlier server and screens"
  rm -rf "$APP_ROOT.old"
  if [ -e "$APP_ROOT" ]; then mv "$APP_ROOT" "$APP_ROOT.old"; fi
  mv "$APP_ROOT.new" "$APP_ROOT"
  rm -rf "$APP_ROOT.old"

  say "2 of 2  Putting back the earlier HQ.app"
  if [ "$app_changes" = 1 ]; then
    if [ -e "$INSTALLED_APP" ]; then old="$(beside old)"; mv "$INSTALLED_APP" "$old"; fi
    mv "$new" "$INSTALLED_APP"
    clean_beside
    say "        macOS may ask again about your calendar or a folder: choose Allow."
    if [ "$was_running" = 1 ]; then open -a "$INSTALLED_APP" || true; fi
  else
    say "        HQ.app did not change in the last install, so it stays."
    # The app restarts its server by itself when the server stops: this loads the earlier code.
    if [ "$was_running" = 1 ]; then stop_server; fi
  fi
  rm -f "$HALF"

  say ""
  say "Done. HQ is back on the earlier version."
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
