// Stands in for scripts/render.mjs in a copy of the kit. What it does is read from the file
// "behave" beside it: refuse, hang, garbage, fail-real, refuse-real or ok.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const check = args.includes('--check');
const read = (name) => {
  try {
    return fs.readFileSync(path.join(here, name), 'utf8').trim();
  } catch {
    return '';
  }
};
const behave = read('behave') || 'ok';
fs.appendFileSync(path.join(here, 'ran'), `${check ? 'check' : 'real'} ${Object.keys(process.env).filter((k) => !k.startsWith('__')).sort().join(',')}\n`);
const say = (code, body) => {
  console.log(JSON.stringify({ ok: code === 0, problems: [], warnings: [], written: [], kept: [], error: null, ...body }));
  process.exitCode = code;
};
const refusal = { problems: [{ key: 'venture.name', message: 'Fill this in.' }] };
if (behave === 'refuse') say(2, refusal);
else if (behave === 'hang') setInterval(() => undefined, 1000);
else if (behave === 'garbage') console.log('Traceback: something went wrong');
else if (behave === 'fail-real' && !check) say(1, { error: 'cannot write /somewhere' });
else if (behave === 'refuse-real' && !check) say(2, refusal);
else say(0, {});
