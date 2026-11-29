# Orchera repository instructions

Orchera is an open-source MCP platform for aggregating tools, authoring capabilities visually, and managing deployments through authorized agents. Generic asynchronous workflows, scheduled triggers, and arbitrary untrusted code are outside scope.

Keep strict TypeScript in pnpm workspaces. The Next.js frontend and Fastify backend live at the root. Separate control-plane authoring and deployment from execution-plane MCP invocation. Share browser-safe contracts and declarative NodeSpecs. Store user configuration in graph instances and execute immutable compiled artifacts with tenant isolation and explicit authorization.

Organize code by domain. Export public APIs through module index.ts files. Keep routes thin, reuse domain services, justify unsafe any, and avoid unnecessary abstraction and placeholder features.

Before edits, read applicable instructions and recent evidence, inspect authorized files and working-tree state, and identify affected contracts, tests, and decisions. Preserve unrelated changes. Test new behavior, protect validation and authorization, and justify dependencies. Do not perform destructive actions, commit, push, or deploy without authorization.

Run relevant tests, lint, type checks, and builds. Review changes and update status and architecture documentation. Report failures and limitations. Record significant decisions, provenance, alternatives, and trade-offs in ADRs and the evidence core.

Start each substantive task with a chronological CODEX_EVIDENCE.md entry and finalize it before responding. Record the prompt faithfully with secrets redacted, decisions, changes, verification, and outcome. Preserve historical entries and append corrections. Record blocked, failed, partial, and reverted work. For read-only tasks report the outstanding entry. Never record private reasoning or fabricate evidence.
