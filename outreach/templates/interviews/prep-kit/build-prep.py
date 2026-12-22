#!/usr/bin/env python3
"""Turn a call script (scripts/<id>.txt) into the page you read during the call, and its PDF for paper.

    python3 build-prep.py 2027-01-05-example         one prep
    python3 build-prep.py                            every script in scripts/

Writes ../briefs/<id>-brief.html, the page for the screen: one step at a time, a clock,
"Only ★" and a clean question list. Space is next, Shift and space is back. HQ shows that page
in its own window, by its name, so <id> is <YYYY-MM-DD>-<name>, and <name> must be a word of the
person's name in bookings.csv. Printing that same page gives the .pdf next to it (A4), for paper.
Also writes ../briefs/all-calls.html, the list of every call in bookings.csv that has a script.
page.js, next to this file, holds the page's buttons and keys.
Needs Python 3 (from the Xcode Command Line Tools) and Google Chrome, nothing else.

How a script file is written (example-script.txt next to this file is a whole one):

    id: 2027-01-05-example        header lines, "key: value", until the first blank line
    lang: en                      en or ar (ar turns the page right to left)
    name: / who: / when: / where: / link: / want:      when: says "about 20 minutes", the clock reads it
    short: ...                    the name at the foot of each page, if name: is long
    know: ...                     one line per fact, repeat the key (4 at most)
    know_title: Before you go     only for a visit, the default is "Before you join". The box then
                                  says "What to get from this visit"
    share_lang: en                only when the question list is in the other language

    # Hello                       a part of the call, shown in the margin
    ## 1 *                        a question, * marks one to ask even if time is short
    > words to say                black, big
    + a follow-up to ask          black, smaller, after "Then"
    ? If they say no | words      grey condition, then what to say
    ~ a note for you              grey, never read out loud

    === Questions for Huda        the question list to show or hold, the last page on paper
    line under it                 every line until a "1." line is the small intro
    1. question
"""
import base64
import csv
import datetime
import hashlib
import html
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata

KIT = pathlib.Path(__file__).resolve().parent
OUT = KIT.parent / "briefs"
SCRIPTS = KIT / "scripts"
BOOKINGS = KIT.parent.parent / "bookings.csv"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

WORDS = {
    "en": {"know": "Before you join", "want": "What to get from this call",
           "want_visit": "What to get from this visit", "then": "Then:",
           "key": "Black is what you say. Grey is for you.", "star": "Short on time? Ask the ones with a ★.",
           "of": " of ", "key_screen": "Grey is only for you. Everything else you say. Short on time? Press Only ★.",
           "ui": {"start": "Start", "next": "Next", "back": "Back", "over": "Start over", "only": "Only ★", "all": "All questions",
                  "min": "{m} min", "of": "{m} of {p} min", "clock": "Restart the clock"},
           "list": "Question list", "calls": "All calls", "join": "Join {}", "join_other": "Join the call", "print": "Print"},
    "ar": {"know": "قبل المكالمة", "want": "المطلوب من المكالمة",
           "want_visit": "المطلوب من الزيارة", "then": "بعدها:",
           "key": "الأسود للكلام. الرمادي ملاحظات.", "star": "الوقت ضيق؟ الأهم عليه ★.",
           "of": " من ", "key_screen": "الرمادي ملاحظات بس. الباقي كله للكلام. الوقت ضيق؟ زر ★ بس.",
           "ui": {"start": "بدء", "next": "التالي", "back": "رجوع", "over": "من البداية", "only": "★ بس", "all": "كل الأسئلة",
                  "min": "{m} دقيقة", "of": "{m} من {p} دقيقة", "clock": "تصفير الوقت"},
           "list": "قائمة الأسئلة", "calls": "كل المكالمات", "join": "دخول {}", "join_other": "دخول المكالمة", "print": "طباعة"},
}

PRINT = """
@page { size: A4; margin: 12mm 16mm 13mm; }
.s { display: none !important; }
body.list main > :not(.share) { display: none; }
body.list .share { break-before: auto; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: #151515; font: 12.6pt/1.4 -apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif; }
body.ar { font-size: 13.4pt; line-height: 1.55; }
h1 { font-size: 24pt; line-height: 1.12; letter-spacing: -.018em; margin: 0; font-weight: 700; }
.ar h1 { letter-spacing: 0; line-height: 1.35; }
.who { margin: 2pt 0 0; color: #666; font-size: 11.5pt; }
.when { margin: 7pt 0 0; font-size: 12.5pt; font-weight: 600; }
.where { margin: 1pt 0 0; font-size: 12.5pt; }
.where a { color: #0b5d4b; text-decoration: underline; text-underline-offset: 2pt; }
.top { background: #f4f4f0; border-radius: 7pt; padding: 9pt 13pt 10pt; margin: 10pt 0 0; font-size: 10.8pt; line-height: 1.38; }
.ar .top { font-size: 11.6pt; line-height: 1.52; }
.top h2 { font-size: 11pt; margin: 0 0 3pt; font-weight: 700; }
.ar .top h2 { font-size: 12pt; }
.top h2 + ul { margin: 0; }
.top ul + h2 { margin-top: 7pt; }
.top ul { padding: 0; list-style: none; }
.top li { margin: 0 0 3pt; padding-inline-start: 11pt; text-indent: -11pt; }
.top li::before { content: "•"; display: inline-block; width: 11pt; text-indent: 0; color: #8a8a84; }
.top p { margin: 0; }
.key { margin: 9pt 0 0; color: #6b6b6b; font-size: 10pt; }
.row { display: grid; grid-template-columns: 23mm 1fr; column-gap: 5mm; padding: 9.4pt 0 0; margin: 0; break-inside: avoid; }
.row + .row { margin-top: 0; }
.cue { color: #6b6b6b; font-size: 10pt; line-height: 1.3; padding-top: 3.2pt; font-weight: 600; }
.ar .cue { font-size: 11pt; padding-top: 5pt; }
.cue.q { color: #0b5d4b; font-size: 16pt; line-height: 1; padding-top: 1.4pt; font-weight: 700; font-variant-numeric: tabular-nums; }
.ar .cue.q { padding-top: 4pt; font-size: 17pt; }
.cue.q i { font-style: normal; font-size: 11pt; margin-inline-start: 4pt; vertical-align: 2.5pt; }
.say { margin: 0; }
.say + .say { margin-top: 5pt; }
.isq .say:last-of-type, .isq .say.ask { font-weight: 600; }
.then, .if { margin: 4pt 0 0; font-size: 11.8pt; }
.ar .then, .ar .if { font-size: 12.6pt; }
.ar .row { padding-top: 8.4pt; }
.lab { color: #757575; font-size: 10pt; margin-inline-end: 3pt; }
.ar .lab { font-size: 11pt; }
.note { margin: 3pt 0 0; color: #6b6b6b; font-size: 10pt; line-height: 1.4; }
.ar .note { font-size: 11pt; line-height: 1.55; }
.say + .note, .if + .note, .then + .note { margin-top: 3pt; }
.note + .say { margin-top: 6pt; }
.share { break-before: page; padding-top: 2mm; }
.share h2 { font-size: 21pt; line-height: 1.2; letter-spacing: -.015em; margin: 0 0 3pt; font-weight: 700; }
.share .intro { color: #555; font-size: 11.5pt; margin: 0 0 16pt; max-width: 150mm; }
.share ol { list-style: none; padding: 0; margin: 0; counter-reset: q; }
.share li { counter-increment: q; display: grid; grid-template-columns: 10mm 1fr; padding: 9pt 0; border-top: .6pt solid #dcdcd6; font-size: 14pt; line-height: 1.4; break-inside: avoid; }
.share li::before { content: counter(q); color: #0b5d4b; font-weight: 700; }
.share li:last-child { border-bottom: .6pt solid #dcdcd6; }
"""

TOKENS = """
:root { color-scheme: light dark;
  --paper: light-dark(#f6f4ef, #161514); --surface: light-dark(#fff, #1f1e1c);
  --ink: light-dark(#1a1917, #edeae3); --ink-2: light-dark(#5c5850, #a9a49b); --ink-3: light-dark(#6e685f, #8a857c);
  --line: light-dark(rgb(26 25 23 / .12), rgb(237 234 227 / .13)); --control: light-dark(rgb(26 25 23 / .5), rgb(237 234 227 / .4));
  --hover: light-dark(rgb(26 25 23 / .05), rgb(237 234 227 / .07)); --red: light-dark(#c23b22, #f0745c);
  --text: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Arabic", "Segoe UI", system-ui, sans-serif;
  --display: ui-serif, "New York", "Iowan Old Style", Georgia, serif; }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--paper); color: var(--ink); font-family: var(--text); }
a { color: inherit; text-underline-offset: 3px; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; touch-action: manipulation; }
:is(a, button):focus-visible { outline: 2px solid var(--red); outline-offset: 3px; border-radius: 6px; }
"""

# The look is HQ's day sheet: ink on paper, one red pencil. Red marks where you are and what you must ask.
SCREEN = """
.p { display: none !important; }
body { font-size: 1.375rem; line-height: 1.45; padding: 20px clamp(18px, 5vw, 48px) 148px; }
body.ar { font-size: 1.4375rem; line-height: 1.75; }
main { max-width: 740px; margin-inline: auto; }
.links { display: flex; justify-content: space-between; gap: 16px; font-size: .9375rem; line-height: 1.4; margin-bottom: 28px; }
.links :is(a, button) { padding: 10px 0; color: var(--ink-2); text-decoration: underline; text-decoration-color: var(--line); }
.links :is(a, button):hover { color: var(--ink); text-decoration-color: currentColor; }
.links [data-list=open] { margin-inline-start: auto; }
.hq :is(.links a, .join, [data-print]) { display: none; }
h1 { font: 600 2.25rem/1.12 var(--display); margin: 0; text-wrap: balance; }
.who { margin: 6px 0 0; color: var(--ink-2); font-size: 1.0625rem; line-height: 1.45; max-width: 60ch; }
.when { margin: 18px 0 0; font-size: 1.125rem; line-height: 1.4; font-weight: 600; }
.where { margin: 2px 0 0; font-size: 1.125rem; line-height: 1.5; }
.where .addr { display: none; }
.join { display: inline-block; margin-top: 12px; padding: 11px 18px; border-radius: 8px; background: var(--ink); color: var(--paper);
  font-size: 1.0625rem; line-height: 1.3; font-weight: 600; text-decoration: none; }
.top { margin: 24px 0 0; padding: 18px 22px 20px; background: var(--surface); border-radius: 10px; font-size: 1.0625rem; line-height: 1.5; }
.ar .top, .ar .who { line-height: 1.75; }
.top h2 { font-size: 1.0625rem; font-weight: 600; margin: 0 0 6px; }
.top ul { margin: 0 0 16px; padding: 0; list-style: none; }
.top li { position: relative; padding-inline-start: 18px; }
.top li + li { margin-top: 7px; }
.top li::before { content: ""; position: absolute; inset-inline-start: 2px; top: .62em; width: 5px; height: 5px; border-radius: 50%; background: var(--ink-3); }
.ar .top li::before { top: .78em; }
.top p { margin: 0; }
.key { margin: 20px 0 0; color: var(--ink-3); font-size: .9375rem; line-height: 1.5; }
.row { position: relative; display: grid; grid-template-columns: 92px minmax(0, 1fr); column-gap: 20px; padding: 14px 0 14px; margin-top: 18px; scroll-margin-top: 20px; }
.row::before { content: ""; position: absolute; inset-block: 14px; inset-inline-start: -18px; width: 3px; border-radius: 2px; background: var(--red); opacity: 0; }
.cue { color: var(--ink-2); font-size: .9375rem; line-height: 1.35; font-weight: 600; padding-top: .42em; }
.cue.q { color: var(--ink); font: 600 1.875rem/1 var(--display); padding-top: .04em; font-variant-numeric: lining-nums; }
.ar .cue { padding-top: .62em; } .ar .cue.q { padding-top: .2em; }
.cue.q i { font: 1.125rem/1 var(--text); color: var(--red); margin-inline-start: 7px; vertical-align: .28em; }
.say { margin: 0; text-wrap: pretty; }
.say + .say { margin-top: .5em; }
.isq .ask { font-weight: 600; }
.then, .if { margin: 12px 0 0; font-size: 1.125rem; line-height: 1.45; }
.ar .then, .ar .if { font-size: 1.1875rem; line-height: 1.7; }
.lab { color: var(--ink-3); font-size: .9375rem; margin-inline-end: 4px; }
.note { margin: 12px 0 0; color: var(--ink-3); font-size: .9375rem; line-height: 1.5; }
.ar .note { line-height: 1.7; }
:is(.note, .if, .then) + .say { margin-top: .7em; }

.on .row { transition: opacity .18s ease-out; }
.on .row::before { transition: opacity .18s ease-out; }
.on .row { opacity: .64; cursor: pointer; }
.on .row.done { opacity: .36; }
.on .row:hover { opacity: .85; }
.on .row.now { opacity: 1; cursor: auto; }
.on .row.now::before { opacity: 1; }
.row.skip { display: none; }

.bar { position: fixed; inset: auto 0 0; background: var(--surface); border-top: 1px solid var(--line); padding: 12px clamp(14px, 5vw, 48px) calc(12px + env(safe-area-inset-bottom)); font-size: 1.0625rem; line-height: 1.3; }
.bar[hidden] { display: none; }
.bar::before { content: ""; position: absolute; top: -2px; inset-inline-start: 0; height: 3px; width: calc(var(--at, 0) * 100%); background: var(--red); transition: width .18s ease-out; }
.bar div { max-width: 740px; margin-inline: auto; display: flex; align-items: center; gap: 8px; }
.bar button { min-height: 48px; padding: 0 16px; border-radius: 8px; white-space: nowrap; }
.bar button:hover { background: var(--hover); }
.bar .back { margin-inline-start: -16px; }
.bar .back[disabled] { visibility: hidden; }
.bar .clock { margin-inline: auto; color: var(--ink-2); font-variant-numeric: tabular-nums; }
.bar .clock[hidden] { display: block; visibility: hidden; }
.bar .clock.late { color: var(--red); font-weight: 600; }
.bar .only[aria-pressed=true] { color: var(--red); font-weight: 600; }
.bar .next { background: var(--ink); color: var(--paper); font-weight: 600; min-width: 132px; }
.bar .next:hover { background: var(--ink); }
.bar .next:active { transform: scale(.98); }

.share { margin-top: 88px; padding-top: 40px; border-top: 1px solid var(--line); line-height: 1.45; }
.share h2 { font: 600 1.875rem/1.2 var(--display); margin: 0; }
.share .intro { margin: 6px 0 0; color: var(--ink-2); font-size: 1.0625rem; }
.share ol { list-style: none; margin: 26px 0 0; padding: 0; counter-reset: q; }
.share li { counter-increment: q; display: grid; grid-template-columns: 40px minmax(0, 1fr); padding: 15px 0; border-top: 1px solid var(--line); font-size: 1.25rem; }
.share li::before { content: counter(q); font: 600 1.375rem/1.3 var(--display); }
.share .links { display: none; margin: 32px 0 0; justify-content: flex-start; gap: 28px; }
body.list { padding-bottom: 48px; }
body.list :is(main > :not(.share), .bar) { display: none; }
body.list .share { margin-top: 0; padding-top: 28px; border-top: 0; }
body.list .share .links { display: flex; }

@media (max-width: 620px) {
  body { font-size: 1.25rem; padding-top: 10px; }
  body.ar { font-size: 1.3125rem; }
  h1 { font-size: 1.875rem; }
  .links { margin-bottom: 16px; }
  .top { padding: 16px 16px 18px; }
  .row { grid-template-columns: minmax(0, 1fr); row-gap: 6px; }
  .row::before { inset-inline-start: -12px; }
  .cue, .ar .cue { padding-top: 0; }
  .bar { font-size: 1rem; }
  .bar div { gap: 0; }
  .bar button { padding: 0 9px; }
  .bar .back { margin-inline-start: -9px; }
  .bar .next { min-width: 92px; margin-inline-start: 6px; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
"""

# Everything is on the page without this script. It adds the steps, the clock and the two views.
try:
    JS = (KIT / "page.js").read_text(encoding="utf-8")
except OSError:
    sys.exit(f"page.js is missing in {KIT}. It comes with the kit, in outreach/templates/interviews/prep-kit: copy it here.")

LATIN = re.compile(r"[A-Za-z0-9$][A-Za-z0-9 .,%$&'/+@:_-]*[A-Za-z0-9%]|[A-Za-z0-9]")


def lock(script):
    """A page runs this script and nothing else, loads nothing and sends nothing: its words come from the open web."""
    digest = base64.b64encode(hashlib.sha256(script.encode("utf-8")).digest()).decode()
    return ('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; '
            f"script-src 'sha256-{digest}'; base-uri 'none'; form-action 'none'\">")


def text(value, lang):
    """Escape, and keep English words and numbers in one piece inside Arabic lines."""
    if lang != "ar":
        return html.escape(value, quote=False)
    out, last = [], 0
    for m in LATIN.finditer(value):
        out.append(html.escape(value[last:m.start()], quote=False))
        out.append('<bdi dir="ltr">' + html.escape(m.group(0), quote=False) + "</bdi>")
        last = m.end()
    out.append(html.escape(value[last:], quote=False))
    return "".join(out)


class BadScript(Exception):
    """The script file cannot be used. The message says what to change."""


KEYS = {"id", "lang", "name", "short", "who", "when", "where", "link", "want", "know_title", "share_lang"}


def parse(path):
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except UnicodeDecodeError:
        raise BadScript("the file is not saved as UTF-8 text")
    head, know, i = {}, [], 0
    while i < len(lines) and lines[i].strip():
        key, colon, value = lines[i].partition(":")
        key, value = key.strip(), value.strip()
        if not colon or (key != "know" and key not in KEYS):
            raise BadScript(f'line {i + 1}: expected "key: value" up to the first empty line, found: {lines[i][:70]}')
        if key == "know":
            know.append(value)
        else:
            head[key] = value
        i += 1
    rows, share = [], None
    for n, raw in enumerate(lines[i:], start=i + 1):
        line = raw.strip()
        if not line:
            continue
        if line.startswith("==="):
            share = {"title": line.strip("= ").strip(), "intro": [], "items": []}
        elif share is not None:
            m = re.match(r"\d+\.\s+(.*)", line)
            if m:
                share["items"].append(m.group(1))
            else:
                share["intro"].append(line)
        elif line.startswith("## "):
            label = line[3:].strip()
            rows.append({"cue": label.rstrip("* ").strip(), "star": label.endswith("*"), "q": True, "parts": []})
        elif line.startswith("# "):
            rows.append({"cue": line[2:].strip(), "star": False, "q": False, "parts": []})
        elif line[0] in ">+?~":
            if not rows:
                raise BadScript(f'line {n}: a "# part" or "## 1" line must come before this: {line[:70]}')
            if line[0] == "?" and "|" not in line:
                raise BadScript(f'line {n}: a "?" line needs "|" between the condition and the words: {line[:70]}')
            rows[-1]["parts"].append((line[0], line[1:].strip()))
        else:
            raise BadScript(f"line {n}: cannot read this line: {line[:70]}")
    head["know"] = know
    validate(head, rows, path)
    return head, rows, share


def validate(head, rows, path):
    for key in ("id", "name", "who", "when"):
        if not head.get(key):
            raise BadScript(f'the line "{key}: ..." is missing at the top')
    m = re.fullmatch(r"(\d{4}-\d{2}-\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*", head["id"])
    try:
        datetime.date.fromisoformat(m.group(1) if m else "")
    except ValueError:
        raise BadScript('"id:" must look like 2027-01-05-example: the day, then the name in small Latin letters')
    if head["id"] != path.stem:
        raise BadScript(f'"id: {head["id"]}" and the file name {path.name} must be the same')
    if len(head["id"]) > 56:
        raise BadScript('"id:" is too long, use one short word of the name')
    for key in ("lang", "share_lang"):
        if head.get(key, "en") not in WORDS:
            raise BadScript(f'"{key}:" must be en or ar')
    if head.get("link") and not re.fullmatch(r"https://[^\s\"<>]+", head["link"]):
        raise BadScript('"link:" must be one web address that starts with https://')
    if not rows:
        raise BadScript('there is nothing to say yet: no "# part" and no "## 1" line')


def check(head, rows, share, path):
    """Things a script should avoid. Printed as warnings, the page is still built."""
    said = [p for r in rows for k, p in r["parts"] if k in ">+?"]
    everything = " ".join(said + (share["items"] if share else []))
    warn = []
    for bad in ("walk me through", "have to prove", "listen for", "pain point", "in your experience", "could you elaborate",
                "phone call", "whatsapp call", "leverage", "insight", "—", ";"):
        if bad in everything.lower():
            warn.append(f'says "{bad}"')
    for r in rows:
        if r["q"]:
            asks = [p for k, p in r["parts"] if k == ">"]
            if asks and len(asks[-1].split()) > 34:
                warn.append(f"question {r['cue']} is long to say ({len(asks[-1].split())} words)")
    if len(head["know"]) > 4:
        warn.append(f"{len(head['know'])} facts in the top box, 4 at most")
    if not share or not share["items"]:
        warn.append("no question list")
    if not minutes(head):
        warn.append('"when:" does not say "about 20 minutes" (حوالي 20 دقيقة), so the clock has no limit')
    if any(re.search("last page|آخر صفحة", v) for v in [*head["know"], *(p for r in rows for _, p in r["parts"])]):
        warn.append('says "last page", on the screen it is called "question list" (قائمة الأسئلة)')
    for w in warn:
        print(f"  check {path.stem}: {w}")


def minutes(head):
    """The length promised, for the clock: "about 15 minutes" or "حوالي 15 دقيقة"."""
    m = re.search(r"(?:about|حوالي)\s+(\d+)", head["when"])
    return int(m.group(1)) if m else 0


def meeting(link):
    """The name of the meeting service, or "" when the address does not tell. A browser reads "\\" as "/"."""
    if "\\" in link:
        return ""
    host = re.sub(r"^https://([^/?#]*).*$", r"\1", link).lower()
    if host == "meet.google.com":
        return "Google Meet"
    if re.search(r"(^|\.)zoom\.(us|com)$", host):
        return "Zoom"
    return "Teams" if re.search(r"(^|\.)teams\.(microsoft|live)\.com$", host) else ""


def render(head, rows, share):
    lang = head.get("lang", "en")
    w = WORDS[lang]
    t = lambda s: text(s, lang)
    out = [f'<!doctype html>\n<html lang="{lang}" dir="{"rtl" if lang == "ar" else "ltr"}">\n<head>\n<meta charset="utf-8">\n{lock(JS)}',
           '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">']
    foot = re.sub(r'["\\<>]', "", head.get("short") or head["name"])
    side = ("left", "right") if lang == "en" else ("right", "left")
    page = (f'@page {{ @bottom-{side[0]} {{ content: "{foot}"; font: 8.5pt -apple-system, sans-serif; color: #8a8a8a; }} '
            f'@bottom-{side[1]} {{ content: counter(page) "{w["of"]}" counter(pages); font: 8.5pt -apple-system, sans-serif; color: #8a8a8a; }} }}')
    out.append(f"<title>{html.escape(head['name'])}</title>\n<style>\n@media screen {{{TOKENS}{SCREEN}}}\n@media print {{{PRINT}{page}\n}}\n</style>\n</head>")
    ui = html.escape(json.dumps(w["ui"], ensure_ascii=False))
    out.append(f'<body class="{lang}" data-minutes="{minutes(head)}" data-words="{ui}">\n<main>')
    listed = f'<button type="button" data-list="open" hidden>{w["list"]}</button>' if share and share["items"] else ""
    out.append(f'<nav class="links s"><a href="all-calls.html">{w["calls"]}</a>{listed}</nav>')
    out.append(f"<h1>{t(head['name'])}</h1>")
    out.append(f'<p class="who">{t(head["who"])}</p>')
    out.append(f'<p class="when">{t(head["when"])}</p>')
    where = t(head.get("where", ""))
    if head.get("link"):
        link = html.escape(head["link"], quote=True)
        shown = html.escape(re.sub(r"^https?://", "", head["link"]))
        out.append(f'<p class="where p">{where}{" " if where else ""}<a href="{link}"><bdi dir="ltr">{shown}</bdi></a></p>')
        service = meeting(head["link"])
        join = w["join"].format(service) if service else w["join_other"]
        out.append(f'<p class="s"><a class="join" href="{link}" target="_blank" rel="noopener">{t(join)}</a></p>')
    else:
        out.append(f'<p class="where">{where}</p>')
    out.append('<section class="top">')
    if head["know"]:
        out.append(f"<h2>{t(head.get('know_title') or w['know'])}</h2><ul>" + "".join(f"<li>{t(k)}</li>" for k in head["know"]) + "</ul>")
    if head.get("want"):
        title = w["want_visit"] if head.get("know_title") else w["want"]
        out.append(f'<h2>{title}</h2><p>{t(head["want"])}</p>')
    out.append("</section>")
    out.append(f'<p class="key p">{w["key"]} {w["star"]}</p>')
    out.append(f'<p class="key s">{w["key_screen"]}</p>')
    for r in rows:
        star = "<i>★</i>" if r["star"] else ""
        cue = f'<div class="cue q">{t(r["cue"])}{star}</div>' if r["q"] else f'<div class="cue">{t(r["cue"])}</div>'
        body, spoken = [], [i for i, (k, _) in enumerate(r["parts"]) if k == ">"]
        for i, (kind, value) in enumerate(r["parts"]):
            if kind == ">":
                ask = " ask" if r["q"] and i == spoken[-1] else ""
                body.append(f'<p class="say{ask}">{t(value)}</p>')
            elif kind == "+":
                body.append(f'<p class="then"><span class="lab">{w["then"]}</span> {t(value)}</p>')
            elif kind == "?":
                cond, _, reply = value.partition("|")
                body.append(f'<p class="if"><span class="lab">{t(cond.strip())}:</span> {t(reply.strip())}</p>')
            else:
                body.append(f'<p class="note">{t(value)}</p>')
        kind = (" isq" if r["q"] else "") + (" must" if r["star"] else "")
        out.append(f'<div class="row{kind}">{cue}<div>{"".join(body)}</div></div>')
    if share:
        sl = head.get("share_lang") or lang
        s = lambda v: text(v, sl)
        sw = WORDS[sl]
        out.append(f'<section class="share {sl}" lang="{sl}" dir="{"rtl" if sl == "ar" else "ltr"}"><h2>{s(share["title"])}</h2>')
        if share["intro"]:
            out.append(f'<p class="intro">{s(" ".join(share["intro"]))}</p>')
        out.append("<ol>" + "".join(f"<li><span>{s(q)}</span></li>" for q in share["items"]) + "</ol>")
        out.append(f'<p class="links s"><button type="button" data-list="close" hidden>{sw["ui"]["back"]}</button>'
                   f'<button type="button" data-print hidden>{sw["print"]}</button></p></section>')
    out.append("</main>")
    out.append(f'<div class="bar s" hidden><div><button type="button" class="back">{w["ui"]["back"]}</button>'
               f'<button type="button" class="clock" title="{w["ui"]["clock"]}" hidden></button>'
               f'<button type="button" class="only" aria-pressed="false">{t(w["ui"]["only"])}</button>'
               f'<button type="button" class="next">{w["ui"]["start"]}</button></div></div>')
    out.append(f"<script>{JS}</script>\n</body>\n</html>\n")
    return "\n".join(out)


def count_pages(data):
    """The number of pages, read from the PDF itself. None when it cannot be told."""
    pages = len(re.findall(rb"/Type\s*/Page(?![A-Za-z])", data))
    if pages:
        return pages
    counts = [int(n) for n in re.findall(rb"/Count\s+(\d+)", data)]
    return max(counts) if counts else None


def print_pdf(page, pdf):
    """Let Chrome print the page. The old PDF is replaced only when the new one is whole."""
    if not pathlib.Path(CHROME).exists():
        raise BadScript(f"Google Chrome is not in the Applications folder. The page is ready to read as {page}")
    # A profile of its own, so that the open Chrome windows are left alone.
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="build-prep-"))
    try:
        fresh = scratch / "page.pdf"
        # A page from this Mac needs no saved passwords: Chrome leaves the keychain alone and asks nothing about it.
        command = [CHROME, "--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--use-mock-keychain",
                   f"--user-data-dir={scratch / 'profile'}", "--no-pdf-header-footer", f"--print-to-pdf={fresh}", page.as_uri()]
        # Chrome sometimes stops with an error when several run at once, so try up to three times.
        for left in (2, 1, 0):
            try:
                subprocess.run(command, check=True, timeout=120, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                break
            except (subprocess.SubprocessError, OSError) as error:
                if not left or not isinstance(error, subprocess.CalledProcessError):
                    raise BadScript(f"Chrome could not print the page ({type(error).__name__}). Try again. The page is {page}")
        data = fresh.read_bytes() if fresh.exists() else b""
        if not data.startswith(b"%PDF"):
            raise BadScript(f"Chrome wrote no PDF. Try again. The page is {page}")
        shutil.copyfile(fresh, pdf.with_suffix(".pdf.part"))
        pdf.with_suffix(".pdf.part").replace(pdf)
        return data
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def build(path):
    if not path.exists():
        raise BadScript(f"there is no such file in {path.parent}")
    head, rows, share = parse(path)
    check(head, rows, share, path)
    OUT.mkdir(parents=True, exist_ok=True)
    page = OUT / f"{head['id']}-brief.html"
    pdf = page.with_suffix(".pdf")
    page.write_text(render(head, rows, share), encoding="utf-8")
    pages = count_pages(print_pdf(page, pdf))
    said = sum(len(p.split()) for r in rows for k, p in r["parts"] if k == ">")
    print(f"{pdf.name}: {pages or '?'} pages, {sum(r['q'] for r in rows)} questions, about {said} words to say")
    if pages and pages > 3:
        print(f"  check {path.stem}: {pages} pages, 3 is the goal. Cut words, not the font size.")


LIST = """
body { font-size: 1.125rem; line-height: 1.45; padding: 40px clamp(18px, 5vw, 48px) 80px; }
main { max-width: 640px; margin-inline: auto; }
h1 { font: 600 2.25rem/1.12 var(--display); margin: 0; }
h2 { font-size: 1.0625rem; font-weight: 600; margin: 40px 0 4px; }
ul { list-style: none; margin: 0; padding: 0; }
li a { position: relative; display: grid; grid-template-columns: 122px minmax(0, 1fr); align-items: baseline; column-gap: 16px; padding: 15px 0; border-top: 1px solid var(--line); text-decoration: none; }
li a:hover b { text-decoration: underline; text-decoration-thickness: 1px; }
time { font: 1.5rem/1.2 var(--display); font-variant-numeric: lining-nums tabular-nums; }
b { font-weight: 600; font-size: 1.1875rem; }
small { display: block; font-size: .9375rem; color: var(--ink-2); }
.next a::before { content: ""; position: absolute; inset-block: 16px; inset-inline-start: -18px; width: 3px; border-radius: 2px; background: var(--red); }
.over { opacity: .55; }
@media (max-width: 480px) { li a { grid-template-columns: 96px minmax(0, 1fr); column-gap: 12px; } time { font-size: 1.25rem; } .next a::before { inset-inline-start: -12px; } }
"""

# Plain list without this script. It writes Today and Tomorrow, marks the next call and moves finished ones down.
LIST_JS = """
(() => {
  const now = Date.now(), day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(d);
  const names = { [day(now)]: 'Today', [day(now + 864e5)]: 'Tomorrow' }, done = document.querySelector('#done');
  let first = true;
  document.querySelectorAll('main section[data-day]').forEach((s) => {
    const h = s.querySelector('h2'), name = names[s.dataset.day];
    s.querySelectorAll('li').forEach((li) => {
      if (now > Date.parse(li.dataset.start) + 75 * 6e4) { li.classList.add('over'); done.querySelector('ul').append(li); }
      else if (first) { li.classList.add('next'); first = false; }
    });
    if (name) h.textContent = name + ', ' + h.textContent;
    if (!s.querySelector('li')) s.remove();
  });
  done.hidden = !done.querySelector('li');
})();
"""


def slug(value):
    """As HQ reads a name: small Latin letters and digits, a "-" between the words."""
    plain = "".join(c for c in unicodedata.normalize("NFKD", value) if not unicodedata.combining(c))
    return "-" + re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-") + "-"


def all_calls():
    """The list of every call, one page to keep open. Times and places come from bookings.csv."""
    try:
        with BOOKINGS.open(newline="", encoding="utf-8-sig") as file:
            booked = list(csv.DictReader(file))
    except (OSError, UnicodeDecodeError, csv.Error):
        booked = []
        print(f"  check all-calls.html: cannot read {BOOKINGS.name}, so no call is listed")
    days = {}
    for path in sorted(SCRIPTS.glob("*.txt")):
        try:
            head, _, _ = parse(path)
        except BadScript:
            continue  # said already when it was built
        date, name = head["id"][:10], head["id"][11:]
        row = next((r for r in booked if (r.get("date_riyadh") or "") == date and f"-{name}-" in slug(r.get("person") or "")), None)
        try:
            start = datetime.datetime.fromisoformat(f"{date}T{row['time_riyadh'].strip().zfill(5)}+03:00") if row else None
        except (AttributeError, KeyError, ValueError):
            start = None
        if not start:
            print(f"  check {path.stem}: no day and time for it in bookings.csv, so it is not in all-calls.html")
            continue
        building = re.search(r"Building\s*\d+", row.get("meeting_link") or "")
        if head.get("link"):
            place = meeting(head["link"]) or "Online"
        else:
            place = "In person" + (f", {building.group(0)}" if building else "")
        days.setdefault(date, []).append((start, head, place))
    out = [f'<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n{lock(LIST_JS)}\n<meta name="viewport" content="width=device-width, initial-scale=1">',
           f"<title>All calls</title>\n<style>{TOKENS}{LIST}</style>\n</head>\n<body>\n<main>\n<h1>All calls</h1>"]
    for date, calls in sorted(days.items()):
        out.append(f'<section data-day="{date}"><h2>{calls[0][0].strftime("%a %-d %b")}</h2><ul>')
        for start, head, place in sorted(calls, key=lambda c: c[0]):
            clock = start.strftime("%-I:%M %p").lower()
            out.append(f'<li data-start="{start.isoformat()}"><a href="{head["id"]}-brief.html"><time datetime="{start.isoformat()}">{clock}</time>'
                       f'<span><b>{html.escape(head["name"])}</b><small>{html.escape(place)}</small></span></a></li>')
        out.append("</ul></section>")
    out.append(f'<section id="done" hidden><h2>Done</h2><ul></ul></section>\n</main>\n<script>{LIST_JS}</script>\n</body>\n</html>\n')
    (OUT / "all-calls.html").write_text("\n".join(out), encoding="utf-8")
    print(f"all-calls.html: {sum(len(c) for c in days.values())} calls")


def main(names):
    names = names or [p.stem for p in sorted(SCRIPTS.glob("*.txt"))]
    if not names:
        print(f"No scripts yet in {SCRIPTS}")
        return 0
    asked = [SCRIPTS / (re.sub(r"\.txt$", "", pathlib.Path(name).name) + ".txt") for name in names]
    # In HQ a page with an older copy of page.js has no buttons, so build it again too.
    old = [p for p in sorted(SCRIPTS.glob("*.txt"))
           if p not in asked and (page := OUT / f"{p.stem}-brief.html").exists() and JS not in page.read_text(encoding="utf-8", errors="replace")]
    failed = 0
    for path in asked + old:
        try:
            build(path)
        except BadScript as problem:
            failed += path in asked
            print(f"{path.name}: {problem}", file=sys.stderr)
    OUT.mkdir(parents=True, exist_ok=True)
    all_calls()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
