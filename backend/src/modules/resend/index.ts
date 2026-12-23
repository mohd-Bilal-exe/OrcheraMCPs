import { createHash } from 'node:crypto';
import { resendApiOrigin } from '@orchera/contracts';
import type { ResendEmailConfig } from '@orchera/contracts';
import { z } from 'zod';
import {
  pinnedHttpsRequest,
  readHttpsBody,
  resolvePublicAddress,
} from '../../shared/outbound-https.ts';
import { GraphExecutionError } from '../graph-runtime/index.ts';

export const resendEndpoint = new URL('/emails', resendApiOrigin);
export const resendEventId = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
const providerResponse = z.object({ id: z.uuid() });
const maxContentBytes = 24 * 1024;

type SendContext = {
  projectId: string;
  capabilityId: string;
  eventId: string;
  draftRevision?: number;
  signal: AbortSignal;
  resolveBearer: (id: string, destination: URL) => Promise<string | undefined>;
};

export async function sendResendEmail(
  config: ResendEmailConfig,
  inputs: Readonly<Record<string, unknown>>,
  context: SendContext
) {
  const { recipient, subject, content } = inputs;
  if (typeof recipient !== 'string' || !config.recipients.includes(recipient)) {
    throw new GraphExecutionError('Resend recipient is outside the approved allowlist');
  }
  if (
    typeof subject !== 'string' ||
    !subject.trim() ||
    subject.length > 256 ||
    /[\r\n]/.test(subject)
  ) {
    throw new GraphExecutionError('Resend requires a subject of up to 256 characters on one line');
  }
  if (
    typeof content !== 'string' ||
    !content.trim() ||
    Buffer.byteLength(content) > maxContentBytes
  ) {
    throw new GraphExecutionError('Resend requires email content within the size limit');
  }
  const eventId = resendEventId.safeParse(context.eventId);
  if (!eventId.success) throw new GraphExecutionError('Resend requires a valid event ID');
  const { projectId, capabilityId, draftRevision, signal } = context;
  const namespace = draftRevision === undefined ? 'published' : `draft:${draftRevision}`;
  const key = createHash('sha256')
    .update(JSON.stringify([namespace, projectId, capabilityId, eventId.data]))
    .digest('hex');
  let address: string;
  try {
    address = await resolvePublicAddress(resendEndpoint.hostname, signal);
  } catch {
    throw new GraphExecutionError('Resend destination is unavailable');
  }
  signal.throwIfAborted();
  const token = await context.resolveBearer(config.credentialId, resendEndpoint);
  if (!token) throw new GraphExecutionError('Resend credential is unavailable');
  signal.throwIfAborted();

  const body = JSON.stringify({
    from: config.sender,
    to: [recipient],
    subject,
    [config.format]: content,
  });
  return await pinnedHttpsRequest(
    resendEndpoint,
    address,
    'POST',
    signal,
    {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body,
    async response => {
      const status = response.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        response.destroy();
        if (status === 409)
          throw new GraphExecutionError('Resend rejected the event ID or is still processing it');
        if (status >= 400 && status < 500)
          throw new GraphExecutionError('Resend rejected the send request');
        throw new Error('Provider acceptance could not be confirmed');
      }
      const bytes = await readHttpsBody(response, 4096);
      return { emailId: providerResponse.parse(JSON.parse(bytes.toString('utf8'))).id };
    }
  ).catch(error => {
    if (error instanceof GraphExecutionError) throw error;
    throw new GraphExecutionError(
      'Resend send outcome is unknown. Reuse the same event ID and payload within 24 hours.'
    );
  });
}
