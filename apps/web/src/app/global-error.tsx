'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="es-PE">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#f8fafc',
          color: '#0f172a',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          padding: '16px',
        }}
      >
        <main
          style={{
            width: '100%',
            maxWidth: '460px',
            borderRadius: '12px',
            border: '1px solid #cbd5e1',
            backgroundColor: '#ffffff',
            padding: '28px',
            textAlign: 'center',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
          }}
        >
          <h1 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 12px' }}>
            No pudimos abrir la aplicación
          </h1>
          <p style={{ fontSize: '14px', color: '#475569', margin: '0 0 16px', lineHeight: 1.5 }}>
            Ocurrió un problema inesperado. Tus datos guardados están seguros. Intenta recargar la
            página en unos segundos.
          </p>
          {error.digest ? (
            <p
              style={{
                fontSize: '12px',
                color: '#64748b',
                fontFamily: 'monospace',
                margin: '0 0 20px',
              }}
            >
              Código de referencia: {error.digest}
            </p>
          ) : null}
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={reset}
              style={{
                minHeight: '44px',
                padding: '0 18px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#0f3d5e',
                color: '#ffffff',
                fontSize: '14px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Intentar de nuevo
            </button>
            <a
              href="/"
              style={{
                minHeight: '44px',
                padding: '0 18px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                backgroundColor: '#ffffff',
                color: '#0f172a',
                fontSize: '14px',
                fontWeight: 600,
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              Volver al inicio
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
