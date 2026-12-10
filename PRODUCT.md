# Vectora OS — product

## Vision

Vectora is the control plane for a team's coding agents. Humans and agents (Claude Code, Codex and others) share one versioned, verifiable project context, agents report what they did and what it cost, and humans accept the result.

## Problem

Teams already use several coding agents, and each starts every task from scratch. Project knowledge is scattered across issues, documents and chats; an agent cannot tell a current decision from a stale one; nobody sees what agents did across the team, how much it cost, or who approved it. Hosted tools solve parts of this, but the team's code and knowledge then leave its infrastructure.

## Solution

One self-hosted workspace, installed with `docker compose up`, that agents use over MCP:

- **Shared context** — projects, issues, documents and ADRs with versions; knowledge search over local folders, git repositories and URLs (full-text search without any LLM, vectors when a model is configured), answers with citations and pinned revisions.
- **Planned work** — issues with context packs that tell an agent exactly what to read and what not to touch.
- **Agent runs** — every run has a state, handoffs, evidence (PRs, checks, reports), time, tokens and cost reported by the agent, and errors.
- **Human approval** — an agent never approves its own work; approvals, roles and an audit trail are built in.

Vectora does not run agents and does not write to repositories: agents work in their own environment.

## Editions

| Edition                                      | What it is                                                                                                                                                                                                                                                                                                                                                                            | License                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| [**Kit**](https://github.com/vectora-os/kit) | An AI engineering organization for any repository: agents, skills, workflows, councils and quality gates. Works without a server; the starting point.                                                                                                                                                                                                                                 | MIT                                       |
| **Core** (this repository)                   | The complete product for one team, self-hosted: projects, issues, documents, ADRs, knowledge search, MCP for agents, context packs, agent runs with handoffs, evidence and approvals, run observability (time, tokens, cost, errors), audit, read-only GitHub and GitLab integration, roles, backup and restore, bring-your-own or local models.                                      | AGPL-3.0; `packages/contracts` Apache-2.0 |
| **Cloud** (planned)                          | Core hosted by us: no infrastructure to run, updates and backups included, many teams and organizations, a remote MCP endpoint, integrations that need a public address (GitHub webhooks, Slack), analytics of agent spend across projects, billing. Later: hosted runners that execute coding agents on a task and report back, and a marketplace of agents and skills built on Kit. | proprietary                               |
| **Enterprise** (planned)                     | Core or Cloud in the customer's infrastructure (Kubernetes, air-gapped) with SAML and SCIM, advanced roles, audit export and retention, SLA and support.                                                                                                                                                                                                                              | proprietary                               |

### Where the line is

- **Core** has everything one team needs to work on its own machine or server. It is never cut down to sell the paid editions.
- **Cloud** has what costs infrastructure or needs a public address: hosting, many organizations, webhooks, runners, billing.
- **Enterprise** has what large organizations need: single sign-on and provisioning, compliance, isolation, SLA.
- Data moves between Core and Cloud in both directions in open formats (Markdown, JSON) — no lock-in.

## Who it is for

1. Developers and small teams who work with coding agents every day and want shared context and control on their own hardware.
2. Startups that want the same without running infrastructure — Cloud.
3. Companies with security or compliance requirements — Enterprise.

## Not in scope

- An agent framework or SDK, and general hosting of arbitrary agents — mature platforms already do this; Vectora works with the agents a team already uses.
- A marketplace of non-coding agents.
- Jira or Notion feature parity.

## Business model

Open core: Kit and Core are free and open source; Cloud is a subscription; Enterprise is a license with support. Contributions to Core are accepted under a CLA so the paid editions can be built on the same code.

Status and phases — [ROADMAP.md](ROADMAP.md).
