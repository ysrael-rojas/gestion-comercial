'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { ConfigLayout } from '../../../components/config/config-layout';
import { RecentChangesPanel } from '../../../components/config/recent-changes-panel';
import { VoucherSeriesSetupStep } from '../../../components/config/voucher-series-setup-step';

export default function ConfigVouchersPage() {
  return (
    <ConfigLayout>
      {(_me, readOnly) => (
        <div className="space-y-6">
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-foreground">{UI_COPY.config.vouchers.title}</h2>
            <p className="text-sm text-muted-foreground">{UI_COPY.config.vouchers.subtitle}</p>
          </div>

          <VoucherSeriesSetupStep readOnly={readOnly} />

          <RecentChangesPanel entityType="voucher_series" readOnly={readOnly} />
        </div>
      )}
    </ConfigLayout>
  );
}
