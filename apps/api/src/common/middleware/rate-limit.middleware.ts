import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ENV } from '../config/env';
import { RedisService } from '../redis/redis.module';

const SENSITIVE_PATH_PATTERNS = [
  /\/auth\/login$/,
  /\/auth\/register$/,
  /\/admin\/auth\/login$/,
  /\/payouts\/request$/,
];

@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  constructor(private readonly redis: RedisService) {}

  async use(req: Request & { requestId?: string }, res: Response, next: NextFunction): Promise<void> {
    const path = (req.originalUrl || req.url || '').split('?')[0];

    // Never throttle health/readiness probes used by load balancers & orchestrators
    if (path.endsWith('/health') || path.endsWith('/health/ready')) {
      next();
      return;
    }

    const rawFwd = req.headers['x-forwarded-for'];
    const clientIp = (
      (typeof rawFwd === 'string' ? rawFwd.split(',')[0] : Array.isArray(rawFwd) ? rawFwd[0] : '') ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown'
    ).trim();

    const isSensitive = SENSITIVE_PATH_PATTERNS.some((rx) => rx.test(path));
    const windowSec = Number(process.env.RATE_LIMIT_WINDOW_SEC || ENV.RATE_LIMIT_WINDOW_SEC || 60);
    const limit = isSensitive
      ? Number(process.env.RATE_LIMIT_AUTH_MAX || ENV.RATE_LIMIT_AUTH_MAX || 45)
      : Number(process.env.RATE_LIMIT_GLOBAL_MAX || ENV.RATE_LIMIT_GLOBAL_MAX || 300);

    const bucketKey = isSensitive ? `rl:auth:${clientIp}:${path}` : `rl:api:${clientIp}`;

    try {
      const result = await this.redis.checkRateLimit(bucketKey, limit, windowSec);
      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      res.setHeader('X-RateLimit-Window', String(windowSec));

      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.resetInSec));
        res.status(429).json({
          success: false,
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many requests. Please slow down and try again shortly.',
          },
          requestId: req.requestId || 'req_rate_limited',
        });
        return;
      }
    } catch {
      // Fail-open if Redis experiences transient hiccup so legitimate traffic is not blackholed
    }

    next();
  }
}
