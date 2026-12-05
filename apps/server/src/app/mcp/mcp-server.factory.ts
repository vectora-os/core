// SPDX-License-Identifier: AGPL-3.0-only
import { Inject, Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/server';
import {
  PROJECT_GET_TOOL,
  ProjectGetInput,
  ProjectGetOutput,
} from '@vectora-os/contracts';
import { authorize, projectScope } from '@vectora-os/authz';
import {
  type ApiTokenPrincipal,
  toAgentPrincipal,
} from './tokens/api-token.js';
import { PROJECTS_READER, type ProjectsReader } from './projects.reader.js';

/**
 * Builds an MCP server for one request (stateless Streamable HTTP). Tools see the caller's
 * principal through the closure, so the token never reaches tool code.
 */
@Injectable()
export class McpServerFactory {
  private readonly logger = new Logger('McpAudit');

  constructor(
    @Inject(PROJECTS_READER) private readonly projects: ProjectsReader,
  ) {}

  create(principal: ApiTokenPrincipal): McpServer {
    const server = new McpServer({
      name: 'vectora',
      version: process.env['VECTORA_VERSION'] ?? '0.0.0-dev',
    });

    const agent = toAgentPrincipal(principal);
    const readScope = projectScope(agent, 'project.read');
    // A tool is listed only if the token could use it in some project; each call is still authorized.
    if (readScope.kind === 'all' || readScope.projectIds.length > 0) {
      server.registerTool(
        PROJECT_GET_TOOL,
        {
          title: 'Get project',
          description:
            'Returns a VECTORA project by its key (such as VX) or id: key, name, description, version.',
          inputSchema: ProjectGetInput,
          outputSchema: ProjectGetOutput,
          annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async ({ projectId }) => {
          // A key resolves to the project's id first; rights are checked on that id (VX-ADR-34).
          const found = await this.projects.get(projectId);
          const allowed =
            found !== undefined &&
            authorize(agent, { action: 'project.read', projectId: found.id })
              .allowed;
          const project = allowed ? found : undefined;
          // The log tells "denied" from "not_found"; the client gets the same answer for both.
          this.audit(
            principal,
            PROJECT_GET_TOOL,
            !found ? 'not_found' : allowed ? 'ok' : 'denied',
          );
          if (!project) {
            // Same answer for "missing" and "not allowed": the token must not learn which projects exist.
            return {
              isError: true,
              content: [
                { type: 'text', text: `Project "${projectId}" not found` },
              ],
            };
          }
          const output = ProjectGetOutput.parse({ project });
          return {
            content: [{ type: 'text', text: JSON.stringify(output) }],
            structuredContent: output,
          };
        },
      );
    }

    return server;
  }

  /** Audit line: token id, tool, outcome. No arguments or results (no document bodies in logs). */
  private audit(
    principal: ApiTokenPrincipal,
    tool: string,
    outcome: string,
  ): void {
    this.logger.log(
      `tool=${tool} token=${principal.tokenId} outcome=${outcome}`,
    );
  }
}
