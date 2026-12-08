'use client';

import { AppShell } from '../../components/app-shell';
import { SetupWizardView } from '../../components/setup/setup-wizard-view';

export default function SetupWizardPage() {
  return <AppShell>{(me) => <SetupWizardView me={me} />}</AppShell>;
}
