import { z } from 'zod';

export const AppRoleSchema = z.enum(['admin', 'cashier', 'seller', 'accountant']);

export const MeResponseSchema = z.object({
  userId: z.string().uuid(),
  name: z.string(),
  email: z.string().email(),
  organizationId: z.string().uuid(),
  organizationName: z.string(),
  role: AppRoleSchema,
  isSetupComplete: z.boolean(),
});

export type MeResponse = z.infer<typeof MeResponseSchema>;
