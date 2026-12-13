# Host Orchera staging on Google Cloud

This runbook covers the existing Auth0 staging deployment. For a fresh Docker installation with Orchera-managed sign-in, see the [self-hosted setup](SELF_HOSTED_AUTH.md#setup). It can be run on infrastructure the operator controls with no mandatory GCP or Auth0 account.

This runbook deploys Orchera to one Debian Compute Engine VM. Caddy exposes two HTTPS hostnames. Use Identity-Aware Proxy (IAP) for SSH. This setup is for a dedicated staging project and test data. The VM and its disk are a single failure domain. Docker Compose is the shorter path. The numbered instructions also include a systemd installation.

The hosted echo proof exercised Auth0 with ChatGPT. The full project endpoint has a stricter token audience requirement, so [the final OAuth and tool call check](#9-verify-publicly-and-invoke-from-chatgpt) is still a staging acceptance gate.

| Public hostname      | Where requests go                                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `studio.orchera.xyz` | Caddy → Studio on port 3000 → control plane on port 3001 for the dashboard API                                                         |
| `mcps.orchera.xyz`   | Caddy → execution plane on port 3002 for project MCP. The gateway can also route management MCP to the control plane if later enabled. |

## Quick path with Docker Compose

1. Follow [steps 1–3](#1-prepare-the-project-domain-and-release) to create the VM, point both DNS names at its static IP, upload the release, and connect over IAP. Confirm your release archive includes `compose.staging.yaml`, `Dockerfile.staging`, and `deploy/Caddyfile`.
2. On the VM, follow Docker’s Debian **apt repository** instructions to install Docker Engine and the Compose plugin. Confirm `sudo docker compose version` works. [Docker Engine installation on Debian](https://docs.docker.com/engine/install/debian/)
3. Configure the Studio app in Auth0 as described in the first paragraph of [step 6](#6-configure-studio-sign-in-and-start-orchera). Use the callback for the public Studio hostname.
4. Extract the release and create a private environment file. Edit `.env.staging` with both hostnames, the Studio Auth0 settings, and a password from `openssl rand -hex 24`. Keep the execution OAuth settings empty until the project exists.

```bash
mkdir -p "$HOME/orchera"
tar -xzf "$HOME/orchera-staging.tar.gz" -C "$HOME/orchera"
cd "$HOME/orchera"
install -m 0600 deploy/staging.env.example .env.staging
nano .env.staging
sudo docker compose --env-file .env.staging -f compose.staging.yaml up -d --build
sudo docker compose --env-file .env.staging -f compose.staging.yaml ps -a
```

Compose builds the application image from the release, waits for PostgreSQL, runs migrations, then starts Studio and both Fastify services. Expect the migration container to show `Exited (0)` and the application services to become healthy. Caddy listens on ports 80 and 443. PostgreSQL data and Caddy certificates live in named Docker volumes. The app ports and PostgreSQL stay inside Docker networks.

5. Visit `https://studio.orchera.xyz/studio`. Follow [step 7’s Studio instructions](#7-start-https-and-publish-the-first-capability) to create the project, save and test the addition graph, and approve and activate its revision. Compose already provides the gateway, so you can start at the browser instructions in that step.
6. Set up the MCP API and client in Auth0 as described in [step 8](#8-configure-project-mcp-and-oauth). Put its four execution variables in `.env.staging` instead of the systemd environment file. Recreate the execution container to apply them.

```bash
sudo docker compose --env-file .env.staging -f compose.staging.yaml up -d execution
sudo docker compose --env-file .env.staging -f compose.staging.yaml logs --tail=60 execution gateway
```

7. Run the public OAuth preflight from the execution container. Substitute your project UUID and issuer. Then follow [step 9](#9-verify-publicly-and-invoke-from-chatgpt) for the ChatGPT test.

```bash
sudo docker compose --env-file .env.staging -f compose.staging.yaml exec -T execution \
  node scripts/check-mcp-oauth.mjs \
  'https://mcps.orchera.xyz/mcp/projects/REPLACE_WITH_PROJECT_UUID' \
  'https://YOUR_TENANT.REGION.auth0.com/' mcp:tools
```

For startup failures, run `sudo docker compose --env-file .env.staging -f compose.staging.yaml logs --tail=80`. Keep `.env.staging` private and preserve the named volumes between releases. Back up PostgreSQL before rebuilding the stack with a new revision. The Compose example covers the first graph test. The systemd path below also documents how to extend each plane's environment for additional connectors.

## 1. Prepare the project, domain, and release

1. Select a GCP project with billing enabled. Use a dedicated staging project with permission to enable APIs, create Compute Engine resources, and manage IAP and OS Login. VM, disk, external IPv4, and outbound traffic can incur charges. [Google Cloud billing setup](https://docs.cloud.google.com/billing/docs/how-to/modify-project)
2. This guide uses `mcps.orchera.xyz` for MCP and `studio.orchera.xyz` for Studio. If you use a different Studio hostname, replace it throughout the guide. Replace all placeholder IDs and secrets. DNS records are configured after you reserve the IP.
3. In the local repository, identify the reviewed commit you want to deploy. Confirm it includes `deploy/Caddyfile`. A Git archive contains files from that commit. Any work still in your working tree must be included in the release commit before packaging.

```bash
git status --short
git rev-parse HEAD
git ls-tree HEAD -- deploy/Caddyfile
git archive --format=tar.gz --output=orchera-staging.tar.gz HEAD
```

Record the commit SHA for the live test. Keep the archive outside version control.

## 2. Create the VM and network in Google Cloud Shell

Open [Cloud Shell](https://shell.cloud.google.com/) in the staging project. Run the following in the same Bash session. The region and zone below are examples. Choose a region near your testers and a zone in that region. Resolve any failed command before continuing to the next step.

```bash
PROJECT_ID='your-gcp-project-id'
REGION='asia-south1'
ZONE='asia-south1-a'
VM='orchera-staging'
NETWORK='orchera-staging'
SUBNET='orchera-staging'
IP_NAME='orchera-staging-ip'

gcloud config set project "$PROJECT_ID"
gcloud services enable compute.googleapis.com iap.googleapis.com oslogin.googleapis.com

gcloud compute networks create "$NETWORK" --subnet-mode=custom
gcloud compute networks subnets create "$SUBNET" \
  --network="$NETWORK" --region="$REGION" --range=10.60.0.0/24

gcloud compute addresses create "$IP_NAME" --region="$REGION"
PUBLIC_IP="$(gcloud compute addresses describe "$IP_NAME" \
  --region="$REGION" --format='value(address)')"
printf '%s\n' "$PUBLIC_IP"

gcloud compute firewall-rules create orchera-staging-web \
  --network="$NETWORK" --direction=INGRESS --allow=tcp:80,tcp:443 \
  --source-ranges=0.0.0.0/0 --target-tags=orchera-staging
gcloud compute firewall-rules create orchera-staging-iap-ssh \
  --network="$NETWORK" --direction=INGRESS --allow=tcp:22 \
  --source-ranges=35.235.240.0/20 --target-tags=orchera-staging

gcloud compute instances create "$VM" \
  --zone="$ZONE" --machine-type=e2-standard-2 \
  --subnet="$SUBNET" --address="$PUBLIC_IP" --tags=orchera-staging \
  --image-project=debian-cloud --image-family=debian-12 \
  --boot-disk-size=30GB --boot-disk-type=pd-balanced \
  --metadata=enable-oslogin=TRUE --no-service-account --no-scopes
```

The account connecting to the VM needs IAP tunnel access and OS Login administrator access for `sudo`. In a managed project, have the project admin grant these to your account or group with `roles/iap.tunnelResourceAccessor` and `roles/compute.osAdminLogin`. If SSH still fails, check the instance read permissions and any organization-level requirements in the linked guides. [IAP TCP forwarding](https://docs.cloud.google.com/iap/docs/using-tcp-forwarding) · [Set up OS Login](https://docs.cloud.google.com/compute/docs/oslogin/set-up-oslogin) · [Static external IPv4](https://docs.cloud.google.com/vpc/docs/reserve-static-external-ip-address)

## 3. Set DNS and upload the release

In the `orchera.xyz` DNS zone, create two **A** records pointing at the reserved `PUBLIC_IP`. If your DNS provider also proxies traffic, use DNS-only mode for these records in this walkthrough. Remove any stale AAAA records for these names if you are only serving IPv4. Check the published addresses before requesting certificates.

| Name     | Type | Value                                        |
| -------- | ---- | -------------------------------------------- |
| `mcps`   | A    | The Compute Engine VM's reserved public IPv4 |
| `studio` | A    | The same reserved public IPv4                |

```bash
dig +short A studio.orchera.xyz
dig +short A mcps.orchera.xyz
```

In the Cloud Shell menu, choose **Upload file** and upload `orchera-staging.tar.gz` from step 1. Then copy it to the VM and connect.

```bash
gcloud compute scp --tunnel-through-iap --zone="$ZONE" \
  "$HOME/orchera-staging.tar.gz" "$VM:~/orchera-staging.tar.gz"
gcloud compute ssh "$VM" --tunnel-through-iap --zone="$ZONE"
```

For the systemd installation, commands in steps 4 through 9 run **inside the Debian VM** unless a step names a browser or Cloud Shell.

## 4. Install Node.js, PostgreSQL, and Caddy

Install the runtime packages. The VM created above uses x86-64. Select the Node.js **24.x** release from the official archive and substitute its full version below. This checks the archive against the published SHA-256 manifest before extraction.

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git gnupg openssl postgresql xz-utils

NODE_VERSION='v24.18.0'
NODE_ARCHIVE="node-$NODE_VERSION-linux-x64.tar.xz"
NODE_DIST="https://nodejs.org/dist/$NODE_VERSION"
NODE_TMP="$(mktemp -d)"
(
  set -e
  cd "$NODE_TMP"
  curl -fsSLO "$NODE_DIST/$NODE_ARCHIVE"
  curl -fsSLO "$NODE_DIST/SHASUMS256.txt"
  awk -v archive="$NODE_ARCHIVE" '$2 == archive { print }' SHASUMS256.txt | sha256sum --check
  sudo tar -xJf "$NODE_ARCHIVE" --strip-components=1 -C /usr/local
)
node --version
npm --version
```

Install Caddy using its official Debian package repository. That package supplies the `caddy` user and its systemd service.

```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
sudo chmod a+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg \
  /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get install -y caddy
```

[Node.js downloads and signed checksums](https://nodejs.org/en/download) · [Caddy Debian installation](https://caddyserver.com/docs/install#debian-ubuntu-raspbian)

## 5. Install the release and initialize PostgreSQL

Create an unprivileged service account and extract the archive into a new, empty application directory.

```bash
sudo useradd --system --user-group --create-home \
  --home-dir /var/lib/orchera --shell /usr/sbin/nologin orchera
sudo install -d -o orchera -g orchera -m 0755 /opt/orchera
sudo install -o orchera -g orchera -m 0600 \
  "$HOME/orchera-staging.tar.gz" /var/lib/orchera/release.tar.gz
sudo -u orchera tar -xzf /var/lib/orchera/release.tar.gz -C /opt/orchera
cd /opt/orchera
PNPM_PACKAGE="$(node -p "require('./package.json').packageManager")"
sudo /usr/local/bin/npm install --global "$PNPM_PACKAGE"
sudo -H -u orchera /usr/local/bin/pnpm install --frozen-lockfile
sudo -H -u orchera /usr/local/bin/pnpm build
```

Start PostgreSQL and open its administrative shell.

```bash
sudo systemctl enable --now postgresql
sudo -u postgres psql
```

Run these commands **inside psql**. When prompted by `\password`, supply a new database password. A long random hexadecimal value works directly in the connection URL. Use a password manager for the real value.

```sql
CREATE ROLE orchera LOGIN;
\password orchera
CREATE DATABASE orchera OWNER orchera;
SHOW listen_addresses;
\q
```

`listen_addresses` should report `localhost` for this setup. Keep port 5432 off the public firewall. Create root-only configuration files. Set `database.env` now and leave the other two files empty until their configuration steps.

```bash
sudo install -d -m 0700 /etc/orchera
sudo install -m 0600 /dev/null /etc/orchera/database.env
sudo install -m 0600 /dev/null /etc/orchera/control.env
sudo install -m 0600 /dev/null /etc/orchera/execution.env
sudoedit /etc/orchera/database.env
```

Add one line. Percent-encode special characters in the password if you chose a password with characters other than letters or digits.

```dotenv
DATABASE_URL=postgresql://orchera:REPLACE_WITH_DATABASE_PASSWORD@127.0.0.1:5432/orchera
```

Apply the checked-in migrations with the service's database environment. `db:deploy` can be rerun and reports whether migrations are pending.

```bash
sudo systemd-run --wait --pipe --collect --uid=orchera --gid=orchera \
  --working-directory=/opt/orchera \
  --property=EnvironmentFile=/etc/orchera/database.env \
  --setenv=HOME=/var/lib/orchera --setenv=PATH=/usr/local/bin:/usr/bin:/bin \
  /usr/local/bin/pnpm db:deploy
```

## 6. Configure Studio sign-in and start Orchera

In your dedicated Auth0 test tenant, create or reuse a **Regular Web Application** for Studio. Enable Authorization Code, use RS256 for ID tokens and `client_secret_basic` for token exchange. Allow `https://studio.orchera.xyz/api/auth/callback`. Enable the intended test connection and add a test user. The account used for first ChatGPT sign-in will also need to sign in to Studio through this same connection so it has the same issuer and subject.

Edit `/etc/orchera/control.env` with `sudoedit`. Use the issuer from the tenant’s OpenID discovery document, including its trailing slash.

```dotenv
DASHBOARD_ORIGIN=https://studio.orchera.xyz
DASHBOARD_OIDC_ISSUER=https://YOUR_TENANT.REGION.auth0.com/
DASHBOARD_OIDC_CLIENT_ID=REPLACE_WITH_STUDIO_CLIENT_ID
DASHBOARD_OIDC_CLIENT_SECRET=REPLACE_WITH_STUDIO_CLIENT_SECRET
```

Create the three systemd units. The configured default ports match `deploy/Caddyfile`. The empty execution environment lets the execution process start in liveness-only mode while you create the project.

```bash
write_orchera_service() {
  local service="$1"
  local database_environment=''
  shift
  if [ "$service" != studio ]; then
    database_environment='EnvironmentFile=/etc/orchera/database.env'
  fi
  sudo tee "/etc/systemd/system/orchera-$service.service" >/dev/null <<EOF
[Unit]
Description=Orchera $service
After=network-online.target postgresql.service
Wants=network-online.target postgresql.service

[Service]
Type=simple
User=orchera
Group=orchera
WorkingDirectory=/opt/orchera
Environment=HOME=/var/lib/orchera
Environment=PATH=/usr/local/bin:/usr/bin:/bin
$database_environment
EnvironmentFile=-/etc/orchera/$service.env
ExecStart=/usr/local/bin/pnpm $*
Restart=on-failure
TimeoutStopSec=15
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
}
write_orchera_service studio --filter @orchera/frontend start
write_orchera_service control --filter @orchera/backend start:control
write_orchera_service execution --filter @orchera/backend start:execution
sudo systemctl daemon-reload
sudo systemctl enable --now orchera-studio orchera-control orchera-execution

curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:3001/health/live
curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:3002/health/live
curl -fsS --retry 5 --retry-connrefused -o /dev/null -w '%{http_code}\n' \
  http://127.0.0.1:3000/studio
```

Both backend checks should return JSON containing `"status":"ok"`, and Studio should return HTTP 200. [Repository dashboard authentication settings](LOCAL_DEVELOPMENT.md#dashboard-authentication-with-external-oidc)

## 7. Start HTTPS and publish the first capability

Copy the repository Caddyfile and set the two hostnames **without** schemes or paths. Check both DNS records from step 3 first. The standard Caddy service loads `/etc/caddy/Caddyfile`.

```bash
sudo install -m 0644 /opt/orchera/deploy/Caddyfile /etc/caddy/Caddyfile
sudo install -d -m 0755 /etc/systemd/system/caddy.service.d
sudo tee /etc/systemd/system/caddy.service.d/orchera.conf >/dev/null <<'EOF'
[Service]
Environment=ORCHERA_STUDIO_HOST=studio.orchera.xyz
Environment=ORCHERA_MCP_HOST=mcps.orchera.xyz
EOF
sudo -H -u caddy env ORCHERA_STUDIO_HOST=studio.orchera.xyz ORCHERA_MCP_HOST=mcps.orchera.xyz \
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl daemon-reload
sudo systemctl enable caddy
sudo systemctl restart caddy

curl -fsS -o /dev/null -w '%{http_code}\n' https://studio.orchera.xyz/studio
curl -sS -o /dev/null -w '%{http_code}\n' https://studio.orchera.xyz/api/projects
```

Expect HTTP 200 for Studio and HTTP 401 for the unsigned authoring request. If certificate issuance is still running, inspect `sudo journalctl -u caddy -n 80 --no-pager` and retry after issuance.

1. In a browser, open `https://studio.orchera.xyz/studio` and sign in as the test user. Create a project and a capability with tool name `staging_add`.
2. Open the capability. The URL has the form `/studio/projects/<project-uuid>/capabilities/<capability-uuid>`. Copy both UUIDs. The tool name and capability UUID serve different purposes. The OAuth grant uses the capability UUID.
3. Save the starter graph and run the saved draft with `{"left":4,"right":2}`. Expect `{"sum":6}`.
4. In the deployment section, approve that revision and choose **Activate approved revision**. Confirm the tested revision is active.

## 8. Configure project MCP and OAuth

1. Define the exact resource URL as `https://mcps.orchera.xyz/mcp/projects/<project-uuid>`. Use the lowercase project UUID and omit the trailing slash.
2. In Auth0, create an API with that full URL as its identifier, RS256 signing, and the permission `mcp:tools`. Enable **Resource Parameter Compatibility Profile** in the dedicated test tenant if needed so Auth0 honors the resource parameter sent by ChatGPT. [Auth0 resource parameter guidance](https://support.auth0.com/center/s/article/mcp-audience-error-with-auth0)
3. Create a **separate** predefined OAuth application for ChatGPT. The echo proof used a third-party Regular Web Application with Authorization Code and PKCE S256. Enable the same dedicated test connection used for Studio. For a third-party client, Auth0 may require promoting that connection to the tenant domain before enabling it on the application. Use a test connection with public sign-ups disabled. Under the API's Application Access settings, grant this client **User-Delegated Access** to `mcp:tools`. If the API enforces user permissions through RBAC, grant that permission to the test user as well. In ChatGPT, read the exact callback URL shown for the connection, add it to this client's allowed callbacks, and save the Auth0 settings before authorizing. [Auth0 API access policies](https://auth0.com/blog/developers-guide-api-access-policies-auth0/) · [OpenAI predefined OAuth client and callback setup](https://developers.openai.com/plugins/build/auth)
4. In Auth0 **User Management → Users**, open the user who created the Studio project and copy the user ID as the OAuth subject. The identity used in ChatGPT must resolve to the same issuer and subject as the Studio member. An email address is insufficient.
5. Edit `/etc/orchera/execution.env` with `sudoedit`. Use the issuer and `jwks_uri` from the tenant discovery document. Replace both example UUIDs and the example subject. Keep the grant JSON on one line and retain the surrounding single quotes in the systemd environment file.

```dotenv
EXECUTION_MCP_ORIGIN=https://mcps.orchera.xyz
EXECUTION_OAUTH_ISSUER=https://YOUR_TENANT.REGION.auth0.com/
EXECUTION_OAUTH_JWKS_URL=https://YOUR_TENANT.REGION.auth0.com/.well-known/jwks.json
EXECUTION_MCP_GRANTS='[{"projectId":"028dec92-6d83-4c33-9b9a-524534ffec75","subject":"auth0|YOUR_TEST_USER_ID","capabilityIds":["cd7300d1-cc8e-4d3f-bc30-c900901ae231"]}]'
```

```bash
sudo systemctl restart orchera-execution
curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:3002/health/live
```

The first graph uses the database and identity settings above. Vault keys, Redis, upstream connector credentials, and management MCP can be added for subsequent walkthrough steps.

## 9. Verify publicly and invoke from ChatGPT

On the VM, run the public preflight. You can also run it from the checkout on a workstation with Node.js 24. The preflight checks public reachability, Bearer challenges, resource and issuer metadata, and advertised PKCE S256.

```bash
cd /opt/orchera
PROJECT_MCP_URL='https://mcps.orchera.xyz/mcp/projects/REPLACE_WITH_PROJECT_UUID'
ISSUER='https://YOUR_TENANT.REGION.auth0.com/'
node scripts/check-mcp-oauth.mjs "$PROJECT_MCP_URL" "$ISSUER" mcp:tools
```

1. In an eligible ChatGPT workspace, enable support for custom MCP apps and create a test connection using the full project MCP URL. Choose OAuth and the predefined client, then use the Auth0 client's credentials if prompted. Complete sign-in as the project test user. [OpenAI custom MCP setup](https://developers.openai.com/api/docs/guides/custom-mcp-server) · [OpenAI OAuth requirements](https://developers.openai.com/plugins/build/auth)
2. Confirm that tool discovery lists `staging_add`. Ask ChatGPT to **use the `staging_add` tool with left 4 and right 2**. Check the tool execution and its `{"sum":6}` result.
3. Record the tested Git SHA, time, HTTP status, and sanitized tool result. Keep bearer tokens, secrets, OAuth codes, and user IDs out of screenshots and evidence. Continue with the [release walkthrough](MVP_RELEASE_WALKTHROUGH.md) once the smoke test passes.

The public preflight covers the unauthenticated flow. The project endpoint also requires a user access token whose only audience is the exact project MCP URL. The older echo endpoint verified its expected audience even when additional audiences were present. ChatGPT can request OIDC scopes advertised by the issuer. If your tenant includes an additional audience such as `/userinfo`, the project endpoint rejects the token. Keep this as an OAuth compatibility issue to resolve and verify in staging before proceeding. [OpenAI OAuth discovery behavior](https://developers.openai.com/plugins/build/auth) · [Orchera audience requirements](../decisions/ADR-011-project-mcp-resource-authorization.md)

## Troubleshooting and upkeep

| Symptom                              | Check                                                                                                                                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IAP SSH fails                        | Confirm the VM's network tag, IAP-only port 22 firewall rule, the IAP tunnel role, and OS Login permissions.                                                     |
| Studio HTTPS fails                   | Check both DNS names, inbound ports 80 and 443, and Caddy's journal. Check Studio's loopback HTTP response.                                                      |
| Studio returns 502 for authoring     | Check both Studio and `orchera-control`. Confirm the Studio build and control process both use port 3001.                                                        |
| MCP preflight gets HTTP 404          | Check the canonical hostname and path, the Caddy route, and whether the execution environment actually loaded. A liveness-only execution plane has no MCP route. |
| ChatGPT authorization fails at Auth0 | Check the exact allowed callback, consented scope, enabled test connection, and user-delegated grant. Start a fresh authorization after changing grants.         |
| MCP returns HTTP 401 after sign-in   | Check issuer equality, expiry, and that the access token has only the exact project URL as its audience. Inspect these claims privately.                         |
| MCP returns HTTP 403 after sign-in   | Check `mcp:tools`, current project membership, the matching `sub` value, and the execution service's parsed grant after restart.                                 |
| MCP discovery is empty               | Check that the approved revision is active and the grant contains the capability UUID of the active tool.                                                        |

Inspect service status and recent logs on the VM.

```bash
sudo systemctl status orchera-studio orchera-control orchera-execution caddy
sudo journalctl -u orchera-control -u orchera-execution -u caddy -n 100 --no-pager
sudo ss -ltnp
```

For an app update, record the active commit and take a database backup before migrations. Build the next reviewed revision separately before switching the service directories. Run the new revision's migrations against the staging database, restart the three services, and rerun the HTTPS and OAuth checks. Prefer [Studio's deployment rollback](MVP_RELEASE_WALKTHROUGH.md#acceptance-evidence) for a published capability revision. An application rollback after schema changes requires a compatible database or restoration from a verified backup.

When the rehearsal ends, decide whether to keep staging running. Stopped instances can still incur disk and reserved IP charges. If retiring staging, back up anything you need before deleting the VM and disk, remove the DNS records, and release the static IP. [Google Cloud instance and disk pricing](https://cloud.google.com/compute/all-pricing)
