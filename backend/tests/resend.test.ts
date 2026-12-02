import { EventEmitter } from 'node:events';
import type { RequestOptions } from 'node:https';
import { Readable } from 'node:stream';
import { beforeEach, expect, it, vi } from 'vitest';
import { sendResendEmail } from '../src/modules/resend/index.ts';

const { lookup, request } = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup }));
vi.mock('node:https', () => ({ request }));

const config = {
  sender: 'ops@example.test',
  recipients: ['recipient@example.test'],
  credentialId: '3e84e76e-2010-4ea4-9fc7-c2ac045f2125',
  format: 'text',
} as const;
const input = { recipient: config.recipients[0], subject: 'Alert', content: 'Synthetic event' };
const emailId = '25052656-ac15-4f59-8210-5e73244ecd38';
const resolveBearer = vi.fn();

function send(inputs: Readonly<Record<string, unknown>> = input, draftRevision?: number) {
  return sendResendEmail(config, inputs, {
    projectId: 'project',
    capabilityId: 'capability',
    eventId: 'event-one',
    signal: new AbortController().signal,
    resolveBearer,
    ...(draftRevision === undefined ? {} : { draftRevision }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  resolveBearer.mockResolvedValue('synthetic-vault-token');
});

it('limits recipients before resolving credentials and prevents dispatch after revocation', async () => {
  await expect(send({ ...input, recipient: 'other@example.test' })).rejects.toThrow('allowlist');
  expect(lookup).not.toHaveBeenCalled();
  expect(resolveBearer).not.toHaveBeenCalled();
  resolveBearer.mockResolvedValue(undefined);
  await expect(send()).rejects.toThrow('credential is unavailable');
  expect(resolveBearer).toHaveBeenCalledWith(
    config.credentialId,
    new URL('https://api.resend.com/emails')
  );
  expect(request).not.toHaveBeenCalled();
});

it('reuses a provider key for replay, isolates draft keys and only returns the mail ID', async () => {
  const sends = new Map<string, string>();
  request.mockImplementation((options: RequestOptions, respond) => {
    const key = (options.headers as Record<string, string>)['Idempotency-Key']!;
    return Object.assign(new EventEmitter(), {
      end(payload: string) {
        const previous = sends.get(key);
        const statusCode = previous && previous !== payload ? 409 : 200;
        if (!previous) sends.set(key, payload);
        respond(
          Object.assign(
            Readable.from([
              Buffer.from(JSON.stringify({ id: emailId, extra: 'private-provider-payload' })),
            ]),
            { statusCode, headers: {} }
          )
        );
      },
    });
  });
  await expect(send()).resolves.toEqual({ emailId });
  await expect(send()).resolves.toEqual({ emailId });
  expect(sends.size).toBe(1);
  await expect(send({ ...input, content: 'Changed content' })).rejects.toThrow('event ID');
  expect(sends.size).toBe(1);
  await expect(send(input, 1)).resolves.toEqual({ emailId });
  expect(sends.size).toBe(2);
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      hostname: '93.184.216.34',
      servername: 'api.resend.com',
      rejectUnauthorized: true,
      path: '/emails',
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer synthetic-vault-token' }),
    }),
    expect.any(Function)
  );
  expect([...sends.values()][0]).toEqual(
    JSON.stringify({
      from: config.sender,
      to: [input.recipient],
      subject: input.subject,
      text: input.content,
    })
  );
});

it('makes one attempt and surfaces an unknown outcome after a broken connection', async () => {
  request.mockImplementation(() => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      end: () => outgoing.emit('error', new Error('private-response')),
    });
  });
  await expect(send()).rejects.toThrow('outcome is unknown');
  expect(request).toHaveBeenCalledOnce();
});
