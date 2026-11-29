# Orchera

Orchera is an MCP-native orchestration platform for aggregating existing tools, authoring capabilities visually, and serving deployed capabilities through managed MCP endpoints.

Phase 0 provides the workspace, a Next.js application, separate Fastify liveness services, and local development infrastructure. See the [local development guide](docs/guides/LOCAL_DEVELOPMENT.md) for setup and the [implementation status](docs/IMPLEMENTATION_STATUS.md) for verification.

| Command                  | Purpose                                         |
| ------------------------ | ----------------------------------------------- |
| `pnpm infra:up`          | Start and wait for PostgreSQL and Redis         |
| `pnpm dev:frontend`      | Start the frontend                              |
| `pnpm dev:control`       | Start the control plane                         |
| `pnpm dev:execution`     | Start the execution plane                       |
| `pnpm dev`               | Start local infrastructure and all applications |
| `pnpm test`              | Run unit and HTTP injection tests               |
| `pnpm test:integration`  | Verify live PostgreSQL and Redis connections    |
| `pnpm lint`              | Lint source                                     |
| `pnpm format:check`      | Check source formatting                         |
| `pnpm typecheck`         | Check workspace package types                   |
| `pnpm build`             | Build workspace packages and applications       |
| `pnpm db:migrate`        | Run Prisma development migrations               |
| `pnpm evidence:validate` | Validate evidence entry structure               |

See the [architecture](docs/architecture/SYSTEM_ARCHITECTURE.md), [implementation plan](docs/IMPLEMENTATION_PLAN.md) and [development evidence](CODEX_EVIDENCE.md).
