// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';

/** MCP tool name (spec §7, read tools). */
export const PROJECT_GET_TOOL = 'project_get';

/** Input of the `project_get` MCP tool. */
export const ProjectGetInput = z.object({
  projectId: z
    .string()
    .min(1)
    .max(64)
    .describe('Project key, for example "VX", or the project id.'),
});

export type ProjectGetInput = z.infer<typeof ProjectGetInput>;

/** A project as an agent sees it. */
export const ProjectSummary = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  version: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
});

export type ProjectSummary = z.infer<typeof ProjectSummary>;

/** Structured output of the `project_get` MCP tool. */
export const ProjectGetOutput = z.object({
  project: ProjectSummary,
});

export type ProjectGetOutput = z.infer<typeof ProjectGetOutput>;
