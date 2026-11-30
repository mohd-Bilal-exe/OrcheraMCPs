import type { IncomingMessage } from 'node:http';
import {
  OutboundHttpsError,
  pinnedHttpsRequest,
  readHttpsBody,
  resolvePublicAddress,
} from '../../shared/outbound-https.ts';
import { httpsMethods, parseHttpsTarget } from '@orchera/contracts';
import type { HttpsRequestConfig } from '@orchera/contracts';
import { GraphExecutionError } from '../graph-runtime/index.ts';

const maxBodyBytes = 32 * 1024;

export function readHttpsTargets(setting: string | undefined): ReadonlySet<string> {
  const targets = new Set<string>();
  for (const entry of setting?.trim() ? setting.split(',') : []) {
    const value = entry.trim();
    if (
      !httpsMethods.some(method => value.startsWith(method + ' ')) ||
      !parseHttpsTarget(value.slice(value.indexOf(' ') + 1))
    ) {
      throw new Error(
        'HTTPS_REQUEST_TARGETS must contain comma-separated METHOD HTTPS-URL entries'
      );
    }
    targets.add(value);
  }
  return targets;
}

async function readResponse(response: IncomingMessage, credentialed: boolean) {
  const status = response.statusCode ?? 0;
  if (status < 200 || status >= 300) {
    response.destroy();
    throw new GraphExecutionError('HTTPS destination returned a non-success status');
  }
  if (credentialed) {
    response.destroy();
    return { status };
  }
  return { status, body: (await readHttpsBody(response, maxBodyBytes)).toString('utf8') };
}

export async function executeHttpsRequest(
  config: HttpsRequestConfig,
  input: unknown,
  signal: AbortSignal,
  approvedTargets: ReadonlySet<string>,
  resolveBearer: (id: string, destination: URL) => Promise<string | undefined>
) {
  const url = parseHttpsTarget(config.url);
  if (
    !url ||
    !httpsMethods.includes(config.method) ||
    config.retry !== 'never' ||
    !approvedTargets.has(`${config.method} ${config.url}`)
  ) {
    throw new GraphExecutionError('HTTPS destination and method require operator approval');
  }
  const body = config.method === 'POST' ? input : undefined;
  if (
    config.method === 'POST' &&
    (typeof body !== 'string' || Buffer.byteLength(body) > maxBodyBytes)
  ) {
    throw new GraphExecutionError('HTTPS POST requires a text body within the byte limit');
  }
  // Bridge DNS and socket I/O to the node's deadline and invocation cancellation.
  try {
    const address = await resolvePublicAddress(url.hostname, signal);
    signal.throwIfAborted();
    const token = config.credentialId ? await resolveBearer(config.credentialId, url) : undefined;
    if (config.credentialId && !token) {
      throw new GraphExecutionError('HTTPS credential is unavailable for this destination');
    }
    signal.throwIfAborted();
    return await pinnedHttpsRequest(
      url,
      address,
      config.method,
      signal,
      {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(typeof body === 'string' ? { 'Content-Type': 'text/plain; charset=utf-8' } : {}),
      },
      typeof body === 'string' ? body : undefined,
      response => readResponse(response, Boolean(token))
    );
  } catch (error) {
    if (error instanceof OutboundHttpsError) throw new GraphExecutionError(error.message);
    throw error;
  }
}
