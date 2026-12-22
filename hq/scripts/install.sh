#!/bin/bash
# Installs HQ on this Mac:
#   - the server and the screens into ~/Library/Application Support/HQ/app
#   - HQ.app into /Applications
#   - HQ's step in the autopilot's instructions (only when that step is already there)
# Run it again after any change. HQ.app is replaced only when its program
# changed, so macOS keeps the permissions you already gave it.
# The version it replaces is kept in ~/Library/Application Support/HQ/previous:
# scripts/rollback.sh puts it back.
# Run as a program it installs. Sourced (the kit's tests) it only defines its functions.

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$HOME/Library/Application Support/HQ"
APP_ROOT="$DATA/app"
PREVIOUS="$DATA/previous"
STAGE="$DATA/app.new"
# Says that the data folder is HQ's, also after HQ was removed and its preferences were kept.
OURS="$DATA/.founders-kit-hq"
# There while installed files are being replaced: a run that finds it keeps the version kept before.
HALF="$DATA/.installing"
TASK_SKILL="$HOME/.claude/scheduled-tasks/stage02-autopilot/SKILL.md"
BUILT_APP="$REPO/mac/build/HQ.app"
APPS="${KIT_APPS_DIR:-/Applications}"
INSTALLED_APP="$APPS/HQ.app"
APP_ID="com.founderskit.hq"
PORT=47821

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

# ---- Preflight: nothing is written or built until every check here has passed. ----
# HQ goes in before setup has run on a new Mac: the settings file and HQ's step for the autopilot
# may be missing, and neither stops the install.
preflight() {
  local macos minor major swift_help swift
  check_installed_app
  [ -w "$APPS" ] || fail "This account may not install apps. Use an account that is an administrator of this Mac, or use the kit without HQ: bash setup.sh --without-hq"
  data_is_ours || fail "The folder $DATA belongs to another program. Nothing was changed. Rename or move that folder, then run this again."
  KIT="$(cd "$REPO/.." && pwd)"

  macos="$(sw_vers -productVersion 2> /dev/null || true)"
  [ "${macos%%.*}" -ge 15 ] 2> /dev/null || fail "HQ needs macOS 15 or newer. This Mac has ${macos:-an unknown version}."

  NODE="$(command -v node || true)"
  [ -n "$NODE" ] || fail "Node was not found. Get it from nodejs.org, or with: brew install node"
  [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -ge 24 ] || fail "HQ needs Node 24 or newer. This Mac has $("$NODE" -v)."
  # HQ keeps the path of Node. A version manager's short path can vanish with its session, so the real
  # one is kept. The paths of Homebrew and of the nodejs.org installer are the lasting ones: the real
  # place of a Homebrew Node names its version and goes away with the next one.
  case "$NODE" in
    /opt/homebrew/bin/node | /usr/local/bin/node | /opt/homebrew/opt/*/bin/node | /usr/local/opt/*/bin/node) ;;
    *) NODE="$("$NODE" -p 'process.execPath')" ;;
  esac

  # Without the Command Line Tools, running "swift" only opens an installer window: look for them first.
  swift_help="install the Xcode Command Line Tools: xcode-select --install"
  # Apple's tools with Swift 6.2 need macOS 15.6: an older macOS 15 has to be updated first.
  minor="$(printf '%s' "$macos" | cut -s -d. -f2)"
  if [ "${macos%%.*}" -eq 15 ] && [ "${minor:-0}" -lt 6 ]; then
    swift_help="first update macOS to 15.6 or newer (System Settings, General, Software Update), because Apple's Swift 6.2 tools need it. Then run: xcode-select --install"
  fi
  xcode-select -p > /dev/null 2>&1 && command -v swift > /dev/null || fail "Swift is missing, $swift_help"
  # When Xcode is the selected tool, installing the Command Line Tools changes nothing.
  case "$(xcode-select -p)" in *Xcode*) swift_help="update Xcode in the App Store and open it once." ;; esac
  swift="$(swift --version 2> /dev/null | sed -n 's/.*Swift version \([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1 \2/p' | head -1)"
  read -r major minor <<< "${swift:-0 0}"
  [ "$major" -gt 6 ] || { [ "$major" -eq 6 ] && [ "$minor" -ge 2 ]; } || fail "HQ needs Swift 6.2 or newer, $swift_help"
}

# "npm ci" installs exactly the versions in the lock file. --ignore-scripts: no package may run code of
# its own while it is installed. --loglevel=error: quiet, and the reason of a failure stays on screen.
packages() {
  (cd "$1" && if [ -f package-lock.json ]; then npm ci --ignore-scripts --no-audit --no-fund --loglevel=error; else npm install --ignore-scripts --no-audit --no-fund --loglevel=error; fi) \
    || fail "the packages could not be downloaded. Check the internet connection, or try another network. npm's own reason is above."
}

# What this run would install, put together beside what is installed.
stage_new() {
  mkdir -p "$DATA"
  chmod 700 "$DATA"
  touch "$OURS"
  rm -rf "$STAGE"
  mkdir -p "$STAGE/web"
  cp "$REPO/package.json" "$STAGE/package.json"
  rsync -a "$REPO/shared/" "$STAGE/shared/"
  rsync -a --exclude 'test/' "$REPO/server/" "$STAGE/server/"
  rsync -a "$REPO/web/dist/" "$STAGE/web/dist/"
  # The check that the autopilot's end-of-run command runs (point 7 of HQ's step).
  rsync -a "$REPO/tools/" "$STAGE/tools/"
}

# A name beside HQ.app that nothing has yet. What another administrator of this Mac left behind cannot be
# deleted, and a fixed name would then stop every later run.
beside() { local name; name="$(mktemp -d "$APPS/.HQ.app.$1.XXXXXX")" && rmdir "$name" && printf '%s' "$name"; }
clean_beside() { rm -rf "$APPS"/.HQ.app.new* "$APPS"/.HQ.app.old* 2> /dev/null || true; }

# True when the program and the description of two apps are the same.
same_app() { cmp -s "$1/Contents/MacOS/HQ" "$2/Contents/MacOS/HQ" && cmp -s "$1/Contents/Info.plist" "$2/Contents/Info.plist"; }

# The pair that is installed now, kept for scripts/rollback.sh. Not after a run that stopped half way:
# what is kept then is still the last whole version.
keep_previous() {
  [ -f "$HALF" ] && return 0
  [ -f "$APP_ROOT/server/src/index.ts" ] && [ -d "$INSTALLED_APP" ] || return 0
  rm -rf "$PREVIOUS.new"
  mkdir -p "$PREVIOUS.new"
  rsync -a "$APP_ROOT/" "$PREVIOUS.new/app/"
  ditto "$INSTALLED_APP" "$PREVIOUS.new/HQ.app"
  rm -rf "$PREVIOUS"
  mv "$PREVIOUS.new" "$PREVIOUS"
}

# Copies the server and the screens into place, and HQ.app when it changed. Everything that can fail
# for lack of room, and quitting HQ, comes before the first thing is replaced.
install_files() {
  local app_changes=0 files_change=0 was_running=0 new old
  say "4 of 6  Copying the server and the screens"
  stage_new
  [ -d "$INSTALLED_APP" ] && same_app "$BUILT_APP" "$INSTALLED_APP" || app_changes=1
  diff -rq -x .DS_Store -x __pycache__ "$STAGE" "$APP_ROOT" > /dev/null 2>&1 || files_change=1
  if [ "$app_changes" = 0 ] && [ "$files_change" = 0 ]; then
    rm -rf "$STAGE" "$HALF"
    say "5 of 6  Installing HQ.app"
    say "        Nothing has changed since the last time."
    return 0
  fi

  if hq_running; then was_running=1; fi
  # The new app is copied beside its place and later moved in whole: a copy that stops half way (disk
  # full, Mac switched off) never leaves a damaged HQ.app.
  clean_beside
  if [ "$app_changes" = 1 ]; then
    new="$(beside new)"
    if ! ditto --noextattr --norsrc "$BUILT_APP" "$new"; then
      rm -rf "$new" "$STAGE"
      fail "HQ.app could not be copied into $APPS (the reason is above). Nothing was replaced."
    fi
    if [ "$was_running" = 1 ] && ! quit_hq; then
      rm -rf "$new" "$STAGE"
      fail "HQ did not quit, so nothing was replaced. Quit it from its menu (HQ, Quit HQ), then run this again."
    fi
  fi

  keep_previous
  touch "$HALF"
  if [ "$app_changes" = 1 ] && [ "$was_running" = 1 ]; then server_gone; fi
  rm -rf "$APP_ROOT.old"
  if [ -e "$APP_ROOT" ]; then mv "$APP_ROOT" "$APP_ROOT.old"; fi
  mv "$STAGE" "$APP_ROOT"
  rm -rf "$APP_ROOT.old"

  say "5 of 6  Installing HQ.app"
  if [ "$app_changes" = 1 ]; then
    if [ -e "$INSTALLED_APP" ]; then old="$(beside old)"; mv "$INSTALLED_APP" "$old"; fi
    mv "$new" "$INSTALLED_APP"
    clean_beside
    say "        HQ.app is new. macOS will ask if it may read your calendar, and your project folder if that is on the Desktop or in Documents. Choose Allow each time."
    if [ "$was_running" = 1 ]; then open -a "$INSTALLED_APP" || true; fi
  else
    say "        HQ.app is unchanged, so your permissions stay as they are."
    # The app restarts its server by itself when the server stops: this loads the new code.
    if [ "$was_running" = 1 ]; then stop_server; fi
  fi
  rm -f "$HALF"
}

# A port that was changed in config.json, because another program uses the usual one, stays.
kept_port() {
  "$NODE" -e 'try { const { port } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); if (Number.isInteger(port) && port >= 1024 && port <= 65535) process.stdout.write(String(port)); } catch {}' "$DATA/config.json" 2> /dev/null || true
}

# Written by Node, so that any character in a path stays valid JSON.
write_app_config() {
  local kept
  kept="$(kept_port)"
  PORT="${kept:-$PORT}"
  "$NODE" -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ node: process.argv[2], appRoot: process.argv[3], port: Number(process.argv[4]), kitRoot: process.argv[5] }, null, 2) + "\n")' "$DATA/config.json" "$NODE" "$APP_ROOT" "$PORT" "$KIT"
}

update_step() {
  STEP="$REPO/scripts/autopilot-step0.md"
  TMP="$TASK_SKILL.hq-tmp"

  # HQ's step as it goes in: a plain file with the start marker on its first line and the end marker
  # on its last, each once and each alone on its line. Anything else would cut the autopilot's
  # instructions short.
  step_ok() {
    [ -f "$STEP" ] && [ ! -L "$STEP" ] && [ -s "$STEP" ] || return 1
    LC_ALL=C awk '
      /<!-- hq-controls:start/ { starts++; if (NR != 1 || $0 !~ /^<!-- hq-controls:start[^<>]*-->$/) odd = 1 }
      /<!-- hq-controls:end -->/ { ends++; last = NR; if ($0 != "<!-- hq-controls:end -->") odd = 1 }
      END { exit !(starts == 1 && ends == 1 && !odd && last == NR) }
    ' "$STEP"
  }
  # A file's lines that are not between HQ's two markers.
  outside() { LC_ALL=C awk '/<!-- hq-controls:start/ { skip = 1 } !skip { print } /<!-- hq-controls:end -->/ { skip = 0 }' "$1"; }
  # The file with the lines between HQ's two markers replaced by HQ's step.
  with_step() {
    LC_ALL=C awk -v step="$STEP" '
      /<!-- hq-controls:start/ { while ((getline line < step) > 0) print line; close(step); skip = 1 }
      skip { if ($0 ~ /<!-- hq-controls:end -->/) skip = 0; next }
      { print }
    ' "$1"
  }

  if [ ! -e "$STEP" ] && [ ! -L "$STEP" ]; then
    say "        Nothing to do yet: this happens when setup is finished."
  elif [ ! -e "$TASK_SKILL" ] && [ ! -L "$TASK_SKILL" ]; then
    say "        The autopilot's instructions were not found, so nothing was changed."
  elif [ -L "$TASK_SKILL" ] || [ ! -f "$TASK_SKILL" ]; then
    say "        The autopilot's instructions are a link, not a plain file, so nothing was changed. Ask Claude to look."
  elif ! step_ok; then
    say "        HQ's own step (scripts/autopilot-step0.md) is missing or damaged, so nothing was changed. Ask Claude to look."
  else
    # A marker line is replaced whole, so it must hold the marker and nothing else: text that shares
    # its line would be lost without a word.
    MARKS="$(LC_ALL=C awk '
      /<!-- hq-controls:start/ { starts++; if (!first) first = NR; if ($0 !~ /^<!-- hq-controls:start[^<>]*-->$/) shared = 1 }
      /<!-- hq-controls:end -->/ { ends++; last = NR; if ($0 != "<!-- hq-controls:end -->") shared = 1 }
      END {
        if (starts == 1 && ends == 1 && first < last) print (shared ? "shared" : "ok")
        else if (starts + ends > 0) print "odd"
        else print "none"
      }
    ' "$TASK_SKILL")"
    if [ "$MARKS" = "ok" ]; then
      # Only the lines between HQ's two markers are replaced. Everything else in the file stays.
      # The new file starts as a copy, so it keeps the owner and the permissions of the one it replaces.
      rm -f "$TMP"
      cp -p "$TASK_SKILL" "$TMP"
      # awk ends the file with a line break. If the file had none, take it off again, so an unchanged file stays unchanged.
      if [ -n "$(tail -c 1 "$TASK_SKILL")" ]; then with_step "$TASK_SKILL" | perl -0pe 's/\n\z//' > "$TMP"
      else with_step "$TASK_SKILL" > "$TMP"; fi
      if ! cmp -s <(outside "$TASK_SKILL") <(outside "$TMP") \
        || [ "$(LC_ALL=C grep -c '<!-- hq-controls:start' "$TMP")" != 1 ] || [ "$(LC_ALL=C grep -c '<!-- hq-controls:end -->' "$TMP")" != 1 ]; then
        rm -f "$TMP"
        say "        The new instructions did not pass their check, so nothing was changed. Ask Claude to look."
      elif cmp -s "$TASK_SKILL" "$TMP"; then
        rm -f "$TMP"
        say "        Already up to date."
      else
        KEPT="$TASK_SKILL.hq-backup-$(date +%Y%m%d-%H%M%S)"
        cp -p "$TASK_SKILL" "$KEPT"
        mv "$TMP" "$TASK_SKILL"
        say "        Updated. The version before is kept beside it as $(basename "$KEPT")."
      fi
    elif [ "$MARKS" = "none" ]; then
      say "        The instructions have no HQ step yet. Ask Claude to add it: pause, notes and the feed need it."
    elif [ "$MARKS" = "shared" ]; then
      say "        A line with one of HQ's markers in the instructions holds other text too, which replacing it would lose, so nothing was changed. Ask Claude to look."
    else
      say "        HQ's markers in the instructions are out of order, so nothing was changed. Ask Claude to look."
    fi
  fi
}

main() {
  set -euo pipefail
  [ "$(id -u)" -ne 0 ] || fail "run this as yourself, not as the system administrator (without sudo)."
  preflight

  say "1 of 6  Installing the server's packages"
  packages "$REPO/server"

  say "2 of 6  Building the screens"
  packages "$REPO/web"
  (cd "$REPO/web" && npm run build --loglevel=error > /dev/null) || fail "the screens did not build. The reason is above."
  [ -f "$REPO/web/dist/index.html" ] || fail "The screens did not build (web/dist/index.html is missing)."

  say "3 of 6  Building HQ.app"
  bash "$REPO/mac/build.sh" > /dev/null
  [ -x "$BUILT_APP/Contents/MacOS/HQ" ] || fail "HQ.app did not build."

  install_files
  write_app_config

  say "6 of 6  Updating HQ's step in the autopilot's instructions"
  update_step

  # setup.sh says its own last line.
  if [ -z "${KIT_FROM_SETUP:-}" ]; then
    say ""
    say "Done. Open HQ from your Applications folder."
  fi
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
