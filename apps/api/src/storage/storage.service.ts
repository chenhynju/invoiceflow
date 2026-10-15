import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'minio';
import { randomUUID } from 'crypto';
import { mkdir, readFile, writeFile, unlink } from 'fs/promises';
import { resolve, sep } from 'path';

export interface StoredFile { storageKey: string; bucket: string; size: number }

/** Explicit durable storage. Failures never silently turn into successful uploads. */
@Injectable()
export class StorageService implements OnModuleInit {
  private client?: Client;
  private readonly bucket: string;
  private readonly root: string;
  constructor(private readonly config: ConfigService) {
    this.bucket = config.get('MINIO_BUCKET', 'invoiceflow-docs');
    this.root = resolve(config.get('STORAGE_PATH', './data/uploads'));
  }
  async onModuleInit() {
    const mode = this.config.get('STORAGE_DRIVER', 'local');
    if (mode === 'local') { await mkdir(this.root, { recursive: true }); return; }
    if (mode !== 'minio') throw new Error('Unsupported STORAGE_DRIVER');
    this.client = new Client({
      endPoint: this.config.getOrThrow('MINIO_ENDPOINT'),
      port: Number(this.config.get('MINIO_PORT', 9000)),
      useSSL: this.config.get('MINIO_USE_SSL') === 'true',
      accessKey: this.config.getOrThrow('MINIO_ACCESS_KEY'),
      secretKey: this.config.getOrThrow('MINIO_SECRET_KEY'),
    });
    if (!(await this.client.bucketExists(this.bucket))) await this.client.makeBucket(this.bucket);
  }
  private path(key: string) {
    const target = resolve(this.root, key);
    if (!target.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return target;
  }
  async put(buffer: Buffer, mimeType: string, filename: string): Promise<StoredFile> {
    const ext = filename.match(/\.[a-z0-9]{1,8}$/i)?.[0] ?? '';
    const storageKey = randomUUID() + ext;
    if (this.client) await this.client.putObject(this.bucket, storageKey, buffer, buffer.length, { 'Content-Type': mimeType });
    else await writeFile(this.path(storageKey), buffer, { flag: 'wx' });
    return { storageKey, bucket: this.bucket, size: buffer.length };
  }
  async get(key: string): Promise<Buffer> {
    if (!this.client) return readFile(this.path(key));
    const stream = await this.client.getObject(this.bucket, key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }
  async delete(key: string): Promise<void> {
    if (this.client) await this.client.removeObject(this.bucket, key);
    else await unlink(this.path(key)).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}
