'use client';

import { ConfigLayout } from '../../../components/config/config-layout';
import { RecentChangesPanel } from '../../../components/config/recent-changes-panel';
import { TeamUsersPanel } from '../../../components/config/team-users-panel';

export default function ConfigUsersPage() {
  return (
    <ConfigLayout>
      {(me, readOnly) => (
        <div className="space-y-6">
          <TeamUsersPanel readOnly={readOnly} currentUserId={me.userId} mode="config" />
          <RecentChangesPanel entityType="user_membership" readOnly={readOnly} />
        </div>
      )}
    </ConfigLayout>
  );
}
