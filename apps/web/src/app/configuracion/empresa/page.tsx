'use client';

import { ConfigLayout } from '../../../components/config/config-layout';
import { OrganizationProfileStep } from '../../../components/config/organization-profile-step';
import { RecentChangesPanel } from '../../../components/config/recent-changes-panel';

export default function ConfigCompanyPage() {
  return (
    <ConfigLayout>
      {(_me, readOnly) => (
        <div className="space-y-6">
          <OrganizationProfileStep readOnly={readOnly} />
          <RecentChangesPanel entityType="organization" readOnly={readOnly} />
        </div>
      )}
    </ConfigLayout>
  );
}
