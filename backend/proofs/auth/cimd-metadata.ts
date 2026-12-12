import type { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { z } from 'zod';

export const stableChatGptClientId = 'https://chatgpt.com/oauth/client.json';
const jsonContentType = /^application\/(?:[-\w.]+\+)?json\s*(?:;|$)/i;
const maximumBytes = 5120;
const clientAuthMethods = z.looseObject({
  token_endpoint_auth_method: z.enum(['none', 'private_key_jwt']).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).min(1),
});

export function withChatGptPublicClientNegotiation(
  fetchMetadata: typeof fetchClientMetadataResource
): typeof fetchClientMetadataResource {
  return async (input, init) => {
    const response = await fetchMetadata(input, init);
    const requested = String(input instanceof Request ? input.url : input);
    if (
      requested !== stableChatGptClientId ||
      response.status !== 200 ||
      response.redirected ||
      !response.body ||
      !jsonContentType.test(response.headers.get('content-type') ?? '')
    )
      return response;

    // Keep the pinned CIMD document limit while reading the plural field that the plugin does not consume.
    let bytes = 0;
    const body = await new Response(
      response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.byteLength;
            if (bytes > maximumBytes)
              throw new Error('CIMD response exceeds the metadata size limit');
            controller.enqueue(chunk);
          },
        })
      )
    ).text();
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    let value: unknown;
    try {
      value = JSON.parse(body);
    } catch {
      return new Response(body, { headers });
    }
    if (!value || typeof value !== 'object' || !('token_endpoint_auth_methods_supported' in value))
      return new Response(body, { headers });

    const parsed = clientAuthMethods.safeParse(value);
    if (!parsed.success) return new Response(null, { status: 400 });
    const { token_endpoint_auth_method: legacy, token_endpoint_auth_methods_supported: methods } =
      parsed.data;
    if ((legacy && !methods.includes(legacy)) || !methods.includes('none'))
      return new Response(null, { status: 400 });
    return Response.json({ ...parsed.data, token_endpoint_auth_method: 'none' }, { headers });
  };
}
