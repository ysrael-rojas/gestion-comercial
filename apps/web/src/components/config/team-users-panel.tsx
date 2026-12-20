'use client';

import { ROLE_DESCRIPTIONS, ROLE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  Separator,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, Power, Save, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import {
  ApiError,
  createOrganizationUserItem,
  fetchOrganizationUsers,
  type MeResponse,
  type OrganizationUser,
  updateOrganizationUserItem,
} from '../../lib/api';

const ROLE_ORDER: Array<MeResponse['role']> = ['seller', 'cashier', 'accountant', 'admin'];

interface TeamUsersPanelProps {
  readOnly?: boolean;
  currentUserId: string;
  mode?: 'config' | 'wizard';
  onChanged?: () => void;
}

export function TeamUsersPanel({
  readOnly = false,
  currentUserId,
  mode = 'config',
  onChanged,
}: TeamUsersPanelProps) {
  const queryClient = useQueryClient();
  const copy = UI_COPY.config.users;

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<MeResponse['role']>('seller');
  const [formFeedback, setFormFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const [editingUser, setEditingUser] = useState<OrganizationUser | null>(null);
  const [editRole, setEditRole] = useState<MeResponse['role']>('seller');
  const [editReason, setEditReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const usersQuery = useQuery({
    queryKey: ['config', 'users'],
    queryFn: fetchOrganizationUsers,
  });

  const createMutation = useMutation({
    mutationFn: createOrganizationUserItem,
    onSuccess: async () => {
      setDialogError(null);
      setCreateDialogOpen(false);
      setFormFeedback({ tone: 'success', text: copy.createSuccess });
      setName('');
      setEmail('');
      setPassword('');
      setRole(mode === 'wizard' ? 'seller' : role);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['config', 'users'] }),
        queryClient.invalidateQueries({ queryKey: ['config', 'audit-log'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
      ]);
      onChanged?.();
    },
    onError: (err) => {
      const message =
        err instanceof ApiError
          ? err.message
          : 'No pudimos agregar el usuario. Inténtalo de nuevo.';
      if (mode === 'wizard') {
        setFormFeedback({ tone: 'error', text: message });
      } else {
        setDialogError(message);
      }
    },
  });

  const updateMutation = useMutation({
    mutationFn: (params: { id: string; body: Parameters<typeof updateOrganizationUserItem>[1] }) =>
      updateOrganizationUserItem(params.id, params.body),
    onSuccess: async () => {
      setActionError(null);
      setEditingUser(null);
      setEditReason('');
      setFormFeedback({ tone: 'success', text: copy.updateSuccess });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['config', 'users'] }),
        queryClient.invalidateQueries({ queryKey: ['config', 'audit-log'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
      ]);
      onChanged?.();
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiError ? err.message : 'No pudimos actualizar el acceso del usuario.',
      );
    },
  });

  function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormFeedback(null);
    setDialogError(null);
    createMutation.mutate({
      name: name.trim(),
      email: email.trim(),
      password,
      role,
    });
  }

  function handleEditSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!editingUser) return;
    setActionError(null);
    updateMutation.mutate({
      id: editingUser.id,
      body: {
        role: editRole,
        reason: editReason.trim() || undefined,
      },
    });
  }

  const items = usersQuery.data?.items ?? [];
  const activeAdminsCount = items.filter((item) => item.isActive && item.role === 'admin').length;

  const createUserFields = (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="user-create-name">{copy.nameLabel}</Label>
        <Input
          id="user-create-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={copy.namePlaceholder}
          minLength={2}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="user-create-email">{copy.emailLabel}</Label>
        <Input
          id="user-create-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={copy.emailPlaceholder}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="user-create-password">{copy.passwordLabel}</Label>
        <Input
          id="user-create-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={copy.passwordPlaceholder}
          minLength={8}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="user-create-role">{copy.roleLabel}</Label>
        <Select
          id="user-create-role"
          value={role}
          onChange={(e) => setRole(e.target.value as MeResponse['role'])}
        >
          {ROLE_ORDER.map((roleKey) => (
            <option key={roleKey} value={roleKey}>
              {ROLE_LABELS[roleKey]}
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</p>
      </div>
    </>
  );

  return (
    <div className="space-y-6">
      {!readOnly && mode === 'wizard' ? (
        <Card className="space-y-5">
          <CardHeader>
            <CardTitle className="text-lg">
              <h2>{copy.newUserTitle}</h2>
            </CardTitle>
            <CardDescription>{copy.newUserHint}</CardDescription>
          </CardHeader>

          <Separator />

          <CardContent className="space-y-4">
            {formFeedback ? <Alert tone={formFeedback.tone}>{formFeedback.text}</Alert> : null}

            <form onSubmit={handleCreateSubmit} className="grid gap-4 sm:grid-cols-2">
              {createUserFields}

              <div className="sm:col-span-2">
                <Button
                  type="submit"
                  data-testid="create-user-submit"
                  disabled={createMutation.isPending}
                  className="w-full sm:w-auto"
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  <span>{createMutation.isPending ? copy.creatingButton : copy.createButton}</span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {mode === 'config' && formFeedback ? (
        <Alert tone={formFeedback.tone}>{formFeedback.text}</Alert>
      ) : null}

      {!readOnly && mode === 'config' ? (
        <Dialog
          open={createDialogOpen}
          onOpenChange={(open) => {
            if (createMutation.isPending) return;
            setCreateDialogOpen(open);
            setDialogError(null);
          }}
        >
          <DialogContent className="bg-card sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{copy.newUserTitle}</DialogTitle>
              <DialogDescription>{copy.newUserHint}</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreateSubmit} className="grid gap-4 sm:grid-cols-2">
              {dialogError ? (
                <div className="sm:col-span-2">
                  <Alert tone="error">{dialogError}</Alert>
                </div>
              ) : null}

              {createUserFields}

              <DialogFooter className="sm:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={createMutation.isPending}
                  onClick={() => {
                    setCreateDialogOpen(false);
                    setDialogError(null);
                  }}
                >
                  <span>{copy.cancelButton}</span>
                </Button>
                <Button
                  type="submit"
                  data-testid="create-user-submit"
                  disabled={createMutation.isPending}
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  <span>{createMutation.isPending ? copy.creatingButton : copy.createButton}</span>
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {actionError && !editingUser ? <Alert tone="error">{actionError}</Alert> : null}

      <Dialog
        open={Boolean(editingUser)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingUser(null);
            setActionError(null);
          }
        }}
      >
        <DialogContent className="bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {copy.roleDialogTitle}: {editingUser?.name}
            </DialogTitle>
            <DialogDescription>{copy.roleDialogDescription}</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditSubmit} className="space-y-4">
            {actionError ? <Alert tone="error">{actionError}</Alert> : null}

            <div className="space-y-1.5">
              <Label htmlFor="user-edit-role">{copy.roleLabel}</Label>
              <Select
                id="user-edit-role"
                value={editRole}
                onChange={(e) => setEditRole(e.target.value as MeResponse['role'])}
              >
                {ROLE_ORDER.map((roleKey) => (
                  <option key={roleKey} value={roleKey}>
                    {ROLE_LABELS[roleKey]}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[editRole]}</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="user-edit-reason">{copy.reasonLabel}</Label>
              <Input
                id="user-edit-reason"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder={copy.reasonPlaceholder}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditingUser(null);
                  setActionError(null);
                }}
              >
                <span>{copy.cancelButton}</span>
              </Button>
              <Button
                type="submit"
                data-testid="save-user-role-button"
                disabled={updateMutation.isPending}
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>
                  {updateMutation.isPending ? copy.savingRoleButton : copy.saveRoleButton}
                </span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Card className="space-y-4">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-row items-start gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Users className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <CardTitle className="text-lg">
                <h2>{copy.listTitle}</h2>
              </CardTitle>
              <CardDescription>{copy.listSubtitle}</CardDescription>
            </div>
          </div>
          {!readOnly && mode === 'config' ? (
            <Button
              type="button"
              data-testid="open-new-user-button"
              onClick={() => {
                setDialogError(null);
                setFormFeedback(null);
                setCreateDialogOpen(true);
              }}
              className="w-full sm:w-auto"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>{copy.createButton}</span>
            </Button>
          ) : null}
        </CardHeader>

        <Separator />

        <CardContent>
          {usersQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando usuarios...</p>
          ) : usersQuery.error ? (
            <Alert tone="error">No pudimos cargar el equipo de tu empresa.</Alert>
          ) : (
            <ul className="divide-y divide-border" data-testid="users-list">
              {items.map((memberItem) => {
                const isSelf = memberItem.isCurrentUser || memberItem.userId === currentUserId;
                const isLastActiveAdmin =
                  memberItem.isActive && memberItem.role === 'admin' && activeAdminsCount <= 1;
                const canChangeRole = !readOnly && !isSelf && !isLastActiveAdmin;
                const canToggleActive = !readOnly && !isSelf && !isLastActiveAdmin;

                return (
                  <li
                    key={memberItem.id}
                    data-testid={`user-row-${memberItem.email}`}
                    className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-foreground">
                          {memberItem.name}
                        </span>
                        <Badge variant="info">{ROLE_LABELS[memberItem.role]}</Badge>
                        <Badge variant={memberItem.isActive ? 'success' : 'neutral'}>
                          {memberItem.isActive ? copy.activeBadge : copy.inactiveBadge}
                        </Badge>
                        {isSelf ? <Badge variant="neutral">{copy.currentUserBadge}</Badge> : null}
                        {memberItem.isOwner ? (
                          <Badge variant="neutral">{copy.ownerBadge}</Badge>
                        ) : null}
                      </div>
                      <p className="text-sm text-muted-foreground">{memberItem.email}</p>
                      <p className="text-xs text-muted-foreground">
                        {ROLE_DESCRIPTIONS[memberItem.role]}
                      </p>
                    </div>

                    {!readOnly ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          data-testid={`change-role-${memberItem.email}`}
                          disabled={!canChangeRole || updateMutation.isPending}
                          title={isSelf ? copy.selfGuardHint : undefined}
                          onClick={() => {
                            setActionError(null);
                            setEditingUser(memberItem);
                            setEditRole(memberItem.role);
                            setEditReason('');
                          }}
                          className="text-sm"
                        >
                          <Edit3 className="h-4 w-4" aria-hidden="true" />
                          <span>{copy.changeRoleButton}</span>
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          data-testid={`toggle-active-${memberItem.email}`}
                          disabled={!canToggleActive || updateMutation.isPending}
                          title={isSelf ? copy.selfGuardHint : undefined}
                          onClick={() => {
                            setActionError(null);
                            updateMutation.mutate({
                              id: memberItem.id,
                              body: { isActive: !memberItem.isActive },
                            });
                          }}
                          className="text-sm"
                        >
                          <Power className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {memberItem.isActive ? copy.deactivateButton : copy.reactivateButton}
                          </span>
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
