import type { Request } from 'express';

/**
 * Returns the caller IP as resolved by Express `trust proxy`.
 *
 * Never read the first entry of `X-Forwarded-For` directly: that value is supplied by the
 * client and can be spoofed freely. Nginx appends the real address (restored from
 * Cloudflare via `real_ip_header`) as the LAST hop, and Express (`trust proxy = 1`)
 * exposes exactly that hop as `req.ip`.
 */
export function getClientIp(req: Request): string {
  const raw = (req.ip || req.socket?.remoteAddress || '').trim();
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}
