/**
 * macOS asks the person once whether HQ may read the Desktop folder. While
 * that question is on screen, any read of the folder waits for the answer. A
 * waiting read on the main thread would freeze the whole server, so the first
 * touch of each folder is done here, off the main thread, and everything else
 * waits until macOS has answered (allowed or not).
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, PATHS } from '../config.ts';
import { kitRootFrom } from '../setup/kit.ts';

let answered = false;
let probe: Promise<void> | null = null;

/** Resolves once macOS has answered for every folder HQ reads. Never rejects. */
export function whenMacAnswers(): Promise<void> {
  // The kit's folder too: the setup screens load their checks from it.
  const kitRoot = kitRootFrom(process.env, DATA_DIR);
  probe ??= Promise.allSettled([
    ...(kitRoot ? [fs.promises.readdir(path.join(kitRoot, 'scripts'))] : []),
    fs.promises.readdir(PATHS.stage02),
    fs.promises.readdir(PATHS.tasksDir),
    fs.promises.readdir(PATHS.appSessionsDir),
  ]).then(() => {
    answered = true;
  });
  return probe;
}

export function macAnswered(): boolean {
  return answered;
}

/** True when macOS answered within `ms`. */
export async function macAnswersWithin(ms: number): Promise<boolean> {
  if (answered) return true;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const result = await Promise.race([whenMacAnswers().then(() => true as const), late]);
  clearTimeout(timer);
  return result;
}
