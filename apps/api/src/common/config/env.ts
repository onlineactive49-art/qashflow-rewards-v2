import * as path from 'path';
import * as dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../../../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const ENV = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  DATABASE_URL:
    process.env.DATABASE_URL ||
    'postgresql://qashflow:qashflow_dev_password@127.0.0.1:5432/qashflow_v2',
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  API_PORT: Number(process.env.API_PORT || 4000),
  WEB_ORIGIN: process.env.WEB_ORIGIN || 'http://localhost:3000',
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || '',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || '',
  SECRETS_ENCRYPTION_KEY: process.env.SECRETS_ENCRYPTION_KEY || '',
  DEFAULT_COUNTRY_CODE: (process.env.DEFAULT_COUNTRY_CODE || 'TN').toUpperCase(),
  RATE_LIMIT_WINDOW_SEC: Number(process.env.RATE_LIMIT_WINDOW_SEC || 60),
  RATE_LIMIT_GLOBAL_MAX: Number(process.env.RATE_LIMIT_GLOBAL_MAX || 300),
  RATE_LIMIT_AUTH_MAX: Number(process.env.RATE_LIMIT_AUTH_MAX || 45),
};

export function assertCriticalSecrets(overrides?: Partial<typeof ENV>): void {
  const cfg = { ...ENV, ...(overrides || {}) };
  if (cfg.JWT_ACCESS_SECRET.length < 32) {
    throw new Error('JWT_ACCESS_SECRET must be configured (>= 32 chars)');
  }
  if (cfg.JWT_REFRESH_SECRET.length < 32) {
    throw new Error('JWT_REFRESH_SECRET must be configured (>= 32 chars)');
  }
  if (cfg.JWT_ACCESS_SECRET === cfg.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct keys');
  }
  if (!/^[0-9a-fA-F]{64}$/.test(cfg.SECRETS_ENCRYPTION_KEY)) {
    throw new Error('SECRETS_ENCRYPTION_KEY must be a valid 64-char hex string (32 bytes)');
  }
  if (cfg.NODE_ENV === 'production') {
    if (cfg.DATABASE_URL.includes('qashflow_dev_password')) {
      throw new Error('Production DATABASE_URL cannot use default development password');
    }
    if (cfg.WEB_ORIGIN.includes('localhost') || cfg.WEB_ORIGIN.includes('127.0.0.1')) {
      throw new Error('Production WEB_ORIGIN must be an explicit HTTPS production origin');
    }
  }
}
