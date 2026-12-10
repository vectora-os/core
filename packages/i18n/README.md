# @vectora-os/i18n

The texts people see, in English, Ukrainian and Russian: one catalog for the web app, the server and the CLI (VX-151). No dependencies: plurals and dates use the standard `Intl`.

- `src/catalogs/en.ts` is the reference. `uk.ts` and `ru.ts` must have the same keys and parameters; the compiler and `messages.spec.ts` check it.
- `t('issues.created', { key })`: a misspelt key or parameter does not compile. A message with `{count}` has a text per plural category.
- The web app imports `@vectora-os/i18n` and loads one language at a time; the server and the CLI import every catalog from `@vectora-os/i18n/catalogs`.

Not translated: what users write (issues, names of a project's statuses, documents), logs, keys, and everything agents get over MCP, which is always English.

## Adding a text

1. Add the key to all three catalogs.
2. Use it: `t('…')` of the `I18n` service in the web app; `apiError(status, 'CODE')` on the server, where the text is `error.CODE`.

## Tests

`pnpm nx test i18n`
