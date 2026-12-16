// Ported from pypetkitapi/media.py (DownloadDecryptMedia)

import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { decryptPetKitData } from './decrypt.ts';
import { PetKitMediaType, type PetKitMediaCloud } from './types.ts';

export type PetKitMediaFetch = typeof fetch;

export const DEFAULT_MEDIA_FETCH_TIMEOUT_MS = 30_000;

/** The decrypted file, or null when the download fails or cannot be decrypted. */
export async function downloadAndDecryptPetKitMedia(
  url: string,
  aesKey: string,
  fetchImpl: PetKitMediaFetch = fetch,
  timeoutMs: number = DEFAULT_MEDIA_FETCH_TIMEOUT_MS,
): Promise<Buffer | null> {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    return null;
  }

  const encryptedData = Buffer.from(await response.arrayBuffer());
  try {
    return decryptPetKitData(encryptedData, aesKey);
  } catch {
    return null;
  }
}

export class DownloadDecryptMedia {
  private readonly downloadPath: string;
  private readonly fetchImpl: PetKitMediaFetch;
  private readonly fetchTimeoutMs: number;
  fileData: PetKitMediaCloud | null = null;

  constructor(
    downloadPath: string,
    fetchImpl: PetKitMediaFetch = fetch,
    fetchTimeoutMs: number = DEFAULT_MEDIA_FETCH_TIMEOUT_MS,
  ) {
    this.downloadPath = downloadPath;
    this.fetchImpl = fetchImpl;
    this.fetchTimeoutMs = fetchTimeoutMs;
  }

  getFilePath(fileName: string): string {
    if (!this.fileData) {
      throw new Error('fileData is not set');
    }

    let subdir = '';
    if (fileName.endsWith(PetKitMediaType.IMAGE)) {
      subdir = 'snapshot';
    } else if (fileName.endsWith(PetKitMediaType.VIDEO)) {
      subdir = 'video';
    }

    return join(this.downloadPath, this.fileData.filepath, subdir, fileName);
  }

  async needsDownload(fileName: string): Promise<boolean> {
    const fullFilePath = this.getFilePath(fileName);
    try {
      await access(fullFilePath);
      return false;
    } catch {
      return true;
    }
  }

  async downloadFile(
    fileData: PetKitMediaCloud,
    fileTypes: PetKitMediaType[],
  ): Promise<void> {
    this.fileData = fileData;

    if (fileData.image && fileTypes.includes(PetKitMediaType.IMAGE)) {
      const fullFilename = `${fileData.eventId}.${PetKitMediaType.IMAGE}`;
      if (await this.needsDownload(fullFilename)) {
        await this.downloadEncryptedFile(
          fileData.image,
          fileData.aesKey,
          `${fileData.deviceId}_${fileData.timestamp}.${PetKitMediaType.IMAGE}`,
        );
      }
    }

    if (fileData.video && fileTypes.includes(PetKitMediaType.VIDEO)) {
      const fullFilename = `${fileData.eventId}.${PetKitMediaType.VIDEO}`;
      if (await this.needsDownload(fullFilename)) {
        await this.downloadEncryptedFile(
          fileData.video,
          fileData.aesKey,
          `${fileData.deviceId}_${fileData.timestamp}.${PetKitMediaType.VIDEO}`,
        );
      }
    }
  }

  async downloadEncryptedFile(
    url: string,
    aesKey: string,
    fullFilename: string,
  ): Promise<boolean> {
    const decrypted = await downloadAndDecryptPetKitMedia(
      url,
      aesKey,
      this.fetchImpl,
      this.fetchTimeoutMs,
    );
    if (!decrypted) {
      return false;
    }

    await this.saveFile(decrypted, fullFilename);
    return true;
  }

  async saveFile(content: Buffer, filename: string): Promise<string> {
    const filePath = this.getFilePath(filename);
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, content);
    return filePath;
  }
}
