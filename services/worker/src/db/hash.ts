/**
 * Hashing and token helpers shared by the platform routes.
 *
 * Everything here runs on Web Crypto (no `node:crypto`), so the module works
 * unchanged inside workerd and in the Node test process. The rules it encodes
 * are the plan's privacy rules: a manage token is stored only as a SHA-256
 * hash, an IP only as `sha256(ip + IP_HASH_PEPPER)`, and secrets are compared in
 * constant time.
 */
import type { Env } from '../env.js';
import { ApiError } from '../errors.js';

const encoder = new TextEncoder();

/**
 * The documented development fallback for `API_KEY_PEPPER` (local tests and
 * `wrangler dev` only; staging and production throw instead).
 */
export const DEV_API_KEY_PEPPER = 'biyahey-development-api-key-pepper-not-for-production';

/**
 * The documented development fallback for `IP_HASH_PEPPER`.
 *
 * Deliberately obvious and only used when `ENVIRONMENT=development` and no
 * pepper is configured (the local Miniflare tests and `wrangler dev`). Staging
 * and production throw instead of hashing with a public constant.
 */
export const DEV_IP_HASH_PEPPER = 'biyahey-development-ip-pepper-not-for-production';

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Lowercase hex SHA-256 of a UTF-8 string. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  let hex = '';
  for (const byte of new Uint8Array(digest)) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/** Base64url (no padding) encoding of arbitrary bytes. */
export function base64UrlEncode(bytes: Uint8Array): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] as number;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    output += BASE64URL_ALPHABET[first >> 2];
    output += BASE64URL_ALPHABET[((first & 0x03) << 4) | ((second ?? 0) >> 4)];
    if (second !== undefined) {
      output += BASE64URL_ALPHABET[((second & 0x0f) << 2) | ((third ?? 0) >> 6)];
    }
    if (third !== undefined) {
      output += BASE64URL_ALPHABET[third & 0x3f];
    }
  }
  return output;
}

/** Decode a base64url string (no padding required). */
export function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** A cryptographically random base64url token (32 bytes by default). */
export function randomToken(byteLength = 32): string {
  const buffer = new Uint8Array(byteLength);
  crypto.getRandomValues(buffer);
  return base64UrlEncode(buffer);
}

/**
 * Compare two strings without leaking their length or content through timing.
 *
 * The comparison always walks the longer input, so a wrong-length candidate
 * costs the same as a same-length one.
 */
export function timingSafeEqual(left: string, right: string): boolean {
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const length = Math.max(leftBytes.length, rightBytes.length);
  let difference = leftBytes.length ^ rightBytes.length;
  for (let index = 0; index < length; index += 1) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return difference === 0;
}

/** The IP-hash pepper, or the documented dev fallback outside production. */
export function ipHashPepper(env: Env): string {
  const configured = env.IP_HASH_PEPPER?.trim();
  if (configured) return configured;
  if ((env.ENVIRONMENT ?? 'development') === 'development') {
    return DEV_IP_HASH_PEPPER;
  }
  throw new ApiError(500, 'INTERNAL_ERROR', 'Server misconfigured: IP hashing pepper is not set');
}

/** The developer-API-key pepper, or the documented dev fallback. */
export function apiKeyPepper(env: Env): string {
  const configured = env.API_KEY_PEPPER?.trim();
  if (configured) return configured;
  if ((env.ENVIRONMENT ?? 'development') === 'development') {
    return DEV_API_KEY_PEPPER;
  }
  throw new ApiError(500, 'INTERNAL_ERROR', 'Server misconfigured: API key pepper is not set');
}

/**
 * `sha256(key + API_KEY_PEPPER)` — what `api_keys.key_hash` stores.
 *
 * The developer API verifies a presented bearer key by hashing it the same way
 * and looking the hash up, so the plaintext key is never stored.
 */
export async function hashApiKey(env: Env, key: string): Promise<string> {
  return sha256Hex(`${key}${apiKeyPepper(env)}`);
}

/** `sha256(ip + pepper)` — what D1 stores in `submissions.ip_hash`. */
export async function hashIp(env: Env, ip: string): Promise<string> {
  return sha256Hex(`${ip}${ipHashPepper(env)}`);
}
