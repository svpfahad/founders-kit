// The watcher runs for days and keeps the settings it started with. When the settings file changes, it ends, and
// launchd starts it again with the new ones. Until then nothing is sent (see sendBlock).
import { closeReader } from './browser.ts';
import { settingsChanged } from './config.ts';

export function endWhenSettingsChange(o: { log: (line: string) => void; everyMs?: number }): void {
  let told = false;
  const timer = setInterval(() => {
    const changed = settingsChanged();
    if (!changed) {
      told = false;
      return;
    }
    if (!changed.readable) {
      // Ending now would only fail again and again: stay, send nothing, and look again.
      if (!told) o.log(changed.why);
      told = true;
      return;
    }
    clearInterval(timer);
    o.log('The settings changed: the watcher ends now and starts again with the new ones.');
    void closeReader().finally(() => process.exit(0));
  }, o.everyMs ?? 5_000);
}
