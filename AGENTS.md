# Orchera repository instructions

Orchera is an open-source, MCP-native platform for aggregating tools, authoring capabilities visually, and managing deployments through authorized agents. Generic asynchronous workflows, scheduled triggers, and arbitrary untrusted code are outside scope.

## References for each task

Read the goals, requirements, stack, architecture, and tracker before selecting or implementing work. Use the detailed specification sections and applicable ADRs for the area you touch.

| Reference                                                                                                                                          | Use                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [Product goals](docs/PRODUCT_GOALS.md)                                                                                                             | Product intent, user outcomes, and scope                         |
| [Requirements](docs/REQUIREMENTS.md) and [master specification](docs/specifications/GREENFIELD_MASTER_PROMPT.md)                                   | Detailed behavior, constraints, and numbered acceptance criteria |
| [Technology stack](docs/TECH_STACK.md)                                                                                                             | Required technologies and unresolved choices                     |
| [Architecture](architecture.md) and [security policy](SECURITY.md)                                                                                 | Runtime boundaries, tenant isolation, and controls               |
| [MVP tracker](docs/MVP_TRACKER.md), [implementation plan](docs/IMPLEMENTATION_PLAN.md), and [implementation status](docs/IMPLEMENTATION_STATUS.md) | Next unblocked item, phase sequence, and verified baseline       |
| [Frontend product experience](docs/specifications/GREENFIELD_MASTER_PROMPT.md#36-frontend-product-experience)                                      | Product requirements for frontend work                           |
| [Contributing](CONTRIBUTING.md) and [evidence log](CODEX_EVIDENCE.md)                                                                              | Development commands, decision records, and task history         |

The master specification governs product requirements. Accepted ADRs record approved implementation decisions. Workspace manifests and the lockfile establish installed versions. The tracker owns MVP item states. Surface conflicts that change a requirement or security boundary before implementing the affected change.

## Engineering rules

Keep strict TypeScript in pnpm workspaces. Keep Next.js in frontend/ and the two Fastify entry points in backend/. Separate control-plane authoring and deployment from execution-plane MCP invocation. Share browser-safe contracts and declarative NodeSpecs. Keep user configuration in graph instances and execute immutable compiled artifacts with tenant isolation and runtime authorization.

Organize code by domain and export public APIs through module index.ts files. Keep routes thin, reuse domain services, justify unsafe any, and avoid forwarding layers and placeholder features.

## Task workflow

1. Read applicable instructions and recent evidence, inspect the working-tree state and tagged files, and identify affected contracts, tests, and decisions. Ask the user to tag additional files when needed.
2. Start a chronological entry in [CODEX_EVIDENCE.md](CODEX_EVIDENCE.md) for every repository-related task, including questions, reviews, read-only investigations, and requests that result in no implementation changes. Record follow-ups, corrections, and changed requirements in chronological order in the active entry. Use a new entry when a request starts a separate task. For implementation, follow the requested item or select the next unblocked MVP item. Record the item ID or applicable master acceptance criteria.
3. Preserve unrelated changes. Protect validation and authorization, justify dependencies, and document significant decisions and alternatives in ADRs and the evidence core. Obtain authorization for destructive actions, commits, pushes, and deployments.
4. Run relevant tests, lint, type checks, and builds. Review the diff and update any affected architecture, requirements, and implementation status. Update the tracker when an item advances or its blocker changes. Mark an item complete only after its acceptance checks pass.
5. Finalize the evidence entry before the final response. Record the prompt faithfully with secrets redacted, each project change made or observed in the task, each decision and its rationale, verification commands and results, limitations, and outcome. Attribute user-reported changes and decisions to the user and distinguish reported facts from independently verified results. Record blocked, failed, partial, canceled, and reverted work. Append corrections to historical entries and keep the evidence core current when established project knowledge changes. Exclude private reasoning. If an explicit read-only restriction prevents updating the log, report the outstanding entry in the final response.

Use [local development](docs/guides/LOCAL_DEVELOPMENT.md) for setup and verification commands.
