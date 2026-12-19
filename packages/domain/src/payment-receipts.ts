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

export interface BatchAllocationTarget {
  obligationId: string;
  amount: string;
}

export interface BatchPartAllocationCell {
  partIndex: number;
  obligationId: string;
  allocatedAmount: string;
}

/**
 * Distributes 1..N payment parts across 1..M obligation targets deterministically
 * using exact Decimal arithmetic so every part sum and every obligation sum matches.
 */
export function distributePartsAcrossAllocations(
  partAmounts: ReadonlyArray<string>,
  targets: ReadonlyArray<BatchAllocationTarget>,
): BatchPartAllocationCell[] {
  if (partAmounts.length === 0) {
    throw new RangeError('At least one payment part is required.');
  }
  if (targets.length === 0) {
    throw new RangeError('At least one allocation target is required.');
  }

  let totalParts = Money.zero();
  const partsLeft = partAmounts.map((raw, idx) => {
    const m = Money.fromString(raw);
    if (!m.isPositive()) {
      throw new RangeError(`Payment part #${idx + 1} must be greater than zero.`);
    }
    totalParts = totalParts.add(m);
    return m;
  });

  let totalTargets = Money.zero();
  const seenIds = new Set<string>();
  const targetsLeft = targets.map((t) => {
    if (seenIds.has(t.obligationId)) {
      throw new RangeError(`Duplicate obligationId in targets: ${t.obligationId}`);
    }
    seenIds.add(t.obligationId);
    const m = Money.fromString(t.amount);
    if (!m.isPositive()) {
      throw new RangeError(`Target amount for obligation ${t.obligationId} must be positive.`);
    }
    totalTargets = totalTargets.add(m);
    return { obligationId: t.obligationId, left: m };
  });

  if (!totalParts.equals(totalTargets)) {
    throw new RangeError(
      `Payment parts total (${totalParts.toFixed()}) must equal allocations total (${totalTargets.toFixed()}).`,
    );
  }

  const cells: BatchPartAllocationCell[] = [];
  let pIdx = 0;
  let tIdx = 0;

  while (pIdx < partsLeft.length && tIdx < targetsLeft.length) {
    const pLeft = partsLeft[pIdx];
    const target = targetsLeft[tIdx];
    if (!pLeft || !target) break;

    if (!pLeft.isPositive()) {
      pIdx += 1;
      continue;
    }
    if (!target.left.isPositive()) {
      tIdx += 1;
      continue;
    }

    const allocated = pLeft.lte(target.left) ? pLeft : target.left;
    cells.push({
      partIndex: pIdx,
      obligationId: target.obligationId,
      allocatedAmount: allocated.toFixed(),
    });

    partsLeft[pIdx] = pLeft.sub(allocated);
    target.left = target.left.sub(allocated);

    if (!partsLeft[pIdx]?.isPositive()) {
      pIdx += 1;
    }
    if (!target.left.isPositive()) {
      tIdx += 1;
    }
  }

  return cells;
}
