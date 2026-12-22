// A made-up founder, a made-up home folder and a small kit of our own. Nothing here touches the real kit's files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { completeConfig, loadExample } from '../kit-config.mjs';

export const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXAMPLE = loadExample(KIT);
export const TODAY = '2026-12-22';
/** A due date a month from the real clock, for runs that read it. */
export const SOON = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

const made = [];
process.on('exit', () => {
  for (const folder of made) fs.rmSync(folder, { recursive: true, force: true });
});

export function scratch(name = 'kit') {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `founders-${name}-`)));
  made.push(folder);
  return folder;
}

export function put(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

/** A founder who is not the example's, with a different venture and a programme of their own. */
export function founder(home) {
  return {
    founder: {
      fullName: 'Noura Tamimi',
      firstName: 'Noura',
      signature: 'Noura Tamimi, Industrial Engineering, KFUPM',
      background: 'an industrial engineering student at KFUPM and a founder',
      studentLine: 'an industrial engineering student at KFUPM',
    },
    email: { gmail: 'noura.tamimi.test@gmail.com', university: 's200000003@kfupm.edu.sa', subjectMarker: 'KFUPM student research', sendFromUniversity: false },
    venture: {
      name: 'Shelfwise',
      oneLiner: 'stock counting for small pharmacies',
      researchTopic: 'how small pharmacies count stock today',
      shortTopic: 'pharmacy stock',
      doNotPitchBeforeCall: 'the camera counter',
      whoCounts: 'anyone who runs or supplies a pharmacy',
      segments: [
        { code: 'A', label: 'pharmacy owners', examples: 'single shops, small chains' },
        { code: 'B', label: 'wholesalers', examples: 'medicine distributors' },
      ],
      declineAsk: 'the person who orders stock',
      assumptions: ['Counting stock by hand takes a day a month'],
    },
    programme: {
      name: 'Sample Founders Programme',
      stageName: 'Customer Discovery',
      portalUrl: 'https://portal.sample-programme.example/interviews',
      interviewsNeeded: 12,
      dueDate: '2099-01-10',
      confirmationEmail: 'forms@sample-programme.example',
    },
    outreachFolder: path.join(home, 'FounderProject', 'stage-02-customer-discovery'),
    neverRead: [path.join(home, 'FounderProject', 'programme')],
  };
}

/** The same founder with every setting filled in, due far in the future. */
export function settings(home, change = () => {}) {
  const { config } = completeConfig(founder(home), EXAMPLE);
  change(config);
  return config;
}

export const STEP = `<!-- hq-controls:start (added by HQ) -->
## Step 0
{{founder.firstName}} steers from HQ. Files are in {{outreachFolder}}.
<!-- hq-controls:end -->
`;

export const PROMPT = `# Autopilot for {{founder.fullName}}
{{#each venture.segments}}
- {{index}} {{code}}: {{label}} (e.g. {{examples}})
{{/each}}
Timetable: {{timetable}}. Home: {{home}}. Kit: {{kitRoot}}.
`;

/** A small kit with its own templates, and a copy of the two scripts. */
export function smallKit({ hq = true, relay = true } = {}) {
  const root = scratch();
  put(root, {
    'kit.config.example.json': fs.readFileSync(path.join(KIT, 'kit.config.example.json'), 'utf8'),
    'scripts/kit-config.mjs': fs.readFileSync(path.join(KIT, 'scripts', 'kit-config.mjs'), 'utf8'),
    'scripts/render.mjs': fs.readFileSync(path.join(KIT, 'scripts', 'render.mjs'), 'utf8'),
    'outreach/autopilot.template.md': PROMPT,
    'outreach/find-people.template.md': 'Find {{venture.whoCounts}}.\n',
    'outreach/after-call.template.md': 'After a call of {{calls.minutes}} minutes.\n',
    'outreach/templates/autopilot-state.template.md': '# State of {{founder.firstName}}\n## Standing facts\n## Do first\n## Waiting on the founder\n## Run log\n',
    'outreach/templates/interview-tracker.csv': 'no,customer_name_or_code,organisation,notes\n',
    'outreach/templates/queue/sent-log.csv': 'qno,email,result,time_riyadh,note\n',
    'outreach/templates/interviews/briefs/.gitkeep': '',
    'outreach/templates/interviews/prep-kit/build-prep.py': 'print(f"{{literal braces}}")\n',
    'outreach/templates/interviews/prep-kit/how-i-talk.md': 'How {{founder.firstName}} talks:\n',
    'outreach/templates/interviews/prep-kit/page.js': 'document.title = "{{literal braces}}";\n',
    'outreach/templates/.DS_Store': 'x',
    'node_modules/thing/a.template.md': '{{nothing}}',
    'relay/test/b.template.md': '{{nothing}}',
    ...(hq ? { 'hq/scripts/autopilot-step0.template.md': STEP } : {}),
    ...(relay ? { 'relay/relay.config.template.json': '{\n  "name": "{{founder.fullName}}",\n  "days": {{json calls.days}},\n  "stage02": "{{outreachFolder}}"\n}\n' } : {}),
  });
  return root;
}

/** Every file under a folder, as "rel" -> text. */
export function listing(root) {
  const out = {};
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const next = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(next);
      else out[next] = entry.isSymbolicLink() ? 'link' : fs.readFileSync(path.join(root, next), 'utf8');
    }
  };
  if (fs.existsSync(root)) walk('');
  return out;
}

export const mode = (file) => fs.statSync(file).mode & 0o777;
