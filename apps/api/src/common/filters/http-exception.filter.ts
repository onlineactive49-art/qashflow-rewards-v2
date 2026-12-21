import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { requestId?: string }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred';
    let details: unknown = undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const obj = body as Record<string, unknown>;
        code = typeof obj.code === 'string' ? obj.code : this.defaultCode(status);
        if (Array.isArray(obj.message)) {
          message = obj.message.join('; ');
          details = obj.message;
        } else if (typeof obj.message === 'string') {
          message = obj.message;
        }
        if (obj.details !== undefined) details = obj.details;
      }
      if (code === 'INTERNAL_ERROR') code = this.defaultCode(status);
    } else if (
      exception &&
      typeof exception === 'object' &&
      'status' in exception &&
      typeof (exception as { status?: unknown }).status === 'number' &&
      (exception as { status: number }).status >= 400 &&
      (exception as { status: number }).status < 500
    ) {
      const httpErr = exception as { status: number; type?: string; message?: string };
      status = httpErr.status;
      if (status === 413 || httpErr.type === 'entity.too.large') {
        status = HttpStatus.PAYLOAD_TOO_LARGE;
        code = 'PAYLOAD_TOO_LARGE';
        message = 'Request payload exceeds maximum allowed size (1MB)';
      } else if (httpErr.type === 'entity.parse.failed') {
        code = 'INVALID_JSON';
        message = 'Malformed JSON request body';
      } else {
        code = this.defaultCode(status);
        message = httpErr.message || 'Client request error';
      }
    } else if (exception instanceof Error) {
      if (process.env.NODE_ENV === 'production') {
        console.error(
          JSON.stringify({
            level: 'error',
            requestId: req.requestId || 'req_unknown',
            path: req.url,
            method: req.method,
            message: exception.message,
          })
        );
        message = 'An unexpected internal error occurred';
      } else {
        message = exception.message;
      }
    }

    res.status(status).json({
      success: false,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
      requestId: req.requestId || 'req_unknown',
    });
  }

  private defaultCode(status: number): string {
    switch (status) {
      case 400:
        return 'BAD_REQUEST';
      case 401:
        return 'UNAUTHORIZED';
      case 403:
        return 'FORBIDDEN';
      case 404:
        return 'NOT_FOUND';
      case 409:
        return 'CONFLICT';
      case 429:
        return 'RATE_LIMITED';
      default:
        return 'INTERNAL_ERROR';
    }
  }
}
