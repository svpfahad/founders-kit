// hq/scripts/install.sh, rollback.sh and uninstall.sh on a made-up Mac: a scratch home folder, a
// scratch Applications folder (KIT_APPS_DIR) and stand-ins for every program that would touch the
// real one (quitting, ending processes, login items, downloads, compiling). Nothing is installed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { KIT, listing, put, scratch } from './helpers.mjs';

const SCRIPTS = ['install.sh', 'rollback.sh', 'uninstall.sh'];
const read = (rel) => fs.readFileSync(path.join(KIT, rel), 'utf8');
const UID = String(process.getuid());

/**
 * Stand-ins, as small shell scripts. $STUB holds what they saw ("log") and two switches:
 * "running" (HQ is running) and "stubborn" (it does not quit).
 */
const STUBS = {
  pgrep: 'echo "pgrep $*" >> "$STUB/log"; [ -e "$STUB/running" ]',
  pkill: 'echo "pkill $*" >> "$STUB/log"; [ -e "$STUB/stubborn" ] || rm -f "$STUB/running"',
  osascript: 'echo "osascript $*" >> "$STUB/log"; [ -e "$STUB/stubborn" ] || rm -f "$STUB/running"',
  open: 'echo "open $*" >> "$STUB/log"',
  launchctl: 'echo "launchctl $*" >> "$STUB/log"',
  sleep: 'exit 0',
  sw_vers: 'echo "${MACOS:-15.6}"',
  'xcode-select': 'echo /Library/Developer/CommandLineTools',
  swift: "echo 'Apple Swift version 6.2.1 (x)'",
  // "npm ci" makes a folder of packages, "npm run build" the screens.
  npm: `echo "npm $*" >> "$STUB/log"
if [ -e "$STUB/offline" ]; then echo "npm error request to https://registry.npmjs.org/x failed" >&2; exit 1; fi
case "$1" in
  ci | install) mkdir -p node_modules ;;
  run) mkdir -p dist && cp version dist/index.html ;;
esac`,
  // A copy that stops in the middle, as with a full disk, when $STUB/cut is there.
  ditto: `if [ -e "$STUB/cut" ]; then
  for last; do :; done
  case "$last" in "$KIT_APPS_DIR"/*) mkdir -p "$last/Contents/MacOS"; echo half > "$last/Contents/MacOS/HQ"; echo "ditto: No space left on device" >&2; exit 1 ;; esac
fi
exec /usr/bin/ditto "$@"`,
};

const FAKE_BUILD = `#!/bin/bash
MAC="$(cd "$(dirname "$0")" && pwd)"
APP="$MAC/build/HQ.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
printf '#!/bin/sh\\necho %s\\n' "$(cat "$MAC/version")" > "$APP/Contents/MacOS/HQ"
chmod 755 "$APP/Contents/MacOS/HQ"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.founderskit.hq</string></dict></plist>
PLIST
`;

/** A made-up Mac with a small copy of the kit's hq folder in it. */
function mac() {
  const root = scratch('mac');
  const [home, apps, stub, kit] = ['home', 'Applications', 'stub', 'kit'].map((name) => path.join(root, name));
  for (const folder of [home, apps, path.join(stub, 'bin'), kit]) fs.mkdirSync(folder, { recursive: true });
  for (const [name, body] of Object.entries(STUBS)) fs.writeFileSync(path.join(stub, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  fs.symlinkSync(process.execPath, path.join(stub, 'bin', 'node'));
  for (const name of SCRIPTS) put(kit, { [`hq/scripts/${name}`]: read(`hq/scripts/${name}`) });
  put(kit, { 'hq/package.json': '{}', 'hq/shared/a.ts': '//', 'hq/tools/mark-check.py': '#', 'hq/server/package.json': '{}', 'hq/server/package-lock.json': '{}', 'hq/server/test/t.ts': '//', 'hq/web/package.json': '{}', 'hq/web/package-lock.json': '{}', 'hq/mac/build.sh': FAKE_BUILD });
  const data = path.join(home, 'Library', 'Application Support', 'HQ');
  const app = path.join(apps, 'HQ.app');
  /** Makes the kit's folder hold this version of HQ: the server, the screens and, by default, the app. */
  const version = (server, built = server) => put(kit, { 'hq/server/src/index.ts': `// ${server}\n`, 'hq/web/version': server, 'hq/mac/version': built });
  version('v1');
  const file = (name) => path.join(stub, name);
  const has = (name) => fs.existsSync(file(name));
  const set = (name, on = true) => (on ? fs.writeFileSync(file(name), '') : fs.rmSync(file(name), { force: true }));
  const log = () => (has('log') ? fs.readFileSync(file('log'), 'utf8') : '');

  /** Sources one of the scripts (which runs nothing) and then runs `command`. */
  function call(script, command = 'main', { input = '', env = {} } = {}) {
    const source = path.join(kit, 'hq', 'scripts', script);
    // Without this line, sourcing a script would run it. Never source one that lacks it.
    assert.ok(fs.readFileSync(source, 'utf8').includes('if [ "${BASH_SOURCE[0]}" = "$0" ]; then'), `${script} cannot be sourced safely`);
    const out = spawnSync('/bin/bash', ['-c', `source "$1"; ${command}`, 'test', source], {
      encoding: 'utf8',
      input,
      env: { HOME: home, KIT_APPS_DIR: apps, STUB: stub, PATH: `${path.join(stub, 'bin')}:/usr/bin:/bin`, ...env },
    });
    return { code: out.status, out: out.stdout, err: out.stderr, all: out.stdout + out.stderr };
  }

  const text = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
  return {
    home, apps, kit, data, app, version, set, has, log, call,
    server: () => text(path.join(data, 'app', 'server', 'src', 'index.ts'))?.trim().slice(3) ?? null,
    built: () => text(path.join(app, 'Contents', 'MacOS', 'HQ'))?.trim().split(' ').pop() ?? null,
    kept: () => [text(path.join(data, 'previous', 'app', 'server', 'src', 'index.ts'))?.trim().slice(3) ?? null, text(path.join(data, 'previous', 'HQ.app', 'Contents', 'MacOS', 'HQ'))?.trim().split(' ').pop() ?? null],
    install: (options) => call('install.sh', 'main', options),
  };
}

describe('the HQ scripts', () => {
  it('are valid for the bash that comes with macOS, run nothing when sourced, and refuse root', () => {
    for (const name of [...SCRIPTS, 'doctor.sh']) assert.equal(spawnSync('/bin/bash', ['-n', path.join(KIT, 'hq', 'scripts', name)]).status, 0, name);
    for (const name of SCRIPTS) {
      const m = mac();
      assert.deepEqual([m.call(name, 'echo quiet').all, m.log()], ['quiet\n', ''], name);
      const root = m.call(name, 'id() { echo 0; }; main');
      assert.equal(root.code, 1, name);
      assert.match(root.all, /not as the system administrator/, name);
      assert.deepEqual([m.log(), listing(m.home), listing(m.apps)], ['', {}, {}], name);
    }
  });

  it('never let a package run code of its own, and never hide why a download failed', () => {
    for (const name of SCRIPTS) {
      const code = read(`hq/scripts/${name}`).split('\n').filter((line) => !line.trimStart().startsWith('#'));
      for (const line of code.filter((l) => /\bnpm (ci|install)\b/.test(l))) {
        for (const call of line.match(/npm (ci|install)[^;|)]*/g)) assert.match(call, /--ignore-scripts.*--loglevel=error/, line);
      }
      assert.ok(!code.some((line) => /--silent/.test(line) && /\bnpm\b/.test(line)), name);
    }
  });
});

describe('the check of HQ', () => {
  it('names only commands that work in the kit’s folder, and looks at the port HQ really uses', () => {
    const text = read('hq/scripts/doctor.sh');
    assert.ok(!text.includes('Run: scripts/'));
    assert.ok(text.includes('Run: bash setup.sh'));
    const lines = text.split('\n');
    const from = lines.findIndex((line) => line.startsWith('PORT='));
    const m = mac();
    const port = () => spawnSync('/bin/bash', ['-c', `DATA="$1"; ${lines.slice(from, from + 2).join('\n')}; printf %s "$PORT"`, 'test', m.data], { encoding: 'utf8' }).stdout;
    assert.equal(port(), '47821');
    m.install();
    assert.equal(port(), '47821');
    const config = path.join(m.data, 'config.json');
    fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, 'utf8')), port: 47999 }, null, 2));
    m.install();
    assert.equal(port(), '47999');
  });
});

describe('installing HQ', () => {
  it('installs, and remembers the resolved path of Node and where the kit is', () => {
    const m = mac();
    const done = m.install();
    assert.equal(done.code, 0, done.all);
    assert.deepEqual([m.server(), m.built(), ...m.kept()], ['v1', 'v1', null, null]);
    const config = JSON.parse(fs.readFileSync(path.join(m.data, 'config.json'), 'utf8'));
    assert.deepEqual([config.node, config.appRoot, config.kitRoot], [fs.realpathSync(process.execPath), path.join(m.data, 'app'), fs.realpathSync(m.kit)]);
    assert.ok(!fs.existsSync(path.join(m.data, 'app', 'server', 'test')));
    assert.match(done.out, /\nDone\. Open HQ from your Applications folder\./);
    assert.ok(!/Launchpad/.test(done.all));
    const again = m.install({ env: { KIT_FROM_SETUP: '1' } });
    assert.equal(again.code, 0, again.all);
    assert.ok(!/^Done\./m.test(again.out), 'setup.sh says it');
  });

  it('keeps the version before until another one is installed, also when setup is run again', () => {
    const m = mac();
    m.install();
    m.version('v2');
    assert.equal(m.install().code, 0);
    assert.deepEqual([m.server(), m.built(), ...m.kept()], ['v2', 'v2', 'v1', 'v1']);
    assert.equal(m.install().code, 0);
    assert.deepEqual([m.server(), m.built(), ...m.kept()], ['v2', 'v2', 'v1', 'v1']);
    m.version('v3', 'v2');
    assert.equal(m.install().code, 0);
    assert.deepEqual([m.server(), m.built(), ...m.kept()], ['v3', 'v2', 'v2', 'v2'], 'the pair that went together');
  });

  it('keeps a port that was changed, and takes the usual one when it makes no sense', () => {
    const m = mac();
    const config = path.join(m.data, 'config.json');
    const port = () => JSON.parse(fs.readFileSync(config, 'utf8')).port;
    m.install();
    assert.equal(port(), 47821);
    for (const [there, wanted] of [[47999, 47999], [80, 47821], ['47999', 47821], [70000, 47821], [null, 47821]]) {
      fs.writeFileSync(config, JSON.stringify({ node: '/x', appRoot: '/y', port: there }));
      assert.equal(m.install().code, 0);
      assert.equal(port(), wanted, String(there));
    }
    fs.writeFileSync(config, '{ "appRoot": broken');
    assert.equal(m.install().code, 0);
    assert.equal(port(), 47821);
  });

  it('keeps the lasting path of a Homebrew Node that has its version in its name', () => {
    // The part of preflight that decides which path HQ remembers, on its own: no such path is on every Mac.
    const text = read('hq/scripts/install.sh');
    const from = text.indexOf('  case "$NODE" in');
    const part = text.slice(from, text.indexOf('esac', from) + 4);
    assert.match(part, /process\.execPath/);
    const kept = (node) => spawnSync('/bin/bash', ['-c', `NODE="$1"; ${part}; printf %s "$NODE"`, 'test', node], { encoding: 'utf8' }).stdout;
    for (const node of ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/opt/homebrew/opt/node@24/bin/node', '/usr/local/opt/node@24/bin/node']) assert.equal(kept(node), node);
    const link = path.join(scratch('session'), 'node');
    fs.symlinkSync(process.execPath, link);
    assert.equal(kept(link), fs.realpathSync(process.execPath), 'the short path of a version manager is resolved');
  });

  it('goes on when an app that another administrator left behind cannot be deleted', () => {
    const m = mac();
    m.install();
    // Closed folders, as those of another account are: nothing can be deleted in them or moved into them.
    const left = path.join(m.apps, '.HQ.app.old');
    fs.mkdirSync(path.join(left, 'Contents'), { recursive: true });
    fs.chmodSync(left, 0o555);
    try {
      for (const v of ['v2', 'v3']) {
        m.version(v);
        const run = m.install();
        assert.equal(run.code, 0, run.all);
        assert.deepEqual([m.server(), m.built()], [v, v]);
      }
      const back = m.call('rollback.sh');
      assert.equal(back.code, 0, back.all);
      assert.deepEqual([m.server(), m.built()], ['v2', 'v2']);
      assert.deepEqual(fs.readdirSync(m.apps).sort(), ['.HQ.app.old', 'HQ.app']);
    } finally {
      fs.chmodSync(left, 0o755);
    }
  });

  it('replaces nothing when HQ does not quit', () => {
    const m = mac();
    m.install();
    m.version('v2');
    m.set('running');
    m.set('stubborn');
    const stopped = m.install();
    assert.equal(stopped.code, 1, stopped.all);
    assert.match(stopped.all, /HQ did not quit, so nothing was replaced/);
    assert.deepEqual([m.server(), m.built(), ...m.kept()], ['v1', 'v1', null, null]);
  });

  it('quits HQ only at its full path, and only this user’s', () => {
    for (const script of ['install.sh', 'rollback.sh']) {
      const m = mac();
      m.set('running');
      m.set('stubborn');
      m.call(script, 'quit_hq; server_gone');
      const asked = m.log().split('\n').filter((line) => /^p(grep|kill) /.test(line));
      assert.ok(asked.length > 2 && asked.every((line) => line.startsWith(`pgrep -U ${UID} -f `) || line.startsWith(`pkill -U ${UID} -f `)), m.log());
      const pattern = asked[0].slice(`pgrep -U ${UID} -f `.length);
      const matches = (command) => spawnSync('/usr/bin/grep', ['-E', '-q', '--', pattern], { input: `${command}\n` }).status === 0;
      assert.ok(matches(`${m.app}/Contents/MacOS/HQ`) && matches(`${m.app}/Contents/MacOS/HQ --hidden`), pattern);
      for (const other of ['HQ', '/opt/other/HQ', `/x${m.app}/Contents/MacOS/HQ`, `${m.app}/Contents/MacOS/HQhelper`, `vim ${m.app}/Contents/MacOS/HQ`]) assert.ok(!matches(other), `${other} ${pattern}`);
    }
    for (const name of SCRIPTS) assert.ok(!/p(grep|kill) -x/.test(read(`hq/scripts/${name}`)), name);
  });

  it('stops before anything is downloaded when this account may not install apps', () => {
    const m = mac();
    fs.chmodSync(m.apps, 0o555);
    try {
      const stopped = m.install();
      assert.equal(stopped.code, 1, stopped.all);
      assert.match(stopped.all, /may not install apps[\s\S]*administrator[\s\S]*--without-hq/);
      assert.deepEqual([m.log(), listing(m.home)], ['', {}]);
    } finally {
      fs.chmodSync(m.apps, 0o755);
    }
  });

  it('says why a download failed', () => {
    const m = mac();
    m.set('offline');
    const stopped = m.install();
    assert.equal(stopped.code, 1);
    assert.match(stopped.err, /npm error request to https:\/\/registry\.npmjs\.org[\s\S]*Stopped: the packages could not be downloaded\. Check the internet connection/);
    assert.ok(!fs.existsSync(m.data) && !fs.existsSync(m.app));
  });

  it('leaves a data folder of another program alone, and takes back its own', () => {
    const m = mac();
    put(m.data, { 'config.json': '{"theirs": true}', 'notes.txt': 'x' });
    const stopped = m.install();
    assert.equal(stopped.code, 1);
    assert.match(stopped.all, /belongs to another program[\s\S]*Nothing was changed/);
    assert.deepEqual(listing(m.data), { 'config.json': '{"theirs": true}', 'notes.txt': 'x' });
    const gone = m.call('uninstall.sh', 'main --all');
    assert.equal(gone.code, 0, gone.all);
    assert.deepEqual(listing(m.data), { 'config.json': '{"theirs": true}', 'notes.txt': 'x' });

    const own = mac();
    own.install();
    assert.equal(own.call('uninstall.sh').code, 0);
    assert.ok(fs.existsSync(own.data) && !fs.existsSync(path.join(own.data, 'config.json')));
    put(own.data, { 'preferences.json': '{}' });
    assert.equal(own.install().code, 0, 'after removing HQ, its kept folder is still its own');
  });

  it('never leaves half an app behind, and says what to do with a damaged one', () => {
    const m = mac();
    m.install();
    m.version('v2');
    m.set('cut');
    const stopped = m.install();
    assert.notEqual(stopped.code, 0);
    assert.equal(m.built(), 'v1', 'the app that was there is still whole');
    assert.ok(fs.existsSync(path.join(m.app, 'Contents', 'Info.plist')));
    m.set('cut', false);
    assert.equal(m.install().code, 0);
    assert.deepEqual([m.server(), m.built(), ...m.kept()], ['v2', 'v2', 'v1', 'v1'], 'what was kept is the last whole version');
    assert.deepEqual(fs.readdirSync(m.apps), ['HQ.app']);

    fs.rmSync(path.join(m.app, 'Contents', 'Info.plist'));
    for (const script of SCRIPTS) {
      const damaged = m.call(script);
      assert.equal(damaged.code, 1, script);
      assert.match(damaged.all, /If this is a broken HQ, move it to the Trash and run setup again/, script);
    }
  });
});

describe('going back and removing', () => {
  const two = () => {
    const m = mac();
    m.install();
    m.version('v2');
    m.install();
    return m;
  };

  it('puts back the server and the app together', () => {
    const m = two();
    m.set('running');
    const back = m.call('rollback.sh');
    assert.equal(back.code, 0, back.all);
    assert.deepEqual([m.server(), m.built()], ['v1', 'v1']);
    assert.match(m.log(), /open /);
  });

  it('keeps the version it was putting back when it is cut off half way', () => {
    const m = two();
    const cut = m.call('rollback.sh', 'say() { case "$1" in "2 of 2"*) exit 9 ;; esac; }; main');
    assert.equal(cut.code, 9);
    assert.deepEqual([m.server(), m.built()], ['v1', 'v2'], 'the server went back, the app did not');
    assert.equal(m.install().code, 0);
    assert.deepEqual([m.server(), m.built(), ...m.kept()], ['v2', 'v2', 'v1', 'v1']);
    assert.equal(m.call('rollback.sh').code, 0);
    assert.deepEqual([m.server(), m.built()], ['v1', 'v1']);
  });

  it('checks everything and quits HQ before it replaces anything', () => {
    const m = two();
    m.set('running');
    m.set('stubborn');
    const stopped = m.call('rollback.sh');
    assert.equal(stopped.code, 1);
    assert.match(stopped.all, /HQ did not quit, so nothing was replaced/);
    assert.deepEqual([m.server(), m.built()], ['v2', 'v2']);
    m.set('stubborn', false);
    put(path.join(m.data, 'previous', 'HQ.app'), { 'Contents/Info.plist': 'broken' });
    assert.equal(m.call('rollback.sh').code, 1);
    assert.deepEqual([m.server(), m.built()], ['v2', 'v2']);
  });

  it('removes HQ and says so only when it is gone', () => {
    const m = two();
    const gone = m.call('uninstall.sh');
    assert.equal(gone.code, 0, gone.all);
    assert.match(gone.out, /HQ is removed\./);
    assert.ok(!fs.existsSync(m.app) && !fs.existsSync(path.join(m.data, 'app')));

    const stuck = two();
    fs.chmodSync(stuck.apps, 0o555);
    try {
      const left = stuck.call('uninstall.sh');
      assert.equal(left.code, 1, left.all);
      assert.ok(!/HQ is removed\./.test(left.out));
      assert.match(left.all, /HQ is not fully removed[\s\S]*HQ\.app/);
    } finally {
      fs.chmodSync(stuck.apps, 0o755);
    }
  });

  it('asks in plain words whether the autopilot has been stopped', () => {
    const m = two();
    put(m.home, { '.claude/scheduled-tasks/stage02-autopilot/SKILL.md': 'x' });
    const stopped = m.call('uninstall.sh', 'main', { input: '\n' });
    assert.equal(stopped.code, 1);
    assert.match(stopped.out, /If you have done that already, type yes and press Return/);
    assert.ok(fs.existsSync(m.app));
    assert.equal(m.call('uninstall.sh', 'main', { input: 'yes\n' }).code, 0);
  });
});

describe('building HQ.app', () => {
  it('signs the app also when a syncing folder has marked the files', () => {
    const root = scratch('build');
    const mac = path.join(root, 'mac');
    fs.cpSync(path.join(KIT, 'hq', 'mac', 'Resources'), path.join(mac, 'Resources'), { recursive: true });
    put(mac, { 'build.sh': read('hq/mac/build.sh') });
    const bin = path.join(root, 'bin');
    const out = path.join(root, 'out');
    fs.mkdirSync(out);
    fs.copyFileSync('/usr/bin/true', path.join(out, 'HQ'));
    put(bin, {
      swift: `#!/bin/sh\ncase "$*" in *--show-bin-path*) echo "${out}" ;; esac\n`,
      swiftc: '#!/bin/sh\nfor last; do :; done\nprintf "#!/bin/sh\\nmkdir -p \\"\\$1\\"\\n" > "$last"\nchmod 755 "$last"\n',
      iconutil: '#!/bin/sh\nfor last; do :; done\necho icon > "$last"\n',
    });
    for (const name of fs.readdirSync(bin)) fs.chmodSync(path.join(bin, name), 0o755);
    // The mark Finder and iCloud put on files: codesign refuses to sign an app that carries it.
    const marked = spawnSync('/usr/bin/xattr', ['-wx', 'com.apple.FinderInfo', '0'.repeat(16) + '10' + '0'.repeat(46), path.join(out, 'HQ')]);
    assert.equal(marked.status, 0);
    const built = spawnSync('/bin/bash', [path.join(mac, 'build.sh')], { encoding: 'utf8', env: { HOME: root, TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: `${bin}:/usr/bin:/bin` } });
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const app = path.join(mac, 'build', 'HQ.app');
    assert.equal(spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]).status, 0);
  });
});
