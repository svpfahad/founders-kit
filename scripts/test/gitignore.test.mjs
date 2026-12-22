// The root ignore list: every rendered or personal file stays out of git, no source file or fixture does.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { KIT } from './helpers.mjs';

// The part of git's rules that the list uses: names, "*", "[0-9]", "**/", a leading "/" (the kit's main
// folder only), folders ending in "/", and "!".
const RULES = fs
  .readFileSync(path.join(KIT, '.gitignore'), 'utf8')
  .split('\n')
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => {
    const keep = line.startsWith('!');
    let pattern = keep ? line.slice(1) : line;
    const folder = pattern.endsWith('/');
    pattern = pattern.replace(/\/$/, '');
    if (!pattern.includes('/')) pattern = `**/${pattern}`;
    pattern = pattern.replace(/^\//, '');
    const source = pattern
      .split(/(\*\*\/|\*|\[[^\]]*\])/)
      .map((part) => (part === '**/' ? '(?:.*/)?' : part === '*' ? '[^/]*' : /^\[.*\]$/.test(part) ? part : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
      .join('');
    return { keep, folder, test: new RegExp(`^${source}$`) };
  });

function ignored(file) {
  const parts = file.split('/');
  for (let i = 1; i <= parts.length; i += 1) {
    const name = parts.slice(0, i).join('/');
    let out = false;
    for (const rule of RULES) if ((!rule.folder || i < parts.length) && rule.test.test(name)) out = !rule.keep;
    if (out) return true;
  }
  return false;
}

it('ignores what is rendered, personal or built', () => {
  for (const file of [
    'relay/relay.config.json',
    'relay/prompts/reply-handler.md',
    'hq/scripts/autopilot-step0.md',
    'config.json',
    'hq/config.json',
    'config.json.before-2026-12-22',
    'relay/node_modules/x/index.js',
    'hq/web/dist/index.html',
    'hq/web/dist-demo/index.html',
    'hq/mac/.build/debug/HQ',
    'hq/mac/build/HQ.app/Contents/Info.plist',
    'relay/relay.log',
    'hq.sqlite',
    'hq/x.sqlite-wal',
    '.env',
    'relay/.env.local',
    '.DS_Store',
    'outreach/templates/.DS_Store',
    'scripts/.kit-0a1b2c.tmp',
    // What a person or Claude may leave in a kit that is in use.
    'CLAUDE.local.md',
    '.claude/notes.local.md',
    '.claude/settings.local.json',
    'relay/relay.config 2.json',
    'relay/relay.config copy.json',
    'relay/relay.config.json.bak',
    'relay/prompts/reply-handler copy.md',
    'hq/scripts/autopilot-step0.md.bak',
    'autopilot-state.md',
    'dashboard-control.md',
    'dashboard-feed.json',
    'prospects.xlsx',
    'call.mp3',
    'call.wav',
    'relay/prompts/reply-handler 2.md',
    'hq/scripts/autopilot-step0 2.md',
    'relay 2/src/cli.ts',
    'kit.config.example 3.json',
    'config.json.bak',
    'config-new.json',
    'token',
    'prospects.csv',
    'Lina interview.txt',
    'transcript.vtt',
    'call.srt',
    'call.m4a',
    'brief.pdf',
    'notes.docx',
    'stage-02-customer-discovery/prospects.csv',
    'interviews/briefs/x.md',
    'queue/send-queue.csv',
  ]) {
    assert.ok(ignored(file), file);
  }
});

it('keeps every source file and test fixture', () => {
  for (const file of [
    'README.md',
    'setup.sh',
    'kit.config.example.json',
    'relay/relay.config.template.json',
    'relay/prompts/reply-handler.template.md',
    'hq/scripts/autopilot-step0.template.md',
    'hq/server/test/fixtures/home/.founders-kit/config.json',
    'hq/mac/build.sh',
    'hq/web/src/env.d.ts',
    'outreach/templates/interviews/briefs/.gitkeep',
    'outreach/templates/interviews/prep-kit/build-prep.py',
    'outreach/templates/interviews/prep-kit/example-script.txt',
    'outreach/templates/queue/send-queue.csv',
    'outreach/templates/prospects.csv',
    'hq/server/test/fixtures/home/Desktop/x/brief.pdf',
    'hq/server/test/fixtures/home/.founders-kit/config.json',
    'hq/server/tsconfig.json',
  ]) {
    assert.ok(!ignored(file), file);
  }
  // And every file that is in the kit today, apart from what is built, rendered or left by the Mac.
  const built = /(^|\/)(node_modules|dist|dist-demo|\.build|build|__pycache__)(\/|$)|(^|\/)\.DS_Store$|^(relay\/relay\.config\.json|relay\/prompts\/reply-handler\.md|hq\/scripts\/autopilot-step0\.md)$/;
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(KIT, rel), { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (built.test(next) || entry.name === '.git') continue;
      if (entry.isDirectory()) walk(next);
      else assert.ok(!ignored(next), next);
    }
  };
  walk('');
});
