/* Health's count: a source that has nothing to read yet is no source that needs a look. */
import type { SourceStatus } from '../../../shared/types.ts';

export const needsLook = (source: SourceStatus): boolean => source.state === 'warn' || source.state === 'error';
