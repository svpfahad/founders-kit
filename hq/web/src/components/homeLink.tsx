/* "Home", as a link to the first steps, also when they were closed once. */
import { href } from '../lib/route.ts';
import { openSetup, useSetup } from '../setup/store.ts';

export function HomeLink() {
  const state = useSetup().data?.state;
  return (
    <a href={href('home')} onClick={() => state === 'ready' && openSetup('checklist')}>
      Home
    </a>
  );
}
