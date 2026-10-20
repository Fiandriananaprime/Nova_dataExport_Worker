import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import type { AppConfig } from "../config/env.js";

export type FirebaseBucket = ReturnType<ReturnType<typeof getStorage>["bucket"]>;

export class FirebaseStorageAdapter {
  constructor(private readonly bucket: FirebaseBucket) {}

  createArchiveWriteStream(storagePath: string, metadata: Record<string, string>, resumableChunkSizeBytes: number) {
    return this.bucket.file(storagePath).createWriteStream({
      resumable: true,
      chunkSize: resumableChunkSizeBytes,
      validation: "crc32c",
      metadata: {
        contentType: "application/zip",
        cacheControl: "private, no-store, max-age=0",
        metadata
      }
    });
  }

  async updateCustomMetadata(storagePath: string, metadata: Record<string, string>): Promise<void> {
    await this.bucket.file(storagePath).setMetadata({ metadata });
  }

  async delete(storagePath: string): Promise<void> {
    await this.bucket.file(storagePath).delete({ ignoreNotFound: true });
  }

  async exists(storagePath: string): Promise<boolean> {
    const [exists] = await this.bucket.file(storagePath).exists();
    return exists;
  }
}

export function createFirebaseStorage(config: AppConfig): FirebaseStorageAdapter {
  const credential = config.firebaseServiceAccountJson
    ? cert(JSON.parse(config.firebaseServiceAccountJson))
    : applicationDefault();

  const app = getApps().find((candidate) => candidate.name === "novamarket-data-export-worker")
    ?? initializeApp({ credential, storageBucket: config.firebaseStorageBucket }, "novamarket-data-export-worker");
  return new FirebaseStorageAdapter(getStorage(app).bucket(config.firebaseStorageBucket));
}
