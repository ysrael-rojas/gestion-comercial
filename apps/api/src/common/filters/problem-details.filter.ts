import type { ProblemDetails } from '@gestion-comercial/contract';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let title = 'Error interno del servidor';
    let detail = 'Ocurrió un problema inesperado. Puedes volver a intentarlo.';
    let openSessionId: string | undefined;
    let errors: ProblemDetails['errors'];

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resBody = exception.getResponse();

      if (status === HttpStatus.TOO_MANY_REQUESTS) {
        title = 'Demasiadas solicitudes';
        detail =
          'Has realizado demasiadas solicitudes en poco tiempo. Espera unos segundos y vuelve a intentarlo.';
      } else if (typeof resBody === 'string') {
        title = resBody;
        detail = resBody;
      } else if (resBody && typeof resBody === 'object') {
        const record = resBody as Record<string, unknown>;
        if (typeof record.message === 'string') {
          detail = record.message;
        } else if (Array.isArray(record.message)) {
          detail = record.message.join(', ');
        }
        if (typeof record.openSessionId === 'string') {
          openSessionId = record.openSessionId;
        }
        if (typeof record.error === 'string') {
          title = record.error;
        } else if (status === HttpStatus.UNAUTHORIZED) {
          title = 'No autenticado';
        } else if (status === HttpStatus.FORBIDDEN) {
          title = 'Acceso denegado';
        } else if (status === HttpStatus.BAD_REQUEST) {
          title = 'Solicitud inválida';
        } else {
          title = exception.name;
        }
        if (Array.isArray(record.errors)) {
          errors = record.errors as ProblemDetails['errors'];
        }
      }
    } else if (isApiErrorLike(exception) && exception.statusCode === HttpStatus.UNAUTHORIZED) {
      status = HttpStatus.UNAUTHORIZED;
      title = 'No autenticado';
      detail = 'Tu sesión terminó. Vuelve a iniciar sesión para continuar.';
      const causeText = formatErrorCause(exception.cause);
      this.logger.warn(
        causeText ? `${exception.message} | cause: ${causeText}` : exception.message,
      );
    } else if (exception instanceof Error) {
      const causeText = formatErrorCause(exception.cause);
      const logMessage = causeText
        ? `${exception.message} | cause: ${causeText}`
        : exception.message;
      this.logger.error(logMessage, exception.stack);
    } else {
      this.logger.error('Unknown non-Error exception thrown');
    }

    const problem: ProblemDetails = {
      type: 'about:blank',
      title,
      status,
      detail,
      instance: request.path,
      ...(openSessionId ? { openSessionId } : {}),
      ...(errors ? { errors } : {}),
    };

    response.status(status).setHeader('Content-Type', 'application/problem+json').json(problem);
  }
}

function isApiErrorLike(error: unknown): error is Error & { statusCode: number } {
  return (
    error instanceof Error &&
    error.name === 'APIError' &&
    'statusCode' in error &&
    typeof (error as { statusCode?: unknown }).statusCode === 'number'
  );
}

function formatErrorCause(cause: unknown): string | undefined {
  if (cause === undefined || cause === null) {
    return undefined;
  }
  if (cause instanceof Error) {
    return cause.stack ?? cause.message;
  }
  if (typeof cause === 'string') {
    return cause;
  }
  try {
    return JSON.stringify(cause);
  } catch {
    return String(cause);
  }
}
