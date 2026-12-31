import {
  isValidRuc,
  isValidSeriesCodeForType,
  MAX_CORRELATIVO,
  Money,
  NUMBERING_MODES,
  normalizeSeriesCode,
  VOUCHER_TYPES,
} from '@gestion-comercial/domain';
import { z } from 'zod';
import { MoneyStringSchema } from './common.js';

export const TaxRegimeSchema = z.enum(['nrus', 'rer', 'mype_tributario', 'general']);
export const VoucherTypeSchema = z.enum(VOUCHER_TYPES);
export const NumberingModeSchema = z.enum(NUMBERING_MODES);
export const TaxKindSchema = z.enum(['igv']);
export const LegalThresholdKindSchema = z.enum(['banking_law', 'unidentified_boleta', 'uit']);
export const AuditActionSchema = z.enum(['create', 'update', 'delete', 'revert']);

export const IsoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ingresa una fecha válida (AAAA-MM-DD).');

function isSafeLogoUrl(value: string): boolean {
  if (value === '') {
    return true;
  }
  if (value.startsWith('/') && !value.startsWith('//')) {
    return true;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') {
      return true;
    }
    const runtimeEnv = (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env
      ?.NODE_ENV;
    return parsed.protocol === 'http:' && runtimeEnv !== 'production';
  } catch {
    return false;
  }
}

export const SafeLogoUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(isSafeLogoUrl, 'La URL del logo debe usar https:// o ser una ruta relativa segura.');

export const OrganizationConfigResponseSchema = z.object({
  id: z.string().uuid(),
  legalName: z.string(),
  tradeName: z.string().nullable(),
  ruc: z.string(),
  taxRegime: TaxRegimeSchema,
  establishmentCode: z.string(),
  economicActivity: z.string().nullable(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  logoUrl: z.string().nullable(),
  defaultVoucherType: VoucherTypeSchema,
  isSetupComplete: z.boolean(),
  updatedAt: z.string().nullable(),
});

export const UpdateOrganizationConfigBodySchema = z.object({
  legalName: z.string().trim().min(2, 'La razón social es obligatoria.').max(200),
  tradeName: z.string().trim().max(200).nullable().optional(),
  ruc: z
    .string()
    .trim()
    .refine(
      (value) => isValidRuc(value),
      'El RUC no es válido según SUNAT (11 dígitos y dígito verificador).',
    ),
  taxRegime: TaxRegimeSchema,
  establishmentCode: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'El código de establecimiento debe tener 4 dígitos (ej. 0000).')
    .optional(),
  economicActivity: z.string().trim().max(200).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z
    .union([z.string().trim().email('Ingresa un correo válido.'), z.literal('')])
    .nullable()
    .optional(),
  logoUrl: SafeLogoUrlSchema.nullable().optional(),
  defaultVoucherType: VoucherTypeSchema.optional(),
  reason: z.string().trim().max(300).optional(),
});

export const VoucherSeriesSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  voucherType: VoucherTypeSchema,
  series: z.string(),
  numberingMode: NumberingModeSchema,
  startingCorrelativo: z.number().int(),
  lastUsedCorrelativo: z.number().int(),
  nextCorrelativo: z.number().int(),
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  externalSystem: z.string().nullable(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string().nullable(),
});

export const VoucherSeriesListResponseSchema = z.object({
  items: z.array(VoucherSeriesSchema),
});

export const CreateVoucherSeriesBodySchema = z
  .object({
    voucherType: VoucherTypeSchema,
    series: z
      .string()
      .trim()
      .transform((value) => normalizeSeriesCode(value))
      .refine(
        (value) => /^[A-Z0-9]{4}$/.test(value),
        'La serie debe tener exactamente 4 caracteres (ej. F001 o B001).',
      ),
    numberingMode: NumberingModeSchema.default('auto'),
    startingCorrelativo: z.number().int().min(1).max(MAX_CORRELATIVO).optional(),
    lastUsedCorrelativo: z.number().int().min(0).max(MAX_CORRELATIVO).optional(),
    validFrom: IsoDateSchema.optional(),
    isDefault: z.boolean().default(false),
    externalSystem: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (!isValidSeriesCodeForType(data.voucherType, data.series)) {
      const expected =
        data.voucherType === '01'
          ? 'comenzar con F (ej. F001)'
          : data.voucherType === '03'
            ? 'comenzar con B (ej. B001)'
            : 'comenzar con F o B';
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['series'],
        message: `La serie para este tipo de comprobante debe ${expected} o tener 4 dígitos físicos.`,
      });
    }

    const start = data.startingCorrelativo ?? 1;
    if (data.lastUsedCorrelativo !== undefined && data.lastUsedCorrelativo < start - 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lastUsedCorrelativo'],
        message: `El último número usado no puede ser menor a ${start - 1}.`,
      });
    }
  });

export const UpdateVoucherSeriesBodySchema = z
  .object({
    numberingMode: NumberingModeSchema.optional(),
    lastUsedCorrelativo: z.number().int().min(0).max(MAX_CORRELATIVO).optional(),
    isDefault: z.boolean().optional(),
    externalSystem: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.lastUsedCorrelativo !== undefined) {
      if (!data.reason || data.reason.trim().length < 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['reason'],
          message: 'Debes indicar el motivo al ajustar el último número usado.',
        });
      }
    }
  });

export const CloseVoucherSeriesBodySchema = z.object({
  validTo: IsoDateSchema.optional(),
  reason: z.string().trim().min(3, 'Debes indicar el motivo del cierre de la serie.').max(300),
});

export const TaxRateSchema = z.object({
  id: z.string().uuid(),
  kind: TaxKindSchema,
  rate: z.string(),
  percentageLabel: z.string(),
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  legalReference: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

export const TaxRateListResponseSchema = z.object({
  items: z.array(TaxRateSchema),
});

export const CreateTaxRateBodySchema = z.object({
  kind: TaxKindSchema.default('igv'),
  rate: z
    .string()
    .trim()
    .regex(
      /^0\.\d{1,4}$/,
      'La tasa debe expresarse en decimal entre 0.0000 y 0.9999 (ej. 0.1800).',
    ),
  validFrom: IsoDateSchema,
  legalReference: z
    .string()
    .trim()
    .min(3, 'Indica la norma legal o motivo del cambio de tasa.')
    .max(300),
});

export const LegalThresholdSchema = z.object({
  id: z.string().uuid(),
  kind: LegalThresholdKindSchema,
  amount: z.string(),
  currency: z.enum(['PEN', 'USD']),
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  legalReference: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

export const LegalThresholdListResponseSchema = z.object({
  items: z.array(LegalThresholdSchema),
});

export const CreateLegalThresholdBodySchema = z.object({
  kind: LegalThresholdKindSchema,
  amount: MoneyStringSchema.refine((value) => {
    try {
      return Money.fromString(value).isPositive();
    } catch {
      return false;
    }
  }, 'El monto del tope debe ser mayor a cero.'),
  currency: z.enum(['PEN', 'USD']).default('PEN'),
  validFrom: IsoDateSchema,
  legalReference: z
    .string()
    .trim()
    .min(3, 'Indica la norma legal o motivo del cambio de tope.')
    .max(300),
});

export const ConfigAuditLogItemSchema = z.object({
  id: z.string().uuid(),
  entityType: z.string(),
  entityId: z.string().uuid(),
  action: AuditActionSchema,
  changes: z.record(z.string(), z.unknown()),
  reason: z.string().nullable(),
  changedAt: z.string(),
  changedBy: z.string().uuid(),
  changedByName: z.string(),
  canRevert: z.boolean(),
});

export const ListAuditLogQuerySchema = z.object({
  entityType: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
});

export const ListAuditLogResponseSchema = z.object({
  items: z.array(ConfigAuditLogItemSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
});

export const RevertAuditLogBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export type OrganizationConfigResponse = z.infer<typeof OrganizationConfigResponseSchema>;
export type UpdateOrganizationConfigBody = z.infer<typeof UpdateOrganizationConfigBodySchema>;
export type VoucherSeries = z.infer<typeof VoucherSeriesSchema>;
export type VoucherSeriesListResponse = z.infer<typeof VoucherSeriesListResponseSchema>;
export type CreateVoucherSeriesBody = z.infer<typeof CreateVoucherSeriesBodySchema>;
export type UpdateVoucherSeriesBody = z.infer<typeof UpdateVoucherSeriesBodySchema>;
export type CloseVoucherSeriesBody = z.infer<typeof CloseVoucherSeriesBodySchema>;
export type TaxRate = z.infer<typeof TaxRateSchema>;
export type TaxRateListResponse = z.infer<typeof TaxRateListResponseSchema>;
export type CreateTaxRateBody = z.infer<typeof CreateTaxRateBodySchema>;
export type LegalThreshold = z.infer<typeof LegalThresholdSchema>;
export type LegalThresholdListResponse = z.infer<typeof LegalThresholdListResponseSchema>;
export type CreateLegalThresholdBody = z.infer<typeof CreateLegalThresholdBodySchema>;
export type ConfigAuditLogItem = z.infer<typeof ConfigAuditLogItemSchema>;
export type ListAuditLogQuery = z.infer<typeof ListAuditLogQuerySchema>;
export type ListAuditLogResponse = z.infer<typeof ListAuditLogResponseSchema>;
export type RevertAuditLogBody = z.infer<typeof RevertAuditLogBodySchema>;
