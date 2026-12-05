// SPDX-License-Identifier: AGPL-3.0-only
import type { INestApplication } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { ProjectGetOutput } from '@vectora-os/contracts';
import { request as httpRequest } from 'node:http';
import { AppModule } from '../app.module.js';
import { configureApp } from '../configure-app.js';
import { MCP_CONFIG, type McpConfig } from './mcp.config.js';
import {
  API_TOKEN_STORE,
  InMemoryApiTokenStore,
} from './tokens/api-token.store.js';
import { ApiTokenService } from './tokens/api-token.service.js';

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

let app: INestApplication;
let port: number;
let tokens: ApiTokenService;
const store = new InMemoryApiTokenStore();

function send(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          host: `localhost:${port}`,
          accept: 'application/json, text/event-stream',
          ...(payload ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (data += chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: data,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

function rpc(
  token: string | null,
  method: string,
  params: unknown = {},
  headers: Record<string, string> = {},
) {
  return send(
    'POST',
    '/mcp',
    { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    { jsonrpc: '2.0', id: 1, method, params },
  );
}

async function issue(
  projectIds = ['demo'],
): Promise<{ token: string; id: string }> {
  const { token, record } = await tokens.issue({
    name: 'test',
    scopes: ['mcp:read'],
    projectIds,
    ttlDays: 1,
  });
  return { token, id: record.id };
}

beforeAll(async () => {
  const config: McpConfig = {
    allowedHosts: ['localhost', '127.0.0.1', '[::1]'],
    allowedOrigins: ['localhost', '127.0.0.1', '[::1]'],
    tokensFile: 'unused-in-tests',
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MCP_CONFIG)
    .useValue(config)
    .overrideProvider(API_TOKEN_STORE)
    .useValue(store)
    .compile();
  app = moduleRef.createNestApplication(new NodeAdapter(), { logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as { port: number }).port;
  tokens = app.get(ApiTokenService);
});

afterAll(async () => {
  await app?.close();
});

describe('/mcp', () => {
  it('does not list project_get for a token that can read no project', async () => {
    const { token, id } = await issue();
    // The service refuses to issue such a token; a stored record can still end up without scopes.
    const record = await store.get(id);
    if (!record) throw new Error('token was not stored');
    await store.put({ ...record, scopes: [] });

    const list = await rpc(token, 'tools/list');
    expect(list.status).toBe(200);
    // With no tool registered the server declares no tools capability, so tools/list is unknown.
    expect(JSON.parse(list.body).error?.code).toBe(-32601);

    const call = await rpc(token, 'tools/call', {
      name: 'project_get',
      arguments: { projectId: 'demo' },
    });
    expect(call.body).not.toContain('Demo project');
  });

  it('initializes, lists project_get and returns a project end to end', async () => {
    const { token } = await issue();

    const init = await rpc(token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'vitest', version: '0' },
    });
    expect(init.status).toBe(200);
    expect(JSON.parse(init.body).result.serverInfo.name).toBe('vectora');
    expect(init.headers['mcp-session-id']).toBeUndefined();

    const list = await rpc(token, 'tools/list');
    const tools = JSON.parse(list.body).result.tools as {
      name: string;
      annotations?: { readOnlyHint?: boolean };
    }[];
    expect(tools.map((tool) => tool.name)).toEqual(['project_get']);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(true);

    const call = await rpc(token, 'tools/call', {
      name: 'project_get',
      arguments: { projectId: 'demo' },
    });
    const result = JSON.parse(call.body).result;
    expect(result.isError).toBeFalsy();
    expect(ProjectGetOutput.parse(result.structuredContent).project.id).toBe(
      'demo',
    );
  });

  it('finds a project by its key, in any case (VX-ADR-34)', async () => {
    const { token } = await issue();
    for (const ref of ['DEMO', 'demo']) {
      const result = JSON.parse(
        (
          await rpc(token, 'tools/call', {
            name: 'project_get',
            arguments: { projectId: ref },
          })
        ).body,
      ).result;
      expect(result.isError, ref).toBeFalsy();
      expect(ProjectGetOutput.parse(result.structuredContent).project.key).toBe(
        'DEMO',
      );
    }
  });

  it('answers "not found" for the key of a project outside the token', async () => {
    const { token } = await issue(['other']);
    const result = JSON.parse(
      (
        await rpc(token, 'tools/call', {
          name: 'project_get',
          arguments: { projectId: 'DEMO' },
        })
      ).body,
    ).result;
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(result.content[0].text).toBe('Project "DEMO" not found');
  });

  it('validates tool input against the contract', async () => {
    const { token } = await issue();
    const call = await rpc(token, 'tools/call', {
      name: 'project_get',
      arguments: { projectId: '' },
    });
    const parsed = JSON.parse(call.body);
    expect(parsed.error ?? parsed.result?.isError).toBeTruthy();
  });

  it('answers "not found" for a project outside the token, same as for a missing one', async () => {
    const { token } = await issue(['other']);
    const denied = JSON.parse(
      (
        await rpc(token, 'tools/call', {
          name: 'project_get',
          arguments: { projectId: 'demo' },
        })
      ).body,
    ).result;
    const missing = JSON.parse(
      (
        await rpc(token, 'tools/call', {
          name: 'project_get',
          arguments: { projectId: 'nope' },
        })
      ).body,
    ).result;

    expect(denied.isError).toBe(true);
    expect(denied.structuredContent).toBeUndefined();
    expect(denied.content[0].text).toBe('Project "demo" not found');
    expect(missing.content[0].text).toBe('Project "nope" not found');
  });

  it('requires a bearer token and advertises the Bearer scheme', async () => {
    const none = await rpc(null, 'tools/list');
    const bad = await rpc(
      'vx_0000000000000000_' + 'A'.repeat(43),
      'tools/list',
    );

    for (const reply of [none, bad]) {
      expect(reply.status).toBe(401);
      expect(reply.headers['www-authenticate']).toBe('Bearer realm="vectora"');
    }
  });

  it('rejects a token right after it is revoked', async () => {
    const { token, id } = await issue();
    expect((await rpc(token, 'tools/list')).status).toBe(200);

    await tokens.revoke(id);
    expect((await rpc(token, 'tools/list')).status).toBe(401);
  });

  it('rejects foreign Origin and Host headers before checking the token', async () => {
    const { token } = await issue();

    expect(
      (await rpc(token, 'tools/list', {}, { origin: 'https://evil.example' }))
        .status,
    ).toBe(403);
    expect(
      (await rpc(token, 'tools/list', {}, { origin: 'null' })).status,
    ).toBe(403);
    expect(
      (await rpc(token, 'tools/list', {}, { host: 'evil.example' })).status,
    ).toBe(403);
    expect(
      (await rpc(null, 'tools/list', {}, { host: 'evil.example' })).status,
    ).toBe(403);
    expect(
      (await rpc(token, 'tools/list', {}, { origin: 'http://localhost:4200' }))
        .status,
    ).toBe(200);
  });

  it('refuses GET and DELETE on the stateless endpoint', async () => {
    const { token } = await issue();
    const get = await send('GET', '/mcp', { authorization: `Bearer ${token}` });
    const del = await send('DELETE', '/mcp', {
      authorization: `Bearer ${token}`,
    });

    expect(get.status).toBe(405);
    expect(get.headers['allow']).toBe('POST');
    expect(del.status).toBe(405);
  });

  it('keeps REST under /api and MCP only at /mcp', async () => {
    expect((await send('GET', '/api/health')).status).toBe(200);
    expect((await send('POST', '/api/mcp', {}, {})).status).toBe(404);
  });
});
