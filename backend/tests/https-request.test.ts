import { EventEmitter } from 'node:events';
import type { RequestOptions } from 'node:https';
import { Readable } from 'node:stream';
import { beforeEach, expect, it, vi } from 'vitest';
import { executeHttpsRequest, readHttpsTargets } from '../src/modules/https-request/index.ts';

const { lookup, request } = vi.hoisted(() => ({
  lookup: vi.fn(),
  request: vi.fn(),
}));

vi.mock('node:dns/promises', () => ({ lookup }));
vi.mock('node:https', () => ({ request }));

const target = 'https://example.test/write';
const approved = readHttpsTargets(`GET ${target}, POST ${target}`);
const get = { url: target, method: 'GET', retry: 'never' } as const;
const post = { ...get, method: 'POST' } as const;
const resolveBearer = vi.fn();
const end = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
});

function reply(statusCode: number, chunks: Buffer[], headers = {}) {
  const response = Object.assign(Readable.from(chunks), { statusCode, headers });
  request.mockImplementation((_options, receive) => {
    end.mockImplementation(() => receive(response));
    return Object.assign(new EventEmitter(), { end });
  });
  return response;
}

it('checks method and URL approval before DNS and rejects a mixed public and private answer', async () => {
  const signal = new AbortController().signal;
  await expect(
    executeHttpsRequest(post, 'write', signal, readHttpsTargets(`GET ${target}`), resolveBearer)
  ).rejects.toThrow('operator approval');
  expect(lookup).not.toHaveBeenCalled();
  lookup.mockResolvedValue([
    { address: '93.184.216.34', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ]);
  await expect(
    executeHttpsRequest(get, undefined, signal, approved, resolveBearer)
  ).rejects.toThrow('public IPv4 addresses');
  expect(request).not.toHaveBeenCalled();
  expect(resolveBearer).not.toHaveBeenCalled();
});

it('uses the checked IP, retains the TLS hostname and returns bounded public response data', async () => {
  reply(200, [Buffer.from('hello')]);
  const signal = new AbortController().signal;
  await expect(
    executeHttpsRequest(get, undefined, signal, approved, resolveBearer)
  ).resolves.toEqual({ status: 200, body: 'hello' });
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      hostname: '93.184.216.34',
      servername: 'example.test',
      rejectUnauthorized: true,
      agent: false,
      signal,
      headers: expect.objectContaining({ Host: 'example.test' }),
    }),
    expect.any(Function)
  );
});

it('joins credential resolution to the destination and drops the entire authenticated body', async () => {
  const token = 'synthetic-bearer';
  const response = reply(200, [Buffer.from(token)], { 'set-cookie': token });
  resolveBearer.mockResolvedValue(token);
  const config = { ...get, credentialId: 'credential' };
  await expect(
    executeHttpsRequest(config, undefined, new AbortController().signal, approved, resolveBearer)
  ).resolves.toEqual({ status: 200 });
  expect(resolveBearer).toHaveBeenCalledWith('credential', new URL(target));
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
    }),
    expect.any(Function)
  );
  expect(response.destroyed).toBe(true);

  request.mockClear();
  resolveBearer.mockResolvedValue(undefined);
  await expect(
    executeHttpsRequest(config, undefined, new AbortController().signal, approved, resolveBearer)
  ).rejects.toThrow('credential is unavailable');
  expect(request).not.toHaveBeenCalled();
});

it('rejects oversize bodies and redirects without issuing a second request', async () => {
  const signal = new AbortController().signal;
  await expect(
    executeHttpsRequest(post, 'é'.repeat(16_385), signal, approved, resolveBearer)
  ).rejects.toThrow('byte limit');
  expect(request).not.toHaveBeenCalled();
  reply(307, [], { location: 'https://elsewhere.example.test/write' });
  await expect(executeHttpsRequest(post, 'write', signal, approved, resolveBearer)).rejects.toThrow(
    'non-success status'
  );
  expect(request).toHaveBeenCalledTimes(1);
  request.mockClear();
  const oversized = reply(200, [Buffer.alloc(24_000), Buffer.alloc(10_000)]);
  await expect(
    executeHttpsRequest(get, undefined, signal, approved, resolveBearer)
  ).rejects.toThrow('response exceeds');
  expect(oversized.destroyed).toBe(true);
});

it('makes one write attempt when the response is lost after the remote write', async () => {
  const writes: string[] = [];
  request.mockImplementation(() => {
    const socket = new EventEmitter();
    end.mockImplementation((body: string) => {
      writes.push(body);
      socket.emit('error', new Error('connection reset after write'));
    });
    return Object.assign(socket, { end });
  });
  await expect(
    executeHttpsRequest(post, 'one write', new AbortController().signal, approved, resolveBearer)
  ).rejects.toThrow('connection reset');
  expect(writes).toEqual(['one write']);
  expect(request).toHaveBeenCalledTimes(1);
});

it('stops waiting for DNS and aborts the active socket at the deadline', async () => {
  const dns = new AbortController();
  const lookupResult = Promise.withResolvers();
  lookup.mockReturnValueOnce(lookupResult.promise);
  const pending = executeHttpsRequest(get, undefined, dns.signal, approved, resolveBearer);
  dns.abort(new Error('DNS cancelled'));
  await expect(pending).rejects.toThrow('DNS cancelled');
  lookupResult.resolve([{ address: '93.184.216.34', family: 4 }]);
  await lookupResult.promise;
  expect(request).not.toHaveBeenCalled();

  request.mockImplementation((options: RequestOptions) => {
    const socket = new EventEmitter();
    options.signal?.addEventListener('abort', () =>
      socket.emit('error', new Error('socket aborted'))
    );
    return Object.assign(socket, { end });
  });
  await expect(
    executeHttpsRequest(get, undefined, AbortSignal.timeout(25), approved, resolveBearer)
  ).rejects.toThrow('socket aborted');
  expect(request).toHaveBeenCalledTimes(1);
});
