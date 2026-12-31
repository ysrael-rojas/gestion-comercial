import { ApiError, type ProblemDetails } from './api/client';

const OBJECT_URL_REVOKE_DELAY_MS = 1_000;

export async function fetchBinaryFile(
  url: string,
  fallbackFileName: string,
  defaultErrorMessage: string,
): Promise<{ blob: Blob; fileName: string }> {
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
  });

  if (!response.ok) {
    let problem: ProblemDetails | undefined;
    try {
      problem = (await response.json()) as ProblemDetails;
    } catch {
      problem = undefined;
    }
    throw new ApiError(
      problem?.detail ?? problem?.title ?? defaultErrorMessage,
      response.status,
      problem,
    );
  }

  const disposition = response.headers.get('content-disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const fileName = match?.[1] ?? fallbackFileName;
  const blob = await response.blob();
  return { blob, fileName };
}

/**
 * Dispara la descarga de un Blob y difiere `URL.revokeObjectURL` para evitar
 * descargas abortadas en Safari y navegadores móviles.
 */
export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, OBJECT_URL_REVOKE_DELAY_MS);
}
