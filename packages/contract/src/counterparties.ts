import {
  COUNTERPARTY_DOCUMENT_TYPES,
  type CounterpartyDocumentType,
  isValidCounterpartyDocument,
} from '@gestion-comercial/domain';
import { z } from 'zod';
import { SortDirSchema } from './common.js';

export const CounterpartyDocumentTypeSchema = z.enum(COUNTERPARTY_DOCUMENT_TYPES);
export const CounterpartyRoleFilterSchema = z.enum(['customer', 'supplier']);

export const DOCUMENT_VALIDATION_ERROR_MESSAGES: Record<CounterpartyDocumentType, string> = {
  '6': 'El RUC tiene 11 dígitos y termina en dígito verificador. Revisa el último número.',
  '1': 'El DNI debe tener exactamente 8 dígitos numéricos.',
  '4': 'El carné de extranjería debe tener entre 6 y 12 caracteres alfanuméricos.',
  '7': 'El pasaporte debe tener entre 5 y 12 caracteres alfanuméricos.',
  '0': 'Ingresa un número de documento válido.',
};

const OptionalTrimmedStringSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

const OptionalEmailSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine(
    (value) => value === undefined || value === null || z.string().email().safeParse(value).success,
    'Ingresa un correo electrónico válido.',
  );

export const CounterpartySchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  isCustomer: z.boolean(),
  isSupplier: z.boolean(),
  documentType: CounterpartyDocumentTypeSchema,
  documentNumber: z.string(),
  legalName: z.string(),
  tradeName: z.string().nullable(),
  address: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  paymentTermsDays: z.number().int().min(0),
  isActive: z.boolean(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().uuid().nullable(),
});

export const CounterpartySortBySchema = z.enum([
  'legalName',
  'documentNumber',
  'isActive',
  'createdAt',
]);

export const ListCounterpartiesQuerySchema = z.object({
  role: CounterpartyRoleFilterSchema.optional(),
  q: z.string().trim().max(120).optional(),
  activeOnly: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  sortBy: CounterpartySortBySchema.optional(),
  sortDir: SortDirSchema.optional(),
});

export const ListCounterpartiesResponseSchema = z.object({
  items: z.array(CounterpartySchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
});

export const CreateCounterpartyBodySchema = z
  .object({
    isCustomer: z.boolean().default(false),
    isSupplier: z.boolean().default(false),
    documentType: CounterpartyDocumentTypeSchema,
    documentNumber: z.string().trim().min(1, 'Ingresa el número de documento.').max(20),
    legalName: z.string().trim().min(2, 'Ingresa el nombre o razón social.').max(200),
    tradeName: OptionalTrimmedStringSchema,
    address: OptionalTrimmedStringSchema,
    email: OptionalEmailSchema,
    phone: OptionalTrimmedStringSchema,
    paymentTermsDays: z.coerce
      .number()
      .int('El plazo de pago debe ser un número entero de días.')
      .min(0, 'El plazo de pago no puede ser negativo.')
      .max(365, 'El plazo máximo permitido es 365 días.')
      .default(0),
    unifyIfExists: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.isCustomer && !data.isSupplier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['isCustomer'],
        message: 'Debes marcar al menos Cliente o Proveedor.',
      });
    }

    if (!isValidCounterpartyDocument(data.documentType, data.documentNumber)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['documentNumber'],
        message: DOCUMENT_VALIDATION_ERROR_MESSAGES[data.documentType],
      });
    }
  });

export const UpdateCounterpartyBodySchema = z
  .object({
    isCustomer: z.boolean().optional(),
    isSupplier: z.boolean().optional(),
    documentType: CounterpartyDocumentTypeSchema.optional(),
    documentNumber: z.string().trim().min(1, 'Ingresa el número de documento.').max(20).optional(),
    legalName: z.string().trim().min(2, 'Ingresa el nombre o razón social.').max(200).optional(),
    tradeName: OptionalTrimmedStringSchema,
    address: OptionalTrimmedStringSchema,
    email: OptionalEmailSchema,
    phone: OptionalTrimmedStringSchema,
    paymentTermsDays: z.coerce
      .number()
      .int('El plazo de pago debe ser un número entero de días.')
      .min(0, 'El plazo de pago no puede ser negativo.')
      .max(365, 'El plazo máximo permitido es 365 días.')
      .optional(),
    isActive: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.isCustomer === false && data.isSupplier === false) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['isCustomer'],
        message: 'El registro debe mantenerse al menos como cliente o como proveedor.',
      });
    }

    if (data.documentType !== undefined && data.documentNumber !== undefined) {
      if (!isValidCounterpartyDocument(data.documentType, data.documentNumber)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['documentNumber'],
          message: DOCUMENT_VALIDATION_ERROR_MESSAGES[data.documentType],
        });
      }
    }
  });

export type Counterparty = z.infer<typeof CounterpartySchema>;
export type CounterpartyRoleFilter = z.infer<typeof CounterpartyRoleFilterSchema>;
export type ListCounterpartiesQuery = z.infer<typeof ListCounterpartiesQuerySchema>;
export type ListCounterpartiesResponse = z.infer<typeof ListCounterpartiesResponseSchema>;
export type CreateCounterpartyBody = z.infer<typeof CreateCounterpartyBodySchema>;
export type UpdateCounterpartyBody = z.infer<typeof UpdateCounterpartyBodySchema>;
