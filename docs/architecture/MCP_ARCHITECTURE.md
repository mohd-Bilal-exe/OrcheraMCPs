# MCP compatibility proof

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

Auth0 is a hosted candidate with published MCP and CIMD support. Keycloak is a self-hosted candidate whose current guide identifies CIMD and resource indicators as experimental. A provider decision requires live checks against a test tenant for discovery, ChatGPT registration and callback, PKCE rejection, resource binding, and rejection of tokens with the wrong audience. [Auth0 MCP release notes](https://auth0.com/changelog?version=v202643) · [Keycloak MCP compatibility](https://www.keycloak.org/securing-apps/mcp-authz-server)
