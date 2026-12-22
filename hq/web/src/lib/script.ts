/* What stands where a call has no script. */
const DAY = 86_400_000;

export function noScriptYet(start: string | null, now: number): string {
  const soon = start !== null && Date.parse(start) - now < DAY;
  return soon ? 'No script yet. Send the autopilot a note, or use interview-guide.md.' : 'No script yet';
}
