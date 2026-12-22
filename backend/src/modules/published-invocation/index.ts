import type { FastifyBaseLogger } from 'fastify';
import type { CredentialVault, PublishedResendScope } from '../credential-vault/index.ts';
import type { DirectToolDeployments } from '../deployments/index.ts';
import { pinnedTestInput } from '../external-mcp/index.ts';
import type { ExternalMcp } from '../external-mcp/index.ts';
import { executeGraphArtifact, executeNode, executionLimits } from '../graph-runtime/index.ts';
import type { ExecutionOptions } from '../graph-runtime/index.ts';
import { executeHttpsRequest, isPublishedHttpsApproved } from '../https-request/index.ts';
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
  }: PublishedInvocationDependencies,
  projectId: string,
  member: ProjectMember,
  configured: readonly string[],
  allowed: readonly string[]
) {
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
            if (
              artifact.graph.nodes.some(
                node =>
                  node.type === 'https-request' &&
                  !isPublishedHttpsApproved(node.config, httpsTargets)
              )
            )
              return;
            const resend = artifact.graph.nodes.find(node => node.type === 'resend-email');
            if (resend) {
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
          if (!upstream.isTargetApproved(projectId, pin.url, pin.snapshot.name, pin.credentialId))
            return;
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
    try {
      signal.throwIfAborted();
      [resolved] = await available(name);
      signal.throwIfAborted();
      if (!resolved) return toolUnavailable();
      const { tool, resend } = resolved;
      if (tool.artifact.type === 'external-mcp') {
        const input = pinnedTestInput.parse({ arguments: args, confirm: true });
        const result = await upstream.testPinned(
          member.id,
          projectId,
          tool.artifact.pin,
          input,
          signal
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
      let dispatch: NonNullable<ExecutionOptions['dispatch']> = (node, values, context) => {
        if (node.type === 'https-request' && isPublishedHttpsApproved(node.config, httpsTargets)) {
          return executeHttpsRequest(
            node.config,
            undefined,
            context.signal,
            httpsTargets,
            async () => undefined,
            values
          );
        }
        return executeNode(node, values, context);
      };
      if (resend) {
        if (!resendVault) return toolUnavailable();
        const { eventId, ...inputs } = args;
        const parsed = resendEventId.safeParse(eventId);
        if (!parsed.success) return toolUnavailable();
        graphArgs = inputs;
        dispatch = (node, values, context) =>
          node.type === 'resend-email'
            ? sendResend(node.config, values, {
                projectId,
                capabilityId: resend.capabilityId,
                eventId: parsed.data,
                signal: context.signal,
                resolveBearer: id => resendVault.resolvePublishedResendBearer(resend, id),
              })
            : executeNode(node, values, context);
        outcome = 'failed-or-unknown';
      }
      const result = await executeGraphArtifact(tool.artifact.graph, graphArgs, {
        signal,
        dispatch,
      });
      if (!result.success || signal.aborted) {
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
        return toolUnavailable();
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
          },
          resend ? 'Resend invocation completed' : 'Capability invocation completed'
        );
      }
    }
  }

  return { available, invoke };
}
