/* After "Save and set up": HQ's server ends and the Mac app starts it again, which loads this page anew. */
import { useEffect, useRef, useState } from 'react';

export function Saving({ waitMs = 15_000 }: { waitMs?: number }) {
  const [late, setLate] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
    const id = window.setTimeout(() => setLate(true), waitMs);
    return () => window.clearTimeout(id);
  }, [waitMs]);
  return (
    <main className="set-saving">
      <h1 ref={title} tabIndex={-1} className="h1">
        Your settings are saved
      </h1>
      <p className="page-sub">HQ starts again with your settings. This takes a few seconds.</p>
      <div className="set-saving-late" role="status">
        {late && (
          <>
            <p className="set-saving-title">HQ is taking longer than usual.</p>
            <p>Press Command Q to quit HQ, then open it again from your Applications folder. Your settings are safe.</p>
          </>
        )}
      </div>
    </main>
  );
}
