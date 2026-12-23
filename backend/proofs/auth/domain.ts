import { randomUUID } from 'node:crypto';
import { symmetricEncrypt } from 'better-auth/crypto';
import {
  introspectionClient,
  type ProofAuth,
  type ProofConfig,
  type ProofDatabase,
} from './config.ts';
import { executionScope } from './provider.ts';
import { managementResourcePath, managementScope } from '../../src/shared/mcp-authorization.ts';

export const initialProject = '3835a25e-d091-4fb1-b099-bfb3a74f4ab8';
export type ResourceKind = 'projects' | 'profiles';

export function resourceUrl(config: ProofConfig, kind: ResourceKind, id: string) {
  return new URL(`/mcp/${kind}/${id}`, config.origin).href;
}

export function managementResourceUrl(config: ProofConfig, id: string) {
  return new URL(managementResourcePath + id, config.origin).href;
}

export async function bootstrap(
  db: ProofDatabase,
  auth: ProofAuth,
  config: ProofConfig,
  email: string,
  password: string
) {
  if (password.length < 12 || password.length > 128)
    throw new Error('Use a 12–128 character password');
  const context = await auth.$context;
  const passwordHash = await context.password.hash(password);
  const clientSecret = await symmetricEncrypt({
    key: context.secretConfig,
    data: config.clientSecret,
  });
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(878919101)`;
    if (await tx.bootstrap.findUnique({ where: { id: 1 } })) return false;
    const subject = randomUUID();
    const userId = randomUUID();
    await tx.user.create({ data: { id: subject, email, name: 'Proof administrator' } });
    await tx.account.create({
      data: {
        id: randomUUID(),
        accountId: subject,
        userId: subject,
        providerId: 'credential',
        password: passwordHash,
      },
    });
    await tx.domainUser.create({
      data: { id: userId, admin: true, identities: { create: { issuer: config.issuer, subject } } },
    });
    await tx.oauthClient.create({
      data: {
        id: randomUUID(),
        clientId: introspectionClient,
        clientSecret,
        name: 'Orchera proof introspection',
        tokenEndpointAuthMethod: 'client_secret_post',
        redirectUris: [],
        grantTypes: [],
        scopes: [],
      },
    });
    await tx.bootstrap.create({ data: { id: 1 } });
    return true;
  });
}

/** Operator-only recovery of the existing isolated administrator. */
export async function recoverAdministrator(
  db: ProofDatabase,
  auth: ProofAuth,
  config: ProofConfig,
  email: string,
  password: string
) {
  if (password.length < 12 || password.length > 128)
    throw new Error('Use a 12–128 character password');
  const context = await auth.$context;
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(878919101)`;
    if (!(await tx.bootstrap.findUnique({ where: { id: 1 } })))
      throw new Error('Administrator recovery requires an initialized database');
    const identities = await tx.identity.findMany({
      where: { issuer: config.issuer, user: { admin: true } },
      take: 2,
      select: { subject: true, userId: true },
    });
    if (identities.length !== 1) throw new Error('Expected exactly one initialized administrator');
    const identity = identities[0]!;
    const user = await tx.user.findUnique({ where: { id: identity.subject } });
    const accounts = await tx.account.findMany({
      where: { userId: identity.subject, providerId: 'credential', accountId: identity.subject },
      take: 2,
    });
    if (!user || accounts.length !== 1 || !accounts[0]?.password)
      throw new Error('Administrator credential account is unavailable');
    const account = accounts[0];
    const matches = await context.password
      .verify({ hash: account.password, password })
      .catch(() => false);
    if (user.email === email && matches) return false;
    const collision = await tx.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' }, id: { not: user.id } },
      select: { id: true },
    });
    if (collision) throw new Error('Recovery email belongs to another account');
    if (user.email !== email)
      await tx.user.update({ where: { id: user.id }, data: { email, emailVerified: false } });
    if (!matches)
      await tx.account.update({
        where: { id: account.id },
        data: { password: await context.password.hash(password) },
      });
    const revoked = new Date();
    await tx.oauthAccessToken.updateMany({
      where: { userId: user.id, revoked: null },
      data: { revoked },
    });
    await tx.oauthRefreshToken.updateMany({
      where: { userId: user.id, revoked: null },
      data: { revoked, rotationReplayResponse: null, rotationReplayExpiresAt: null },
    });
    await tx.session.deleteMany({ where: { userId: user.id } });
    return true;
  });
}

export async function setResource(
  db: ProofDatabase,
  config: ProofConfig,
  kind: ResourceKind,
  id: string,
  projectId: string,
  enabled: boolean,
  {
    ownerId,
    includeManagement = false,
  }: {
    ownerId?: string | null;
    includeManagement?: boolean;
  } = {}
) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(878919102)`;
    const identifier = resourceUrl(config, kind, id);
    const management = managementResourceUrl(config, id);
    async function register(identifier: string, name: string, scope: string) {
      const settings = { disabled: !enabled, allowedScopes: [scope, 'offline_access'] };
      await tx.oauthResource.upsert({
        where: { identifier },
        update: settings,
        create: { id: randomUUID(), identifier, name, ...settings },
      });
      await tx.oauthClientResource.upsert({
        where: { clientId_resourceId: { clientId: introspectionClient, resourceId: identifier } },
        update: {},
        create: { id: randomUUID(), clientId: introspectionClient, resourceId: identifier },
      });
    }
    const existing = await tx.resource.findUnique({ where: { id } });
    if (existing && (existing.kind !== kind || existing.projectId !== projectId))
      throw new Error('Resource identity already exists');
    if (
      kind === 'profiles' &&
      enabled &&
      !(await tx.resource.findFirst({ where: { id: projectId, kind: 'projects', enabled: true } }))
    ) {
      throw new Error('An enabled parent project is required');
    }
    const owner =
      ownerId === null
        ? null
        : ownerId
          ? await tx.domainUser.findUniqueOrThrow({ where: { id: ownerId } })
          : await tx.domainUser.findFirstOrThrow({ where: { admin: true } });
    await tx.resource.upsert({
      where: { id },
      update: { enabled },
      create: {
        id,
        kind,
        projectId,
        enabled,
        ...(owner
          ? { permissions: { create: { userId: owner.id, member: true, tool: true } } }
          : {}),
      },
    });
    await register(identifier, `Orchera proof ${kind}`, executionScope);
    if (
      kind === 'projects' &&
      (includeManagement ||
        (await tx.oauthResource.findUnique({ where: { identifier: management } })))
    ) {
      await register(management, 'Orchera draft management', managementScope);
    }
    if (kind === 'projects' && !enabled) {
      const profiles = await tx.resource.findMany({
        where: { projectId, kind: 'profiles', enabled: true },
      });
      await tx.resource.updateMany({
        where: { projectId, kind: 'profiles' },
        data: { enabled: false },
      });
      await tx.oauthResource.updateMany({
        where: {
          identifier: { in: profiles.map(profile => resourceUrl(config, 'profiles', profile.id)) },
        },
        data: { disabled: true },
      });
    }
    return identifier;
  });
}
