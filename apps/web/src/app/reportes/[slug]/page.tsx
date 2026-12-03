'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Card, CardContent, CardHeader, CardTitle } from '@gestion-comercial/ui-web';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AppShell } from '../../../components/app-shell';
import { isReportSlug } from '../../../components/reports/report-catalog';
import { ReportDetailView } from '../../../components/reports/report-detail-view';

export default function ReportDetailPage() {
  const params = useParams<{ slug: string }>();
  const slug = typeof params?.slug === 'string' ? params.slug : '';

  return (
    <AppShell>
      {(me) =>
        isReportSlug(slug) ? (
          <ReportDetailView me={me} slug={slug} />
        ) : (
          <Card className="mx-auto max-w-xl">
            <CardHeader>
              <CardTitle>Reporte no encontrado</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                El reporte que buscaste no existe en el menú predefinido.
              </p>
              <Link
                href="/reportes"
                className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
              >
                {UI_COPY.reports.backToReportsButton}
              </Link>
            </CardContent>
          </Card>
        )
      }
    </AppShell>
  );
}
