import type { FastifyBaseLogger } from 'fastify';
import type { CredentialVault, PublishedResendScope } from '../credential-vault/index.ts';
import type { DirectToolDeployments } from '../deployments/index.ts';
import { pinnedTestInput } from '../external-mcp/index.ts';
import type { ExternalMcp } from '../external-mcp/index.ts';
import {
  executeGraphArtifact,
  executionLimits,
  GraphExecutionError,
} from '../graph-runtime/index.ts';
import { isPublishedHttpsApproved } from '../https-request/index.ts';
import { graphDispatch } from '../graph-draft/index.ts';
import type { GraphOutboundAccess } from '../graph-draft/index.ts';
import type { DatabaseConnections } from '../database-query/index.ts';
import type { ProjectConnections } from '../project-connections/index.ts';
import type { HttpsRequestConfig } from '@orchera/contracts';
import { resendEventId, sendResendEmail } from '../resend/index.ts';

export interface PublishedInvocationDependencies {
  deployments: Pick<DirectToolDeployments, 'listGranted' | 'resolveProjectMember'>;
  upstream: Pick<ExternalMcp, 'isTargetApproved' | 'testPinned'>;
  vault?: Pick<CredentialVault, 'list'>;
  resendVault?: Pick<
    CredentialVault,
    'listResendGrants' | 'hasPublishedResendCredential' | 'resolvePublishedResendBearer'
  >;
  sendResend?: typeof sendResendEmail;
  httpsTargets?: ReadonlySet<string>;
  connections?: Pick<ProjectConnections, 'authorizeHttps' | 'liveRun' | 'externalTarget'>;
  connectionVault?: Pick<CredentialVault, 'resolvePublishedConnectionBearer'>;
  databases?: Pick<DatabaseConnections, 'authorize' | 'execute'>;
}

type ProjectMember = NonNullable<
  Awaited<ReturnType<DirectToolDeployments['resolveProjectMember']>>
>;
type PublishedTool = Awaited<ReturnType<DirectToolDeployments['listGranted']>>[number];

const toolUnavailable = () => ({
  isError: true,
  content: [{ type: 'text' as const, text: 'Tool unavailable or call failed.' }],
});

export function publishedInvocations(
  {
    deployments,
    upstream,
    vault,
    resendVault,
    sendResend = sendResendEmail,
    httpsTargets = new Set(),
    connections,
    connectionVault,
    databases,
  }: PublishedInvocationDependencies,
  projectId: string,
  member: ProjectMember,
  configured: readonly string[],
  allowed: readonly string[]
) {
  const scopeFor = (tool: PublishedTool) => ({
    projectId,
    memberId: member.id,
    capabilityId: tool.capabilityId,
    deploymentId: tool.id,
  });
  async function authorizeHttp(tool: PublishedTool, config: HttpsRequestConfig) {
    if (!connections) return isPublishedHttpsApproved(config, httpsTargets);
    if (!(await connections.authorizeHttps(projectId, config))) return false;
    if (config.credentialId && !connectionVault) return false;
    return (
      (await connections.liveRun(scopeFor(tool))) ||
      (!config.connectionId && isPublishedHttpsApproved(config, httpsTargets))
    );
  }
  function publishedExternalAccess(tool: PublishedTool) {
    return {
      liveCheck: () => connections?.liveRun(scopeFor(tool)) ?? Promise.resolve(false),
      resolveBearer: (connectionId: string, id: string, destination: URL) =>
        connectionVault?.resolvePublishedConnectionBearer(
          scopeFor(tool),
          connectionId,
          id,
          destination
        ) ?? Promise.resolve(undefined),
    };
  }
  async function available(name?: string) {
    const published = await deployments.listGranted(projectId, allowed, name);
    const credentials =
      member.role === 'owner' &&
      published.some(
        ({ artifact }) => artifact.type === 'external-mcp' && artifact.pin.credentialId
      )
        ? await vault?.list(member.id, projectId)
        : undefined;
    const tools = await Promise.all(
      published.map(
        async (
          tool
        ): Promise<{ tool: PublishedTool; resend?: PublishedResendScope } | undefined> => {
          const { artifact, capabilityId } = tool;
          if (artifact.type === 'graph') {
            for (const node of artifact.graph.nodes)
              if (
                node.type === 'db-query' &&
                (!(await databases?.authorize(projectId, node.config)) ||
                  !(await connections?.liveRun(scopeFor(tool))))
              )
                return;
            const requests = artifact.graph.nodes.filter(node => node.type === 'https-request');
            for (const node of requests) {
              if (!(await authorizeHttp(tool, node.config))) return;
            }
            for (const pin of artifact.externalPins ?? []) {
              if (
                !(await connections?.liveRun(scopeFor(tool))) ||
                !(await upstream.isTargetApproved(
                  projectId,
                  pin.url,
                  pin.snapshot.name,
                  pin.credentialId
                )) ||
                (pin.credentialId && !connectionVault)
              )
                return;
            }
            const resend = artifact.graph.nodes.find(node => node.type === 'resend-email');
            if (resend) {
              if (
                (requests.length || artifact.externalPins?.length) &&
                !configured.includes(capabilityId)
              )
                return;
              const scope = { projectId, memberId: member.id, capabilityId, deploymentId: tool.id };
              if (
                await resendVault?.hasPublishedResendCredential(scope, resend.config.credentialId)
              )
                return { tool, resend: scope };
              return;
            }
            return configured.includes(capabilityId) ? { tool } : undefined;
          }
          if (!configured.includes(capabilityId)) return;
          const { pin } = artifact;
          if (
            !(await upstream.isTargetApproved(
              projectId,
              pin.url,
              pin.snapshot.name,
              pin.credentialId
            ))
          )
            return;
          if (await connections?.externalTarget(projectId, pin.url)) {
            return (await connections!.liveRun(scopeFor(tool))) &&
              (!pin.credentialId || connectionVault)
              ? { tool }
              : undefined;
          }
          if (
            pin.credentialId &&
            !credentials?.some(
              credential =>
                credential.id === pin.credentialId && credential.origin === new URL(pin.url).origin
            )
          )
            return;
          return { tool };
        }
      )
    );
    return tools.filter(tool => tool !== undefined);
  }

  async function invoke(
    name: string,
    args: Record<string, unknown>,
    callerSignal: AbortSignal,
    log: Pick<FastifyBaseLogger, 'info'>
  ) {
    const started = performance.now();
    const signal = AbortSignal.any([
      callerSignal,
      AbortSignal.timeout(executionLimits.maxDurationMs),
    ]);
    let resolved: Awaited<ReturnType<typeof available>>[number] | undefined;
    let outcome: 'succeeded' | 'accepted' | 'failed' | 'failed-or-unknown' = 'failed';
    let failure: { code: string; nodeId?: string; upstreamStatus?: number } | undefined;
    try {
      signal.throwIfAborted();
      [resolved] = await available(name);
      signal.throwIfAborted();
      if (!resolved) return toolUnavailable();
      const { tool, resend } = resolved;
      if (tool.artifact.type === 'external-mcp') {
        const input = pinnedTestInput.parse({ arguments: args, confirm: true });
        const dynamic = await connections?.externalTarget(projectId, tool.artifact.pin.url);
        const result = await upstream.testPinned(
          member.id,
          projectId,
          tool.artifact.pin,
          input,
          signal,
          ...(dynamic ? ([publishedExternalAccess(tool)] as const) : [])
        );
        signal.throwIfAborted();
        outcome = 'succeeded';
        return 'success' in result
          ? {
              content: [{ type: 'text' as const, text: 'External tool completed.' }],
              structuredContent: { success: result.success },
            }
          : {
              content: result.text.map(text => ({ type: 'text' as const, text })),
              ...(result.data ? { structuredContent: result.data } : {}),
            };
      }

      let graphArgs = args;
      const outbound: GraphOutboundAccess = {
        ...(databases
          ? {
              queryDatabase: (config, values, signal) =>
                databases.execute(projectId, member.id, config, values, signal, scopeFor(tool)),
            }
          : {}),
        https: {
          approvedTargets: config => authorizeHttp(tool, config),
          resolveBearer: (id, destination, config) =>
            config.connectionId
              ? (connectionVault?.resolvePublishedConnectionBearer(
                  scopeFor(tool),
                  config.connectionId,
                  id,
                  destination
                ) ?? Promise.resolve(undefined))
              : Promise.resolve(undefined),
        },
        callExternal: async (id, args, signal) => {
          if (tool.artifact.type !== 'graph')
            throw new GraphExecutionError('External pin unavailable');
          const pin = tool.artifact.externalPins?.find(pin => pin.id === id);
          if (!pin || !(await connections?.liveRun(scopeFor(tool))))
            throw new GraphExecutionError('External pin unavailable');
          return upstream.testPinned(
            member.id,
            projectId,
            pin,
            pinnedTestInput.parse({ arguments: args, confirm: true }),
            signal,
            publishedExternalAccess(tool)
          );
        },
      };
      if (resend) {
        if (!resendVault) return toolUnavailable();
        const { eventId, ...inputs } = args;
        const parsed = resendEventId.safeParse(eventId);
        if (!parsed.success) return toolUnavailable();
        graphArgs = inputs;
        outbound.sendResend = (config, values, signal) =>
          sendResend(config, values, {
            projectId,
            capabilityId: resend.capabilityId,
            eventId: parsed.data,
            signal,
            resolveBearer: id => resendVault.resolvePublishedResendBearer(resend, id),
          });
        outcome = 'failed-or-unknown';
      }
      const result = await executeGraphArtifact(tool.artifact.graph, graphArgs, {
        signal,
        dispatch: graphDispatch(outbound),
      });
      if (!result.success || signal.aborted) {
        if (!result.success) {
          const status =
            /^HTTPS destination returned HTTP ([1-5][0-9]{2}) \(non-success status\)$/.exec(
              result.error.message
            );
          failure = {
            code: result.error.code,
            ...(result.error.nodeId ? { nodeId: result.error.nodeId } : {}),
            ...(status ? { upstreamStatus: Number(status[1]) } : {}),
          };
        }
        if (resend)
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Resend invocation failed or its outcome is unknown. For a retry, submit the same event ID and arguments within 24 hours.',
              },
            ],
          };
        const description = failure?.upstreamStatus
          ? `The HTTPS provider returned HTTP ${failure.upstreamStatus}.`
          : failure?.code === 'DEADLINE_EXCEEDED'
            ? 'Graph execution exceeded its deadline.'
            : failure?.code === 'INVALID_ARGUMENT'
              ? 'Arguments do not match the published tool schema.'
              : 'Graph execution failed. Check the saved revision test in Studio.';
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `${failure?.code ?? 'EXECUTION_FAILED'}: ${description}`,
            },
          ],
        };
      }
      outcome = resend ? 'accepted' : 'succeeded';
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result.output) }],
        structuredContent: result.output,
      };
    } catch {
      return toolUnavailable();
    } finally {
      if (resolved) {
        const { tool, resend } = resolved;
        log.info(
          {
            projectId,
            capabilityId: tool.capabilityId,
            deploymentId: tool.id,
            revision: tool.artifact.revision,
            durationMs: Math.round(performance.now() - started),
            outcome,
            ...(failure
              ? {
                  failureCode: failure.code,
                  failedNodeId: failure.nodeId,
                  upstreamStatus: failure.upstreamStatus,
                }
              : {}),
          },
          resend ? 'Resend invocation completed' : 'Capability invocation completed'
        );
      }
    }
  }

  return { available, invoke };
}
