'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Alert, Button, Card, Input, Label } from '@gestion-comercial/ui-web';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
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

      router.replace('/');
      router.refresh();
    } catch {
      setErrorMessage(UI_COPY.auth.connectionError);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-8">
      <Card className="w-full space-y-6">
        <header className="space-y-2">
          <p className="text-sm font-semibold text-slate-700">{UI_COPY.appName}</p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{UI_COPY.auth.title}</h1>
          <p className="text-sm text-slate-700">{UI_COPY.auth.subtitle}</p>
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
    </main>
  );
}
