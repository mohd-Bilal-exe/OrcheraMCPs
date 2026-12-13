# Self-host Orchera

Start with the [Docker quick start](SELF_HOSTED_AUTH.md#setup) to run Studio, OAuth, and MCP with one PostgreSQL service and an Orchera-managed account. Build from source or load the CI-tested image. Add [the bundled HTTPS gateway](SELF_HOSTED_AUTH.md#connect-from-a-remote-client) when testing a remote MCP client from infrastructure you control.

## External OIDC deployment

Use the following instructions for the existing external-provider topology. Studio, the control plane, and the execution plane run as separate services. Use a TLS reverse proxy and PostgreSQL. Redis is optional for the execution artifact cache. The application processes listen on loopback. For the existing staged deployment, see the [Google Cloud runbook](GCP_STAGING.md#quick-path-with-docker-compose).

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

| Public request                                                                                                                   | Loopback destination                                                      |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Studio hostname and its same-origin `/api/auth/*` and `/api/projects/*` paths                                                    | Studio on port 3000. Next.js forwards the API paths to the control plane. |
| Execution hostname with `/mcp/projects/*` or `/.well-known/oauth-protected-resource/mcp/projects/*`                              | Execution plane on port 3002.                                             |
| MCP hostname with `/mcp/management/projects/*` or `/.well-known/oauth-protected-resource/mcp/management/projects/*` when enabled | Control plane on port 3001.                                               |

Preserve the public `Host` header and exact path at the MCP routes. Forward the authorization and MCP headers, and enable streaming on the MCP routes. Keep PostgreSQL and Redis on a private network. Omit credentials, request bodies, and OAuth callback query strings from proxy logs.

The [example Caddyfile](../../deploy/Caddyfile) uses two DNS hostnames pointed at the same host. Set `ORCHERA_STUDIO_HOST` and `ORCHERA_MCP_HOST` in Caddy's service environment to the hostnames without schemes or paths. With the default application ports, use the file as the gateway configuration. Set `DASHBOARD_ORIGIN` to the HTTPS Studio origin and set `EXECUTION_MCP_ORIGIN` to the HTTPS MCP origin. If using management MCP on the same hostname, set `MANAGEMENT_MCP_ORIGIN` to that MCP origin as well. Each MCP resource still has its own full URL, token audience, and scope.

```sh
caddy validate --config deploy/Caddyfile --adapter caddyfile
```

The example uses automatic HTTPS, so DNS and inbound ports 80 and 443 must be ready before startup. Access logging is disabled in the example. Keep Caddy's default streaming behavior for MCP. Its negative `flush_interval` setting allows upstream requests to continue after a client disconnect. [Caddy reverse proxy documentation](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming)

Confirm the control and execution `/health/live` endpoints return HTTP 200 over loopback. Then verify the protected resource from its public origin. An unauthenticated MCP request advertises its OAuth metadata. Run the public OAuth preflight against the exact project resource and configured issuer before connecting ChatGPT.

```sh
node scripts/check-mcp-oauth.mjs "$PROJECT_MCP_URL" "$EXECUTION_OAUTH_ISSUER" mcp:tools
```

For the first ChatGPT test, publish an owner-approved addition graph from a dedicated test project and grant the test principal access. Use the project resource URL in the ChatGPT connection and call the addition tool with `{"left":4,"right":2}`. Record discovery and the expected `{"sum":6}` result. Continue with the upstream, revocation, and release checks in the [MVP release walkthrough](MVP_RELEASE_WALKTHROUGH.md).
