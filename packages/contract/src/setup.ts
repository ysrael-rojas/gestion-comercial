import { z } from 'zod';
import { TaxRegimeSchema } from './config.js';

export const SetupStepStatusSchema = z.object({
  company: z.object({
    completed: z.boolean(),
    legalName: z.string(),
    ruc: z.string(),
    taxRegime: TaxRegimeSchema,
  }),
  cashBox: z.object({
    completed: z.boolean(),
    activeCashBoxCount: z.number().int().nonnegative(),
  }),
  voucherSeries: z.object({
    completed: z.boolean(),
    activeSeriesCount: z.number().int().nonnegative(),
    hasBoletaSeries: z.boolean(),
    hasFacturaSeries: z.boolean(),
  }),
  paymentMethods: z.object({
    completed: z.boolean(),
    enabledCount: z.number().int().nonnegative(),
  }),
  team: z.object({
    completed: z.boolean(),
    activeMembersCount: z.number().int().nonnegative(),
    nonAdminMembersCount: z.number().int().nonnegative(),
  }),
});

export const SetupStatusResponseSchema = z.object({
  isSetupComplete: z.boolean(),
  canComplete: z.boolean(),
  missingRequirements: z.array(z.string()),
  steps: SetupStepStatusSchema,
});

export const CompleteSetupResponseSchema = z.object({
  isSetupComplete: z.literal(true),
  completedAt: z.string(),
});

export type SetupStepStatus = z.infer<typeof SetupStepStatusSchema>;
export type SetupStatusResponse = z.infer<typeof SetupStatusResponseSchema>;
export type CompleteSetupResponse = z.infer<typeof CompleteSetupResponseSchema>;
