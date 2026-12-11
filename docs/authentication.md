# Accounts and sign-in

> Status: VX-12 (local accounts and browser sessions) and VX-90 (sign-in and setup screens). OIDC is a separate task.

Vectora OS keeps its own accounts. Passwords never leave the instance, and no external identity provider is required. Decision: VX-ADR-32 "Local accounts" (2026-12-03) in the ADR Register.

## First admin

A new instance has no users. While that is the case, the server prints a one-time setup code to its log on every start:

```bash
docker compose logs vectora | grep "setup code"
# … No admin yet. Open the web UI and enter this one-time setup code: 7K2M-QX9D-4HVA
```

Open the instance in a browser: while it has no users, every page leads to the setup screen (`/setup`). Enter the code together with the admin's email and password there (or call `POST /api/auth/setup`). The code:

- lives only in the server's memory, and a restart prints a new one;
- stops working once the first admin exists; after that, setup answers `409`;
- is the only secret the log ever carries, and only while the instance has no users.

Someone who reaches the instance before you cannot claim it without the code. Two setups at the same moment create one admin. Ten wrong codes from one address within 15 minutes block that address for the rest of the window.

With several `ROLE=api` replicas, each prints its own code and accepts only its own: use the code from the replica your request reaches, or set the instance up while one replica runs.

## In the web UI

- Every page of the app needs a session. Signed out, you land on `/sign-in`, and after signing in you return to the page you asked for (only paths inside the app are followed).
- The header shows who is signed in and a **Sign out** button.
- **Sign out** ends the session on the server, then reloads the app into sign-in, so nothing of the session stays in the tab's memory. If the server does not confirm (offline, error), the app says so and you stay signed in: the session cookie may still be valid, so try again before leaving a shared computer.
- When any API call answers `401` (session expired or revoked), the app reloads into sign-in and comes back to the same page afterwards.
- If the server cannot be reached while the app starts, the sign-in screen says so instead of showing a blank page.
- The app sends the CSRF header by itself (Angular `HttpClient` XSRF support with the names from `packages/contracts`).

## Passwords

- At least 12 characters (up to 1024).
- Stored as argon2id (`node:crypto`; memory 19 MiB, 2 passes, parallelism 1) in PHC format. A hash made with older, weaker parameters still verifies and is upgraded at the next sign-in.
- A wrong password and an unknown email get the same answer and take the same time.

## From the command line

Whoever runs the instance can create an admin and reset a password without signing in:

```bash
docker compose exec vectora vectora create-admin you@example.com
docker compose exec vectora vectora reset-password you@example.com
```

Both ask for the password twice and do not show it. It is never an argument, which would stay in the shell's history; a script pipes it in: `docker compose exec -T vectora vectora reset-password you@example.com < password.txt` (the first line).

- `create-admin` works with or without other users, and refuses an email that already has an account.
- `reset-password` signs the person out everywhere. Someone blocked by too many wrong attempts still waits out the 15 minutes, or you restart the server.

`docker compose exec vectora vectora doctor` checks the database, its schema and extensions, backups, the data folder and the server; its exit code is 1 when something is broken.

## Sessions

| What | Value |
| --- | --- |
| Session cookie | `vectora_session` over HTTP; `__Host-vectora_session` over HTTPS. `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` over HTTPS |
| Ends | after 7 days without use, or 30 days after sign-in, whichever comes first |
| Sign-out | revokes the session on the server and clears the cookies; without a live session it only clears the cookies |
| Storage | only SHA-256 hashes of the session and CSRF tokens are in the database (`session` table) |

Every sign-in creates a new session and sweeps expired sessions of all users from the table.

Over HTTPS only the `__Host-` cookie counts. Browsers accept that name only from this exact origin, Secure and without `Domain`, so another site on the same host or a sibling subdomain cannot plant a session. Every `/api/auth` response handled by the endpoint carries `Cache-Control: no-store`.

### CSRF

Requests that change state with the session cookie (`POST`, `PUT`, `PATCH`, `DELETE`) must:

- carry the header `X-XSRF-TOKEN` with the value of the readable `XSRF-TOKEN` cookie. Angular's `HttpClient` does this by itself;
- have a JSON body;
- come from an allowed `Origin`, when the browser sends one.

Sign-in and setup also check `Origin` and JSON. Agents use Bearer tokens on `/mcp` and are not affected. The `Origin` check compares hostnames only, so serve nothing else you do not trust on the same hostname.

## Sign-in attempts

| Limit | Value |
| --- | --- |
| Failed sign-ins per account (email, known or not) | 10 per 15 minutes |
| Failed sign-ins per client address | 50 per 15 minutes |
| Wrong setup codes per client address | 10 per 15 minutes |
| argon2 computations at once | 2; up to 32 more wait, beyond that `429` |

A blocked request gets `429` with `Retry-After`, before any password work, and the same answer whether the account exists or not. Every attempt is counted before its password is checked, so a burst of parallel requests cannot slip past the limit; a successful sign-in clears the account's count and gives back its own slot of the address count.

The limits are per account on purpose: someone who knows an email can keep that account blocked for 15 minutes, and behind a shared address (a reverse proxy, Docker's userland proxy) 50 failures block everyone for the window. The real user then waits it out. Counts live in each process's memory: a restart forgets them, and replicas count separately. Behind a reverse proxy every client has the proxy's address, so the per-address limit applies to all of them together; the per-account limit still applies to each account.

## Settings

| Setting | Default | Change with |
| --- | --- | --- |
| Allowed `Origin` hostnames (browser requests) | `localhost`, `127.0.0.1`, `[::1]` | `VECTORA_ALLOWED_ORIGINS` (comma-separated; the same list as for `/mcp`) |
| `Secure` cookie flag | `auto`: set when the request came over TLS or through a proxy sending `X-Forwarded-Proto: https` | `VECTORA_SECURE_COOKIES=auto\|on\|off` |

Behind a reverse proxy with TLS, add the public hostname to `VECTORA_ALLOWED_ORIGINS`.

Without `DATABASE_URL` there are no accounts and no `/api/auth` endpoints; the server logs a warning. Workers (`ROLE=worker`) serve no HTTP and print no setup code.

## API

All schemas are in `packages/contracts` (`auth.ts`).

| Endpoint | What |
| --- | --- |
| `GET /api/auth/setup` | `{ setupRequired }` |
| `POST /api/auth/setup` | `{ setupCode, email, password }` → `201`, session cookies, `{ user }` |
| `POST /api/auth/login` | `{ email, password }` → `200`, session cookies, `{ user }`; `401` on bad credentials; `429` when blocked |
| `POST /api/auth/logout` | session + CSRF → `204`, cookies cleared; without a live session also `204` |
| `GET /api/auth/me` | session → `{ user }`; `401` without one |

`user` is `{ id, email, instanceAdmin }`, nothing more. Errors follow `ApiError`: `{ statusCode, error?, code?, message, params?, issues? }`. `code` is machine-readable (`error-codes.ts`), `message` is its text in the language of `Accept-Language` (English, Ukrainian or Russian), and `issues` lists the path, code and message of each invalid field, never the values sent.

These session endpoints take no `idempotencyKey` or `expectedVersion`. That is an accepted exemption from the project invariant (VX-ADR-32): every sign-in must create a fresh session, setup is serialized by a lock and answers `409` once done, and sign-out is idempotent by nature.

## Not yet

- Changing your own password in the web UI; until then, an operator resets it from the command line (above).
- Audit records for sign-ins and setup come with the audit log (VX-30); until then they are log lines without emails.
