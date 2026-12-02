'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { ConfigLayout } from '../../../components/config/config-layout';
import { PaymentMethodsSetupStep } from '../../../components/config/payment-methods-setup-step';
import { RecentChangesPanel } from '../../../components/config/recent-changes-panel';

export default function ConfigPaymentMethodsPage() {
  return (
    <ConfigLayout>
      {(_me, readOnly) => (
        <div className="space-y-6">
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-foreground">{UI_COPY.nav.paymentMethods}</h2>
            <p className="text-sm text-muted-foreground">
              {UI_COPY.config.overview.paymentMethodsDescription}
            </p>
          </div>

          <PaymentMethodsSetupStep readOnly={readOnly} />

          <RecentChangesPanel entityType="payment_method_configs" readOnly={readOnly} />
        </div>
      )}
    </ConfigLayout>
  );
}
