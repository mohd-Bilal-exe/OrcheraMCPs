import type { IncomingMessage } from 'node:http';
import {
  OutboundHttpsError,
  pinnedHttpsRequest,
  readHttpsBody,
  resolvePublicAddress,
} from '../../shared/outbound-https.ts';
import {
  httpsBodyMethods,
  httpsMethods,
  httpsRequestParameters,
  parseHttpsTarget,
  resolveHttpsRequestUrl,
} from '@orchera/contracts';
import type { HttpsRequestConfig } from '@orchera/contracts';
import { GraphExecutionError } from '../graph-runtime/index.ts';
import { matchesHandleType } from '../../shared/graph-values.ts';

const maxBodyBytes = 32 * 1024;

export function readHttpsTargets(setting: string | undefined): ReadonlySet<string> {
  const targets = new Set<string>();
  for (const entry of setting?.trim() ? setting.split(',') : []) {
    const value = entry.trim();
    if (
      !httpsMethods.some(
        method =>
          value.startsWith(method + ' ') &&
          (method === 'GET'
            ? httpsRequestParameters({
                method,
                url: value.slice(method.length + 1),
                retry: 'never',
              }) !== undefined
            : Boolean(parseHttpsTarget(value.slice(method.length + 1))))
      )
    ) {
      throw new Error(
        'HTTPS_REQUEST_TARGETS must contain comma-separated METHOD HTTPS-URL entries'
      );
    }
    targets.add(value);
  }
  return targets;
}

export function isPublishedHttpsApproved(config: HttpsRequestConfig, targets: ReadonlySet<string>) {
  return (
    config.method === 'GET' &&
    !config.credentialId &&
    config.retry === 'never' &&
    httpsRequestParameters(config) !== undefined &&
    targets.has(`GET ${config.url}`)
  );
}

async function readResponse(
  response: IncomingMessage,
  credentialed: boolean,
  responseType?: HttpsRequestConfig['responseType']
) {
  const status = response.statusCode ?? 0;
  if (status < 200 || status >= 300) {
    response.destroy();
    throw new GraphExecutionError(`HTTPS destination returned HTTP ${status} (non-success status)`);
  }
  if (credentialed) {
    response.destroy();
    return { status };
  }
  const body = (await readHttpsBody(response, maxBodyBytes)).toString('utf8');
  if (!responseType) return { status, body };
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new GraphExecutionError('HTTPS response is not valid JSON');
  }
  if (!matchesHandleType(json, responseType))
    throw new GraphExecutionError(`HTTPS response must be a JSON ${responseType}`);
  return { status, body, json };
}

export async function executeHttpsRequest(
  config: HttpsRequestConfig,
  input: unknown,
  signal: AbortSignal,
  approvedTargets: ReadonlySet<string> | ((config: HttpsRequestConfig) => Promise<boolean>),
  resolveBearer: (id: string, destination: URL) => Promise<string | undefined>,
  parameters: Readonly<Record<string, unknown>> = {}
) {
  const url = resolveHttpsRequestUrl(config, parameters);
  if (
    !httpsMethods.includes(config.method) ||
    config.retry !== 'never' ||
    !(typeof approvedTargets === 'function'
      ? await approvedTargets(config)
      : approvedTargets.has(`${config.method} ${config.url}`))
  ) {
    throw new GraphExecutionError('HTTPS destination and method require operator approval');
  }
  if (!url) throw new GraphExecutionError('Invalid HTTPS destination or parameter values');
  let body: string | undefined;
  if (httpsBodyMethods.includes(config.method)) {
    if (config.bodyType ? matchesHandleType(input, config.bodyType) : typeof input === 'string')
      body = config.bodyType ? JSON.stringify(input) : (input as string);
  }
  if (
    httpsBodyMethods.includes(config.method) &&
    (typeof body !== 'string' || Buffer.byteLength(body) > maxBodyBytes)
  ) {
    throw new GraphExecutionError(
      'HTTPS request requires a correctly typed body within the byte limit'
    );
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
    if (typeof approvedTargets === 'function' && !(await approvedTargets(config)))
      throw new GraphExecutionError('HTTPS connection is no longer approved');
    return await pinnedHttpsRequest(
      url,
      address,
      config.method,
      signal,
      {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(typeof body === 'string'
          ? { 'Content-Type': config.bodyType ? 'application/json' : 'text/plain; charset=utf-8' }
          : {}),
      },
      typeof body === 'string' ? body : undefined,
      response => readResponse(response, Boolean(token), config.responseType)
    );
  } catch (error) {
    if (error instanceof OutboundHttpsError) throw new GraphExecutionError(error.message);
    throw error;
  }
}
