// SPDX-License-Identifier: AGPL-3.0-only
import type { Translate } from '@vectora-os/i18n';
import { createInterface } from 'node:readline/promises';
import { type Readable, Writable } from 'node:stream';

/** Ctrl+C at the prompt. */
export class PromptCancelled extends Error {}

/** The two passwords typed differ; the person may try again. */
export class PasswordsDiffer extends Error {}

/** Far above the longest password: what is piped in is not read without end. */
const PIPE_LIMIT = 16_384;

/** The first line of what is piped in: `vectora reset-password you@example.com < password.txt`. */
export async function pipedPassword(input: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const bytes = Buffer.from(chunk as Buffer | string);
    chunks.push(bytes);
    size += bytes.length;
    if (bytes.includes(0x0a) || size > PIPE_LIMIT) break;
  }
  const [line = ''] = Buffer.concat(chunks).toString('utf8').split('\n', 1);
  return line.replace(/\r$/, '');
}

/** Asks twice at the terminal, without showing what is typed. */
export async function typedPassword(
  input: Readable,
  prompts: Writable,
  t: Translate,
): Promise<string> {
  // readline echoes to its output: give it one that shows nothing, and prompt around it.
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input, output: silent, terminal: true });
  const cancelled = new Promise<never>((_resolve, reject) => {
    lines.once('SIGINT', () => reject(new PromptCancelled()));
    lines.once('close', () => reject(new PromptCancelled()));
  });
  // Also settles after the answers are in, when nobody waits for it any more.
  cancelled.catch(() => undefined);
  const ask = async (text: string): Promise<string> => {
    prompts.write(text);
    try {
      return await Promise.race([lines.question(''), cancelled]);
    } finally {
      prompts.write('\n');
    }
  };
  try {
    const password = await ask(t('cli.newPassword'));
    if ((await ask(t('cli.repeatPassword'))) !== password) {
      throw new PasswordsDiffer();
    }
    return password;
  } finally {
    lines.close();
  }
}

/** A question whose answer must be the word `yes`; anything else is a no. */
export async function askYes(
  input: Readable,
  prompts: Writable,
  question: string,
): Promise<boolean> {
  const lines = createInterface({ input, output: prompts });
  const closed = new Promise<string>((resolve) =>
    lines.once('close', () => resolve('')),
  );
  try {
    const answer = await Promise.race([lines.question(question), closed]);
    return answer.trim().toLowerCase() === 'yes';
  } finally {
    lines.close();
  }
}
