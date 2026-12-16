// Ported from pypetkitapi/media.py (DownloadDecryptMedia._decrypt_data)

import { createDecipheriv } from 'node:crypto';

const PETKIT_AES_IV = Buffer.alloc(16, 0x61);

function removePkcs7Padding(data: Buffer): Buffer {
  if (data.length === 0) {
    return data;
  }

  const pad = data[data.length - 1];
  if (pad < 1 || pad > 16) {
    return data;
  }

  for (let index = data.length - pad; index < data.length; index += 1) {
    if (data[index] !== pad) {
      return data;
    }
  }

  return data.subarray(0, data.length - pad);
}

export function decryptPetKitData(
  encryptedData: Buffer,
  aesKey: string,
): Buffer {
  const normalizedKey = aesKey.replace(/\n$/, '');
  const keyBytes = Buffer.from(normalizedKey, 'utf8');
  const decipher = createDecipheriv('aes-128-cbc', keyBytes, PETKIT_AES_IV);
  const decrypted = Buffer.concat([
    decipher.update(encryptedData),
    decipher.final(),
  ]);

  // removePkcs7Padding never throws — it returns the data unchanged when the
  // padding is invalid (matches upstream's tolerant unpad).
  return removePkcs7Padding(decrypted);
}
