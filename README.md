# Orchera

**Build once. Empower any agent.**

Orchera is open-source, harness-independent capability infrastructure. Build and test reusable capabilities in Studio, re-export existing tools directly, and publish approved revisions through MCP for compatible agent harnesses.

[Self-host with Docker](docs/guides/SELF_HOSTED_AUTH.md#setup) · [Local development](docs/guides/LOCAL_DEVELOPMENT.md) · [Google Cloud staging](docs/guides/GCP_STAGING.md) · [MVP tracker](docs/MVP_TRACKER.md) · [Roadmap](docs/IMPLEMENTATION_PLAN.md) · [Contributing](CONTRIBUTING.md) · [License](LICENSE)

The [self-hosted authentication setup](docs/guides/SELF_HOSTED_AUTH.md#setup) builds a Docker image for Studio, capability publishing, and MCP with an Orchera-managed sign-in. The guide includes the HTTPS setup for remote client testing.

## Current status

Studio supports authenticated node editing, draft testing, and approval and activation of saved revisions. The execution plane serves approved graphs and direct MCP re-exports through a project endpoint. The isolated Docker setup has one Orchera-managed issuer and one PostgreSQL service. CI verified installation, browser authoring, OAuth-authenticated invocation, refresh, revocation, and restart persistence. A live ChatGPT invocation against an operator-hosted Docker copy remains open. Existing staging still uses Auth0. [Implementation status](docs/IMPLEMENTATION_STATUS.md)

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

## What changed

Orchera’s public positioning now centers on reusable capabilities across compatible harnesses. The [product goals](docs/PRODUCT_GOALS.md) define the role of MCP and the next release slice.
