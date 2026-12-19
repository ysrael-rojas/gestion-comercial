import { assertValidMoneyString, DOCUMENT_STATUSES } from '@gestion-comercial/domain';
import { z } from 'zod';

export const DocumentStatusSchema = z.enum(DOCUMENT_STATUSES);
export type DocumentStatus = z.infer<typeof DocumentStatusSchema>;

export const MoneyStringSchema = z
  .string()
  .trim()
  .regex(/^-?\d+(\.\d{1,2})?$/, 'Importe inválido')
  .refine((val) => {
    try {
      assertValidMoneyString(val);
      return true;
    } catch {
      return false;
    }
  }, 'Importe numérico inválido');

export const SortDirSchema = z.enum(['asc', 'desc']);
export type SortDir = z.infer<typeof SortDirSchema>;

export const CursorPageQuerySchema = z.object({
  cursor: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  instance: z.string().optional(),
  openSessionId: z.string().uuid().optional(),
  errors: z
    .array(
      z.object({
        path: z.string(),
        message: z.string(),
      }),
    )
    .optional(),
});

export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;
export type CursorPageQuery = z.infer<typeof CursorPageQuerySchema>;
