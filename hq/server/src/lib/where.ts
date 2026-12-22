/** Where a path really is, and whether one path is inside another, the way macOS sees it. */
import fs from 'node:fs';
import path from 'node:path';

/** macOS matches file names whatever their letter case or accent form, so comparisons do the same. */
export function fold(location: string): string {
  return location.normalize('NFC').toLowerCase();
}

/** Where a path really is: links followed for as much of the path as exists. */
export function realLocation(resolved: string): string {
  let head = resolved;
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(head), ...tail);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) return resolved;
      tail.unshift(path.basename(head));
      head = parent;
    }
  }
}

/** True for the folder itself and everything below it. Compares the texts as they are: fold them first. */
export function within(candidate: string, folder: string): boolean {
  return candidate === folder || candidate.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
}
