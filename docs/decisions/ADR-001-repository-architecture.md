# ADR-001 Repository architecture

Status: Accepted for Phase 0.

The owner selected strict TypeScript, a pnpm monorepo, a Next.js frontend, a Fastify backend with separate control and execution entry points, PostgreSQL, Prisma and Redis. Direct pnpm workspace scripts cover the current package graph without adding a build orchestrator.

The agent selected Node 24 LTS to match the installed runtime, native type stripping for backend development, TypeScript emission for production and a loopback-only bind for development. CommonJS and an extra watch transpiler were considered. ESM with NodeNext keeps production import rules explicit, while native development requires erasable TypeScript syntax in entry points. Postgres and Redis use loopback Compose ports. Shared contracts start with liveness, and the Prisma schema contains the PostgreSQL datasource until a persistent feature needs a migration.

Vitest and Fastify Inject test HTTP serialization without real sockets. Separate integration tests query PostgreSQL and Redis directly. CI provisions those services with Compose. Provider, MCP SDK version and dependency choices for future features are deferred to the phases that exercise them.

## What changed

The Phase 0 TypeScript workspace and two Fastify processes provide the foundation for capability-first authoring and execution. See [ADR-013](ADR-013-capability-first-architecture.md).
