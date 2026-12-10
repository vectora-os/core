# Glossary

Project terms. A new term is added here first and only then used in documents, code and skills. Order is alphabetical; the "Details" column points to the canonical document.

## Terms

| Term | Definition | Details |
| --- | --- | --- |
| Activation profile | A named set of agents (by tier, department or list) generated into runtimes and whose skills are linked; the session's context budget. | [Structure](../vectora-kit/docs/organization/structure.md#activation-profiles) |
| ADR | Architecture Decision Record — a record of an architecture decision: context, options, decision, consequences. | [ADR](adr/README.md) |
| Agent | An executable AI agent profile with one zone of responsibility, roles, skills, KPIs and a prompt template; canonical location — `.agents/agents/`. | [Agents](../vectora-kit/docs/agents.md), [catalog](../vectora-kit/docs/catalog/agents.md) |
| Agent preamble | Operating rules shared by every agent, appended to generated agents; canonical location — `.agents/agent-preamble.md`. | [Preamble](../.agents/agent-preamble.md) |
| Vectora Kit | This framework: an installable operating system for AI-native engineering in any repository (agents, skills, workflows, councils, Project Brain, runtime, gates). | [Installation](../vectora-kit/docs/installation.md) |
| Vectora Kit block | The part of a shared file (`AGENTS.md`, `docs/README.md`, `.gitignore`) between `vectora-kit:start`/`vectora-kit:end` markers that the framework owns and refreshes; the rest belongs to the project. | [Installation](../vectora-kit/docs/installation.md#what-gets-installed) |
| Allowed files | Files and directories the task assignee may change. | [Workflow](../vectora-kit/docs/agents.md#agent-task) |
| Autonomy level | What an agent may do without a human: L0 advise, L1 draft, L2 implement, L3 coordinate; L4 operate is human-only. | [Autonomy levels](../policies/autonomy-levels.md) |
| Brain entry | A typed, dated, owned knowledge record in `project-brain/` (pattern, anti-pattern, lesson, incident, report, release, design note, context). | [Project Brain](../project-brain/README.md#entry-format) |
| Canonical document | The single document where a fact, number or rule lives; all others link to it. | [documentation standard](../vectora-kit/standards/documentation.md) |
| Catalog | The generated roster of agents, roles and skills in `vectora-kit/docs/catalog/`; never edited by hand. | [Agent catalog](../vectora-kit/docs/catalog/agents.md) |
| Command palette | The `Ctrl K` / `⌘ K` dialog in the web UI that finds pages and runs any action the current page offers; every action is reachable from it. | [UX principles](ux.md#1-keyboard-first) |
| Consensus record | The council's output: tally, recommendation, conditions, vetoes, dissent and an empty human decision line. | [Template](../vectora-kit/templates/council-record.md) |
| Council | A chartered group of agents that recommends on a class of major decisions after blind positions, critique and a tally. | [Councils](../vectora-kit/docs/organization/councils.md) |
| Debate mode | Structured rounds between agents with opposing positions to expose the crux of a disagreement. | [Debate and consensus](../vectora-kit/docs/organization/debate-and-consensus.md) |
| Decision agent | A read-only agent that compares alternatives on a standard matrix and recommends with a confidence score; never writes code. | [Decision board](../vectora-kit/docs/catalog/agents.md#decision-board) |
| Decision record | A structured comparison of options with weights, scores, recommendation, confidence and reversal conditions. | [Template](../vectora-kit/templates/decision-record.md) |
| Delegate | An agent principal working on an issue on behalf of its assignee; the assignee is always a human who stays responsible. | [UX principles](ux.md#6-humans-and-agents) |
| Department (Kit) | A group of agents with a shared mission and a core lead. | [Structure](../vectora-kit/docs/organization/structure.md#departments) |
| Department (Core) | A group of projects in the product; its members' roles count in every project of it. Not to be confused with a Kit department of agents. | [Projects](projects.md#departments) |
| Effective role | A person's role in a project: the highest of their own role in it and the roles they inherit (from its department). | [Projects](projects.md#departments) |
| Edition | One of the ways Vectora is offered: Kit (MIT, in any repository), Core (open source, self-hosted), Cloud (hosted by us), Enterprise (in the customer's infrastructure). | [Product](../PRODUCT.md#editions) |
| Eval case | A reference task with input, expected result and rubric that proves an agent or skill works. | [Evals](../vectora-kit/evals/README.md) |
| Fallback agent | The core agent that covers an extended agent's zone when the extended agent is not in the active profile. | [Structure](../vectora-kit/docs/organization/structure.md#activation-profiles) |
| Handoff report | Result, changed files, evidence of checks, limitations, open questions and the next owner. | [Template](../vectora-kit/templates/handoff-report.md) |
| Independent review | A check of a result by another agent or human in a separate session with a fresh context; the author never approves their own change. | [Workflow](../vectora-kit/docs/agents.md#workflow) |
| Issue status | One of a project's own ordered statuses an issue is in (e.g. *In review*); has a name, a colour and a status type; one is the project's default. | [Issues](issues.md#statuses) |
| KPI | A metric from the metrics dictionary attached to an agent; targets are set by humans. | [Metrics](../vectora-kit/docs/organization/metrics.md) |
| Lock file | `vectora-kit/lock.json` — installed framework version and hashes of installed framework files; the basis of safe updates. | [Installation](../vectora-kit/docs/installation.md#update) |
| Major decision | A decision classified in the approval matrix as requiring a council recommendation and a human approver. | [Approval matrix](../policies/approval-matrix.md) |
| Managed file | A framework file that `vectora-kit update` refreshes unless the project changed it. | [Installation](../vectora-kit/docs/installation.md#what-gets-installed) |
| MCP | Model Context Protocol — the protocol for connecting tools to agents; none are connected by default; the product may build or connect servers via an ADR. | [MCP](../vectora-kit/integrations/mcp.md) |
| Object key | The human name of an object that people and agents see and type: `VX-123`, `VX-ADR-18`, `VX-DOC-7`; the UUID stays the internal id. | [Projects](projects.md#object-keys) |
| Peek panel | A side panel that shows the focused item of a list without leaving the list; its state is in the URL. | [UX principles](ux.md#4-lists-peek-and-detail) |
| Playbook | Step-by-step response to an operational situation; humans act, agents assist. | [Playbooks](../vectora-kit/playbooks/README.md) |
| Project Brain | The persistent project knowledge: one search entry point over canonical documents plus typed entries. | [Project Brain](../project-brain/README.md) |
| Project configuration | `vectora-kit.yml` — the project, its stack, profile, memory, quality strictness and runtimes; injected into agents as Project context. | [Installation](../vectora-kit/docs/installation.md#project-configuration-vectora-kityml) |
| Quality gate | An automated command or evidence requirement a change must pass at a stage. | [Quality gates](../policies/quality-gates.md) |
| Role | A job title the organization recognizes; served by exactly one agent. | [Role index](../vectora-kit/docs/catalog/agents.md#role-index) |
| Runtime adapter | Generator of agent files for one agent runtime (Claude Code, Codex, OpenCode, Cursor, Windsurf, Copilot). | [Agent runtimes](../vectora-kit/integrations/agent-runtimes.md) |
| Seed file | A starting file the installer creates once if missing; afterwards it belongs to the project and is never updated. | [Installation](../vectora-kit/docs/installation.md#what-gets-installed) |
| Skill | An agent's reusable method in `.agents/skills/<name>/SKILL.md`: purpose, inputs, outputs, steps with "Done when", best practices, mistakes, example, prompt. | [Skill standard](../vectora-kit/templates/skill.md) |
| Standard | A normative engineering rule set (naming, testing, logging…). | [Standards](../vectora-kit/standards/README.md) |
| Status type | The shared kind of an issue status — `backlog`, `unstarted`, `started`, `done`, `canceled` — that views and progress across projects work with. | [Issues](issues.md#statuses) |
| Task card | The contract for one piece of work: owner, allowed files, input contract, acceptance criteria. | [Template](../vectora-kit/templates/task-card.md) |
| Tier | `core` (generalist, active by default) or `extended` (specialist with a fallback). | [Structure](../vectora-kit/docs/organization/structure.md#activation-profiles) |
| Triage | The queue where work created by agents waits until a human accepts, edits or rejects it. | [UX principles](ux.md#6-humans-and-agents) |
| Workflow | A multi-agent process with actors, sequence, parallel groups, checkpoints, gates, escalation and artifacts. | [Workflows](../vectora-kit/workflows/README.md) |

## Deprecated synonyms

Words we do not use and their replacements.

| Do not use | Use |
| --- | --- |
| `architect` (agent) | `software-architect` or the specific architect agent |
| `ai-engineer` for the agent that designs this repository's agents | `agent-engineer` (`ai-engineer` builds AI features in the product) |
| Knowledge base, knowledge folder | Project Brain |
| Roster table in docs/agents.md | Catalog |
