# @vectora-os/identity

Accounts, shared by the server and the CLI (VX-11): password hashing (argon2id, VX-ADR-32), creating an instance admin and resetting a password. It belongs to the Identity module: together with `apps/server/src/app/identity` it is the only code that writes `app_user` and `session`.

`pnpm nx test identity` runs the unit tests; what touches the database is tested through the CLI (`pnpm nx integration cli`).
