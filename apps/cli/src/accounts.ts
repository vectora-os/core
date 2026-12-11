// SPDX-License-Identifier: AGPL-3.0-only
import {
  Email,
  Password,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@vectora-os/contracts';
import type { Database } from '@vectora-os/db';
import { createAdmin, resetPassword } from '@vectora-os/identity';
import { type Cli, CliError } from './cli.js';

/** `create-admin` and `reset-password` (VX-11): asks for the password, returns what to say. */
export async function accountCommand(
  command: 'create-admin' | 'reset-password',
  emailArg: string,
  db: Database,
  cli: Cli,
): Promise<string> {
  const { t } = cli;
  const email = Email.safeParse(emailArg);
  if (!email.success) throw new CliError(t('validation.INVALID_EMAIL'));
  const password = Password.safeParse(await cli.newPassword());
  if (!password.success) {
    throw new CliError(
      t('cli.passwordLength', {
        min: PASSWORD_MIN_LENGTH,
        max: PASSWORD_MAX_LENGTH,
      }),
    );
  }
  if (command === 'create-admin') {
    if (!(await createAdmin(db, email.data, password.data))) {
      throw new CliError(t('cli.accountExists', { email: email.data }));
    }
    return t('cli.adminCreated', { email: email.data });
  }
  if (!(await resetPassword(db, email.data, password.data))) {
    throw new CliError(t('error.USER_NOT_FOUND'));
  }
  return t('cli.passwordReset', { email: email.data });
}
