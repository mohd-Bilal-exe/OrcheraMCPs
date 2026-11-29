# Local development

Install Node.js 24 LTS, the pnpm version declared in package.json, and Docker with Compose v2. Run `pnpm install --frozen-lockfile`. Copy the root .env.example to .env and supply a developer-generated PostgreSQL password before starting Compose.

Run `pnpm dev` for infrastructure, frontend and both planes. The frontend defaults to http://127.0.0.1:3000, control liveness to http://127.0.0.1:3001/health/live, and execution liveness to http://127.0.0.1:3002/health/live.

Run `pnpm dev:all` to also start the local MCP proof at http://127.0.0.1:3003/mcp. Press Ctrl+C to stop the application servers. PostgreSQL and Redis stay running in Docker.

Export `DATABASE_URL` and `REDIS_URL` in the shell before `pnpm test:integration`. The local database uses user and database name `orchera` on port 5432, and Redis runs on port 6379. Percent-encode special characters in the database password when constructing the connection URL. Run `pnpm db:migrate` to apply the authoring and dashboard session migrations to a local development database. The authoring integration tests apply the migrations in disposable schemas and require permission to create schemas.

## Dashboard authentication

Configure a dedicated first-party Auth0 Regular Web Application with Authorization Code enabled, RS256 ID tokens, and `client_secret_basic` (Basic) token endpoint authentication. Enable the intended dashboard test connection and add the exact callback `http://127.0.0.1:3000/api/auth/callback` to Allowed Callback URLs. Use a distinct application for the ChatGPT MCP client. [Auth0 application settings](https://auth0.com/docs/get-started/applications/application-settings) · [Auth0 credential settings](https://auth0.com/docs/get-started/applications/credentials)

Export the following in the control-plane process environment. Store the client secret in your local secret store or deployment secret manager.

| Variable                       | Value                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `DASHBOARD_ORIGIN`             | `http://127.0.0.1:3000` for local development or the exact HTTPS dashboard origin |
| `DASHBOARD_OIDC_ISSUER`        | Auth0 tenant issuer origin, such as `https://example.us.auth0.com/`               |
| `DASHBOARD_OIDC_CLIENT_ID`     | Dashboard application client ID                                                   |
| `DASHBOARD_OIDC_CLIENT_SECRET` | Dashboard application client secret                                               |
| `DATABASE_URL`                 | PostgreSQL connection URL for the migrated control-plane database                 |

Run the migrations, then start `pnpm dev:control` and `pnpm dev:frontend`. If you change `CONTROL_PORT`, set it for both processes. Open `http://127.0.0.1:3000/studio` and choose **Sign in to Studio**. Create or open a project, then add a capability by entering its display name and tool name. **Sign out** clears the local session. A subsequent project API request returns 401. With all dashboard variables unset, the control plane starts in health-only mode and Studio shows a connection error.

## Test a Studio draft

Open a capability from its project. A new capability starts with an unsaved addition graph. Select a node on the canvas or in **Node settings** to edit its schema, change an input source or supply a constant. Choose **Save draft**, enter JSON values under **Test arguments**, and choose **Run saved draft**. For the starter graph, `{"left":4,"right":2}` returns `{"sum":6}`. If another author saves first, Studio keeps your changes and reports the revision conflict.
