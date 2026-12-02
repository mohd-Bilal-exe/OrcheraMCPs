# Orchera product requirements

Use this index to identify the contracts, constraints, and acceptance criteria affected by a change. Section and criterion numbers refer to the [master specification](specifications/GREENFIELD_MASTER_PROMPT.md). The [MVP tracker](MVP_TRACKER.md) owns item status and acceptance evidence.

| Area                                  | Requirements                                                                                                                                                                                                                                                                           | Source and acceptance                         |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Projects and Studio                   | Tenant-scoped projects and capabilities, versioned drafts, visual editing, input and output schemas, stable typed ports, progressive handle exposure, atomic modal configuration, variables, validation, and a draft execution inspector.                                              | §§ 9–14, 19, 36–37. Criteria 1–5, 21.         |
| Compiler and runtime                  | Compile versioned NodeSpecs and graph instances into immutable indexed artifacts. Validate explicit and implicit dependencies, schemas, and mappings. Run independent nodes concurrently within budgets. Enforce cancellation, deterministic transfers, and side-effect-aware retries. | §§ 10–19, 23–24. Criteria 6–7, 10, 16, 26–27. |
| Connectivity and data                 | Support bounded HTTP and database operations, CSV/JSON dataset queries, and authorized file references. Keep connection settings separate from credentials.                                                                                                                            | §§ 20–22. Criteria 8–9.                       |
| AI                                    | Use configured BYOK credentials for supported providers and operations. Apply outbound, data-handling, and resource limits.                                                                                                                                                            | § 25. Criterion 11.                           |
| Hub and MCP                           | Connect and inspect external MCP servers. Pin tool metadata and schemas, support direct re-export and graph composition, and expose projects and planned capability profiles through standard MCP transports.                                                                          | §§ 26–28. Criteria 12–18.                     |
| Identity, publication, and management | Separate dashboard sessions from MCP authorization. Validate token audience, scope, tenant, and tool access. Publish the exact human-approved revision, restore prior deployments, and expose scoped draft authoring, test, and trace operations through management MCP.               | §§ 29–33. Criteria 18–22, 24–25.              |
| Marketplace and extensions            | Version publishable assets and dependencies. Support declarative extensions and restrict trusted executable extensions to explicitly configured self-hosted deployments.                                                                                                               | §§ 34–35. Criterion 23.                       |
| Operational quality                   | Enforce quotas and bounded telemetry. Preserve critical audit events. Measure compiler and execution behavior in repeatable benchmarks. Maintain reproducible builds and tests.                                                                                                        | §§ 38–43. Criterion 28.                       |

The first connector publication requirement is Resend email with a bounded, owner-approved policy. See [§ 20](specifications/GREENFIELD_MASTER_PROMPT.md#20-connectivity-node-catalog) and [ADR-015](decisions/ADR-015-published-resend-capability.md). Capability implementation kinds and profile exposure are governed by §§ 9 and 27. Existing acceptance identifiers remain in place.

## Acceptance

Complete a feature when its applicable backend behavior, validation, authorization, frontend integration, and tests pass. Record the affected MVP ID or master criterion, commands and results, and any remaining dependencies in the evidence log. Keep live OAuth and ChatGPT checks open until verified against an authorized HTTPS endpoint and test tenant.

See the [security boundaries](../SECURITY.md), [architecture](../architecture.md), and [implementation plan](IMPLEMENTATION_PLAN.md).

## What changed

Requirements now cover capability implementation kinds, compact typed Studio nodes, and the first approved outbound graph connector. See the [master specification](specifications/GREENFIELD_MASTER_PROMPT.md).
