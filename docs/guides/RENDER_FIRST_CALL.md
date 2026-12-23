# First ChatGPT call on free Render with Better Auth

Deploy the test installation as one Docker web service. It serves Studio, Better Auth and the project MCP endpoint on the same Render HTTPS origin. Use a dedicated Render Postgres database named `orchera_studio_rehearsal` and a synthetic test account. Free web services sleep after 15 idle minutes and free Postgres expires after 30 days. [Render free limits](https://render.com/docs/free)

## 1. Prepare locally

Make the changes in this checkout available on the Git branch Render will build. Keep credentials out of Git. For a new installation, generate two independent secrets by running this command twice in a private terminal.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

For an already initialized installation, reuse its signing and introspection secrets and original issuer. If a database credential has been shared, rotate it and copy the replacement internal URL from Render. [Database credential rotation](https://render.com/docs/postgresql-credentials)

## 2. Configure the Render web service

Use a **Free** web service in the same region and workspace as the dedicated database. Select the updated branch, **Docker** runtime and `./Dockerfile.render`. Leave Root Directory and Docker Command empty. Use the assigned `onrender.com` URL throughout this test.

| Environment variable              | Value                                                                                                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                    | The complete **Internal Database URL** copied from Render, including the PostgreSQL scheme, credentials and database name. Use the URL without query parameters. |
| `AUTH_PROOF_SECRET`               | First generated secret. Keep it stable.                                                                                                                          |
| `AUTH_PROOF_INTROSPECTION_SECRET` | Second generated secret. Keep it stable.                                                                                                                         |
| `AUTH_BOOTSTRAP_EMAIL`            | The email you will use to sign in to Studio. Required on the first startup with an empty database.                                                               |
| `AUTH_BOOTSTRAP_PASSWORD`         | A unique 12–128 character password for that account. Required on the first startup with an empty database.                                                       |

The external DB URL is for clients outside Render. This setup only uses the internal URL. Remove manually configured `AUTH_PROOF_ORIGIN`, `AUTH_PROOF_MODE`, `AUTH_PROOF_DATABASE_URL`, `AUTH_STUDIO_REHEARSAL_DATABASE_URL` and `AUTH_PROOF_PORT`. The launcher derives these from the internal URL, the assigned Render origin and the web port. You can keep `PORT=3010`. Leave `NODE_ENV` unset for the proof process. [Render-provided environment variables](https://render.com/docs/environment-variables)

Deploy the service. On startup it applies the Studio and Better Auth migrations and creates the first administrator in PostgreSQL. Later starts reuse that account. When the logs show the Studio URL, visit its `/studio` path and sign in. After confirming sign-in, remove the two `AUTH_BOOTSTRAP_*` values and redeploy. Your login continues to use the password you chose.

### Change or recover an existing administrator login

Keep the existing `DATABASE_URL`, `AUTH_PROOF_SECRET`, `AUTH_PROOF_INTROSPECTION_SECRET` and Render origin. In the web service's environment, set `AUTH_BOOTSTRAP_EMAIL` and `AUTH_BOOTSTRAP_PASSWORD` to the desired credentials and add `AUTH_RECOVER_ADMIN=true`. Save and deploy the service. When the logs show `Administrator credentials recovered` (or that the credentials already match), sign in with the desired credentials. Remove `AUTH_RECOVER_ADMIN` and the two bootstrap values after verifying sign-in, then redeploy. The recovery updates the existing administrator account's email/password, preserving the user ID, project ownership, capabilities, deployments and grants. Existing sessions and OAuth tokens are invalidated when the credentials change, so reconnect affected MCP clients with the new login. Recovery is safe to retry with the same credentials and refuses to replace another account's email. No database reset is required.

## 3. Publish and grant the tool

Create a project, then a capability named **Add numbers** with tool name `add_numbers`. Select **Load addition example** in the new blank graph and save it. Run the saved draft with `{"left":4,"right":2}` and check for `{"sum":6}`. Approve the revision and select **Publish approved revision**. In the project's **MCP permissions**, grant your account **Run Add numbers**. Select **Copy URL to run tools**.

With Studio awake, run the public readiness check from your local checkout. Replace the origin and UUID with the values from the copied execution URL.

```powershell
node scripts/check-mcp-oauth.mjs --self-hosted https://YOUR-SERVICE.onrender.com YOUR-PROJECT-UUID
```

## 4. Call it from ChatGPT

Open **Plugins → + → Add custom MCP server** in a workspace that permits custom connections. Paste the execution URL, which ends in `/mcp/projects/<project-uuid>`. Choose **OAuth with CIMD**, create and enable the plugin, then sign in to Orchera as the account with the run grant and approve access. In a new chat select the plugin with `@` and ask **“Call add_numbers with left 4 and right 2.”** Inspect the tool activity for `add_numbers` and the result `{"sum":6}`. [OpenAI connection instructions](https://developers.openai.com/plugins/deploy/connect-chatgpt)

## Create a capability from ChatGPT

In the project’s **MCP permissions**, grant your account **Create and edit drafts via MCP**. Select **Copy URL to create drafts** and add it to ChatGPT as a second OAuth with CIMD connection. The agent can discover the node catalog, configure nodes, wire their typed ports, arrange the canvas, validate and test exact revisions. To delegate safe publication, enable **Allow owner’s management agent to publish tested safe capabilities** under **Connections and execution policy**. Otherwise ask the agent to request review, approve and publish the revision in Studio and grant run access. Refresh your execution connection to discover the new capability.

The project has two default connections under **MCP permissions**. Use the execution URL for every published capability your account can run. Use the authoring URL for agent draft work. Optional profile URLs under **Advanced connections** narrow discovery to a chosen subset of those run grants. Management initialization includes graph-authoring instructions for Mathematical Expression, If / Else, Merge and DB Query as well as the existing nodes.

### Create a weather capability

Make sure **Allow credential-free public HTTPS reads** is enabled in Studio. No API-specific Render environment variable is needed.

Refresh the Management MCP connection and ask it to create a weather capability accepting a city name, using a public weather API, discovering the node catalog, connecting the configured request parameter and response ports, and testing two different cities. For example, `https://wttr.in/{city}?format=3` exposes the string input `parameter:city`. The agent should connect `argument:city` to `parameter:city` and the HTTPS `body` to the Tool Output field. It should read back and validate the saved graph, then run the public-read test through Management MCP.

Open the saved revision in Studio to inspect both wires. The request configuration should show the template. The service can be unavailable or exceed Orchera’s execution deadlines. If automatic safe publication is enabled, the agent can publish the exact passing revision and grant the owner run access. Otherwise review and publish it in Studio and grant **Run** access. Refresh the execution MCP connection and ask ChatGPT to call the newly published tool with a city.

### Connect authenticated or write APIs

Ask the management agent to propose the API connection with the exact URL or template, permitted methods and credential requirement. Open the returned Studio link, select an existing origin-bound credential or securely enter a new bearer token, and approve. The agent can reuse the approved connection on any capability in the project. Test privileged operations in Studio before publishing. Revocation disables dependent connector calls immediately. Keep API keys and bearer tokens in the credential vault.

The same workflow applies to external MCP connections. Approve the endpoint and its permitted tool names, discover and pin the upstream tool, then compose the pin in a graph. Existing execution URLs and capability profiles continue to apply.

### Create a mathematical or conditional capability

Ask the management agent to create `multiply_numbers` using a Mathematical Expression node configured with `{{left}} * {{right}}`, connect both named numeric arguments to the generated variable handles and connect the result to Tool Output. Ask it to test 3 and 4 with expected output 12 before publication. For a conditional graph, connect the typed true and false paths to a Merge node, and ask the agent to test both sides of the condition.

### Use a database capability

In your project, open **Databases → Add database connection**. Select **Orchera managed table**, enter a name such as People, a table name `people`, and column types `{"id":"integer","name":"string"}`. Enable select and insert, then save the approved connection. The database stores the records in your project's PostgreSQL storage.

Ask the Management MCP agent to list approved database connections and create `insert_person` using DB Query with the insert operation and values `{"id":"{{id}}","name":"{{name}}"}`. The expected output can be an affected-row count of one. Request a separate `get_person` capability with select, a filter `{"id":"{{id}}"}` and the rows output. Review and publish these drafts in Studio, grant execution access, then refresh the existing execution MCP in ChatGPT.

For external connections, select PostgreSQL, MySQL, MongoDB, uploaded SQLite or remote libSQL / Turso. Enter the database connection details and permitted columns and operations in Studio. Network connections require a publicly reachable TLS endpoint. SQLite uploads are capped at 512 KiB and persisted in PostgreSQL for the free Render filesystem. Each DB Query uses a specific approved table or collection and structured CRUD operations. Credentials are entered only in Studio and use the existing encryption key. Additional per-connection environment variables are unnecessary. The Render startup migration adds the database tables automatically.
