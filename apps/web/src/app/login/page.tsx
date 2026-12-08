'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Alert, Button, Card, Input, Label } from '@gestion-comercial/ui-web';
import { Building2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { getDefaultHomeRoute } from '../../components/app-shell';
import { fetchCurrentUser } from '../../lib/api';
import { authClient } from '../../lib/auth-client';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const result = await authClient.signIn.email({
        email: email.trim(),
        password,
      });

      if (result.error) {
        const status = result.error.status;
        if (status === 400 || status === 401) {
          setErrorMessage(UI_COPY.auth.invalidCredentials);
        } else {
          setErrorMessage(UI_COPY.auth.connectionError);
        }
        return;
      }

      let targetRoute = '/';
      try {
        const me = await fetchCurrentUser();
        targetRoute = me.isSetupComplete ? getDefaultHomeRoute(me.role) : '/asistente';
      } catch {
        targetRoute = '/';
      }

      router.replace(targetRoute);
      router.refresh();
    } catch {
      setErrorMessage(UI_COPY.auth.connectionError);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen w-full flex-col justify-center bg-gradient-to-b from-blue-50/70 via-background to-background px-4 py-8">
      <div className="mx-auto w-full max-w-md">
        <Card className="w-full space-y-6 shadow-sm">
          <header className="space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Building2 className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold tracking-tight text-foreground">
                  {UI_COPY.appName}
                </p>
                <p className="truncate text-xs text-muted-foreground">{UI_COPY.appSubtitle}</p>
              </div>
            </div>
            <div className="space-y-1">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                {UI_COPY.auth.title}
              </h1>
              <p className="text-sm text-muted-foreground">{UI_COPY.auth.subtitle}</p>
            </div>
          </header>

          {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">{UI_COPY.auth.emailLabel}</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                autoFocus
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={UI_COPY.auth.emailPlaceholder}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">{UI_COPY.auth.passwordLabel}</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={UI_COPY.auth.passwordPlaceholder}
              />
            </div>

            <Button type="submit" disabled={isSubmitting} className="w-full">
              {isSubmitting ? UI_COPY.auth.submittingButton : UI_COPY.auth.submitButton}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
