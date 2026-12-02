'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { CashBoxSetupStep } from '../../../components/config/cash-box-setup-step';
import { ConfigLayout } from '../../../components/config/config-layout';
import { RecentChangesPanel } from '../../../components/config/recent-changes-panel';

export default function ConfigAccountsPage() {
  return (
    <ConfigLayout>
      {(_me, readOnly) => (
        <div className="space-y-6">
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-slate-900">{UI_COPY.accounts.title}</h2>
            <p className="text-sm text-slate-700">{UI_COPY.accounts.subtitle}</p>
          </div>

          <CashBoxSetupStep readOnly={readOnly} />

          <RecentChangesPanel entityType="account" readOnly={readOnly} />
        </div>
      )}
    </ConfigLayout>
  );
}
