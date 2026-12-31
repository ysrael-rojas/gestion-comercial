import { client, type GetMeErrors } from '@gestion-comercial/api-client';

export type ProblemDetails = GetMeErrors[401];

client.setConfig({
  baseUrl: '',
  credentials: 'include',
});

export class ApiError extends Error {
  readonly status: number;
  readonly problem?: ProblemDetails;

  constructor(message: string, status: number, problem?: ProblemDetails) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }
}

export function unwrap<T>(result: { data?: T; error?: unknown; response?: Response }): T {
  if (!result.error && result.data !== undefined) {
    return result.data;
  }

  const status = result.response ? result.response.status : 0;
  const problem =
    typeof result.error === 'object' && result.error !== null
      ? (result.error as ProblemDetails)
      : undefined;

  const firstFieldError = problem?.errors?.[0]?.message;
  const message =
    firstFieldError ??
    problem?.detail ??
    problem?.title ??
    'Ocurrió un error al comunicarnos con el servidor.';

  throw new ApiError(message, status, problem);
}

export { client };
