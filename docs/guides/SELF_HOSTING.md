# Self-host the Orchera MVP

Run Studio, the control plane, and the execution plane as three services on one host. Use a TLS reverse proxy and a PostgreSQL database. Redis is optional for the execution artifact cache. The application processes listen on loopback.

## Build and migrate

Install Node.js 24 LTS and the pnpm version declared in the root manifest. From the checkout, run:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm db:deploy
```

Provide the target `DATABASE_URL` to the migration process. `db:deploy` applies the checked-in Prisma migrations and can be rerun after a successful deployment. Run it before starting the new application version. The migration process needs permission to create and alter application tables.

## Application services

Run each command under the host's service manager as a dedicated, unprivileged user. Supply secrets through the service manager or secret store.

| Service         | Command from the workspace                       | Default loopback port |
| --------------- | ------------------------------------------------ | --------------------: |
| Studio          | `pnpm --filter @orchera/frontend start`          |                  3000 |
| Control plane   | `pnpm --filter @orchera/backend start:control`   |                  3001 |
| Execution plane | `pnpm --filter @orchera/backend start:execution` |                  3002 |

Use the same migrated PostgreSQL database for both planes. Keep `CONTROL_PORT` consistent with Studio's build and runtime if you change it. The build records Studio's same-origin API rewrites.

- Set `DASHBOARD_ORIGIN` to the HTTPS Studio origin. Register that origin's exact `/api/auth/callback` with the dashboard OIDC client.
- Set `EXECUTION_MCP_ORIGIN` to the HTTPS execution origin. Issue tokens whose audience is the full project MCP resource URL. Use explicit project grants.
- If enabling management MCP, set `MANAGEMENT_MCP_ORIGIN` and issue tokens for the separate management resource audience and scope.
- Configure the credential vault and connector allowlists on the participating planes before testing outbound tools.

See the [environment settings and OAuth details](LOCAL_DEVELOPMENT.md) for each feature.

## HTTPS reverse proxy

| Public request                                                                                                                      | Loopback destination                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Studio hostname and its same-origin `/api/auth/*` and `/api/projects/*` paths                                                       | Studio on port 3000. Next.js forwards the API paths to the control plane. |
| Execution hostname with `/mcp/projects/*` or `/.well-known/oauth-protected-resource/mcp/projects/*`                                 | Execution plane on port 3002.                                             |
| Optional management hostname with `/mcp/management/projects/*` or `/.well-known/oauth-protected-resource/mcp/management/projects/*` | Control plane on port 3001.                                               |

Preserve the public `Host` header and exact path at the MCP routes. Forward the authorization and MCP headers, and enable streaming on the MCP routes. Keep PostgreSQL and Redis on a private network. Omit credentials, request bodies, and OAuth callback query strings from proxy logs.

Confirm the control and execution `/health/live` endpoints return HTTP 200 over loopback. Then verify the protected resource from its public origin. An unauthenticated MCP request advertises its OAuth metadata. Continue with the [MVP release walkthrough](MVP_RELEASE_WALKTHROUGH.md).
