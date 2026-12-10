// SPDX-License-Identifier: AGPL-3.0-only
/**
 * API token administration until Settings → Tokens exists in the UI.
 *
 *   node tokens.js create --name <name> --project <id|*> [--project <id>] [--scope mcp:read] [--ttl-days 1..90]
 *   node tokens.js list
 *   node tokens.js revoke <token-id>
 *
 * Dev: `pnpm nx run server:token -- create --name me --project demo`.
 * Docker: `docker compose exec vectora node tokens.js create --name me --project demo`.
 * The token is printed once and never stored; only its hash goes to $VECTORA_DATA_DIR/api-tokens.json.
 * Every token expires: 30 days by default, 90 at most (VX-ADR-22).
 */
import { parseArgs } from 'node:util';
import { ApiTokenScope } from '@vectora-os/contracts';
import { terminalLocale, translator } from '@vectora-os/i18n';
import { CATALOGS } from '@vectora-os/i18n/catalogs';
import { mcpConfigFromEnv } from './app/mcp/mcp.config.js';
import { API_TOKEN_DEFAULT_TTL_DAYS } from './app/mcp/tokens/api-token.js';
import { FileApiTokenStore } from './app/mcp/tokens/api-token.store.js';
import { ApiTokenService } from './app/mcp/tokens/api-token.service.js';

const locale = terminalLocale(process.env);
const t = translator(locale, CATALOGS[locale]);

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' },
    project: { type: 'string', multiple: true },
    scope: { type: 'string', multiple: true },
    'ttl-days': { type: 'string' },
  },
});

const file = mcpConfigFromEnv().tokensFile;
const service = new ApiTokenService(new FileApiTokenStore(file));
const [command, arg] = positionals;

switch (command) {
  case 'create': {
    const ttl = Number(values['ttl-days'] ?? API_TOKEN_DEFAULT_TTL_DAYS);
    const { token, record } = await service.issue({
      name: values.name ?? '',
      projectIds: values.project ?? [],
      scopes: (values.scope ?? ['mcp:read']).map((scope) =>
        ApiTokenScope.parse(scope),
      ),
      ttlDays: ttl,
    });
    process.stderr.write(
      `${t('cli.tokenCreated', {
        id: record.id,
        scopes: record.scopes.join(','),
        projects: record.projectIds.join(','),
        expires: record.expiresAt,
        file,
      })}\n`,
    );
    process.stdout.write(`${token}\n`);
    break;
  }
  case 'list': {
    for (const r of await service.list()) {
      const state = r.revokedAt
        ? t('cli.tokenRevokedAt', { at: r.revokedAt })
        : t('cli.tokenExpires', { at: r.expiresAt });
      process.stdout.write(
        `${r.id}  ${r.name}  ${r.scopes.join(',')}  ${t('cli.tokenProjects', { projects: r.projectIds.join(',') })}  ${state}\n`,
      );
    }
    break;
  }
  case 'revoke': {
    if (!arg) throw new Error(t('cli.tokenRevokeUsage'));
    const record = await service.revoke(arg);
    if (!record) {
      process.stderr.write(`${t('cli.tokenNotFound', { id: arg })}\n`);
      process.exitCode = 1;
    } else {
      process.stdout.write(
        `${t('cli.tokenRevoked', { id: record.id, at: record.revokedAt ?? '' })}\n`,
      );
    }
    break;
  }
  default:
    process.stderr.write(`${t('cli.tokensUsage')}\n`);
    process.exitCode = 1;
}
