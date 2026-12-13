# MCP compatibility proof

This document records the isolated echo transport proof. For the current Docker installation, project and profile resources, and the client compatibility matrix, use the [self-hosting guide](../guides/SELF_HOSTED_AUTH.md). The [system architecture](SYSTEM_ARCHITECTURE.md) covers how application capabilities reach the project endpoint.

Run `pnpm dev:mcp-proof` from the repository root. The standalone process listens at `http://127.0.0.1:3003/mcp` and exposes one read-only tool, `echo`, which returns a supplied message of 1–512 characters. It uses the official TypeScript SDK's request-scoped Streamable HTTP handler with the legacy stateless fallback. It shares no deployment, credential, or tenant state with either Fastify plane.

The listener accepts loopback Host headers and absent or same-origin Origin headers. The HTTP adapter caps request bodies at 16 KiB. Use only synthetic text.

## Inspector

In a second terminal with Node 24.22.1 or newer in the 24.x line, run:

```powershell
npx --yes @modelcontextprotocol/inspector@2.17.0 --cli http://127.0.0.1:3003/mcp --transport http --method tools/list
npx --yes @modelcontextprotocol/inspector@2.17.0 --cli http://127.0.0.1:3003/mcp --transport http --method tools/call --tool-name echo --tool-arg message=hello
```

[Inspector CLI reference](https://github.com/modelcontextprotocol/inspector/blob/main/clients/cli/README.md)

## ChatGPT and authorization

Real ChatGPT verification requires a separately authorized, reachable HTTPS test endpoint and an eligible ChatGPT workspace. The loopback proof has no authentication. Current integration guidance documents protected-resource discovery, authorization-server discovery, PKCE S256, resource indicators, and client metadata or registration. The eventual resource server must reject tokens issued for other audiences and enforce scopes alongside Orchera authorization. [OpenAI authentication guidance](https://developers.openai.com/plugins/build/auth)

The initial OAuth research compared Auth0 and Keycloak. The hosted echo proof and existing staging use Auth0. The Docker compatibility proof uses Better Auth. Its CI verifies audience isolation, public PKCE, refresh, and revocation. The operator-hosted ChatGPT test and any deployed provider switch remain open. [Authentication architecture and release gates](AUTHENTICATION.md)

### MVP-05 live verification

Run these checks against an authorized HTTPS test resource and a dedicated OAuth tenant, using a ChatGPT workspace permitted to connect to it. Keep the local echo listener loopback-only. The hosted proof must protect the synthetic echo resource with bearer-token validation before it is connected to ChatGPT.

| Check                              | Evidence required                                                                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Resource discovery                 | An unauthenticated request returns 401. Record the Bearer challenge and verify that the advertised resource metadata identifies the canonical HTTPS resource and the expected issuer.                                    |
| Authorization discovery            | Verify issuer equality across discovery documents, authorization and token endpoints, and advertised PKCE S256. Use the redirect URI shown in the ChatGPT connection settings for the selected client registration mode. |
| Client identification              | Record which supported mode actually worked, such as a client ID metadata document, dynamic registration, or a predefined client. Capture the token endpoint authentication method used.                                 |
| Authorization and resource binding | Verify a successful authorization-code exchange with S256 and the same resource identifier at authorization and token exchange. Confirm an invalid PKCE verifier is rejected.                                            |
| Resource authorization             | Using controlled test credentials, confirm the resource rejects tokens with the wrong issuer, audience, expiration, or scope. Verify appropriate 401 or 403 responses.                                                   |
| ChatGPT invocation                 | Confirm ChatGPT can discover the tool and invoke echo with synthetic text. Verify the expected response and record the timestamp and workspace type.                                                                     |

Record sanitized statuses, selected client mode, and the provider decision in the evidence log and ADR. Exclude bearer tokens, authorization codes, client secrets, PKCE verifiers, and user information. Keep MVP-05 open until the live checks pass. See the [OpenAI authentication documentation](https://developers.openai.com/plugins/build/auth) and [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization).

On 2026-11-30 the hosted proof returned a 401 Bearer challenge and 200 protected-resource metadata with the expected resource and `echo:read` scope. Both Auth0 discovery documents returned 200, identified the expected issuer and advertised S256. The endpoint rejected a malformed bearer token with 401 `invalid_token`, and the connected plugin returned the expected echo. A malformed-token rejection and advertised S256 do not establish live audience validation or PKCE enforcement. See [CODEX-0026](../../CODEX_EVIDENCE.md#codex-0026--continue-mvp-verification) for the verification record.

Run the public OAuth preflight before authorizing a client. Supply the expected resource URL, issuer URL, and scope from the deployment configuration.

```sh
node scripts/check-mcp-oauth.mjs https://echo.example.com/mcp https://identity.example.com/ echo:read
```

The preflight reads protected-resource, OAuth authorization server, and OpenID discovery metadata. It makes one unauthenticated MCP request and one with a synthetic malformed bearer. It prints a summary without recording response bodies or using real credentials. The hosted echo deployment passed the preflight again on 2026-12-01. Authorization-code exchange, wrong-audience rejection with an issuer-signed test token, and invalid PKCE verifier rejection remain separate live checks.

### Hosted echo image

The root [Dockerfile.mcp-proof](../../Dockerfile.mcp-proof) builds the isolated OAuth-protected echo server. Build from the workspace root with the Dockerfile selected explicitly. The runtime requires `MCP_RESOURCE_URL` (the exact HTTPS URL ending in `/mcp`) and `MCP_OAUTH_ISSUER` (the HTTPS Auth0 issuer). Cloud Run supplies `PORT`. The server publishes protected-resource metadata at `/.well-known/oauth-protected-resource/mcp` and requires an RS256 access token with the configured issuer, audience, expiration and `echo:read` scope. Keep the default local launcher for Inspector tests.

## Management MCP

The control plane serves the optional project-scoped resource at `/mcp/management/projects/:projectId`. Its resource metadata advertises the exact HTTPS audience and `mcp:manage:drafts`. Explicitly granted project members can create capabilities, save expected revisions, validate and test deterministic drafts, inspect their redacted test traces, and request review. The review request is a PostgreSQL record bound to the current revision and name. Studio applies the existing owner-session approval and activation rules. See the [management setup](../guides/LOCAL_DEVELOPMENT.md#management-mcp).

## What changed

The echo proof remains transport and OAuth evidence. MCP is now described as the primary interface to a harness-independent capability layer. Production compatibility claims require verification for each advertised client. See [ADR-013](../decisions/ADR-013-capability-first-architecture.md).
