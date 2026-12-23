# Local development

Use the [Docker quick start](SELF_HOSTED_AUTH.md#setup) to try a complete local Studio and MCP installation without setting up Node, pnpm, or an external identity provider on the host. Use the workspace instructions below when changing source code or working on the external-OIDC deployment.

Install Node.js 24 LTS, the pnpm version declared in package.json, and Docker with Compose v2. Run `pnpm install --frozen-lockfile`. Copy the root .env.example to .env and supply a developer-generated PostgreSQL password before starting Compose.

Run `pnpm dev` for infrastructure, frontend and both planes. The frontend defaults to http://127.0.0.1:3000, control liveness to http://127.0.0.1:3001/health/live, and execution liveness to http://127.0.0.1:3002/health/live.

Run `pnpm dev:all` to also start the local MCP proof at http://127.0.0.1:3003/mcp. Press Ctrl+C to stop the application servers. PostgreSQL and Redis stay running in Docker.

Run `pnpm auth:proof start --studio` for the full Better Auth rehearsal with the workspace runtime and managed PostgreSQL. Use `pnpm auth:proof start` for the standalone arithmetic fixture. Both use a dedicated proof database and prompt for the first administrator. [Native setup and client checks](SELF_HOSTED_AUTH.md#host-runtime-with-managed-postgresql)

Run `pnpm dev:local` to start or reuse all four local HTTP servers. If Docker is unavailable, the launcher starts the HTTP servers and reports that Compose was skipped.

Run `pnpm dev:tunnel` with `cloudflared` installed to start the local stack and print temporary public HTTPS URLs for Studio, the control plane, the execution plane, and the synthetic MCP proof. Keep the launcher running to use the URLs. Ctrl+C closes the tunnels and stops any application servers the launcher started. PostgreSQL and Redis are reachable through the local application only. Cloudflare Quick Tunnels support the proof's HTTP requests and have no SSE support.

For authenticated remote authoring, use a stable HTTPS Studio hostname configured as `DASHBOARD_ORIGIN` and register its exact `/api/auth/callback` URL in Auth0. Studio sends browser API requests through its same-origin Next.js rewrites. The temporary tunnel launcher leaves dashboard authentication settings as configured locally.

Export `DATABASE_URL` and `REDIS_URL` in the shell before `pnpm test:integration`. The local database uses user and database name `orchera` on port 5432, and Redis runs on port 6379. Percent-encode special characters in the database password when constructing the connection URL. Run `pnpm db:migrate` to apply the database migrations to a local development database. The authoring integration tests apply the migrations in disposable schemas and require permission to create schemas.

## Dashboard authentication with external OIDC

Configure a dedicated first-party Auth0 Regular Web Application with Authorization Code enabled, RS256 ID tokens, and `client_secret_basic` (Basic) token endpoint authentication. Enable the intended dashboard test connection and add the exact callback `http://127.0.0.1:3000/api/auth/callback` to Allowed Callback URLs. Use a distinct application for the ChatGPT MCP client. [Auth0 application settings](https://auth0.com/docs/get-started/applications/application-settings) · [Auth0 credential settings](https://auth0.com/docs/get-started/applications/credentials)

For local development, copy `backend/.env.example` to the Git-ignored `backend/.env` and fill in the settings below. `pnpm dev:control` and Prisma load this file. Production uses the control-plane process environment and its secret manager.

| Variable                       | Value                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `DASHBOARD_ORIGIN`             | `http://127.0.0.1:3000` for local development or the exact HTTPS dashboard origin |
| `DASHBOARD_OIDC_ISSUER`        | Auth0 tenant issuer origin, such as `https://example.us.auth0.com/`               |
| `DASHBOARD_OIDC_CLIENT_ID`     | Dashboard application client ID                                                   |
| `DASHBOARD_OIDC_CLIENT_SECRET` | Dashboard application client secret                                               |
| `DATABASE_URL`                 | PostgreSQL connection URL for the migrated control-plane database                 |

Run the migrations, then start `pnpm dev:control` and `pnpm dev:frontend`. Restart the control plane after changing `backend/.env`. If you change `CONTROL_PORT`, set it for both processes. Open `http://127.0.0.1:3000/studio` and choose **Sign in to Studio**. Create or open a project, then add a capability by entering its display name and tool name. **Sign out** clears the local session. A subsequent project API request returns 401.

If Studio says dashboard sign-in isn’t configured, check the four dashboard settings in `backend/.env` and restart the control plane. With all dashboard settings unset, the control plane serves its liveness endpoint and leaves the sign-in and project routes disabled.

## Project credential vault

Apply the database migrations before enabling the vault. Set `CREDENTIAL_VAULT_KEYS` to a JSON object from version labels to 64-character hexadecimal keys. Set `CREDENTIAL_VAULT_ACTIVE_KEY` to one label from that object, then restart the control plane. Generate each key with a cryptographically secure random generator. Keep local keys in `backend/.env`; inject independent production keys from a secret manager.

Project owners manage credentials under `/api/projects/:projectId/credentials` through the dashboard origin. Use an active dashboard session and include that origin on mutations. The create request takes `kind` (`https-bearer`), `name`, a canonical HTTPS `origin` such as `https://api.example.com`, and `token`. Keep secrets in the token field. The API returns metadata, including the encryption key version.

| Method | Path suffix             | Behavior                                      |
| ------ | ----------------------- | --------------------------------------------- |
| GET    | none                    | List credential metadata                      |
| POST   | none                    | Create a credential                           |
| POST   | `/:credentialId/rewrap` | Re-encrypt the credential with the active key |
| DELETE | `/:credentialId`        | Revoke the stored credential                  |

To rotate encryption, add a newly generated key to the keyring and make it available to every vault instance before switching the active version. Switch all instances to the new active version before rewrapping. Rewrap credentials while the old key is still available and verify each project's listed key versions. Retain old keys securely for any encrypted backups you still need to restore.

## Test a Studio draft

Open a capability from its project. A new capability starts with an unsaved addition graph. Use the settings button on a canvas node or choose **Configure node** in **Node settings** to open the right-side inspector. Edit configuration and choose input sources as upstream outputs or fixed values. **Handle preview** shows the resulting typed ports and lets you expose optional ports or give them display labels. Choose **Apply changes** to commit the configuration as one undoable edit. Studio saves after a pause in editing. Choose **Save draft** to save immediately. Check **Graph validation** for missing required inputs, unused tool arguments and orphan nodes. Resolve every issue before testing or publishing. When Studio shows a valid saved draft, enter JSON values under **Test arguments** and choose **Run saved draft**. For the starter graph, `{"left":4,"right":2}` returns `{"sum":6}`.

Choose **Add node** to search the palette, or drag an output to the empty canvas to see compatible nodes. Configure the new node, then wire the target manually. Required and primary ports are visible by default. Expand optional ports on the node as needed. Select an addition node and use **Duplicate node** to insert a copy, or **Copy node** and **Paste node** to reuse it later in the same draft editor. The copy retains compatible inputs. Connect its output into the graph before running the draft.

### Run an HTTPS draft node

Apply the migrations and open **Connections and execution policy** in Studio. With public reads enabled, credential-free GET and HEAD need no per-destination environment configuration. Whole path segment or query value placeholders such as `{city}` create a required string input named `parameter:city`. Use canonical HTTPS URLs on port 443 without fragments or user info. For writes or bearer authentication, propose and approve a reusable HTTPS connection with its exact template and allowed methods. The execution plane checks project policy and grants during discovery and dispatch.

Add **HTTPS Request** in Studio and choose an approved project connection or configure a public read. Enter the HTTPS origin, add path segments and query values, and choose **Graph input** for each dynamic value. For a weather graph, add a dynamic path segment named `city`, then connect the Tool Input `city` string output to the generated request `city` input. Connect **status** to an integer Tool Output field or **body** to a string output field. For public responses, choose a JSON object or array response to expose the typed **json** port. Use **Select JSON field** to extract a value by JSON Pointer, **Map JSON object** to assemble a result, or **Parse JSON** for an existing raw text response. Authenticated requests use an approved connection and expose status only. POST, PUT and PATCH require a text or configured JSON **body** input. Write operations require an owner-confirmed draft test. Orchera sends one attempt per request node. If a POST fails after dispatch, check the upstream result before running it again.

If another author saves first, Studio pauses autosave and keeps your local changes. Download the unsaved graph, or choose **Load latest and keep a backup** to switch the editor to the latest revision. The backup is available for download until you leave the editor. After a connection failure, choose **Retry save** to resume saving.

### Test and publish a Resend capability

Apply the database migrations and configure the vault in both planes. The isolated Better Auth installation derives a separate encryption key from its stable installation secret if no explicit vault keyring is provided. Open the project's **Resend API keys** section and save a sending-only key for the verified sender. Studio fixes its credential origin to `https://api.resend.com` and stores it through the encrypted project vault. Use an authorized test recipient.

Add **Resend Email** to a graph with Tool Input and Tool Output. In the inspector, set the sender, exact recipient allowlist, select the saved Resend API key by name, and set the content format. Bind the recipient, subject and content inputs from approved tool inputs or constants. Connect the email ID output. Save the draft, enter a test event ID, and confirm the send when running that revision. Use a new ID for a distinct email. Reuse the original ID and inputs within 24 hours if the outcome is unknown.

An owner-authorized Management MCP agent can call `list_credentials` with `{"origin":"https://api.resend.com"}` to select a saved credential reference. The response contains names, IDs and origins along with the secure Studio setup link. Agents never receive API key values and still need an owner-confirmed test and publication for the send capability.

Review the displayed send policy, approve that saved revision and activate it. In **Deployment**, open **Resend invocation access**, choose a current project member, and use **Grant Resend access** or **Revoke Resend access**. Refresh access to read the current state after another owner's change or an uncertain response. Revoking the vault credential also prevents subsequent dispatch.

With an active owner session, read the current members and grant state at `GET /api/projects/:projectId/capabilities/:capabilityId/resend-grants`. Send a `POST` to the same path from the dashboard origin with `{"memberId":"<local project member UUID>","enabled":true}` to grant access or use `false` to revoke it. The published MCP tool requires an extra `eventId` argument alongside its graph arguments. Reserve that name for the invocation when defining Tool Input properties.

## Discover and test an external MCP tool

Apply the migrations, propose an external MCP connection in Studio and approve its exact URL and permitted upstream tool names. Use a public HTTPS endpoint that supports stateless Streamable HTTP with JSON responses. Select or securely create an optional origin-bound bearer credential.

As the project owner in Studio, open **External MCP tools**, choose an approved server, and select **Discover tools**. Inspect the tool's schemas, enter JSON arguments, and confirm **Test external tool** before Orchera invokes it. Select **Pin tool** to save the verified schema. Rediscover the tool if the server reports that its metadata changed. If a test outcome is uncertain, check the upstream for effects before repeating the call.

With an owner dashboard session and the dashboard origin header, send `POST /api/projects/:projectId/external-mcp/discover` with `{"url":"https://tools.example.com/mcp"}`. Then send `POST /api/projects/:projectId/external-mcp/test` with the same `url`, the returned tool `name` and `fingerprint`, the tool's `arguments` object, and `"confirm": true`. HTTP 409 means the tool metadata changed or the tool disappeared. Discover it again before testing. A failure after sending the tool call can leave external effects, so check the upstream result before submitting another test.

To save the tool schema, send `POST /api/projects/:projectId/external-mcp/pins` with the discovered `url`, `name` and `fingerprint`. Read the saved snapshot with `GET /api/projects/:projectId/external-mcp/pins/:pinId` or test it with `POST /api/projects/:projectId/external-mcp/pins/:pinId/test` and a body containing `arguments` and `"confirm": true`. An authenticated upstream call returns a success flag.

In Studio, add **External MCP Tool**, apply the returned pin ID and connect the Tool Input **arguments** object to the node's **arguments** input. Connect **result** to a string Tool Output field to receive the result as JSON text. Save the draft, run the saved revision, and confirm the listed outbound calls.

### Create a direct re-export draft

Choose **Use for direct re-export** on the pinned tool to fill the pin ID in **New capability**, or enter an existing pin ID manually. Enter a display name and a unique tool name. Open the created capability, enter its test arguments as JSON, and choose **Test saved revision**. Confirm the outbound call in the browser.

To replace the pin, send `POST /api/projects/:projectId/capabilities/:capabilityId/revisions/external` with the current `expectedRevision` and a verified `pinId` from the same project. The previous revision remains available for testing. The API returns HTTP 409 if the revision has moved.

### Approve and activate a tool artifact

Open a direct re-export draft or save a deterministic graph in Studio. In **Deployment**, verify the tool name and revision, choose **Approve revision**, then choose **Activate approved revision**. To restore an earlier deployment, choose it under **Previously published version**, click **Roll back**, and confirm the target. A draft edit in another session requires reviewing the new revision. An active version change requires refreshing deployment status. HTTPS and external MCP graph nodes are available for draft testing.

Apply the deployment migration. Use an owner dashboard session and send the dashboard origin on writes. The base path is `/api/projects/:projectId/capabilities/:capabilityId/deployments`.

| Request                 | Body and result                                                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET` base path         | Read the active deployment ID, draft and active revisions, eligible approval, and history. Pass `?before=` with the returned `nextCursor` to read older versions. |
| `POST` to `/approvals`  | Submit the reviewed `revision` and public tool `name`. The response supplies an approval `id` and expiration.                                                     |
| `POST` to the base path | Submit `approvalId` and `expectedDeploymentId` as the owner who approved the draft.                                                                               |
| `POST` to `/rollback`   | Submit a previously published `deploymentId` for this capability and the current `expectedDeploymentId`.                                                          |

HTTP 409 signals a stale active version or unavailable approval. Reload the active head and review the draft before retrying. These routes update deployment state. Public MCP access depends on the execution-plane OAuth path.

### Enable the protected project MCP route

Set `EXECUTION_MCP_ORIGIN` to the canonical HTTPS origin, `EXECUTION_OAUTH_ISSUER` to the exact issuer identifier, and `EXECUTION_OAUTH_JWKS_URL` to its trusted HTTPS key-set URL. Configure `DATABASE_URL` so both planes read the same project connection policy. The development launcher loads `backend/.env`. The listener stays on loopback, and any authorized HTTPS proxy must preserve the canonical Host header.

Set `EXECUTION_MCP_GRANTS` to a JSON array of `projectId`, OAuth `subject`, and `capabilityIds` entries. The issuer and subject must identify a current project member. The authorization server must issue a signed RS256 access token with `mcp:tools` and a single audience of `https://<execution-host>/mcp/projects/<projectId>`. For bearer-backed upstreams, configure the vault keyring in the execution plane and grant a project owner.

The endpoint advertises authorization metadata at `/.well-known/oauth-protected-resource/mcp/projects/<projectId>`. With no execution OAuth configuration, the process serves liveness only. Live OAuth and upstream verification remain part of the MVP acceptance checks.

Set `REDIS_URL` in the execution plane to enable the shared immutable artifact cache. The execution worker also holds a bounded in-memory cache. Each request still reads the authorized active version from PostgreSQL. A Redis miss, invalid payload, or connection failure falls back to the exact PostgreSQL artifact. See the [artifact cache decision](../decisions/ADR-012-immutable-artifact-cache.md).

## Management MCP

Apply the migrations for deployment review requests. Enable the optional control-plane resource with `MANAGEMENT_MCP_ORIGIN`, `MANAGEMENT_OAUTH_ISSUER`, `MANAGEMENT_OAUTH_JWKS_URL`, and `MANAGEMENT_MCP_USERS`. Use a stable HTTPS origin and list explicitly authorized agent principals as a JSON array of `{"projectId":"<project UUID>","subject":"<OAuth subject>"}`. The configured subject must already be a project member through the same verified issuer. Issue a token with the exact `/mcp/management/projects/:projectId` HTTPS audience and the `mcp:manage:drafts` scope. The resource publishes OAuth discovery metadata and uses the MCP SDK over Streamable HTTP.

Use `get_node_catalog`, `get_node_spec`, `resolve_node_handles` and `list_connections` to inspect installed node types, operations, configuration, typed ports and the project policy. `apply_graph_patch` atomically edits nodes, edges, bindings, description and canvas positions with an expected head revision. Use `list_capabilities`, `create_tool`, `get_draft` and `save_draft` to read or create an immutable revision. `validate_tool` compiles that revision, reports unused public inputs and indicates publication eligibility. `test_tool` runs deterministic graphs and accepts an optional exact `expectedOutput` object. A mismatch returns `success: false` and `assertion: "mismatch"`. `get_execution_trace` returns node indexes, states, assertion outcome and error codes from the same control-plane worker for up to ten minutes, without output or argument values. Public-read drafts can be tested by management MCP under the current project policy. Privileged draft tests require the owner in Studio. Use `request_approval` with the revision and current tool name after checking the intended behavior. For an asserted deterministic test, supply its matched `testTraceId`; mismatched, expired and unrelated traces are rejected. The owner reviews, approves and activates privileged revisions through Studio. When the owner enables safe agent publication in the project, their management identity can use `publish_safe` with matching test evidence and the expected active deployment ID.

## What changed

The setup above serves deterministic graph capabilities and direct MCP re-exports. Published Resend setup and a live test-recipient walkthrough will be documented when the connector lands. See [ADR-015](../decisions/ADR-015-published-resend-capability.md).
