import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import { request } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import type { HttpsRequestConfig } from '@orchera/contracts';

const blocked = new BlockList();
// IANA special-purpose ranges and multicast. Connect only over IPv4 in this slice.
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  blocked.addSubnet(network, prefix);
}

export async function resolvePublicAddress(hostname: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers<LookupAddress[]>();
  const cancel = () => reject(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const addresses = await Promise.race([lookup(hostname, { family: 4, all: true }), promise]);
    const first = addresses[0];
    if (!first || addresses.some(({ address }) => !isIPv4(address) || blocked.check(address))) {
      throw new OutboundHttpsError('HTTPS destination must resolve to public IPv4 addresses');
    }
    return first.address;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export class OutboundHttpsError extends Error {}

export async function readHttpsBody(response: IncomingMessage, maxBytes: number) {
  const encoding = response.headers['content-encoding'];
  if (encoding && encoding !== 'identity') {
    response.destroy();
    throw new OutboundHttpsError('HTTPS response compression is unsupported');
  }
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of response as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      throw new OutboundHttpsError('HTTPS response exceeds the body limit');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

export function pinnedHttpsRequest<T>(
  url: URL,
  address: string,
  method: HttpsRequestConfig['method'],
  signal: AbortSignal,
  headers: OutgoingHttpHeaders,
  body: string | Buffer | undefined,
  receive: (response: IncomingMessage) => Promise<T>
) {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const outgoing = request(
      {
        hostname: address,
        servername: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method,
        agent: false,
        rejectUnauthorized: true,
        maxHeaderSize: 16 * 1024,
        signal,
        headers: {
          ...headers,
          Host: url.hostname,
          'Accept-Encoding': 'identity',
          ...(body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }),
        },
      },
      response => void receive(response).then(resolve, reject)
    );
    outgoing.once('error', reject);
    outgoing.end(body);
  });
}
