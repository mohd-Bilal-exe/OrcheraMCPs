# Orchera

**Open-source orchestration for the Model Context Protocol.**

Orchera brings tools from multiple MCP servers together. Its roadmap includes a visual editor for composing capabilities, managed MCP endpoints for serving them, and a management MCP server for authorized agents.

[Get started](docs/guides/LOCAL_DEVELOPMENT.md) · [MVP tracker](docs/MVP_TRACKER.md) · [Roadmap](docs/IMPLEMENTATION_PLAN.md) · [Contributing](CONTRIBUTING.md) · [License](LICENSE)

## Current status

The workspace includes a Next.js application, separate Fastify control and execution processes, local PostgreSQL and Redis configuration, a [loopback MCP echo proof](docs/architecture/MCP_ARCHITECTURE.md), and initial graph topology compilation. See the [local development guide](docs/guides/LOCAL_DEVELOPMENT.md) for setup and the [implementation status](docs/IMPLEMENTATION_STATUS.md) for verification.

| Command                  | Purpose                                         |
| ------------------------ | ----------------------------------------------- |
| `pnpm infra:up`          | Start and wait for PostgreSQL and Redis         |
| `pnpm dev:frontend`      | Start the frontend                              |
| `pnpm dev:control`       | Start the control plane                         |
| `pnpm dev:execution`     | Start the execution plane                       |
| `pnpm dev:mcp-proof`     | Start the isolated MCP echo server              |
| `pnpm dev`               | Start local infrastructure and all applications |
| `pnpm test`              | Run unit and HTTP injection tests               |
| `pnpm test:integration`  | Verify live PostgreSQL and Redis connections    |
| `pnpm lint`              | Lint source                                     |
| `pnpm format:check`      | Check source formatting                         |
| `pnpm typecheck`         | Check workspace package types                   |
| `pnpm build`             | Build workspace packages and applications       |
| `pnpm db:migrate`        | Run Prisma development migrations               |
| `pnpm evidence:validate` | Validate evidence entry structure               |

## Project references

- [Product goals](docs/PRODUCT_GOALS.md), [requirements](docs/REQUIREMENTS.md), and [master specification](docs/specifications/GREENFIELD_MASTER_PROMPT.md)
- [Technology stack](docs/TECH_STACK.md), [architecture](architecture.md), and [security policy](SECURITY.md)
- [Agent workflow](AGENTS.md), [MVP tracker](docs/MVP_TRACKER.md), and [development evidence](CODEX_EVIDENCE.md)

## License

Orchera's original code is licensed under [GNU AGPL v3.0 only](LICENSE). If you modify Orchera and users interact with that version over a network, section 13 requires you to offer those users the corresponding source. Third-party dependencies retain their own licenses.

Use [private vulnerability reporting](SECURITY.md) for security issues.
