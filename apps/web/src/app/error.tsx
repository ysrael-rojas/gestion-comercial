'use client';

import { Button, Card, CardContent, CardHeader, CardTitle } from '@gestion-comercial/ui-web';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled route error:', error.digest ?? error.name);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12">
      <Card className="w-full">
        <CardHeader className="space-y-2 text-center">
          <div className="mx-auto inline-flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">Ocurrió un problema inesperado</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          <p className="text-sm text-muted-foreground">
            No pudimos cargar esta pantalla. Puedes intentarlo de nuevo o volver al inicio sin
            perder tus datos guardados.
          </p>
          {error.digest ? (
            <p className="font-mono text-xs text-muted-foreground tabular-nums">
              Código de referencia: {error.digest}
            </p>
          ) : null}
          <div className="flex flex-col justify-center gap-3 sm:flex-row">
            <Button type="button" onClick={reset} className="min-h-11">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Intentar de nuevo</span>
            </Button>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              <span>Volver al inicio</span>
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
