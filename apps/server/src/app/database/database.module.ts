// SPDX-License-Identifier: AGPL-3.0-only
import {
  type DynamicModule,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { createDatabase, type Database } from '@vectora-os/db';
import pg from 'pg';

export const DATABASE = Symbol('Database');
const PG_POOL = Symbol('PgPool');

export interface DatabaseConfig {
  /** Never logged. */
  url: string;
  /**
   * Most connections the pool opens (default 10). Integration specs use 1: work inside a
   * transaction must run on that transaction, and a second connection taken from the pool there
   * would wait forever once concurrent transactions hold them all.
   */
  poolSize?: number;
}

export function databaseConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): DatabaseConfig | null {
  const url = env['DATABASE_URL']?.trim();
  return url ? { url } : null;
}

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * The application's Postgres pool and Drizzle client (`DATABASE`). Modules query only their own
 * tables through it (module boundaries, AGENTS.md).
 */
@Module({})
export class DatabaseModule {
  /** `config === null` (no DATABASE_URL) registers nothing; modules that need it stay off. */
  static forRoot(config: DatabaseConfig | null): DynamicModule {
    if (!config) return { module: DatabaseModule };
    return {
      module: DatabaseModule,
      global: true,
      providers: [
        {
          provide: PG_POOL,
          useFactory: () => {
            const pool = new pg.Pool({
              connectionString: config.url,
              max: config.poolSize ?? 10,
            });
            pool.on('error', (error) =>
              new Logger('Database').error(
                `idle client error: ${error.message}`,
              ),
            );
            return pool;
          },
        },
        {
          provide: DATABASE,
          inject: [PG_POOL],
          useFactory: (pool: pg.Pool): Database => createDatabase(pool),
        },
        PoolCloser,
      ],
      exports: [DATABASE],
    };
  }
}
