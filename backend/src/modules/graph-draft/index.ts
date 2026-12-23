import type {
  DatabaseQueryConfig,
  HttpsRequestConfig,
  ResendEmailConfig,
} from '@orchera/contracts';
import { compileGraph } from '../graph-compiler/index.ts';
import { executeGraphArtifact, executeNode, GraphExecutionError } from '../graph-runtime/index.ts';
import type { ExecutionOptions } from '../graph-runtime/index.ts';
import { executeHttpsRequest } from '../https-request/index.ts';

export interface GraphOutboundAccess {
  queryDatabase?: (
    config: DatabaseQueryConfig,
    inputs: Readonly<Record<string, unknown>>,
    signal: AbortSignal
  ) => Promise<{ rows: unknown[]; affected: number }>;
  https?: {
    approvedTargets: ReadonlySet<string> | ((config: HttpsRequestConfig) => Promise<boolean>);
    resolveBearer: (
      id: string,
      destination: URL,
      config: HttpsRequestConfig
    ) => Promise<string | undefined>;
  };
  callExternal?: (pinId: string, input: unknown, signal: AbortSignal) => Promise<unknown>;
  sendResend?: (
    config: ResendEmailConfig,
    inputs: Readonly<Record<string, unknown>>,
    signal: AbortSignal
  ) => Promise<{ emailId: string }>;
}

export function graphDispatch(
  outbound?: GraphOutboundAccess
): NonNullable<ExecutionOptions['dispatch']> {
  return async (node, inputs, context) => {
    if (node.type === 'db-query' && outbound?.queryDatabase)
      return outbound.queryDatabase(node.config, inputs, context.signal);
    const { https, callExternal } = outbound ?? {};
    if (node.type === 'https-request' && https) {
      return executeHttpsRequest(
        node.config,
        inputs.body,
        context.signal,
        https.approvedTargets,
        (id, destination) => https.resolveBearer(id, destination, node.config),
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
  };
}

export async function inspectGraphDraft(
  graph: unknown,
  args: unknown,
  signal?: AbortSignal,
  outbound?: GraphOutboundAccess
) {
  signal?.throwIfAborted();
  return executeGraphArtifact(compileGraph(graph), args, {
    ...(signal ? { signal } : {}),
    dispatch: graphDispatch(outbound),
  });
}

export async function runGraphDraft(graph: unknown, args: unknown, signal?: AbortSignal) {
  const result = await inspectGraphDraft(graph, args, signal);
  if (result.success) return result.output;
  signal?.throwIfAborted();
  throw new GraphExecutionError(result.error.message);
}
