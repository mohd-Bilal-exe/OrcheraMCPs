# Implementation plan

0. Establish workspace, application entry points, infrastructure, tests and evidence.
1. Prove the official MCP SDK with an isolated, synthetic echo or calculator tool. Verify Inspector and review current ChatGPT transport and authentication guidance. Live verification requires authorization and a suitable test endpoint. Evaluate OAuth metadata, protected-resource discovery, client registration, PKCE, resource indicators and token audiences before choosing a provider.
2. Establish NodeSpecs, graph and artifact contracts, the compiler and bounded runtime.
3. Add authenticated projects, revisions, deployment artifacts, cache layers and secure project MCP exposure.
4. Add visual authoring and test execution against draft revisions.
5. Add approved connectivity and data operations with runtime security controls.
6. Add MCP discovery, composition, bundles and re-export.
7. Ship management MCP, inbound OAuth and approval-gated deployment flows.
8. Add BYOK AI operations.
9. Add marketplace and declarative extensions.
10. Verify security, performance, self-hosting and release requirements.

Each phase depends on the preceding contracts and security boundaries. Authorization controls must precede private production exposure.
