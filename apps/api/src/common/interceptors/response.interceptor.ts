import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable, map } from 'rxjs';

@Injectable()
export class ApiResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request & { requestId?: string }>();
    const requestId = req.requestId || 'req_unknown';
    return next.handle().pipe(
      map((payload) => {
        if (payload && typeof payload === 'object' && 'success' in (payload as Record<string, unknown>)) {
          return { ...(payload as Record<string, unknown>), requestId };
        }
        if (
          payload &&
          typeof payload === 'object' &&
          '__withMeta' in (payload as Record<string, unknown>)
        ) {
          const wrapped = payload as { data: unknown; meta: unknown };
          return { success: true, data: wrapped.data, meta: wrapped.meta, requestId };
        }
        return { success: true, data: payload, requestId };
      })
    );
  }
}
