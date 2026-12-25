import { argon2, randomBytes, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

export type WebAuth = { username: string; salt: Buffer; hash: Buffer };

const WEB_AUTH_PATTERN = /^([^:]+):([0-9a-f]{32}):([0-9a-f]{64})$/i;

// Changing any parameter invalidates every existing WEB_AUTH value.
const hashPassword = (password: string, salt: Buffer): Promise<Buffer> =>
  promisify(argon2)('argon2id', {
    message: password,
    nonce: salt,
    memory: 19456, // KiB
    passes: 2,
    parallelism: 1,
    tagLength: 32,
  });

/** Parses `username:salt:hash`; undefined when missing or malformed. */
export function parseWebAuth(value?: string): WebAuth | undefined {
  const match = WEB_AUTH_PATTERN.exec(value ?? '');
  if (!match) return undefined;
  return {
    username: match[1],
    salt: Buffer.from(match[2], 'hex'),
    hash: Buffer.from(match[3], 'hex'),
  };
}

export async function createWebAuth(
  username: string,
  password: string,
): Promise<string> {
  const salt = randomBytes(16);
  const hash = await hashPassword(password, salt);
  return `${username}:${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyWebAuth(
  webAuth: WebAuth,
  username: unknown,
  password: unknown,
): Promise<boolean> {
  if (typeof username !== 'string' || typeof password !== 'string') {
    return false;
  }
  // Hash before checking the username, so timing does not reveal a valid one.
  const actual = await hashPassword(password, webAuth.salt);
  return timingSafeEqual(actual, webAuth.hash) && username === webAuth.username;
}
