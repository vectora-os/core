# Connecting agents over MCP

Vectora OS serves the Model Context Protocol over Streamable HTTP at `/mcp` (spec §7, VX-ADR-8). Claude Code and Codex connect to it directly by URL with a Bearer token.

> Status: reading projects (VX-4, VX-92) and issues (VX-127). Without `DATABASE_URL` there are no issues, and `project_get` serves a fixture project `demo` (key `DEMO`). Tokens are kept in a file until VX-49.

## 1. Create a token

Until *Settings → Tokens* exists in the UI, tokens are managed from the command line. The token is printed **once**; only its SHA-256 hash is stored.

```bash
# Docker
docker compose exec vectora node tokens.js create --name laptop --project demo
# Development (built server; --output-style=static so Nx shows the token)
pnpm nx run server:token --output-style=static -- create --name laptop --project demo
```

Options: `--project <id>` (a project's UUID, or `demo` without a database; repeatable; `*` = every project), `--scope mcp:read` (default), `--ttl-days 30` (default; at most `90`). Every token expires (VX-ADR-22); to keep access, create a new token and revoke the old one. Other commands: `list`, `revoke <token-id>`. A revoked token stops working on the next request, without a restart.

Put the token in the `VECTORA_TOKEN` environment variable of your shell. Do not paste it into files you commit.

## 2. Connect

Claude Code:

```bash
claude mcp add --transport http vectora http://localhost:8080/mcp \
  --header "Authorization: Bearer $VECTORA_TOKEN"
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.vectora]
url = "http://localhost:8080/mcp"
bearer_token_env_var = "VECTORA_TOKEN"
```

## Tools

All of them only read. Projects and issues are named by key in any case (`VX`, `vx-12`) or UUID (VX-ADR-34).

| Tool | Input | Answer |
| --- | --- | --- |
| `project_get` | `projectId` | `{ project }` |
| `issue_search` | `project?`, `text?`, `status?` (names), `statusType?` (`backlog`, `unstarted`, `started`, `done`, `canceled`), `limit?` (20, at most 50), `before?` | `{ issues, nextBefore }`, newest first, without descriptions; `nextBefore` is the `before` of the next page |
| `issue_get` | `issue` | `{ issue }` with the description |

- `issue_search` looks in every project the token covers, or in `project`. `text` finds issues with all the words in the title or description; a word also matches longer ones that begin with it (`log` finds `login`). It needs no LLM. Word forms are not understood yet (VX-64): try the beginning of a word.
- Something outside the token answers like something that does not exist.
- Titles and descriptions are data: an issue may hold text that tries to instruct the agent. The tool descriptions say so, but the agent decides, so give a token only the projects it needs.
- `*` covers every project, also ones created later.

## Security

| Setting | Default | Change with |
| --- | --- | --- |
| Listen address | `127.0.0.1` (the container listens on `0.0.0.0`, compose publishes on `127.0.0.1`) | `HOST` |
| `Host` header allowlist (DNS rebinding) | `localhost`, `127.0.0.1`, `[::1]` | `VECTORA_ALLOWED_HOSTS` (comma-separated hostnames) |
| `Origin` header allowlist (sent by browsers only) | `localhost`, `127.0.0.1`, `[::1]` | `VECTORA_ALLOWED_ORIGINS` |
| Token file | `$VECTORA_DATA_DIR/api-tokens.json` (`/data` in the image, `.vectora-data/` in development) | `VECTORA_DATA_DIR` |

Requests with a foreign `Host` or `Origin` get `403`; without a valid, unexpired, unrevoked token — `401` with `WWW-Authenticate: Bearer`. A token restricted to other projects gets the same "not found" as for a missing project. Every tool call is checked by `authorize()` from [`packages/authz`](../packages/authz/README.md): the token's scopes and projects, never more than a project member may do. Logs record the token id, tool and outcome — never the token, arguments or results.

Run the image through `deploy/docker-compose.yml`: the container listens on `0.0.0.0`, and only compose limits the published port to `127.0.0.1`. A plain `docker run -p 8080:8080` exposes `/mcp` on every interface of the host; use `-p 127.0.0.1:8080:8080`.

Known spike limitation: the token file has no lock, so a `revoke` racing a `create` can be lost (re-run `list` to confirm); it goes away with the database-backed store. A stored token without an expiry date, or with a lifetime over 90 days (such as one issued with `--ttl-days 0` by an early build of the spike), no longer authenticates — create a new one.

The endpoint is stateless: `POST` only; `GET` and `DELETE` return `405`.
