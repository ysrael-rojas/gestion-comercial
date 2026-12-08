import { z } from 'zod';
import { AppRoleSchema } from './me.js';

export const OrganizationUserSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  name: z.string(),
  email: z.string().email(),
  role: AppRoleSchema,
  roleLabel: z.string(),
  isActive: z.boolean(),
  isOwner: z.boolean(),
  isCurrentUser: z.boolean(),
  createdAt: z.string(),
});

export const ListOrganizationUsersResponseSchema = z.object({
  items: z.array(OrganizationUserSchema),
  canManage: z.boolean(),
});

export const CreateOrganizationUserBodySchema = z.object({
  name: z.string().trim().min(2, 'Ingresa el nombre completo (mínimo 2 caracteres).').max(120),
  email: z.string().trim().email('Ingresa un correo electrónico válido.').max(160),
  password: z.string().min(8, 'La contraseña inicial debe tener al menos 8 caracteres.').max(128),
  role: AppRoleSchema,
});

export const UpdateOrganizationUserBodySchema = z
  .object({
    role: AppRoleSchema.optional(),
    isActive: z.boolean().optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .refine((data) => data.role !== undefined || data.isActive !== undefined, {
    message: 'Indica el nuevo perfil o si deseas activar o desactivar el acceso.',
  });

export type OrganizationUser = z.infer<typeof OrganizationUserSchema>;
export type ListOrganizationUsersResponse = z.infer<typeof ListOrganizationUsersResponseSchema>;
export type CreateOrganizationUserBody = z.infer<typeof CreateOrganizationUserBodySchema>;
export type UpdateOrganizationUserBody = z.infer<typeof UpdateOrganizationUserBodySchema>;
