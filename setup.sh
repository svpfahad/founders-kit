#!/bin/bash
# Founders Kit setup. In Terminal, in this folder:
#
#   bash setup.sh                 check this Mac, then build and open HQ (also how you update)
#   bash setup.sh --check         only check, change nothing
#   bash setup.sh --without-hq    for using the kit without HQ, through the Claude app's Code tab
#   bash setup.sh --here          use the kit from the Downloads folder anyway
#
# It never asks for a password or a token, never uses sudo, and downloads nothing except what
# HQ's installer fetches to build HQ. It is safe to run again at any time.
# Written for the bash that comes with macOS (3.2).

KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROBLEMS=0
INSTRUCTIONS_CHANGED=0

say() { printf '%s\n' "$*"; }
ok() { say "  ok   $1"; }
note() { say "  note $1"; }
# A thing that stops the setup, and how to fix it.
problem() {
  PROBLEMS=$((PROBLEMS + 1))
  say "  FIX  $1"
  say "       How: $2"
}

usage() {
  say "Use: bash setup.sh [--check] [--without-hq] [--here]"
  say "  --check       only check this Mac and your settings, change nothing"
  say "  --without-hq  set up without the HQ app, for use in the Code tab of the Claude app"
  say "  --here        use the kit from the Downloads folder anyway"
}

settings_file() { printf '%s\n' "${KIT_CONFIG:-$HOME/.founders-kit/config.json}"; }

# True when this Mac has macOS $1.$2 or newer. A version that cannot be read is not.
macos_at_least() {
  local version major minor=0
  version="$(sw_vers -productVersion 2> /dev/null)"
  major="${version%%.*}"
  case "$version" in
    *.*)
      minor="${version#*.}"
      minor="${minor%%.*}"
      ;;
  esac
  [ "$major" -gt "$1" ] 2> /dev/null || { [ "$major" -eq "$1" ] 2> /dev/null && [ "$minor" -ge "$2" ] 2> /dev/null; }
}

# Only HQ needs macOS 15. Without it the oldest is 13.5: Node 24 needs that, the Claude app and Chrome 13.0.
OTHER_WAY="Or use the kit without HQ, which this Mac can run: bash setup.sh --without-hq"

# $1: yes when HQ is wanted.
check_macos() {
  local version needed=13.5 major=13 minor=5 how="open System Settings, General, Software Update."
  version="$(sw_vers -productVersion 2> /dev/null)"
  if [ "$1" = yes ]; then needed=15 major=15 minor=0; fi
  if macos_at_least "$major" "$minor"; then
    ok "macOS $version"
    return
  fi
  if [ "$1" = yes ] && macos_at_least 13 5; then how="$how $OTHER_WAY"; fi
  problem "macOS $needed or newer is needed. This Mac has ${version:-an unknown version}." "$how"
}

NODE_HOW="download the macOS installer (LTS) from nodejs.org and open it (it asks for your Mac's password: that is normal). With Homebrew instead: brew install node. Then close Terminal, open it again, and run bash setup.sh again."

check_node() {
  local version major
  if ! command -v node > /dev/null 2>&1; then
    problem "Node 24 or newer is needed, and Node was not found." "$NODE_HOW"
    return
  fi
  version="$(node -p 'process.versions.node' 2> /dev/null)"
  major="${version%%.*}"
  if [ "$major" -ge 24 ] 2> /dev/null; then
    ok "Node $version"
  else
    problem "Node 24 or newer is needed. This Mac has ${version:-a Node that does not run}." "$NODE_HOW"
  fi
}

check_npm() {
  if command -v npm > /dev/null 2>&1; then
    ok "npm"
  else
    problem "npm was not found. It comes with Node." "install Node again from nodejs.org, then open a new Terminal window."
  fi
}

# Swift 6.2 comes with Command Line Tools that need macOS 15.6 or newer.
UPDATE_MACOS_FIRST="Update macOS first (System Settings, General, Software Update), then install the tools"

# What to do about Swift, $1, as it goes under "How:": on an older macOS the update comes first.
swift_how() {
  if macos_at_least 15 6; then
    printf '%s' "$1"
  elif macos_at_least 13 5; then
    printf '%s' "$UPDATE_MACOS_FIRST: $1 $OTHER_WAY"
  else
    printf '%s' "$UPDATE_MACOS_FIRST: $1"
  fi
}

check_swift() {
  local tool out found major minor how
  # Without the Command Line Tools, running "swift" only opens an installer window: look for them first.
  if ! tool="$(xcode-select -p 2> /dev/null)" || ! command -v swift > /dev/null 2>&1; then
    problem "Apple's Command Line Tools are needed to build HQ, and were not found." \
      "$(swift_how "run: xcode-select --install, press Install in the window that opens, and wait until it finishes.")"
    return
  fi
  if ! out="$(swift --version 2>&1)"; then
    case "$out" in
      *[Ll]icense*)
        problem "Xcode's licence has not been accepted, so Swift does not run." \
          "open Xcode once from your Applications folder, press Agree, then run bash setup.sh again."
        return
        ;;
    esac
  fi
  found="$(printf '%s\n' "$out" | sed -n 's/.*Swift version \([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1 \2/p' | head -n 1)"
  major="${found%% *}"
  minor="${found##* }"
  if [ "${major:-0}" -gt 6 ] 2> /dev/null || { [ "${major:-0}" -eq 6 ] && [ "${minor:-0}" -ge 2 ]; } 2> /dev/null; then
    ok "Swift $major.$minor"
    return
  fi
  # When Xcode is the selected tool, updating the Command Line Tools changes nothing.
  case "$tool" in
    *Xcode*) how="update Xcode in the App Store and open it once, then run bash setup.sh again." ;;
    *) how="update the Command Line Tools in System Settings, General, Software Update." ;;
  esac
  problem "HQ needs Swift 6.2 or newer (part of Apple's developer tools)." "$(swift_how "$how")"
}

# The autopilot keeps its lists and makes the call scripts with Python. $1: yes when HQ is wanted: then
# check_swift has already named what is missing.
check_python() {
  local tool out major minor
  tool="$(command -v python3 2> /dev/null)"
  # Without the Command Line Tools, Apple's own python3 only opens an installer window: look for them first.
  if [ -z "$tool" ] || { [ "$tool" = /usr/bin/python3 ] && ! xcode-select -p > /dev/null 2>&1; }; then
    [ "$1" = yes ] || problem "Python 3 is needed, and was not found. It comes with Apple's Command Line Tools." \
      "run: xcode-select --install, press Install in the window that opens, and wait until it finishes."
    return
  fi
  out="$(python3 -I -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>&1)"
  case "$out" in
    *[Ll]icense*)
      [ "$1" = yes ] || problem "Xcode's licence has not been accepted, so Python does not run." \
        "open Xcode once from your Applications folder, press Agree, then run bash setup.sh again."
      return
      ;;
  esac
  major="${out%%.*}"
  minor="${out#*.}"
  if [ "$major" -gt 3 ] 2> /dev/null || { [ "$major" -eq 3 ] 2> /dev/null && [ "$minor" -ge 9 ] 2> /dev/null; }; then
    ok "Python $out"
    return
  fi
  problem "Python 3.9 or newer is needed, and the one at $tool is older or does not run." \
    "get the newest from python.org/downloads/macos and open it, then close Terminal, open it again, and run bash setup.sh again."
}

# HQ.app goes into Applications, which only an administrator's account may write to.
check_apps_folder() {
  if [ ! -w "${KIT_APPS_DIR:-/Applications}" ]; then
    problem "This account may not install apps, so HQ cannot be put into Applications." \
      "use an account that is an administrator of this Mac, or use the kit without HQ: bash setup.sh --without-hq"
  fi
}

check_disk() {
  local free
  free="$(df -Pk "$KIT" 2> /dev/null | awk 'NR == 2 { print $4 }')"
  if [ -z "$free" ]; then
    note "Could not see how much disk space is free. About 3 GB is needed."
  elif [ "$free" -ge 3000000 ] 2> /dev/null; then
    ok "Free disk space"
  else
    problem "About 3 GB of free disk space is needed. There is less." \
      "empty the Trash and remove large files you no longer need."
  fi
}

# The Claude app and Chrome are needed to run the outreach, not to set up: say so and go on.
check_apps() {
  local apps="${KIT_APPS_DIR:-/Applications}"
  if [ -d "$apps/Claude.app" ] || [ -d "$HOME/Applications/Claude.app" ]; then
    ok "Claude app"
  else
    note "The Claude desktop app is not installed yet. Get it from claude.com/download before you start."
  fi
  if [ -d "$apps/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ]; then
    ok "Google Chrome"
  else
    note "Google Chrome is not installed yet. Get it from google.com/chrome before you start."
  fi
}

# Where the kit lies. $1: the kit's folder. $2: 1 when --here was given.
check_place() {
  local place home synced=0 lower
  place="$(cd "$1" 2> /dev/null && pwd -P)"
  home="$(cd "$HOME" 2> /dev/null && pwd -P)"
  lower="$(printf '%s' "$place" | tr '[:upper:]' '[:lower:]')"
  case "$place/" in
    "$home/Downloads/"*)
      if [ "$2" = 1 ]; then
        note "The kit is in Downloads. If you move or delete it later, run bash setup.sh again from its new place."
      else
        problem "The kit is in Downloads, which is not a lasting place, and HQ remembers where the kit is." \
          "move this folder to your home folder, then run bash setup.sh there. To stay here anyway: bash setup.sh --here"
      fi
      return
      ;;
    "$home/Library/Mobile Documents/"* | "$home/Library/CloudStorage/"*) synced=1 ;;
    "$home/Desktop/"* | "$home/Documents/"*)
      # These two folders are here when iCloud keeps Desktop and Documents.
      if [ -e "$home/Library/Mobile Documents/com~apple~CloudDocs/Desktop" ] || [ -e "$home/Library/Mobile Documents/com~apple~CloudDocs/Documents" ]; then
        synced=1
      fi
      ;;
  esac
  case "$lower/" in
    */dropbox/* | */dropbox\ \(*\)/* | */onedrive/* | */onedrive\ -\ */* | */onedrive-*/*) synced=1 ;;
  esac
  if [ "$synced" = 1 ]; then
    note "iCloud, Dropbox or OneDrive syncs this folder. Move the kit to a lasting place first, such as your home folder: HQ remembers where it is."
  fi
}

# Step 1: every problem is listed at once. $1: yes when HQ is wanted. $2: 1 when --here was given.
check_mac() {
  PROBLEMS=0
  check_macos "$1"
  check_node
  if [ "$1" = yes ]; then
    check_npm
    check_swift
    check_apps_folder
  fi
  check_python "$1"
  check_disk
  check_apps
  check_place "$KIT" "$2"
  [ "$PROBLEMS" -eq 0 ]
}

# A copy that came with git could be sent back with "git push", to everyone who shares the kit. Files with
# your own details are made in this folder, so git gets a rule here that stops every upload. A ZIP has no
# .git folder and needs none. A rule that is already there is left alone.
no_uploads() {
  local hook="$KIT/.git/hooks/pre-push"
  [ -d "$KIT/.git" ] && [ ! -e "$hook" ] || return 0
  if mkdir -p "$KIT/.git/hooks" 2> /dev/null \
    && printf '%s\n' '#!/bin/sh' 'echo "Founders Kit: nothing is uploaded from this copy, because files with your own details are made in it." >&2' 'exit 1' 2> /dev/null > "$hook" \
    && chmod 755 "$hook"; then
    ok "Uploads from this folder are switched off, so your details stay on this Mac"
  else
    note "Uploads from this folder could not be switched off. Never use git push here: files with your own details are made in this folder."
  fi
}

# "no" when the settings say the founder runs without HQ, else "yes".
settings_hq() {
  node -e 'let hq = true; try { hq = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).hq !== false; } catch {} process.stdout.write(hq ? "yes" : "no");' "$(settings_file)" 2> /dev/null || printf 'yes'
}

# Runs the renderer on the settings. Returns 0 done, 2 the settings need an answer, 1 anything else.
update_settings() {
  local out code
  out="$(node "$KIT/scripts/render.mjs" --config "$(settings_file)" "$@")"
  code=$?
  printf '%s\n' "$out" | sed 's/^/  /'
  # The same sentence as in scripts/render.mjs (a test keeps them the same).
  case "$out" in
    *"The autopilot's instructions changed."*) INSTRUCTIONS_CHANGED=1 ;;
  esac
  return "$code"
}

# The one line that says what comes next.
# $1: first | installed | updated | refused. $2: yes when HQ is used. $3: 1 when the instructions changed.
closing_line() {
  if [ "$2" = no ]; then
    case "$1" in
      refused) say "Next: open the Claude app, choose the Code tab and this folder, and type /setup-kit. It will ask you for what is listed above." ;;
      updated)
        if [ "$3" = 1 ]; then
          say "Your files are updated. The autopilot's instructions changed: open the Claude app, choose the Code tab and this folder, and type /setup-kit."
        else
          say "Your files are up to date."
        fi
        ;;
      *) say "Next: open the Claude app, choose the Code tab and this folder, and type /setup-kit." ;;
    esac
    return
  fi
  case "$1" in
    first) say 'Done. HQ opens on its setup screens: answer them, then press "Save and set up".' ;;
    refused) say "Done. HQ opens on its setup screens: answer what is listed above." ;;
    installed) say "Done. HQ opens with your settings." ;;
    updated)
      if [ "$3" = 1 ]; then
        say "Done. HQ is updated. The autopilot's instructions changed: open HQ and press Update them on Home."
      else
        say "Done. HQ is updated."
      fi
      ;;
  esac
}

main() {
  set -u
  local check=0 without=0 here=0 hq=yes state=first code file arg had_app=0

  # As the system administrator, folders of the kit and of HQ would end up belonging to it.
  if [ "$(id -u)" -eq 0 ]; then
    say "Stopped: run this as yourself, not as the system administrator. Type only: bash setup.sh"
    return 1
  fi

  for arg in "$@"; do
    case "$arg" in
      --check) check=1 ;;
      --without-hq) without=1 ;;
      --here) here=1 ;;
      -h | --help)
        usage
        return 0
        ;;
      *)
        say "Unknown option: $arg"
        usage
        return 2
        ;;
    esac
  done

  file="$(settings_file)"
  if [ "$without" = 1 ]; then
    hq=no
  elif [ -f "$file" ] && command -v node > /dev/null 2>&1; then
    hq="$(settings_hq)"
  fi

  say "Founders Kit setup"
  say ""
  say "Step 1 of 3: checking this Mac"
  if ! check_mac "$hq" "$here"; then
    say ""
    say "Nothing was changed. Fix what is marked FIX above, then run bash setup.sh again."
    return 1
  fi

  if [ "$check" = 1 ]; then
    code=0
    if [ -f "$file" ]; then
      say ""
      say "Your settings"
      update_settings --check
      code=$?
    fi
    say ""
    if [ "$code" = 0 ]; then
      say "Checked, nothing was changed. This Mac is ready."
    else
      say "Checked, nothing was changed. Your settings need the answers listed above."
    fi
    return "$code"
  fi

  no_uploads

  say ""
  say "Step 2 of 3: your settings"
  # With --without-hq, settings that still say HQ is used are left for /setup-kit to change first.
  if [ -f "$file" ] && { [ "$without" = 0 ] || [ "$(settings_hq)" = no ]; }; then
    # They hold your own details: only you may read them.
    if [ "$file" = "$HOME/.founders-kit/config.json" ] && [ ! -L "$file" ]; then
      chmod 700 "$HOME/.founders-kit" 2> /dev/null
      chmod 600 "$file" 2> /dev/null
    fi
    update_settings
    code=$?
    case "$code" in
      0) state=updated ;;
      2) state=refused ;;
      *)
        say ""
        say "Setup stopped. Get the kit again, or open this folder in the Claude app (Code tab) and ask Claude to look."
        return 1
        ;;
    esac
  elif [ -f "$file" ]; then
    say "  Left as they are: /setup-kit goes through them with you."
  else
    say "  None yet: you will be asked for them."
  fi

  say ""
  if [ "$hq" = no ]; then
    say "Step 3 of 3: without HQ, nothing to build"
    say ""
    closing_line "$state" no "$INSTRUCTIONS_CHANGED"
    return 0
  fi

  say "Step 3 of 3: building HQ (5 to 10 minutes the first time)"
  [ -d "${KIT_APPS_DIR:-/Applications}/HQ.app" ] && had_app=1
  if ! KIT_FROM_SETUP=1 bash "$KIT/hq/scripts/install.sh"; then
    say ""
    say "Setup stopped while building HQ. The line above that starts with Stopped, or the last error, says why. Fix it and run bash setup.sh again."
    return 1
  fi
  open -a "${KIT_APPS_DIR:-/Applications}/HQ.app" || note "Open HQ from your Applications folder."
  if [ "$state" = updated ] && [ "$had_app" = 0 ]; then state=installed; fi
  say ""
  closing_line "$state" yes "$INSTRUCTIONS_CHANGED"
}

# Sourcing this file (the tests do) defines the functions and runs nothing.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
