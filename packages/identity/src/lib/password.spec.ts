// SPDX-License-Identifier: AGPL-3.0-only
import {
  ARGON2_PARAMS,
  HashQueueFullError,
  MAX_CONCURRENT_HASHES,
  MAX_QUEUED_HASHES,
  hashPassword,
  needsRehash,
  parseHash,
  verifyAgainstDummy,
  verifyPassword,
} from './password.js';

describe('password hashing', () => {
  it('produces an argon2id PHC string with the current parameters', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toMatch(
      new RegExp(
        `^\\$argon2id\\$v=19\\$m=${ARGON2_PARAMS.memory},t=${ARGON2_PARAMS.passes},p=${ARGON2_PARAMS.parallelism}\\$`,
      ),
    );
    expect(hash).not.toContain('correct horse');
    expect(needsRehash(hash)).toBe(false);
  });

  it('verifies the right password and rejects others', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('correct horse batterY', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
  });

  it('salts every hash', async () => {
    const [a, b] = await Promise.all([
      hashPassword('same password here'),
      hashPassword('same password here'),
    ]);
    expect(a).not.toBe(b);
  });

  it('verifies a hash made with other (older) parameters and asks for a rehash', async () => {
    // RFC 9106-style weak parameters: still verifiable, flagged for upgrade on next login.
    const { argon2Sync } = await import('node:crypto');
    const salt = Buffer.from('0123456789abcdef');
    const tag = argon2Sync('argon2id', {
      message: 'legacy password!',
      nonce: salt,
      parallelism: 1,
      tagLength: 32,
      memory: 4096,
      passes: 1,
    });
    const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');
    const stored = `$argon2id$v=19$m=4096,t=1,p=1$${b64(salt)}$${b64(tag)}`;
    expect(await verifyPassword('legacy password!', stored)).toBe(true);
    expect(needsRehash(stored)).toBe(true);
  });

  it('never matches a malformed or hostile stored hash', async () => {
    const good = await hashPassword('correct horse battery');
    const salt = good.split('$')[4];
    const tag = good.split('$')[5];
    for (const stored of [
      '',
      'plaintext',
      '$argon2i$v=19$m=19456,t=2,p=1$' + salt + '$' + tag,
      '$argon2id$v=16$m=19456,t=2,p=1$' + salt + '$' + tag,
      // parameters that would exhaust memory or time are refused before hashing
      '$argon2id$v=19$m=9999999,t=2,p=1$' + salt + '$' + tag,
      '$argon2id$v=19$m=19456,t=99,p=1$' + salt + '$' + tag,
      '$argon2id$v=19$m=19456,t=0,p=1$' + salt + '$' + tag,
      // a tag longer than 64 bytes would make every check derive that much output
      '$argon2id$v=19$m=19456,t=2,p=1$' + salt + '$' + 'A'.repeat(87),
    ]) {
      expect(parseHash(stored)).toBeNull();
      expect(await verifyPassword('correct horse battery', stored)).toBe(false);
      expect(needsRehash(stored)).toBe(true);
    }
  });

  it('refuses work beyond the queue instead of queueing without bound', async () => {
    const total = MAX_CONCURRENT_HASHES + MAX_QUEUED_HASHES + 5;
    const results = await Promise.allSettled(
      Array.from({ length: total }, () => hashPassword('queue pressure test')),
    );
    const refused = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof HashQueueFullError,
    );
    expect(refused).toHaveLength(5);
    // the queue drains and accepts work again
    await expect(hashPassword('after the burst')).resolves.toMatch(
      /^\$argon2id/,
    );
  }, 60_000);

  it('the dummy check always fails', async () => {
    expect(await verifyAgainstDummy('anything at all')).toBe(false);
  });
});
