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

## 3. Publish and grant the tool

Create a project, then a capability named **Add numbers** with tool name `add_numbers`. Save the starter addition graph. Run the saved draft with `{"left":4,"right":2}` and check for `{"sum":6}`. Approve the revision and select **Publish approved revision**. In the project's **MCP permissions**, grant your account **Run Add numbers**. Select **Copy URL to run tools**.

With Studio awake, run the public readiness check from your local checkout. Replace the origin and UUID with the values from the copied execution URL.

```powershell
node scripts/check-mcp-oauth.mjs --self-hosted https://YOUR-SERVICE.onrender.com YOUR-PROJECT-UUID
```

## 4. Call it from ChatGPT

Open **Plugins → + → Add custom MCP server** in a workspace that permits custom connections. Paste the execution URL, which ends in `/mcp/projects/<project-uuid>`. Choose **OAuth with CIMD**, create and enable the plugin, then sign in to Orchera as the account with the run grant and approve access. In a new chat select the plugin with `@` and ask **“Call add_numbers with left 4 and right 2.”** Inspect the tool activity for `add_numbers` and the result `{"sum":6}`. [OpenAI connection instructions](https://developers.openai.com/plugins/deploy/connect-chatgpt)

## Create a capability from ChatGPT

In the project’s **MCP permissions**, grant your account **Create and edit drafts via MCP**. Select **Copy URL to create drafts** and add it to ChatGPT as a second OAuth with CIMD connection. Ask it to use `create_tool`, save the graph with `save_draft`, validate and test it, then request owner review with `request_approval`. Review the saved revision in Studio, approve it and select **Publish approved revision**. Grant run access to the new tool and refresh your execution connection.

The project has two default connections under **MCP permissions**. Use the execution URL for every published capability your account can run. Use the authoring URL for agent draft work. Optional profile URLs under **Advanced connections** narrow discovery to a chosen subset of those run grants. Management initialization includes graph-authoring instructions; the built-in arithmetic operation currently supports addition.

### Create a weather capability

On the isolated Render service, add the following environment variable, preserving any other approved destinations in the comma-separated list. Redeploy after saving it.

```dotenv
HTTPS_REQUEST_TARGETS=GET https://wttr.in/{city}?format=3
```

Refresh the Management MCP connection and ask it to create `get_weather_by_city` using a required string `city` input and string `weather` output. Ask the agent to discover the node catalog, use the approved GET template, connect `argument:city` to `parameter:city`, then connect the HTTPS `body` to `result:weather`. It should read back and validate the saved graph. Live outbound tests require the owner in Studio.

Open that revision in Studio and check both wires. The request configuration should show the exact template with no credential. Run the saved draft with `{"city":"Delhi"}` and `{"city":"Mumbai"}`, and examine the actual results. The service can be unavailable or exceed Orchera’s existing execution deadlines. Approve and publish the revision after reviewing the results. Grant **Run** access to the capability and refresh the execution MCP connection. Ask ChatGPT to call the tool with a city.

The operator allowlist is checked on each published invocation. Removing the target hides dependent tools after the new configuration takes effect. Do not place API keys or bearer tokens in template URLs.
