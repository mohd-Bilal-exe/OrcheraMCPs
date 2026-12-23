# Self-hosted authentication proof

Use this guide to evaluate the Docker self-hosting path with synthetic accounts and disposable data. The combined Studio and MCP stack uses a single Better Auth issuer and one PostgreSQL database named `orchera_studio_rehearsal`. The standalone arithmetic proof uses `orchera_auth_proof`. Existing staging uses Auth0. [Authentication architecture](../architecture/AUTHENTICATION.md)

The proof pins Better Auth, OAuth Provider, CIMD, the Prisma adapter, and the Better Auth CLI to 1.7.30. This patch fixes immediate connection failures in the Node CIMD transport. Prisma remains on 7.5.0. [Better Auth changelog](https://better-auth.com/changelog)

## Setup

For the combined web service backed by free Render Postgres, follow the [Render first-call walkthrough](RENDER_FIRST_CALL.md).

For a Docker-only install, clone or download the repository and run these commands from the root with Docker Compose installed. If using a prebuilt image, use the matching source and Compose files that come with it.

```sh
docker compose -f compose.auth-proof.yaml build studio
docker compose -f compose.auth-proof.yaml run --rm studio setup
docker compose -f compose.auth-proof.yaml up -d --wait studio
```

The build creates `orchera-auth-proof:local`. Setup creates the database and signing and introspection secrets, applies both sets of migrations, and prompts for the first administrator in an interactive terminal. Public signup is disabled. Open [Studio on port 3010](http://127.0.0.1:3010/studio) to edit and publish capabilities and copy MCP URLs. The `auth-state` and `postgres-data` volumes hold installation secrets and application data. Keep both volumes across upgrades and preserve them together when backing up an installation. The `studio` service publishes port 3010 on host loopback. For remote clients, choose the HTTPS origin before your first setup. [Remote client setup](#connect-from-a-remote-client)

To update an existing installation, keep the same Compose project name, volumes, and public origin. Back up PostgreSQL and `auth-state`, rebuild the image from the updated checkout, and rerun `studio setup` before starting your usual service. Setup reapplies pending migrations and reuses the existing administrator and secrets. Preserve `gateway-data` if you use the bundled gateway so Caddy keeps its certificate state.

### Install from the tested CI image

On Linux `amd64`, open a passing push run in [GitHub Actions](https://github.com/mohd-Bilal-exe/OrcheraMCPs/actions/workflows/ci.yml) and download `orchera-self-hosted-linux-amd64-<commit>` from **Artifacts**. GitHub requires sign-in to download workflow artifacts, which are retained for seven days. The archive includes the matching source and Compose files. [GitHub artifact download instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)

Extract the artifact ZIP, then run these commands in the extracted directory.

```sh
sha256sum -c SHA256SUMS
docker image load --input orchera-auth-linux-amd64.tar.gz
tar -xzf orchera-source.tar.gz
cd Orchera
docker compose -f compose.auth-proof.yaml run --rm studio setup
docker compose -f compose.auth-proof.yaml up -d --wait studio
```

The image is tagged `orchera-auth-proof:local`. Docker Compose still obtains the PostgreSQL image and, when enabled, Caddy. Use the source build above on other architectures.

### Host runtime with managed PostgreSQL

After cloning the repository and running `pnpm install --frozen-lockfile`, run `pnpm auth:proof start --studio`. The command initializes `.env.auth-proof`, preserves existing secrets, generates the isolated Prisma client, starts the proof PostgreSQL Compose service, applies migrations, and prompts for the first administrator’s email and hidden password. Public signup is disabled.

For the isolated Render installation, follow the [administrator recovery steps](RENDER_FIRST_CALL.md#change-or-recover-an-existing-administrator-login) to change an existing administrator's login while retaining project data.

The combined launcher creates one application database and applies Studio migrations to `public` and Better Auth migrations to `orchera_auth`, then builds and starts Studio. The initial administrator uses the same Orchera UUID for sign-in and Studio. The launcher prints the Studio URL. You can split preparation and launch with `pnpm auth:proof setup --studio` followed by `pnpm auth:proof serve`. The local default is `http://127.0.0.1:3010`.

Run `pnpm auth:proof start` in a standalone proof environment for the isolated arithmetic fixture. It prints a sign-in page and a fixed MCP project URL. For a standalone proof using an existing disposable loopback PostgreSQL server, set `AUTH_PROOF_DATABASE_URL` to a database named `orchera_auth_proof`.

To run the combined rehearsal against an existing disposable PostgreSQL server, create a loopback database named `orchera_studio_rehearsal` and set `AUTH_STUDIO_REHEARSAL_DATABASE_URL` in a fresh private environment file. Set `AUTH_PROOF_ENV_FILE` to that file. Setup derives the scoped auth connection from the one URL. Existing rehearsal files with a separate `AUTH_PROOF_DATABASE_URL` continue to open their existing authentication database. Managed setup uses the fixed Compose service at loopback port 55437 and ensures the configured proof databases exist before migrations. Repeated setup preserves initialized databases and their credentials.

## Create and publish your first capability

1. Sign in to Studio with the initial administrator. Create a project, then create a capability with display name `Add numbers` and tool name `add_numbers`.
2. Open the capability’s graph and use the starter addition graph. Open a node’s configuration to inspect its inputs and edit the graph if needed. Save the draft. With the starter bindings in place, run the saved draft with `{"left":4,"right":2}` and confirm `{"sum":6}`.
3. Approve the saved revision and select **Publish approved revision**. Back on the project page, use **MCP permissions** to grant your account **Run Add numbers**. **Create and edit drafts via MCP** is a separate grant.
4. Select **Copy URL to run tools**. Use this URL in your MCP client. Compatible clients can connect through CIMD without registering an OAuth app in a separate dashboard. Clear a run grant in Studio to deny subsequent calls with that user’s existing access token.

In the shared-database rehearsal, a project owner can use **New editor’s email** in **MCP permissions** to create a single-use link for a teammate who needs a new Orchera account. Send the link privately before it expires in one hour. The teammate sets their password on Orchera and signs in with the invited email. Refresh the project page to see them in the permission panel and grant access to individual tools.

A teammate who already has an account can share **Your Orchera user ID** from the Studio projects page. Enter that ID in **MCP permissions** and select **Add editor**. To remove access, expand their entry and select **Remove editor**. Removal deletes their project grants. Adding the same person again creates editor membership with no grants from the earlier membership.

## Connect from a remote client

Set `AUTH_PROOF_MODE=oauth` and `AUTH_PROOF_ORIGIN` to your HTTPS origin before the first setup. The gateway must preserve that Host and keep authorization URLs, query strings, and headers out of request logs. The same origin serves Studio, authentication, authoring, and both project MCP audiences. Use a fresh proof database when changing the issuer. `local` and `test` modes accept only loopback origins. The proof process rejects `NODE_ENV=production`, while the Studio child serves a production build.

For an owner-managed Docker install reachable from ChatGPT, point a DNS hostname you control at your Docker host and make ports 80 and 443 reachable for automatic TLS. Set `AUTH_PROOF_MODE=oauth` and `AUTH_PROOF_ORIGIN=https://orchera.example.com` in your shell before the first setup, replacing the example hostname with yours. Use the same settings for subsequent commands. After building the image and running `setup`, start the `gateway` service with the command below. It starts Studio too and uses the same origin for TLS and OAuth.

```sh
docker compose -f compose.auth-proof.yaml up -d --wait gateway
```

If you already run Caddy on the host, you can keep it as your gateway. Use [the proof gateway configuration](../../deploy/Caddyfile.auth-proof), set `ORCHERA_AUTH_PROOF_HOST` in Caddy’s service environment to your DNS hostname, and continue starting the `studio` service directly. The configuration preserves the request path and Host and suppresses HTTP request and error logs at the gateway. [Caddy reverse proxy defaults](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults) · [Caddy logging options](https://caddyserver.com/docs/caddyfile/options#log)

Better Auth rate limiting runs in `local` and `oauth` modes and uses the socket peer address supplied by Fastify. Forwarded IP headers do not set the rate-limit key. Connections from the same reverse proxy share one upstream bucket. If the gateway needs per-client limits, configure them at that gateway. The loopback-only `test` mode leaves rate limiting off for protocol fixtures.

Before connecting ChatGPT or another client, run the credential-free readiness check against the authorized HTTPS origin and the project you plan to connect.

```sh
node scripts/check-mcp-oauth.mjs --self-hosted https://orchera.example.com <project-uuid>
```

For a Docker-only installation, run the same check from the image.

```sh
docker compose -f compose.auth-proof.yaml run --rm --no-deps --entrypoint node studio \
  scripts/check-mcp-oauth.mjs --self-hosted https://orchera.example.com <project-uuid>
```

The command verifies the two project audiences, their scopes and issuer, anonymous challenges, public-client CIMD and PKCE S256 discovery with DCR disabled, and the sign-in page’s no-store policy. It does not perform login or invoke a tool.

### Connect ChatGPT

1. In a ChatGPT workspace that allows custom MCP plugins, open **Plugins**, select the plus button, and choose **Add custom MCP server**. Paste the project execution URL from Studio, choose OAuth with CIMD, and create the plugin. [OpenAI connection instructions](https://developers.openai.com/plugins/deploy/connect-chatgpt)
2. Install the plugin and use it in a test conversation. When prompted, sign in to Orchera with the account that has the run grant and allow the requested access. For the starter graph, ask ChatGPT to invoke `add_numbers` with `left=4` and `right=2`. Confirm that the tool response reports `sum: 6`.
3. Record the actual result before reporting compatibility. Docker CI verified the SDK path with ChatGPT’s published metadata and a synthetic account. Live ChatGPT invocation on this Docker build remains a separate check. [Client compatibility](#client-compatibility)

## Repeatable checks

For standalone fixtures using the native launcher, `pnpm auth:proof resource projects <uuid>` and `pnpm auth:proof resource profiles <uuid> <parent-project-uuid>` create synthetic resources. Append `--disable` to pause them. In full Studio, create or disable projects and profiles through the regular authoring controls. Resource provisioning is automatic.

On an isolated loopback test database, apply the proof migrations and run `node backend/proofs/auth/exercise.ts` with `AUTH_PROOF_MODE=test`, a loopback `AUTH_PROOF_ORIGIN`, the proof database URL, and dedicated 32-byte random values for `AUTH_PROOF_SECRET` and `AUTH_PROOF_INTROSPECTION_SECRET`. Reuse those values for reruns against the same disposable database. The script exercises real provider and database paths with a synthetic CIMD fetcher. It benchmarks Fastify injection and PostgreSQL without external network or graph execution latency.

### Exercise Studio authoring and graph execution

1. Create a fresh disposable loopback PostgreSQL database named `orchera_studio_rehearsal`. Set both `AUTH_STUDIO_REHEARSAL_DATABASE_URL` and `DATABASE_URL` to its URL. Set `AUTH_PROOF_DATABASE_URL` to the same URL with `?schema=orchera_auth` appended.
2. Run `pnpm db:deploy` and `node backend/node_modules/prisma/build/index.js migrate deploy --config backend/proofs/auth/prisma.config.ts` from the repository root. The exercise creates its own synthetic administrator. For an existing split-layout test fixture, use the saved proof settings instead.
3. Run `node backend/proofs/auth/exercise.ts`. The script links a synthetic Better Auth account to an existing owner UUID, saves and approves a `staging_add` graph through the Studio API, publishes it, and invokes it through the regular execution route using an opaque access token. It checks both MCP SDK modes, refresh, revocation, exact audience, membership, a project and user-scoped capability grant, and an introspection outage.
4. To include a Studio page check, start `pnpm dev:frontend` with `CONTROL_HOST=127.0.0.1`, `CONTROL_PORT` set to the proof port, and `ORCHERA_STUDIO_PUBLIC_ORIGIN` set to the proof origin. Set `AUTH_STUDIO_REHEARSAL_FRONTEND` to the local frontend origin before running the exercise. Leave the proof port available for the exercise itself. The script checks server-rendered signed-out, project list, and project detail pages.

The Studio exercise also creates a project through the regular API after startup. The existing CIMD client discovers its UUID-based URL and invokes a graph without client registration or a restart. If initial provisioning fails, discovery retries from the saved project once the provider is available. The `verify` CI job runs the certificate-verified loopback variant on a freshly migrated database with synthetic client metadata.

The exercise imports synthetic legacy grants and uses the persisted capability grant for execution. It checks that rebuilding the app preserves access and that removing the grant denies the same bearer. See the [legacy grant audit and import commands](../architecture/AUTHENTICATION.md#reconcile-legacy-grants-on-an-isolated-copy).

With the Studio rehearsal enabled, the exercise tests Management MCP against its own project audience and draft scope. A synthetic CIMD client completes OAuth, tests the saved graph, refreshes, and validates the graph again. The exercise checks cross-audience rejection in both directions, requires the management scope, and verifies revocation and live management grant and membership removal. Hosted client acceptance for Management MCP remains pending.

On the rehearsal’s Studio project page, owners can use **Disable MCP access** or **Enable MCP access**. Disabling pauses both published execution and Management MCP while project editing remains available. Studio reports pending OAuth synchronization if the provider update needs a retry. Use grant or token revocation when an individual authorization must stay revoked after the project is re-enabled.

Use **Capability profiles** on the same page to create an endpoint for a selected set of project capabilities. Save the profile and use **Copy MCP URL**. Renaming the profile keeps the URL stable. Clients authorize directly against the profile’s URL using the same Orchera issuer. Published capabilities still require the caller’s current grant, and disabling the project pauses its profiles.

### Link a staging test owner

After setting up the combined rehearsal with both schemas in one database, run `pnpm auth:proof staging-link <projection.json> <private-invitation-file> <rehearsal-email>`. Supply the verified project UUID, name, owner UUID, and an `owner` role in the projection. Use a disposable account and a private invitation file. The command accepts the OAuth proof mode for HTTPS and test mode for loopback. The owner opens the one-time link, sets a rehearsal password, and signs in to the original project in Studio. The invitation expires after one hour.

Append `--publish-fixture` to prepare the fixed `staging_add` graph before generating the invitation. The operator’s rehearsal administrator UUID records the approval and activation. The command grants execution to the selected owner in the same transaction. A repeated run keeps an identical active fixture in place. It refuses to replace an edited fixture or restore a revoked grant.

## Client compatibility

| Client                                  | Evidence required                                                                                                 | Status                                                                                                                                                                                                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SDK v2.4.0 legacy and pinned 2026-07-28 | Discover `staging_add`, invoke `4 + 2`, verify refresh and revocation                                             | Passed with PostgreSQL 17.12 and a synthetic CIMD client                                                                                                                                                                                                                     |
| MCP Inspector 2.13.0                    | Independent OAuth login, discovery, and authenticated invocation                                                  | The CLI completed CIMD and PKCE S256 on loopback against the combined rehearsal and invoked the published graph with result `{"sum":6}`. The test used synthetic browser navigation and CIMD metadata. Public HTTPS and the Inspector web UI remain unverified.              |
| ChatGPT                                 | HTTPS discovery, login, consent, CIMD exchange, `staging_add` returning `6`, refresh and revoked access rejection | User reported `6` before and after scoped revocation. The proof database independently confirmed the ChatGPT session, access issuance, refresh rotations, and a replacement token after revocation. Direct rejection of a revoked bearer passed in the local SDK fixture.    |
| Codex 0.162.1                           | Independent OAuth login and authenticated `staging_add` invocation                                                | Passed on loopback HTTP against the combined rehearsal. The CLI app-server completed CIMD and PKCE S256, discovered the tool, and returned `{"sum":6}` from the published graph. The earlier standalone proof also passed over HTTPS. Combined public HTTPS remains pending. |

ChatGPT’s public CIMD document currently advertises public-client and signed-assertion methods in the plural field and selects signed assertions in the legacy preference. Use the metadata document and callback shown by the actual connection. [OpenAI authentication guidance](https://developers.openai.com/plugins/build/auth) · [ChatGPT client metadata](https://chatgpt.com/oauth/client.json)

The combined proof advertises public-client token exchange. For the stable ChatGPT CIMD URL, it selects `none` only when the document explicitly offers it. The certificate-verified loopback exercise uses a snapshot of the document’s protocol fields and rejects an altered callback. The Docker CI check also fetched the published document through the running issuer, verified the exact callback without visiting it, and completed invocation, refresh, and revocation with a synthetic account. Live ChatGPT acceptance of the combined HTTPS endpoint remains pending. [Passing Docker compatibility check](https://github.com/mohd-Bilal-exe/OrcheraMCPs/actions/runs/49084916686/job/150988026999)

### Exercise MCP Inspector OAuth locally

Use the combined disposable configuration above. Install `@modelcontextprotocol/inspector@2.13.0` in a separate test directory and set `AUTH_PROOF_INSPECTOR_OAUTH_CLI` to the absolute path to the package’s `clients/launcher/build/index.js`. Use a loopback HTTP issuer at `http://127.0.0.1:<AUTH_PROOF_PORT>` and leave port 6276 available for Inspector’s exact redirect URI. Run `node backend/proofs/auth/exercise.ts` with the same test-mode settings. The fixture performs login and consent for a synthetic owner. Inspector exchanges the code, discovers the deployed tool, and calls it from a second CLI invocation using its stored authorization. Its temporary storage is deleted after the check. [MCP Inspector authorization tutorial](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/docs/2026-07-28/tutorials/security/authorization.mdx)

### Exercise Codex OAuth locally

Use the combined disposable configuration with a loopback HTTP issuer. Set `AUTH_PROOF_CODEX_BINARY` to the absolute path to the Codex CLI executable and run `node backend/proofs/auth/exercise.ts`. The test used version 0.162.1 and supplied the public stable Codex CIMD document’s relevant fields to the disposable server. The real app-server selects CIMD, opens an ephemeral loopback callback, exchanges the code, lists the tools, and invokes `staging_add` through its own authenticated connection. Its OAuth storage is isolated and removed after the check. The test requires no OpenAI sign-in or model call. [Codex MCP OAuth documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [Public Codex client metadata](https://chatgpt.com/oauth/codex/client.json)

### Exercise HTTPS on loopback

Use a fresh combined disposable database and set `AUTH_PROOF_ORIGIN=https://127.0.0.1:3041` and `AUTH_PROOF_PORT=3040` before applying migrations. Set `AUTH_PROOF_LOOPBACK_TLS_CERT` and `AUTH_PROOF_LOOPBACK_TLS_KEY` to a disposable PEM certificate with a `127.0.0.1` IP subject alternative name and its key. Set `NODE_EXTRA_CA_CERTS` to the certificate before starting Node. Run `node backend/proofs/auth/exercise.ts` in test mode. This option uses the SDK and built-in HTTPS gateway. Run it separately from the Inspector, Codex, and Studio page options that use an HTTP origin. Keep the private key and environment file outside source control.

### Verify refresh and revocation in ChatGPT

Use the exact CIMD client URL shown for the connection and the project UUID from Studio’s execution URL. The following commands use the standalone fixture’s UUID and the stable ChatGPT client. Replace the UUID when testing a Studio project.

```sh
pnpm auth:proof activity projects 3835a25e-d091-4fb1-b099-bfb3a74f4ab8 https://chatgpt.com/oauth/client.json
pnpm auth:proof revoke-access projects 3835a25e-d091-4fb1-b099-bfb3a74f4ab8 https://chatgpt.com/oauth/client.json
```

For Docker, prefix either subcommand with `docker compose -f compose.auth-proof.yaml exec -T studio sh deploy/start-auth-proof.sh` in place of `pnpm auth:proof`.

After the first successful invocation, record the activity counts and let the five-minute access token expire. Invoke again through the same connection and confirm that `rotatedRefresh` increased. Then run `revoke-access` and verify that the revoked bearer receives HTTP 401. An automatically refreshed replacement can still work while the project permission is enabled. The operator commands report counts and leave refresh credentials available.

To verify withdrawal of tool access, clear **Run Staging add** for the test owner in Studio’s **MCP permissions** panel and retry from the same connection. The endpoint should deny execution even if ChatGPT obtains a fresh bearer. Restore the permission after the test if the rehearsal owner still needs access. Keep the OAuth token and domain permission results in the evidence log.

## Before changing providers

| Check                                 | Current evidence                                                                                                                                                                                                                                      |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project and profile lifecycle         | The combined local exercise used an existing CIMD client with a newly created project and profile, recovered interrupted provisioning, and enforced live disablement.                                                                                 |
| Exact audience and live authorization | The combined local exercise rejected cross-project, profile, and management audiences and denied already-issued credentials after membership or grant removal.                                                                                        |
| Refresh, revocation, and transport    | The combined SDK proof invoked the published graph before and after refresh over loopback HTTPS and rejected the revoked bearer. The separate local transport exercise covers both negotiated Streamable HTTP modes.                                  |
| Codex and MCP Inspector               | Both real CLIs completed OAuth and invoked the published graph on the combined loopback endpoint. Combined public HTTPS acceptance is still pending.                                                                                                  |
| ChatGPT                               | The user confirmed an authenticated invocation on the earlier isolated fixture. The combined published-graph endpoint still needs ChatGPT acceptance over approved HTTPS.                                                                             |
| Installation and cutover              | Native and Docker installs passed. Docker CI reloaded the exported image, recreated the containers, and preserved the administrator, project, active deployment, execution grant, and TLS trust. Staging and production provider cutover remain open. |

1. Start the disposable combined rehearsal with the approved public HTTPS origin and run the readiness command above against the prepared project. If it fails, record the failed check and resolve it before signing in.
2. Connect the exact execution URL in ChatGPT. Sign in to Orchera, consent, and ask ChatGPT to invoke `staging_add` with `left=4` and `right=2`. Record the structured `{"sum":6}` result and the client used.
3. Verify refresh, scoped token revocation, and live withdrawal of the capability grant using the steps above. Record the outcomes for the revoked token, any replacement, and the withdrawn permission. Verify public Studio sign-out, and run the independent Codex and MCP Inspector checks against the same HTTPS origin.
4. Record the results and any blockers in the evidence log. Change the staging or production provider only after the required checks pass and the provider change receives separate approval. [Evidence log](../../CODEX_EVIDENCE.md#codex-0062--implement-the-isolated-better-auth-compatibility-proof)

## Introspection measurements

The earlier standalone Windows run with Better Auth 1.7.29 used 300 calls per sample at concurrency 10. Introspection P50/P95/P99 was **73.3/115.3/153.4 ms**. P50 invocation latency rose from **25.8 ms** with a fixed benchmark introspection response to **104.1 ms** with real verification. Database queries rose from **3 to 12** per invocation and throughput fell from **258 to 87 calls per second**. An injected introspection outage denied all 10 requests with `503` in **4.1 ms**. These figures include local Fastify and PostgreSQL only.

Set `AUTH_PROOF_BENCHMARK_PUBLISHED=1` when running the Studio exercise to measure the published graph path. The test runs 300 calls per sample at concurrency 10 after 20 warmups. It reports standalone introspection with claim validation, execution of the already-loaded graph, the complete route with fixed introspection claims, and the complete route with real introspection. Membership, resource state, grants, and artifact reads remain live in both route samples. The fixed response exists only inside the exercise.

The combined loopback Windows run with Better Auth 1.7.30 measured the following.

| Sample                         | P50/P95/P99 (ms)  | PostgreSQL queries per call | Calls per second |
| ------------------------------ | ----------------- | --------------------------- | ---------------- |
| Introspection and claim checks | 77.8/102.5/106.1  | 9                           | 119              |
| Loaded arithmetic graph        | 0.32/0.59/0.67    | 0                           | 23,279           |
| Complete route, fixed claims   | 28.9/41.1/43.3    | 4                           | 284              |
| Complete route, introspection  | 131.5/184.5/200.5 | 13                          | 69               |

Real introspection added 102.6 ms at P50 in this run. All ten concurrent requests failed closed with HTTP 503 in 3.1 ms during an injected introspection outage. The consolidated project resource check still uses one query, and the authenticated path uses 13. Host load varied between runs. These timings apply to this loopback workload. [Historical measurements](../../CODEX_EVIDENCE.md#codex-0062--implement-the-isolated-better-auth-compatibility-proof)

The same benchmark also reports `providerOperations` from 20 separately traced sequential verifications. Two runs each recorded three OAuth client reads, two resource reads, and one read each for the access token, client-resource binding, session, and user. Summed Prisma-reported query duration averaged 6.23 and 7.22 ms per verification in the two sequential samples. These figures are separate from the request latency measured at concurrency 10. The profile emits only allowlisted operation names, counts, and timings. [Prisma query timing reference](https://www.prisma.io/docs/orm/v7/reference/prisma-client-reference)

Measure provider processing and connection-pool behavior before adopting a different token model. Consolidating repeated reads can preserve per-request revocation and fail-closed behavior if the same live checks still run. JWT verification with a live revocation lookup would retain a datastore dependency and add key and revocation-list management. JWT-only verification delays revocation until expiry, and a positive introspection cache delays revocation until its entry expires. The rehearsal continues to use uncached opaque token introspection.
