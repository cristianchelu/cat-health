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

/**
 * Decrypts a PetKit media file. Node's own unpadding is off, because it throws
 * on padding upstream tolerates; `removePkcs7Padding` strips valid padding and
 * leaves invalid padding in place. Throws on a key that is not 16 bytes or data
 * that is not a whole number of blocks.
 */
export function decryptPetKitData(
  encryptedData: Buffer,
  aesKey: string,
): Buffer {
  const normalizedKey = aesKey.replace(/\n$/, '');
  const keyBytes = Buffer.from(normalizedKey, 'utf8');
  const decipher = createDecipheriv('aes-128-cbc', keyBytes, PETKIT_AES_IV);
  decipher.setAutoPadding(false);
  const decrypted = Buffer.concat([
    decipher.update(encryptedData),
    decipher.final(),
  ]);
  return removePkcs7Padding(decrypted);
}
