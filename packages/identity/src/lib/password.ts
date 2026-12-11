// SPDX-License-Identifier: AGPL-3.0-only
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Password hashing (VX-ADR-32, 2026-12-03): argon2id from `node:crypto`, OWASP
 * parameters, stored as a PHC string so the parameters can be raised later and old hashes
 * still verify (and get rehashed on login).
 */
export const ARGON2_PARAMS = {
  memory: 19_456, // KiB = 19 MiB
  passes: 2,
  parallelism: 1,
  tagLength: 32,
  saltLength: 16,
} as const;

/** Bounds for parameters read back from a stored hash, so a corrupted row cannot exhaust memory. */
const LIMITS = { memory: 1_048_576, passes: 16, parallelism: 16 } as const;

/**
 * At most this many argon2 computations run at once (each takes 19 MiB and a libuv thread);
 * the rest wait. A flood of sign-ins then cannot starve the thread pool of DNS and file I/O.
 */
export const MAX_CONCURRENT_HASHES = 2;
/** Beyond this many waiting computations new ones are refused instead of queued. */
export const MAX_QUEUED_HASHES = 32;

/** The argon2 queue is full: the caller should answer "try again later". */
export class HashQueueFullError extends Error {
  constructor() {
    super('Too many password checks in progress');
  }
}

let running = 0;
const waiting: (() => void)[] = [];

async function withHashSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_HASHES) {
    if (waiting.length >= MAX_QUEUED_HASHES) throw new HashQueueFullError();
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running += 1;
  }
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

interface Argon2Params {
  memory: number;
  passes: number;
  parallelism: number;
}

function derive(
  password: string,
  salt: Buffer,
  params: Argon2Params,
  tagLength: number,
): Promise<Buffer> {
  return withHashSlot(() => deriveNow(password, salt, params, tagLength));
}

function deriveNow(
  password: string,
  salt: Buffer,
  params: Argon2Params,
  tagLength: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce: salt,
        parallelism: params.parallelism,
        tagLength,
        memory: params.memory,
        passes: params.passes,
      },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

const b64 = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(ARGON2_PARAMS.saltLength);
  const hash = await derive(
    password,
    salt,
    ARGON2_PARAMS,
    ARGON2_PARAMS.tagLength,
  );
  const { memory: m, passes: t, parallelism: p } = ARGON2_PARAMS;
  return `$argon2id$v=19$m=${m},t=${t},p=${p}$${b64(salt)}$${b64(hash)}`;
}

interface ParsedHash extends Argon2Params {
  salt: Buffer;
  hash: Buffer;
}

const PHC =
  /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]{11,64})\$([A-Za-z0-9+/]{22,86})$/;

export function parseHash(stored: string): ParsedHash | null {
  const match = PHC.exec(stored);
  if (!match) return null;
  const [memory, passes, parallelism] = [match[1], match[2], match[3]].map(
    Number,
  ) as [number, number, number];
  if (
    passes < 1 ||
    passes > LIMITS.passes ||
    parallelism < 1 ||
    parallelism > LIMITS.parallelism ||
    memory < 8 * parallelism ||
    memory > LIMITS.memory
  ) {
    return null;
  }
  return {
    memory,
    passes,
    parallelism,
    salt: Buffer.from(match[4] as string, 'base64'),
    hash: Buffer.from(match[5] as string, 'base64'),
  };
}

/** Constant-time check. A malformed stored hash never matches. */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const actual = await derive(
    password,
    parsed.salt,
    parsed,
    parsed.hash.length,
  );
  return (
    actual.length === parsed.hash.length && timingSafeEqual(actual, parsed.hash)
  );
}

/** `true` when a stored hash uses weaker parameters than the current ones. */
export function needsRehash(stored: string): boolean {
  const parsed = parseHash(stored);
  return (
    !parsed ||
    parsed.memory < ARGON2_PARAMS.memory ||
    parsed.passes < ARGON2_PARAMS.passes ||
    parsed.hash.length < ARGON2_PARAMS.tagLength
  );
}

let dummy: Promise<string> | undefined;

/** Builds the dummy hash ahead of time, so even the first unknown-email check costs one verify. */
export function prepareDummyHash(): Promise<string> {
  // A failure is not cached: a stuck rejection would make unknown emails answer 500 and
  // known ones 401, which tells them apart.
  dummy ??= hashPassword(randomBytes(16).toString('hex')).catch((error) => {
    dummy = undefined;
    throw error;
  });
  return dummy;
}

/**
 * Burns the same time as a real check when the email is unknown, so response time does not
 * tell whether an account exists.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  await verifyPassword(password, await prepareDummyHash());
  return false;
}
