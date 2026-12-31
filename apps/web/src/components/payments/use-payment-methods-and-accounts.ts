'use client';

import {
  getCompatibleAccountKinds,
  type LegalThresholdRuleInput,
  type PaymentMethod,
} from '@gestion-comercial/domain';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import {
  type AccountWithBalance,
  fetchAccounts,
  fetchPaymentMethodsConfig,
  type MeResponse,
  type PaymentMethodConfigItem,
} from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';

export interface DraftPaymentPart {
  key: string;
  method: PaymentMethod;
  amount: string;
  accountId: string;
  referenceNumber: string;
}

export function usePaymentMethodsAndAccounts(params: {
  open: boolean;
  currency: 'PEN' | 'USD';
  isOutgoing: boolean;
  me: MeResponse;
  requiresBankingMethod: boolean;
}) {
  const { open, currency, isOutgoing, me, requiresBankingMethod } = params;
  const canReadAccounts = me.role !== 'seller';

  const methodsQuery = useQuery({
    queryKey: queryKeys.paymentMethodsConfig,
    queryFn: fetchPaymentMethodsConfig,
    enabled: open,
  });

  const accountsQuery = useQuery({
    queryKey: queryKeys.accounts,
    queryFn: () => fetchAccounts(),
    enabled: open && canReadAccounts,
  });

  const bankingThresholds = useMemo<LegalThresholdRuleInput[]>(() => {
    const list: LegalThresholdRuleInput[] = [];
    const bankingPen = methodsQuery.data?.thresholds.bankingLawPen;
    const bankingUsd = methodsQuery.data?.thresholds.bankingLawUsd;
    for (const rule of [bankingPen, bankingUsd]) {
      if (rule) {
        list.push({
          kind: 'banking_law',
          amount: rule.amount,
          currency: rule.currency,
          validFrom: rule.validFrom,
          validTo: rule.validTo,
          legalReference: rule.legalReference,
        });
      }
    }
    return list;
  }, [methodsQuery.data?.thresholds.bankingLawPen, methodsQuery.data?.thresholds.bankingLawUsd]);

  const enabledMethods = useMemo(
    () =>
      (methodsQuery.data?.items ?? [])
        .filter((item) => item.isEnabled && !item.isCreditDeferred && item.method !== '013')
        .sort((a, b) => a.displayOrder - b.displayOrder),
    [methodsQuery.data?.items],
  );

  const activeCurrencyAccounts = useMemo<AccountWithBalance[]>(() => {
    const list = accountsQuery.data?.items ?? [];
    return list.filter((acc) => {
      if (acc.currency.trim() !== currency || !acc.isActive) return false;
      if (isOutgoing && me.role === 'cashier' && acc.kind !== 'cash_box') return false;
      return true;
    });
  }, [accountsQuery.data?.items, currency, isOutgoing, me.role]);

  const compatibleAccountsForMethod = useCallback(
    (method: PaymentMethod): AccountWithBalance[] => {
      const allowed = getCompatibleAccountKinds(method);
      return activeCurrencyAccounts.filter((acc) => allowed.includes(acc.kind));
    },
    [activeCurrencyAccounts],
  );

  const isMethodAvailable = useCallback(
    (item: PaymentMethodConfigItem): boolean => {
      if (requiresBankingMethod && !item.isBankingLawCompliant) {
        return false;
      }
      if (canReadAccounts) {
        return compatibleAccountsForMethod(item.method).length > 0;
      }
      if (isOutgoing && me.role === 'cashier' && !item.isCash) {
        return false;
      }
      return item.hasCompatibleAccount;
    },
    [requiresBankingMethod, canReadAccounts, compatibleAccountsForMethod, isOutgoing, me.role],
  );

  return {
    canReadAccounts,
    methodsQuery,
    accountsQuery,
    bankingThresholds,
    enabledMethods,
    activeCurrencyAccounts,
    compatibleAccountsForMethod,
    isMethodAvailable,
  };
}
