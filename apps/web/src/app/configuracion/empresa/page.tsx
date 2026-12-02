'use client';

import { TAX_REGIME_LABELS, UI_COPY, VOUCHER_TYPE_LABELS } from '@gestion-comercial/copy';
import { isValidRuc } from '@gestion-comercial/domain';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  Separator,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ConfigLayout } from '../../../components/config/config-layout';
import { RecentChangesPanel } from '../../../components/config/recent-changes-panel';
import {
  fetchOrganizationConfig,
  type OrganizationConfigResponse,
  saveOrganizationConfig,
} from '../../../lib/api';

type TaxRegimeKey = OrganizationConfigResponse['taxRegime'];
type VoucherTypeKey = OrganizationConfigResponse['defaultVoucherType'];

function OrganizationForm({ readOnly }: { readOnly: boolean }) {
  const queryClient = useQueryClient();
  const orgQuery = useQuery({
    queryKey: ['config', 'organization'],
    queryFn: fetchOrganizationConfig,
  });

  const [legalName, setLegalName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [ruc, setRuc] = useState('');
  const [taxRegime, setTaxRegime] = useState<TaxRegimeKey>('mype_tributario');
  const [establishmentCode, setEstablishmentCode] = useState('0000');
  const [economicActivity, setEconomicActivity] = useState('');
  const [defaultVoucherType, setDefaultVoucherType] = useState<VoucherTypeKey>('03');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  useEffect(() => {
    const data = orgQuery.data;
    if (!data) return;
    setLegalName(data.legalName);
    setTradeName(data.tradeName ?? '');
    setRuc(data.ruc);
    setTaxRegime(data.taxRegime);
    setEstablishmentCode(data.establishmentCode);
    setEconomicActivity(data.economicActivity ?? '');
    setDefaultVoucherType(data.defaultVoucherType);
    setAddress(data.address ?? '');
    setPhone(data.phone ?? '');
    setEmail(data.email ?? '');
  }, [orgQuery.data]);

  const mutation = useMutation({
    mutationFn: saveOrganizationConfig,
    onSuccess: async () => {
      setFeedback({ tone: 'success', text: UI_COPY.config.company.saveSuccess });
      await queryClient.invalidateQueries({ queryKey: ['config'] });
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No pudimos guardar los datos.',
      });
    },
  });

  const trimmedRuc = ruc.trim();
  const rucValid = trimmedRuc.length > 0 && isValidRuc(trimmedRuc);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFeedback(null);

    if (!rucValid) {
      setFeedback({ tone: 'error', text: UI_COPY.config.company.rucInvalidHint });
      return;
    }

    mutation.mutate({
      legalName: legalName.trim(),
      tradeName: tradeName.trim() || null,
      ruc: trimmedRuc,
      taxRegime,
      establishmentCode: establishmentCode.trim() || '0000',
      economicActivity: economicActivity.trim() || null,
      defaultVoucherType,
      address: address.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
    });
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-5">
        <CardHeader>
          <CardTitle className="text-lg">
            <h2>{UI_COPY.config.company.title}</h2>
          </CardTitle>
          <CardDescription>{UI_COPY.config.company.subtitle}</CardDescription>
        </CardHeader>

        <Separator />

        <CardContent>
          {orgQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando datos de tu empresa...</p>
          ) : orgQuery.error ? (
            <Alert tone="error">No pudimos cargar los datos de tu empresa.</Alert>
          ) : (
            <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
              {feedback ? (
                <div className="sm:col-span-2">
                  <Alert tone={feedback.tone}>{feedback.text}</Alert>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="org-legal-name">{UI_COPY.config.company.legalNameLabel}</Label>
                <Input
                  id="org-legal-name"
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  disabled={readOnly}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="org-trade-name">{UI_COPY.config.company.tradeNameLabel}</Label>
                <Input
                  id="org-trade-name"
                  value={tradeName}
                  onChange={(e) => setTradeName(e.target.value)}
                  disabled={readOnly}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="org-ruc">{UI_COPY.config.company.rucLabel}</Label>
                <Input
                  id="org-ruc"
                  value={ruc}
                  maxLength={11}
                  inputMode="numeric"
                  aria-invalid={trimmedRuc.length > 0 && !rucValid}
                  onChange={(e) => setRuc(e.target.value)}
                  disabled={readOnly}
                  required
                />
                {trimmedRuc.length > 0 ? (
                  <p
                    className={`flex items-center gap-1 text-xs font-medium ${
                      rucValid ? 'text-emerald-800' : 'text-destructive'
                    }`}
                  >
                    {rucValid ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                    <span>
                      {rucValid
                        ? UI_COPY.config.company.rucValidHint
                        : UI_COPY.config.company.rucInvalidHint}
                    </span>
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="org-tax-regime">{UI_COPY.config.company.taxRegimeLabel}</Label>
                <Select
                  id="org-tax-regime"
                  value={taxRegime}
                  onChange={(e) => setTaxRegime(e.target.value as TaxRegimeKey)}
                  disabled={readOnly}
                >
                  {(Object.keys(TAX_REGIME_LABELS) as TaxRegimeKey[]).map((key) => (
                    <option key={key} value={key}>
                      {TAX_REGIME_LABELS[key]}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="org-establishment">
                  {UI_COPY.config.company.establishmentCodeLabel}
                </Label>
                <Input
                  id="org-establishment"
                  value={establishmentCode}
                  maxLength={4}
                  onChange={(e) => setEstablishmentCode(e.target.value)}
                  disabled={readOnly}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="org-default-voucher">
                  {UI_COPY.config.company.defaultVoucherTypeLabel}
                </Label>
                <Select
                  id="org-default-voucher"
                  value={defaultVoucherType}
                  onChange={(e) => setDefaultVoucherType(e.target.value as VoucherTypeKey)}
                  disabled={readOnly}
                >
                  <option value="03">{VOUCHER_TYPE_LABELS['03']} (03)</option>
                  <option value="01">{VOUCHER_TYPE_LABELS['01']} (01)</option>
                  <option value="12">{VOUCHER_TYPE_LABELS['12']} (12)</option>
                </Select>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="org-activity">{UI_COPY.config.company.economicActivityLabel}</Label>
                <Input
                  id="org-activity"
                  value={economicActivity}
                  onChange={(e) => setEconomicActivity(e.target.value)}
                  disabled={readOnly}
                />
              </div>

              <Separator className="my-1 sm:col-span-2" />

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="org-address">{UI_COPY.config.company.addressLabel}</Label>
                <Input
                  id="org-address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  disabled={readOnly}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="org-phone">{UI_COPY.config.company.phoneLabel}</Label>
                <Input
                  id="org-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={readOnly}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="org-email">{UI_COPY.config.company.emailLabel}</Label>
                <Input
                  id="org-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={readOnly}
                />
              </div>

              {!readOnly ? (
                <div className="sm:col-span-2">
                  <Button type="submit" disabled={mutation.isPending} className="w-full sm:w-auto">
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {mutation.isPending
                        ? UI_COPY.config.company.savingButton
                        : UI_COPY.config.company.saveButton}
                    </span>
                  </Button>
                </div>
              ) : null}
            </form>
          )}
        </CardContent>
      </Card>

      <RecentChangesPanel entityType="organization" readOnly={readOnly} />
    </div>
  );
}

export default function ConfigCompanyPage() {
  return <ConfigLayout>{(_me, readOnly) => <OrganizationForm readOnly={readOnly} />}</ConfigLayout>;
}
