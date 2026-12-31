import { z } from 'zod';
import { ProblemDetailsSchema } from '../common.js';
import { ReportTypeSchema } from '../reports.js';

export const ProblemDetailsRefSchema = ProblemDetailsSchema.meta({ id: 'ProblemDetails' });

export const problemResponse = (description: string) => ({
  description,
  content: {
    'application/problem+json': {
      schema: ProblemDetailsRefSchema,
    },
  },
});

export const jsonResponse = (description: string, schema: z.ZodType) => ({
  description,
  content: {
    'application/json': {
      schema,
    },
  },
});

export const secured: Array<Record<string, string[]>> = [{ cookieAuth: [] }, { bearerAuth: [] }];

export const commonErrorResponses = {
  '400': problemResponse('Solicitud inválida o validación fallida'),
  '401': problemResponse('No autenticado'),
  '403': problemResponse('Sin organización activa o permiso denegado'),
  '409': problemResponse('Conflicto con el estado actual'),
};

export const uuidPathParam = z.object({
  id: z.string().uuid(),
});

export const reportTypePathParam = z.object({
  reportType: ReportTypeSchema,
});

export const jobIdPathParam = z.object({
  jobId: z.string().uuid(),
});

export const requiredIdempotencyHeader = z.object({
  'idempotency-key': z.string().trim().min(1),
});

export const optionalIdempotencyHeader = z.object({
  'idempotency-key': z.string().min(1).max(128).optional(),
});
