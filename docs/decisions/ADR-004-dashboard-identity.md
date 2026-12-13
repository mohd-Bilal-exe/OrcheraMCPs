# ADR-004 Dashboard identity and sessions

Status: Accepted and verified for MVP-04. Live Auth0 dashboard sign-in, protected authoring and Studio sign-out passed.

Use a dedicated first-party Auth0 Regular Web Application for dashboard identity. Fastify owns the credential exchange and identifies the Orchera user by verified issuer and subject. Use `openid-client` for OIDC discovery, authorization-code exchange, PKCE S256, state, nonce and signed ID token validation. The `cookie` package parses and serializes HTTP cookies. Use a separate client for the inbound MCP OAuth proof. See the [Auth0 application settings](https://auth0.com/docs/get-started/applications/application-settings) and [openid-client example](https://github.com/panva/openid-client/blob/main/examples/oidc.diff).

The browser uses the dashboard origin for sign-in and authoring. Next.js proxies the auth and project paths to the loopback control plane. The control plane builds callback and redirect URLs from its configured dashboard origin. It requires a matching `Origin` for authoring mutations and logout. Fastify and Next.js omit dashboard auth paths from request logging. Any external proxy must also omit their query strings.

PostgreSQL stores one-time login transactions with a ten-minute expiry. The browser presents an opaque cookie to claim the transaction, and the control plane deletes it atomically before exchanging the code. The dashboard session lasts eight hours and uses a separate opaque cookie whose SHA-256 digest is stored in PostgreSQL. HTTPS deployments use host-prefixed `Secure`, `HttpOnly`, `SameSite=Lax` cookies. Local HTTP is limited to development on loopback. The control plane discards provider tokens after verifying identity.

Successful sign-in rotates the current browser session. Logout deletes the server-side session and clears both dashboard cookies. Logout applies to Orchera. Auth0's single sign-on session follows the identity provider's separate policy. Database lookup on each protected request enforces revocation and expiration. Expired records are removed as new logins and sessions are created.

A browser-managed token would give the frontend custody of provider credentials. A self-contained encrypted cookie would require a separate revocation mechanism. An opaque session backed by the existing database keeps authentication and membership checks under control-plane ownership and supports immediate local revocation.

## What changed

Dashboard ownership continues to protect authoring and exact-revision approval. Published Resend adds a separate runtime check for the approved connector and credential. See [ADR-015](ADR-015-published-resend-capability.md).

This decision continues to describe the existing Auth0 dashboard path. The isolated Better Auth installation supplies its own session resolver and maps verified issuer and subject to the same Orchera domain identity model. See [ADR-016](ADR-016-self-hosted-authentication.md).
