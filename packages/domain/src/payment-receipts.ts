import { Money } from './money.js';

export interface FifoPreviewObligation {
  id: string;
  installmentNumber: number;
  dueDate: string;
  remainingAmount: string;
}

export interface FifoAllocationPreviewItem {
  id: string;
  installmentNumber: number;
  dueDate: string;
  allocatedAmount: string;
  remainingAfter: string;
}

export function formatPaymentReceiptNumber(sequenceNumber: number): string {
  if (!Number.isInteger(sequenceNumber) || sequenceNumber < 1) {
    throw new RangeError(
      `Receipt sequenceNumber must be a positive integer, got ${sequenceNumber}`,
    );
  }
  return `RP-${String(sequenceNumber).padStart(6, '0')}`;
}

export function calculateCashChange(
  cashPartAmount: string,
  cashTendered: string,
): { tendered: string; change: string } {
  const partMoney = Money.fromString(cashPartAmount);
  const tenderedMoney = Money.fromString(cashTendered);
  if (tenderedMoney.lt(partMoney)) {
    throw new RangeError(
      `Efectivo recibido (${tenderedMoney.toFixed()}) no puede ser menor al monto en efectivo (${partMoney.toFixed()}).`,
    );
  }
  return {
    tendered: tenderedMoney.toFixed(),
    change: tenderedMoney.sub(partMoney).toFixed(),
  };
}

export function previewFifoAllocations(
  amount: string,
  obligations: ReadonlyArray<FifoPreviewObligation>,
): FifoAllocationPreviewItem[] {
  let left = Money.fromString(amount);
  const result: FifoAllocationPreviewItem[] = [];

  for (const ob of obligations) {
    if (!left.isPositive()) break;
    const rem = Money.fromString(ob.remainingAmount);
    if (!rem.isPositive()) continue;

    const alloc = left.lte(rem) ? left : rem;
    const remAfter = rem.sub(alloc);
    result.push({
      id: ob.id,
      installmentNumber: ob.installmentNumber,
      dueDate: ob.dueDate,
      allocatedAmount: alloc.toFixed(),
      remainingAfter: remAfter.toFixed(),
    });
    left = left.sub(alloc);
  }

  return result;
}
