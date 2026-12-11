# syntax=docker/dockerfile:1
# Single Vectora OS image: NestJS server (api + mcp + worker by ROLE) and the Angular web build.
# Build from the repository root: docker build -f deploy/Dockerfile .

ARG NODE_IMAGE=node:26.14.0-bookworm-slim
ARG PNPM_VERSION=12.27.0
# Major of the Postgres in docker-compose.yml; pg_dump must not be older (VX-ADR-25).
ARG PG_MAJOR=19

FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
# The image is built from these sources only: never from a remote cache someone else can write, and
# building it sends nothing anywhere (VX-ADR-44).
ENV NX_NO_CLOUD=true
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm nx run-many -t build -p server cli web --configuration=production \
 && pnpm nx run-many -t prune -p server cli

# pg_dump/pg_restore for the pre-migration backup (VX-ADR-25), from the PGDG apt repository (its
# signing key: only the key with the pinned fingerprint is exported into the keyring apt trusts).
# Only the two binaries and libpq reach the runtime image:
# the full client package pulls in perl (~50 MB) for its wrapper scripts.
FROM ${NODE_IMAGE} AS pgclient
ARG PG_MAJOR
ARG PGDG_KEY_FINGERPRINT=B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && curl -fsSL -o /tmp/pgdg.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && export GNUPGHOME="$(mktemp -d)" \
 && gpg --batch --quiet --import /tmp/pgdg.asc \
 && install -d -m 0755 /usr/share/postgresql-common/pgdg \
 && gpg --batch --export "${PGDG_KEY_FINGERPRINT}" > /usr/share/postgresql-common/pgdg/pgdg.gpg \
 && test -s /usr/share/postgresql-common/pgdg/pgdg.gpg \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-${PG_MAJOR} \
 && mkdir -p /out/bin /out/lib \
 && cp /usr/lib/postgresql/${PG_MAJOR}/bin/pg_dump /usr/lib/postgresql/${PG_MAJOR}/bin/pg_restore /out/bin/ \
 && cp -P /usr/lib/*-linux-gnu/libpq.so.5* /out/lib/

FROM ${NODE_IMAGE} AS runtime
ARG PNPM_VERSION
ARG PG_MAJOR
# libpq's own dependencies (Kerberos, LDAP) from Debian; zlib, lz4, zstd and OpenSSL are in the base.
# ca-certificates: pg_dump verifies TLS against the system CAs (sslrootcert=system), like node-pg.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates libgssapi-krb5-2 libldap-2.5-0 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=pgclient /out/bin/ /usr/local/bin/
COPY --from=pgclient /out/lib/ /usr/local/lib/
RUN ldconfig \
 && if ldd /usr/local/bin/pg_dump /usr/local/bin/pg_restore | grep -q "not found"; then exit 1; fi \
 && pg_dump --version | grep -q "(PostgreSQL) ${PG_MAJOR}\." \
 && pg_restore --version | grep -q "(PostgreSQL) ${PG_MAJOR}\."
RUN npm install -g pnpm@${PNPM_VERSION}
ENV NODE_ENV=production \
    PORT=8080 \
    ROLE=all \
    HOST=0.0.0.0 \
    VECTORA_DATA_DIR=/data
# HOST: listen on all interfaces inside the container; compose publishes the port on 127.0.0.1 only.
WORKDIR /app
COPY --from=build /repo/apps/server/dist ./
COPY --from=build /repo/apps/cli/dist ./cli
# Together, so the packages both use are stored once. The CLI (VX-11): docker compose exec vectora vectora …
RUN pnpm install --prod --frozen-lockfile \
 && pnpm --dir cli install --prod --frozen-lockfile \
 && printf '#!/bin/sh\nexec node /app/cli/main.js "$@"\n' > /usr/local/bin/vectora \
 && chmod 0755 /usr/local/bin/vectora
COPY --from=build /repo/dist/apps/web/browser ./public
# The data volume must be writable by the unprivileged user (API tokens, pre-migration backups).
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
# The HTTP server comes up only after the pre-migration dump and the migrations (VX-ADR-25), which
# can take minutes on a big database or while waiting for the migration lock (up to 600 s). During
# start-period failed checks do not count; start-interval probes every 2 s there, so a normal start
# is healthy in seconds (Docker Engine 25+; older engines ignore it). Progress: `docker compose logs -f vectora`.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --start-interval=2s \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "main.js"]
