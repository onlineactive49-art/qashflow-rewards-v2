import { Global, Injectable, Module, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Private Digital Asset Storage Service (S3-Compatible interface).
 * Stores digital files strictly outside any public web directory and serves
 * them exclusively after entitlement verification.
 */
@Injectable()
export class PrivateStorageService {
  private readonly vaultDir: string;

  constructor() {
    this.vaultDir = process.env.PRIVATE_VAULT_DIR
      ? path.resolve(process.env.PRIVATE_VAULT_DIR)
      : path.resolve(process.cwd(), '.private_vault');
    if (!fs.existsSync(this.vaultDir)) {
      fs.mkdirSync(this.vaultDir, { recursive: true, mode: 0o700 });
    }
  }

  private resolveSafePath(objectKey: string): string {
    const clean = objectKey.replace(/^\/+/, '').replace(/\.\./g, '');
    const full = path.resolve(this.vaultDir, clean);
    if (!full.startsWith(this.vaultDir)) {
      throw new NotFoundException({ code: 'INVALID_ASSET_KEY', message: 'Invalid storage key' });
    }
    return full;
  }

  putPrivateObject(
    objectKey: string,
    content: Buffer | string
  ): { objectKey: string; sha256: string; sizeBytes: number } {
    const full = this.resolveSafePath(objectKey);
    fs.mkdirSync(path.dirname(full), { recursive: true, mode: 0o700 });
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    fs.writeFileSync(full, buf, { mode: 0o600 });
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    return { objectKey: objectKey.replace(/^\/+/, ''), sha256, sizeBytes: buf.length };
  }

  readPrivateObject(objectKey: string): Buffer {
    const full = this.resolveSafePath(objectKey);
    if (!fs.existsSync(full)) {
      throw new NotFoundException({ code: 'DIGITAL_ASSET_MISSING', message: 'Digital file not found in vault' });
    }
    return fs.readFileSync(full);
  }
}

@Global()
@Module({
  providers: [PrivateStorageService],
  exports: [PrivateStorageService],
})
export class StorageModule {}
