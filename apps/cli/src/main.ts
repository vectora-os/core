// SPDX-License-Identifier: AGPL-3.0-only
import { terminalLocale, translator } from '@vectora-os/i18n';
import { CATALOGS } from '@vectora-os/i18n/catalogs';

const locale = terminalLocale(process.env);
const t = translator(locale, CATALOGS[locale]);

const COMMANDS = [
  'backup',
  'restore',
  'doctor',
  'create-admin',
  'reset-password',
] as const;

const [command] = process.argv.slice(2);

if (!command || !(COMMANDS as readonly string[]).includes(command)) {
  console.log(t('cli.usage', { commands: COMMANDS.join('|') }));
  process.exitCode = command ? 1 : 0;
} else {
  console.error(t('cli.notImplemented', { command }));
  process.exitCode = 1;
}
