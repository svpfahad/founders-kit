/* What the rest of HQ needs of the setup: the gate in App, and Home while the first steps are open. */
import type { ReactNode } from 'react';
import type { SetupData } from '../../../shared/setup.ts';
import type { AutopilotSummary } from '../../../shared/types.ts';
import { PausedBy } from '../components/autopilot.tsx';
import { PageHeader } from '../components/ui.tsx';
import { Checklist, CHECKLIST_TITLE, checklistSub } from './Checklist.tsx';
import { SetupScreens } from './SetupScreens.tsx';
import { openSetup, useSetup, useSetupView } from './store.ts';

/** Shows the setup screens in place of HQ until there are settings, and while "Edit setup" is open. */
export function SetupGate({ off = false, children }: { off?: boolean; children: ReactNode }) {
  const { data, error } = useSetup();
  const view = useSetupView();
  if (off) return children;
  if (!data) {
    // An answer that does not come must not hide HQ: its screens say themselves what is wrong.
    return error ? children : <p className="set-boot loading">Starting HQ…</p>;
  }
  if (data.state === 'needed') return <SetupScreens key="first" data={data} mode="first" />;
  if (view === 'edit') return <SetupScreens key="edit" data={data} mode="edit" onClose={() => openSetup(null)} />;
  return children;
}

/** The setup data when Home has to show the first steps in place of its own content, else null. */
export function useFirstSteps(): SetupData | null {
  const { data } = useSetup();
  const view = useSetupView();
  if (!data || data.state === 'needed') return null;
  return data.state === 'checklist' || view === 'checklist' ? data : null;
}

export function FirstSteps({ data, ap }: { data: SetupData; ap: AutopilotSummary | null }) {
  // While a pause may not hold, nothing here may say that the autopilot waits.
  const alert = ap?.notice?.alert ? ap.notice.text : '';
  return (
    <div className="page is-narrow">
      <PageHeader title={CHECKLIST_TITLE} sub={checklistSub(data, alert !== '')} />
      {alert ? (
        <p role="alert" className="set-alert">
          {alert}
        </p>
      ) : (
        <PausedBy a={ap} />
      )}
      <Checklist data={data} again={data.state === 'ready'} unsafe={alert !== ''} />
    </div>
  );
}
