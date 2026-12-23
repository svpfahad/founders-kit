// setup.sh is never run here: it is sourced (which runs nothing) and single functions are called,
// with stand-ins for this Mac's tools on the PATH.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { INSTRUCTIONS_CHANGED } from '../render.mjs';
import { KIT, listing, put, scratch, settings, smallKit } from './helpers.mjs';

const SETUP = path.join(KIT, 'setup.sh');
const TEXT = fs.readFileSync(SETUP, 'utf8');

/** A folder of stand-in tools. Each value is the body of a small shell script. */
function tools(bodies) {
  const bin = scratch('bin');
  for (const [name, body] of Object.entries(bodies)) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  return bin;
}

const GOOD = {
  sw_vers: 'echo 15.3',
  node: 'echo 24.2.0',
  npm: 'exit 0',
  'xcode-select': 'echo /Library/Developer/CommandLineTools',
  swift: "echo 'swift-driver version: 1.1 Apple Swift version 6.2.1 (swiftlang)'",
  python3: 'echo 3.9',
  df: "echo 'Filesystem 1024-blocks Used Available Capacity Mounted'; echo '/dev/disk 1000000000 1 50000000 1% /'",
};

/** Sources setup.sh and runs `script` in macOS's own bash. */
function bash(script, { bin = tools(GOOD), home = scratch('home'), env = {}, setup = SETUP } = {}) {
  const apps = env.KIT_APPS_DIR ?? scratch('apps');
  const out = spawnSync('/bin/bash', ['-c', `source "$1"; ${script}`, 'test', setup], {
    encoding: 'utf8',
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, KIT_APPS_DIR: apps, ...env },
  });
  return { code: out.status, out: out.stdout, err: out.stderr };
}

describe('setup.sh', () => {
  it('is valid for the bash that comes with macOS', () => {
    assert.equal(spawnSync('/bin/bash', ['-n', SETUP]).status, 0);
  });

  it('runs nothing when it is only sourced', () => {
    assert.deepEqual(bash('echo quiet'), { code: 0, out: 'quiet\n', err: '' });
  });

  it('never asks for a secret, uses sudo or downloads by itself', () => {
    const code = TEXT.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
    for (const word of [/\bsudo\b/, /\bcurl\b(?!\.)/, /\bwget\b/, /\bread -/, /\bsecurity\b/, /\bnpm (i|install|ci)\b/, /\bbrew (install|upgrade) [^n]/]) {
      assert.ok(!word.test(code), String(word));
    }
  });

  it('passes a Mac that has everything', () => {
    const result = bash('check_mac yes 0; echo "code=$? problems=$PROBLEMS"');
    assert.match(result.out, /ok {3}macOS 15\.3[\s\S]*ok {3}Node 24\.2\.0[\s\S]*ok {3}Swift 6\.2[\s\S]*ok {3}Python 3\.9[\s\S]*code=0 problems=0/);
    assert.equal(result.err, '');
  });

  it('lists every problem at once, each with its fix', () => {
    const bin = tools({
      ...GOOD,
      sw_vers: 'echo 14.7',
      node: 'echo 22.1.0',
      npm: 'exit 0',
      swift: "echo 'Apple Swift version 6.1 (x)'",
      df: "echo h; echo '/dev/disk 10 9 100000 99% /'",
    });
    const result = bash('check_mac yes 0; echo "code=$? problems=$PROBLEMS"', { bin });
    assert.match(result.out, /code=1 problems=4/);
    for (const words of [/macOS 15 or newer is needed\. This Mac has 14\.7/, /Node 24 or newer is needed\. This Mac has 22\.1\.0/, /nodejs\.org.*brew install node/, /Swift 6\.2 or newer/, /3 GB/]) {
      assert.match(result.out, words);
    }
    assert.equal(result.out.match(/FIX /g).length, 4);
    assert.equal(result.out.match(/How: /g).length, 4);
    assert.equal(result.err, '');
  });

  it('says how to get Node and the Command Line Tools when they are missing', () => {
    const { node, npm, ...rest } = GOOD;
    const bin = tools({ ...rest, 'xcode-select': 'exit 2' });
    const result = bash('check_mac yes 0; echo "problems=$PROBLEMS"', { bin });
    assert.match(result.out, /Node was not found[\s\S]*npm was not found[\s\S]*xcode-select --install/);
    assert.match(result.out, /problems=3/);
    assert.equal(result.err, '');
  });

  it('says to update macOS first when this macOS is too old for the tools', () => {
    const oldSwift = "echo 'Apple Swift version 6.1 (x)'";
    for (const version of ['15', '15.0', '15.5', '15.5.1']) {
      for (const missing of [{ 'xcode-select': 'exit 2' }, { swift: oldSwift }]) {
        const result = bash('check_mac yes 0; echo "problems=$PROBLEMS"', { bin: tools({ ...GOOD, sw_vers: `echo ${version}`, ...missing }) });
        assert.match(result.out, /Update macOS first \(System Settings, General, Software Update\), then install the tools/, version);
        assert.match(result.out, /problems=1/);
        assert.equal(result.err, '');
      }
    }
    for (const version of ['15.6', '15.7.1', '26.0']) {
      const result = bash('check_mac yes 0', { bin: tools({ ...GOOD, sw_vers: `echo ${version}`, 'xcode-select': 'exit 2' }) });
      assert.match(result.out, /xcode-select --install/);
      assert.ok(!result.out.includes('Update macOS first'), version);
    }
    // With Swift 6.2 already there, macOS 15.0 is fine; without HQ no Swift is asked for.
    assert.match(bash('check_mac yes 0; echo "problems=$PROBLEMS"', { bin: tools({ ...GOOD, sw_vers: 'echo 15.0' }) }).out, /problems=0/);
    const noHq = bash('check_mac no 0; echo "problems=$PROBLEMS"', { bin: tools({ ...GOOD, sw_vers: 'echo 15.0', 'xcode-select': 'exit 2' }) });
    assert.match(noHq.out, /problems=0/);
    assert.ok(!noHq.out.includes('Update macOS first'));
  });

  it('asks for less when the kit is used without HQ', () => {
    const bin = tools({ sw_vers: GOOD.sw_vers, node: GOOD.node, df: GOOD.df, python3: GOOD.python3, 'xcode-select': 'exit 2' });
    assert.match(bash('check_mac no 0; echo "problems=$PROBLEMS"', { bin }).out, /problems=0/);
  });

  it('asks for Python in both cases, once, and never starts Apple\'s installer to find out', () => {
    const run = (hq, extra, { python3, ...rest } = GOOD) => bash(`check_mac ${hq} 0; echo "problems=$PROBLEMS"`, { bin: tools({ ...rest, ...extra }) });
    // Only Apple's own python3 is left, and without the tools it opens a window: it must not be run.
    const missing = run('no', { 'xcode-select': 'exit 2' });
    assert.match(missing.out, /FIX {2}Python 3 is needed, and was not found\. It comes with Apple's Command Line Tools\.\n\s*How: run: xcode-select --install[^]*problems=1/);
    const withHq = run('yes', { 'xcode-select': 'exit 2' });
    assert.match(withHq.out, /Apple's Command Line Tools are needed to build HQ[^]*problems=1/, 'said once');
    for (const hq of ['yes', 'no']) {
      for (const version of ['3.9', '3.15', '4.0']) assert.match(run(hq, { python3: `echo ${version}` }).out, new RegExp(`ok {3}Python ${version.replace('.', '\\.')}[^]*problems=0`));
      for (const body of ['echo 3.8', 'echo 2.7', 'exit 1', "echo 'dyld: Library not loaded'"]) {
        assert.match(run(hq, { python3: body }).out, /FIX {2}Python 3\.9 or newer is needed, and the one at \S*python3 is older or does not run\.\n\s*How: [^]*problems=1/, body);
      }
    }
    const licence = { python3: "echo 'You have not agreed to the Xcode license agreements.'; exit 69" };
    assert.match(run('no', licence).out, /licence has not been accepted, so Python does not run[^]*problems=1/);
    assert.equal(missing.err + withHq.err + run('no', licence).err, '');
  });

  it('asks for macOS 13.5 only when the kit is used without HQ, and names both ways when HQ needs more', () => {
    const run = (version, hq, extra = {}) => bash(`check_mac ${hq} 0; echo "problems=$PROBLEMS"`, { bin: tools({ ...GOOD, sw_vers: `echo ${version}`, ...extra }) });
    const either = /How: .*Software Update\. Or use the kit without HQ, which this Mac can run: bash setup\.sh --without-hq/;
    const withHq = run('14.7', 'yes');
    assert.match(withHq.out, /FIX {2}macOS 15 or newer is needed\. This Mac has 14\.7\./);
    assert.match(withHq.out, either);
    assert.match(withHq.out, /problems=1/);
    const without = run('14.7', 'no', { 'xcode-select': 'exit 2' });
    assert.match(without.out, /ok {3}macOS 14\.7[\s\S]*problems=0/);
    for (const version of ['13.4', '12.7']) {
      const old = run(version, 'no');
      assert.match(old.out, new RegExp(`FIX {2}macOS 13\\.5 or newer is needed\\. This Mac has ${version.replace('.', '\\.')}\\.`), version);
      assert.match(old.out, /problems=1/);
      assert.ok(!old.out.includes('--without-hq'), 'there is no other way on this macOS');
      assert.ok(!run(version, 'yes').out.includes('--without-hq'), version);
    }
    for (const version of ['13.5', '13.6.1', '14.0', '26.0']) assert.match(run(version, 'no').out, /problems=0/, version);
    // The tools are missing too: both lines offer the way without HQ.
    const bare = run('14.7', 'yes', { 'xcode-select': 'exit 2' });
    assert.match(bare.out, /problems=2/);
    assert.match(bare.out, /Update macOS first[\s\S]*xcode-select --install[\s\S]*--without-hq/);
    assert.equal(bare.out.match(/bash setup\.sh --without-hq/g).length, 2);
    assert.equal(run('15.5', 'yes', { 'xcode-select': 'exit 2' }).out.match(/bash setup\.sh --without-hq/g).length, 1);
    assert.equal(without.err + bare.err, '');
  });

  it('says before anything is built that this account may not install apps', () => {
    const apps = scratch('apps');
    fs.chmodSync(apps, 0o555);
    try {
      const result = bash('check_mac yes 0; echo "problems=$PROBLEMS"', { env: { KIT_APPS_DIR: apps } });
      assert.match(result.out, /FIX {2}This account may not install apps[\s\S]*administrator[\s\S]*--without-hq[\s\S]*problems=1/);
      assert.match(bash('check_mac no 0; echo "problems=$PROBLEMS"', { env: { KIT_APPS_DIR: apps } }).out, /problems=0/);
    } finally {
      fs.chmodSync(apps, 0o755);
    }
  });

  it('gives advice that helps when Xcode is the selected tool', () => {
    const xcode = { 'xcode-select': 'echo /Applications/Xcode.app/Contents/Developer' };
    const old = bash('check_mac yes 0', { bin: tools({ ...GOOD, ...xcode, swift: "echo 'Apple Swift version 6.1 (x)'" }) });
    assert.match(old.out, /How: .*update Xcode in the App Store and open it once/);
    assert.ok(!old.out.includes('Command Line Tools in System Settings'));
    const licence = bash('check_mac yes 0', { bin: tools({ ...GOOD, ...xcode, swift: "echo 'You have not agreed to the Xcode license agreements.' >&2; exit 69" }) });
    assert.match(licence.out, /licence has not been accepted[\s\S]*How: open Xcode/);
    assert.equal(licence.err, '');
  });

  it('says where Node comes from, that its installer asks for the password, and to open Terminal again', () => {
    const { node, ...rest } = GOOD;
    const result = bash('check_node', { bin: tools(rest) });
    assert.match(result.out, /nodejs\.org.*asks for your Mac's password.*close Terminal, open it again, and run bash setup\.sh again/);
  });

  it('refuses to run as the system administrator', () => {
    const result = bash('id() { echo 0; }; main; echo "code=$?"');
    assert.match(result.out, /without sudo|as yourself[\s\S]*code=1/);
    assert.ok(!result.out.includes('Step 1'));
  });

  it('uses the words the person sees', () => {
    assert.match(TEXT, /building HQ \(5 to 10 minutes the first time\)/);
    assert.ok(!/Launchpad/.test(TEXT));
    assert.ok(!/Claude Code/.test(TEXT));
    assert.match(TEXT, /KIT_FROM_SETUP=1 bash "\$KIT\/hq\/scripts\/install\.sh"/);
  });

  it('says when the Claude app or Chrome is missing, and goes on', () => {
    const missing = bash('check_mac yes 0; echo "problems=$PROBLEMS"');
    assert.match(missing.out, /note The Claude desktop app is not installed[\s\S]*note Google Chrome is not installed[\s\S]*problems=0/);
    const apps = scratch('apps');
    fs.mkdirSync(path.join(apps, 'Claude.app'));
    fs.mkdirSync(path.join(apps, 'Google Chrome.app'));
    assert.ok(!bash('check_apps', { env: { KIT_APPS_DIR: apps } }).out.includes('note'));
  });

  const place = (rel, { here = 0, extra = [] } = {}) => {
    const home = scratch('home');
    for (const folder of [rel, ...extra]) fs.mkdirSync(path.join(home, folder), { recursive: true });
    return bash(`check_place "$HOME/${rel}" ${here}; echo "problems=$PROBLEMS"`, { home }).out;
  };

  it('stops in Downloads unless --here is given', () => {
    assert.match(place('Downloads/founders-kit-main'), /FIX {2}The kit is in Downloads[\s\S]*--here[\s\S]*problems=1/);
    assert.match(place('Downloads/kit', { here: 1 }), /note The kit is in Downloads[\s\S]*problems=0/);
    assert.equal(place('FoundersKit'), 'problems=0\n');
    assert.equal(place('Documents/Downloads-old/kit'), 'problems=0\n');
  });

  it('warns about a folder that iCloud, Dropbox or OneDrive syncs', () => {
    for (const rel of ['Library/Mobile Documents/com~apple~CloudDocs/kit', 'Library/CloudStorage/OneDrive-Personal/kit', 'Dropbox/kit', 'Dropbox (Personal)/kit', 'OneDrive - Uni/kit']) {
      assert.match(place(rel), /note iCloud, Dropbox or OneDrive syncs[\s\S]*problems=0/, rel);
    }
    assert.match(place('Desktop/kit', { extra: ['Library/Mobile Documents/com~apple~CloudDocs/Desktop'] }), /syncs this folder/);
    assert.equal(place('Desktop/kit'), 'problems=0\n');
  });

  it('ends with one line that says what comes next', () => {
    const line = (...args) => bash(`closing_line ${args.join(' ')}`).out;
    assert.equal(line('first', 'yes', 0), 'Done. HQ opens on its setup screens: answer them, then press "Save and set up".\n');
    assert.equal(line('updated', 'yes', 0), 'Done. HQ is updated.\n');
    assert.equal(line('updated', 'yes', 1), "Done. HQ is updated. The autopilot's instructions changed: open HQ and press Update them on Home.\n");
    assert.match(line('refused', 'yes', 0), /setup screens: answer what is listed above/);
    assert.match(line('installed', 'yes', 0), /opens with your settings/);
    for (const state of ['first', 'updated', 'refused']) {
      for (const changed of [0, 1]) assert.equal(line(state, 'no', changed).trim().split('\n').length, 1);
    }
    assert.equal(line('first', 'no', 0), 'Next: open the Claude app, choose the Code tab and this folder, and type /setup-kit.\n');
    assert.match(line('updated', 'no', 1), /instructions changed.*\/setup-kit/);
  });

  it('takes its options and refuses others before doing anything', () => {
    const help = bash('main --help; echo "code=$?"');
    assert.match(help.out, /--check[\s\S]*--without-hq[\s\S]*--here[\s\S]*code=0/);
    const wrong = bash('main --force; echo "code=$?"');
    assert.match(wrong.out, /Unknown option: --force[\s\S]*code=2/);
    assert.ok(!wrong.out.includes('Step 1'));
  });
});

describe('setup.sh with settings', () => {
  const node = path.dirname(process.execPath);
  /** A small kit with a copy of setup.sh, and a made-up founder's settings. */
  function world(change) {
    const kit = smallKit();
    fs.copyFileSync(SETUP, path.join(kit, 'setup.sh'));
    const home = scratch('home');
    const config = settings(home, change);
    put(home, { '.founders-kit/config.json': JSON.stringify(config) });
    const call = (script) => bash(script, { setup: path.join(kit, 'setup.sh'), home, bin: tools({}), env: { PATH: `${node}:/usr/bin:/bin` } });
    return { kit, home, config, call, out: config.outreachFolder };
  }

  it('reads whether HQ is used', () => {
    assert.equal(world().call('settings_hq').out, 'yes');
    assert.equal(world((c) => (c.hq = false)).call('settings_hq').out, 'no');
    assert.equal(bash('settings_hq', { env: { PATH: `${node}:/usr/bin:/bin` } }).out, 'yes');
  });

  it('runs the renderer, and notices changed instructions', () => {
    const w = world();
    const first = w.call('update_settings; echo "code=$? changed=$INSTRUCTIONS_CHANGED"');
    assert.match(first.out, /Files written: \d+[\s\S]*code=0 changed=0/);
    assert.equal(first.err, '');
    put(w.home, { '.founders-kit/config.json': JSON.stringify({ ...w.config, venture: { ...w.config.venture, segments: [w.config.venture.segments[0]] } }) });
    const second = w.call('update_settings; echo "code=$? changed=$INSTRUCTIONS_CHANGED"');
    assert.ok(second.out.includes(INSTRUCTIONS_CHANGED), second.out);
    assert.match(second.out, /code=0 changed=1/);
  });

  it('shows what must be answered when the settings are refused', () => {
    const w = world((c) => (c.venture.name = ''));
    const result = w.call('update_settings; echo "code=$?"');
    assert.match(result.out, /Project name: Fill this in\.[\s\S]*code=2/);
    assert.deepEqual(listing(w.out), {});
  });

  it('switches uploads off in a copy that came with git, and leaves a rule that is there', () => {
    const kit = scratch('kit-git');
    const setup = path.join(kit, 'setup.sh');
    fs.writeFileSync(setup, TEXT);
    const hook = path.join(kit, '.git', 'hooks', 'pre-push');
    assert.equal(bash('no_uploads', { setup }).out, '', 'a ZIP has no .git folder');
    assert.ok(!fs.existsSync(path.join(kit, '.git')));
    fs.mkdirSync(path.join(kit, '.git'));
    assert.match(bash('no_uploads', { setup }).out, /Uploads from this folder are switched off/);
    const push = spawnSync(hook, { encoding: 'utf8' });
    assert.equal(push.status, 1);
    assert.match(push.stderr, /nothing is uploaded from this copy/);
    fs.writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    assert.equal(bash('no_uploads', { setup }).out, '');
    assert.equal(fs.readFileSync(hook, 'utf8'), '#!/bin/sh\nexit 0\n');
    const main = TEXT.slice(TEXT.indexOf('\nmain() {'));
    assert.ok(main.indexOf('if [ "$check" = 1 ]') < main.indexOf('no_uploads'), '--check changes nothing');
  });

  it('only checks with --check', () => {
    const w = world();
    const result = w.call('update_settings --check; echo "code=$?"');
    assert.match(result.out, /check only[\s\S]*code=0/);
    assert.ok(!fs.existsSync(w.out));
  });
});
