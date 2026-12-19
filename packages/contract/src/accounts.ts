import {
  ACCOUNT_KINDS,
  CURRENCIES,
  isValidCci,
  LEDGER_DIRECTIONS,
  LEDGER_SOURCE_TYPES,
  Money,
  normalizeCci,
} from '@gestion-comercial/domain';
import { z } from 'zod';
import { MoneyStringSchema, SortDirSchema } from './common.js';
import { IsoDateSchema } from './config.js';

export const AccountKindSchema = z.enum(ACCOUNT_KINDS);
export const CurrencySchema = z.enum(CURRENCIES);
export const LedgerDirectionSchema = z.enum(LEDGER_DIRECTIONS);
export const LedgerSourceTypeSchema = z.enum(LEDGER_SOURCE_TYPES);

const OptionalCciInputSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const normalized = normalizeCci(value);
    return normalized.length > 0 ? normalized : null;
  })
  .refine(
    (value) => value === undefined || value === null || isValidCci(value),
    'El CCI debe tener exactamente 20 dígitos numéricos.',
  );

export const NonNegativeMoneyStringSchema = MoneyStringSchema.refine(
  (value) => Money.fromString(value).gte(Money.fromString('0.00')),
  'El saldo inicial no puede ser negativo.',
);

export const PositiveMoneyStringSchema = MoneyStringSchema.refine(
  (value) => Money.fromString(value).gt(Money.fromString('0.00')),
  'El importe debe ser mayor a cero.',
);

export const AccountWithBalanceSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  kind: AccountKindSchema,
  name: z.string(),
  bankName: z.string().nullable(),
  accountNumber: z.string().nullable(),
  cci: z.string().nullable(),
  currency: CurrencySchema,
  openingBalance: z.string(),
  balance: z.string(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

export const AccountListResponseSchema = z.object({
  items: z.array(AccountWithBalanceSchema),
  asOf: z.string(),
});

export const CreateAccountBodySchema = z.object({
  kind: AccountKindSchema,
  name: z.string().trim().min(2, 'Ingresa un nombre para la cuenta o caja.').max(120),
  bankName: z.string().trim().max(120).nullable().optional(),
  accountNumber: z.string().trim().max(60).nullable().optional(),
  cci: OptionalCciInputSchema,
  currency: CurrencySchema.default('PEN'),
  openingBalance: NonNegativeMoneyStringSchema.default('0.00'),
});

export const UpdateAccountBodySchema = z.object({
  name: z.string().trim().min(2, 'Ingresa un nombre para la cuenta o caja.').max(120).optional(),
  bankName: z.string().trim().max(120).nullable().optional(),
  accountNumber: z.string().trim().max(60).nullable().optional(),
  cci: OptionalCciInputSchema,
  isActive: z.boolean().optional(),
});

export const LedgerEntrySchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  accountId: z.string().uuid(),
  accountName: z.string(),
  accountKind: AccountKindSchema,
  direction: LedgerDirectionSchema,
  amount: z.string(),
  currency: CurrencySchema,
  occurredAt: z.string(),
  businessDate: IsoDateSchema,
  sourceType: LedgerSourceTypeSchema,
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  createdByName: z.string(),
});

export const LedgerEntrySortBySchema = z.enum([
  'occurredAt',
  'businessDate',
  'amount',
  'direction',
]);

export const ListLedgerEntriesQuerySchema = z.object({
  accountId: z.string().uuid().optional(),
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  sortBy: LedgerEntrySortBySchema.optional(),
  sortDir: SortDirSchema.optional(),
});

export const ListLedgerEntriesResponseSchema = z.object({
  items: z.array(LedgerEntrySchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
  asOf: z.string(),
});

export const CreateLedgerEntryBodySchema = z.object({
  accountId: z.string().uuid('Selecciona una cuenta válida.'),
  direction: LedgerDirectionSchema,
  amount: PositiveMoneyStringSchema,
  occurredAt: z.string().datetime({ message: 'Fecha y hora inválidas.' }).optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export type AccountWithBalance = z.infer<typeof AccountWithBalanceSchema>;
export type AccountListResponse = z.infer<typeof AccountListResponseSchema>;
export type CreateAccountBody = z.infer<typeof CreateAccountBodySchema>;
export type UpdateAccountBody = z.infer<typeof UpdateAccountBodySchema>;
export type LedgerEntry = z.infer<typeof LedgerEntrySchema>;
export type ListLedgerEntriesQuery = z.infer<typeof ListLedgerEntriesQuerySchema>;
export type ListLedgerEntriesResponse = z.infer<typeof ListLedgerEntriesResponseSchema>;
export type CreateLedgerEntryBody = z.infer<typeof CreateLedgerEntryBodySchema>;
