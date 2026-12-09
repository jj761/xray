import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const SCAN_ID_LENGTH = 10;

/**
 * Random base62 id from a cryptographic source. Bytes of 248 or more are skipped, because 248
 * is the largest multiple of 62 that fits in a byte, so every character is equally likely.
 */
export function newScanId(length: number = SCAN_ID_LENGTH): string {
  let out = '';
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte < 248) out += ALPHABET[byte % 62];
      if (out.length === length) break;
    }
  }
  return out;
}

export const isScanId = (value: string): boolean => /^[0-9A-Za-z]{10}$/.test(value);
