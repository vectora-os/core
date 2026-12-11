// SPDX-License-Identifier: AGPL-3.0-only
import { en, translator } from '@vectora-os/i18n';
import { PassThrough } from 'node:stream';
import { errorCode, run } from './cli.js';
import {
  askYes,
  PasswordsDiffer,
  pipedPassword,
  PromptCancelled,
  typedPassword,
} from './prompts.js';

const t = translator('en', en);

async function vectora(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(args, {
    env: {},
    t,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    newPassword: () => Promise.reject(new Error('asked for a password')),
    confirm: () => Promise.reject(new Error('asked')),
    pgDump: { command: 'pg_dump' },
    pgRestore: { command: 'pg_restore' },
    serverHealthy: async () => false,
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('vectora', () => {
  it('shows how to use it, as a result when asked and as an error otherwise', async () => {
    for (const args of [[], ['help'], ['--help']]) {
      expect(await vectora(...args)).toMatchObject({ code: 0, err: '' });
    }
    for (const args of [
      ['nope'],
      ['create-admin'],
      ['reset-password', 'a@example.test', 'a password'],
      ['doctor', 'x'],
      ['backup', 'x'],
      ['restore'],
      ['restore', 'a', 'b'],
      ['restore', 'a', '--force'],
    ]) {
      const { code, out, err } = await vectora(...args);
      expect({ code, out }).toEqual({ code: 1, out: '' });
      expect(err).toContain('reset-password');
      expect(err).not.toContain('a password');
    }
  });

  it('needs DATABASE_URL', async () => {
    expect(await vectora('create-admin', 'a@example.test')).toMatchObject({
      code: 1,
      err: expect.stringContaining('DATABASE_URL'),
    });
    expect(await vectora('doctor')).toMatchObject({ code: 1 });
  });
});

describe('errorCode', () => {
  it('finds the code under the wrapper Drizzle adds, and shows no message', () => {
    expect(errorCode({ code: '28P01' })).toBe('28P01');
    expect(errorCode(new Error('x', { cause: { code: '42P01' } }))).toBe(
      '42P01',
    );
    expect(errorCode(new Error('postgres://u:p@h/db'))).toBe('unknown');
    expect(errorCode(null)).toBe('unknown');
  });
});

describe('a password piped in', () => {
  const pipe = (text: string) => {
    const input = new PassThrough();
    input.end(text);
    return pipedPassword(input);
  };

  it('is the first line, whatever ends it; spaces are part of it', async () => {
    expect(await pipe('a b  \nsecond\n')).toBe('a b  ');
    expect(await pipe('windows\r\n')).toBe('windows');
    expect(await pipe('no newline')).toBe('no newline');
    expect(await pipe('')).toBe('');
  });
});

describe('a password typed in', () => {
  function terminal() {
    const input = new PassThrough();
    const screen = new PassThrough();
    const answer = typedPassword(input, screen, t);
    answer.catch(() => undefined);
    let text = '';
    screen.on('data', (chunk: Buffer) => (text += chunk.toString()));
    const shown = () => text;
    const type = async (keys: string) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      input.write(keys);
    };
    return { answer, shown, type };
  }

  it('is asked twice and never shown', async () => {
    const { answer, shown, type } = terminal();
    await type('s3cret words\r');
    await type('s3cret words\r');
    expect(await answer).toBe('s3cret words');
    const screen = shown();
    expect(screen).toContain('New password');
    expect(screen).toContain('Repeat');
    expect(screen).not.toContain('s3cret');
  });

  it('must be the same twice', async () => {
    const { answer, type } = terminal();
    await type('one password\r');
    await type('two passwords\r');
    await expect(answer).rejects.toBeInstanceOf(PasswordsDiffer);
  });

  it('is cancelled with Ctrl+C', async () => {
    const { answer, type } = terminal();
    await type('half a pass\u0003');
    await expect(answer).rejects.toBeInstanceOf(PromptCancelled);
  });
});

describe('a question before something that cannot be taken back', () => {
  it.each([
    ['yes\n', true],
    [' YES \n', true],
    ['y\n', false],
    ['\n', false],
    ['', false],
  ])('%j → %s', async (typed, expected) => {
    const input = new PassThrough();
    const answer = askYes(input, new PassThrough(), 'Sure? ');
    input.end(typed);
    expect(await answer).toBe(expected);
  });
});
