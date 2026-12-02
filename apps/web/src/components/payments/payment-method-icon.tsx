import type { PaymentMethod } from '@gestion-comercial/domain';
import {
  Banknote,
  Clock,
  CreditCard,
  FileCheck2,
  Landmark,
  Smartphone,
  Wallet,
} from 'lucide-react';

export function PaymentMethodIcon({
  method,
  className = 'h-5 w-5',
}: {
  method: PaymentMethod;
  className?: string;
}) {
  switch (method) {
    case '008':
    case '009':
      return <Banknote className={className} aria-hidden="true" />;
    case 'yape':
    case 'plin':
      return <Smartphone className={className} aria-hidden="true" />;
    case '005':
    case '006':
      return <CreditCard className={className} aria-hidden="true" />;
    case '001':
    case '003':
      return <Landmark className={className} aria-hidden="true" />;
    case '007':
      return <FileCheck2 className={className} aria-hidden="true" />;
    case '013':
      return <Clock className={className} aria-hidden="true" />;
    case '014':
      return <Wallet className={className} aria-hidden="true" />;
  }
}
