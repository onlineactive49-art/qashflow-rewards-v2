import { Global, Injectable, Module } from '@nestjs/common';
import * as crypto from 'crypto';
import { ENV } from '../config/env';

@Injectable()
export class CryptoService {
  hashPassword(plain: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
    return `scrypt$${salt}$${derived}`;
  }

  verifyPassword(plain: string, storedHash: string | null | undefined): boolean {
    if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
    const [, salt, hex] = storedHash.split('$');
    if (!salt || !hex) return false;
    const derived = crypto.scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  sha256Hex(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
  }

  randomTokenHex(bytes = 32): string {
    return crypto.randomBytes(bytes).toString('hex');
  }

  encryptSecret(plaintext: string): string {
    const key = Buffer.from(ENV.SECRETS_ENCRYPTION_KEY.slice(0, 64), 'hex');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
  }

  decryptSecret(ciphertext: string): string {
    const [ivHex, tagHex, dataHex] = ciphertext.split('.');
    if (!ivHex || !tagHex || !dataHex) {
      throw new Error('Malformed encrypted payload');
    }
    const key = Buffer.from(ENV.SECRETS_ENCRYPTION_KEY.slice(0, 64), 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }
}

@Global()
@Module({
  providers: [CryptoService],
  exports: [CryptoService],
})
export class CryptoModule {}
