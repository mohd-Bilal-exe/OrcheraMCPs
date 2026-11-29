# Orchera product goals

Orchera helps developers, teams, and authorized agents aggregate, compose, and host MCP tools. It prioritizes ChatGPT compatibility through standard MCP interfaces that also serve clients such as Codex and Claude.

| Goal                  | User outcome                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Aggregate             | Connect an existing MCP server, discover its tools, and publish selected tools without building a graph.                     |
| Compose               | Model a bounded capability visually, test it against a draft revision, and expose it as an MCP tool.                         |
| Create through agents | Author, validate, test, and debug capabilities through management MCP. Request human approval to publish.                    |
| Host and operate      | Serve published tools through shared, tenant-isolated execution infrastructure with revocation, observability, and rollback. |
| Reuse                 | Publish, install, and fork versioned capabilities and declarative templates through Marketplace.                             |

Studio owns visual authoring. Hub owns external MCP aggregation. Cloud owns hosting and execution. Agent owns management MCP. Marketplace owns discovery and reuse. These are logical product areas.

## Release scope

The proposed MVP takes a project owner from a visually composed tool and a directly re-exported external tool to one authenticated endpoint. An authorized agent can prepare and test a draft and request publication. A human approves the exact revision. See the [MVP tracker](MVP_TRACKER.md) for the release walkthrough and remaining work.

## Excluded scope

Cron, scheduled or event-triggered workflows, durable background orchestration, long-running asynchronous business processes, arbitrary untrusted code, unrestricted executable community plugins, dedicated infrastructure per project, and mandatory Orchera-funded inference are outside the initial product. Normal asynchronous I/O, bounded streaming, and internal maintenance are in scope.

See the [master specification](specifications/GREENFIELD_MASTER_PROMPT.md) for the full product definition.
