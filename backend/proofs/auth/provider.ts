import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { oauthProvider } from '@better-auth/oauth-provider';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { managementScope } from '../../src/shared/mcp-authorization.ts';
import { withChatGptPublicClientNegotiation } from './cimd-metadata.ts';

export const executionScope = 'mcp:tools';
export const authPath = '/api/auth';

export function createProvider(
  options: BetterAuthOptions,
  fetchMetadata = fetchClientMetadataResource,
  includeManagement = false
) {
  const advertisedScopes = [
    executionScope,
    'offline_access',
    ...(includeManagement ? [managementScope] : []),
  ];
  return betterAuth({
    ...options,
    basePath: authPath,
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 },
    session: { expiresIn: 8 * 60 * 60, cookieCache: { enabled: false } },
    plugins: [
      oauthProvider({
        loginPage: '/sign-in',
        consentPage: '/consent',
        disableJwtPlugin: true,
        grantTypes: ['authorization_code', 'refresh_token'],
        scopes: [executionScope, managementScope, 'offline_access'],
        clientRegistrationDefaultScopes: [executionScope, 'offline_access'],
        ...(includeManagement ? { clientRegistrationAllowedScopes: [managementScope] } : {}),
        advertisedMetadata: {
          scopes_supported: advertisedScopes,
          token_endpoint_auth_methods_supported: [
            'none',
            'client_secret_basic',
            'client_secret_post',
          ],
        },
        accessTokenExpiresIn: 300,
        refreshTokenReuseInterval: 0,
        enforcePerClientResources: false,
        allowDynamicClientRegistration: false,
        clientPrivileges: () => false,
        resourcePrivileges: () => false,
        prefix: { opaqueAccessToken: 'orchera_at_', refreshToken: 'orchera_rt_' },
      }),
      cimd({
        fetchClientMetadataResource: withChatGptPublicClientNegotiation(fetchMetadata),
        metadataProfile: 'mcp-2026-07-28',
      }),
    ],
  });
}
