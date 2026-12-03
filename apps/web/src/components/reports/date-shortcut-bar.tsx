'use client';

import { REPORT_PRESET_LABELS, UI_COPY } from '@gestion-comercial/copy';
import type { ReportDatePreset } from '@gestion-comercial/domain';
import { Button, Input, Label } from '@gestion-comercial/ui-web';

const QUICK_PRESETS: Array<Exclude<ReportDatePreset, 'custom'>> = [
  'today',
  'yesterday',
  'this_month',
  'last_month',
];

export interface ReportDateSelection {
  preset: ReportDatePreset;
  from: string;
  to: string;
}

interface DateShortcutBarProps {
  value: ReportDateSelection;
  onChange: (next: ReportDateSelection) => void;
}

export function DateShortcutBar({ value, onChange }: DateShortcutBarProps) {
  function handlePresetClick(preset: Exclude<ReportDatePreset, 'custom'>) {
    onChange({
      preset,
      from: value.from,
      to: value.to,
    });
  }

  function handleCustomDateChange(field: 'from' | 'to', nextDate: string) {
    onChange({
      preset: 'custom',
      from: field === 'from' ? nextDate : value.from,
      to: field === 'to' ? nextDate : value.to,
    });
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-sm font-semibold text-foreground">
          {UI_COPY.reports.periodLabel}:
        </span>
        {QUICK_PRESETS.map((preset) => {
          const active = value.preset === preset;
          return (
            <Button
              key={preset}
              type="button"
              variant={active ? 'default' : 'outline'}
              onClick={() => handlePresetClick(preset)}
              data-testid={`report-preset-${preset}`}
              className="min-h-11 px-3.5 text-sm font-semibold"
            >
              {REPORT_PRESET_LABELS[preset]}
            </Button>
          );
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 sm:max-w-md">
        <div className="space-y-1">
          <Label htmlFor="report-date-from">{UI_COPY.reports.fromDateLabel}</Label>
          <Input
            id="report-date-from"
            type="date"
            value={value.from}
            onChange={(e) => handleCustomDateChange('from', e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="report-date-to">{UI_COPY.reports.toDateLabel}</Label>
          <Input
            id="report-date-to"
            type="date"
            value={value.to}
            onChange={(e) => handleCustomDateChange('to', e.target.value)}
          />
        </div>
      </div>
    </div>
  );
}
