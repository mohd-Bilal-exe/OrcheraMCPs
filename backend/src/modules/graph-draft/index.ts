import type { ResendEmailConfig } from '@orchera/contracts';
import { compileGraph } from '../graph-compiler/index.ts';
import { executeGraphArtifact, executeNode, GraphExecutionError } from '../graph-runtime/index.ts';
import { executeHttpsRequest } from '../https-request/index.ts';

interface DraftOutboundAccess {
  https?: {
    approvedTargets: ReadonlySet<string>;
    resolveBearer: (id: string, destination: URL) => Promise<string | undefined>;
  };
  callExternal?: (pinId: string, input: unknown, signal: AbortSignal) => Promise<unknown>;
  sendResend?: (
    config: ResendEmailConfig,
    inputs: Readonly<Record<string, unknown>>,
    signal: AbortSignal
  ) => Promise<{ emailId: string }>;
}

export async function inspectGraphDraft(
  graph: unknown,
  args: unknown,
  signal?: AbortSignal,
  outbound?: DraftOutboundAccess
) {
  signal?.throwIfAborted();
  return executeGraphArtifact(compileGraph(graph), args, {
    ...(signal ? { signal } : {}),
    dispatch: async (node, inputs, context) => {
      const { https, callExternal } = outbound ?? {};
      if (node.type === 'https-request' && https) {
        return executeHttpsRequest(
          node.config,
          inputs.body,
          context.signal,
          https.approvedTargets,
          https.resolveBearer,
          inputs
        );
      }
      if (node.type === 'external-mcp' && callExternal) {
        const result = await callExternal(node.config.pinId, inputs.arguments, context.signal);
        return { result: JSON.stringify(result) };
      }
      if (node.type === 'resend-email' && outbound?.sendResend) {
        return outbound.sendResend(node.config, inputs, context.signal);
      }
      return executeNode(node, inputs, context);
    },
  });
}

export async function runGraphDraft(graph: unknown, args: unknown, signal?: AbortSignal) {
  const result = await inspectGraphDraft(graph, args, signal);
  if (result.success) return result.output;
  signal?.throwIfAborted();
  throw new GraphExecutionError(result.error.message);
}
