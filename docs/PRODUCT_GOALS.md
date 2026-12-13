# Orchera product goals

**Build once. Empower any agent.** Orchera gives developers, teams, and authorized agents a reusable, governed capability layer across compatible harnesses. MCP is the primary interoperability protocol. ChatGPT is an initial integration target. The core capability model is independent of the client.

| Goal                  | User outcome                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Aggregate             | Connect an existing MCP server, discover its tools, and publish selected tools without building a graph.                     |
| Compose               | Model a bounded capability visually, test it against a draft revision, and expose it as an MCP tool.                         |
| Create through agents | Author, validate, test, and debug capabilities through management MCP. Request human approval to publish.                    |
| Host and operate      | Serve published tools through shared, tenant-isolated execution infrastructure with revocation, observability, and rollback. |
| Reuse                 | Publish, install, and fork versioned capabilities and declarative templates through Marketplace.                             |

Studio owns visual authoring and testing. Hub owns external tools, direct re-export, and planned capability profiles. Cloud owns compilation, versioned deployment, and governed execution. Agent owns management MCP and agent-assisted development. Marketplace owns planned discovery, versioned distribution, and reuse. These are logical product areas.

## Release scope

The proposed MVP takes a project owner from a visually composed tool and a directly re-exported external tool to one authenticated endpoint. An authorized agent can prepare and test a draft and request publication. A human approves the exact revision. The Docker self-hosting slice lets an independent operator build or load the image, bootstrap one administrator, author and publish a graph, and connect an MCP client with no mandatory external identity-provider account. Live ChatGPT verification and the broader release walkthrough remain open. [MVP tracker](MVP_TRACKER.md) · [Docker quick start](guides/SELF_HOSTED_AUTH.md#setup)

## Excluded scope

Cron, scheduled or event-triggered workflows, durable background orchestration, long-running asynchronous business processes, arbitrary untrusted code, unrestricted executable community plugins, dedicated infrastructure per project, and mandatory Orchera-funded inference are outside the initial product. Normal asynchronous I/O, bounded streaming, and internal maintenance are in scope.

See the [master specification](specifications/GREENFIELD_MASTER_PROMPT.md) for the full product definition.

## What changed

The product direction expands from MCP tool orchestration to reusable, governed capabilities across harnesses. Prove the direction with Studio and Resend first. Track time to first capability, weekly reused capabilities, cross-harness reuse, and execution overhead as measures to validate. See the [tracker](MVP_TRACKER.md).
