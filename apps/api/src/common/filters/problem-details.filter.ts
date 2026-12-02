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
    let errors: ProblemDetails['errors'];

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resBody = exception.getResponse();

      if (typeof resBody === 'string') {
        title = resBody;
        detail = resBody;
      } else if (resBody && typeof resBody === 'object') {
        const record = resBody as Record<string, unknown>;
        if (typeof record.message === 'string') {
          detail = record.message;
        } else if (Array.isArray(record.message)) {
          detail = record.message.join(', ');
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
    } else if (exception instanceof Error) {
      this.logger.error(exception.message, exception.stack);
    } else {
      this.logger.error('Unknown non-Error exception thrown');
    }

    const problem: ProblemDetails = {
      type: `https://httpstatuses.com/${status}`,
      title,
      status,
      detail,
      instance: request.originalUrl,
      ...(errors ? { errors } : {}),
    };

    response.status(status).setHeader('Content-Type', 'application/problem+json').json(problem);
  }
}
