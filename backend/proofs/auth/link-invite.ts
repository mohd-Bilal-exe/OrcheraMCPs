import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ProofAuth, ProofConfig, ProofDatabase } from './config.ts';
import { sharedAuthSchema } from './database.ts';
import { Prisma } from './generated/client.ts';

const linkData = z.strictObject({
  userId: z.uuid(),
  email: z.email(),
  studioProjectId: z.uuid().optional(),
});
const memberData = z.strictObject({
  invitedBy: z.uuid(),
  studioProjectId: z.uuid(),
  email: z.email(),
});
const inviteData = z.union([linkData, memberData]);
export const linkInput = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: z.string().min(12).max(128),
});

const identifier = (token: string) =>
  `orchera-link:${createHash('sha256').update(token).digest('hex')}`;

async function storeInvite(tx: Prisma.TransactionClient, invite: z.infer<typeof inviteData>) {
  const token = randomBytes(32).toString('base64url');
  await tx.verification.create({
    data: {
      id: randomUUID(),
      identifier: identifier(token),
      value: JSON.stringify(invite),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  return token;
}

async function ownsProject(tx: Prisma.TransactionClient, studioProjectId: string, userId: string) {
  const owners = await tx.$queryRaw<{ allowed: number }[]>`
    SELECT 1 AS allowed FROM public."ProjectMembership"
    WHERE "projectId" = ${studioProjectId}::uuid AND "userId" = ${userId}::uuid
      AND role = 'owner' FOR SHARE
  `;
  return owners.length === 1;
}

export async function issueMemberInvite(
  db: ProofDatabase,
  config: ProofConfig,
  invitedBy: string,
  studioProjectId: string,
  email: string
) {
  const invite = memberData.parse({
    invitedBy,
    studioProjectId,
    email: email.trim().toLowerCase(),
  });
  const token = await db.$transaction(async tx => {
    if (!(await ownsProject(tx, studioProjectId, invitedBy))) return undefined;
    return storeInvite(tx, invite);
  });
  if (!token) return token;
  const url = new URL('/rehearsal/link', config.origin);
  url.hash = token;
  return url.href;
}

export async function issueLinkInvite(
  db: ProofDatabase,
  userId: string,
  email: string,
  studioProjectId?: string
) {
  const invite = linkData.parse({ userId, email: email.trim().toLowerCase(), studioProjectId });
  return db.$transaction(async tx => {
    await tx.domainUser.findUniqueOrThrow({ where: { id: userId, admin: false } });
    return storeInvite(tx, invite);
  });
}

export async function redeemLinkInvite(
  db: ProofDatabase,
  auth: ProofAuth,
  config: ProofConfig,
  input: z.infer<typeof linkInput>,
  studio = false
) {
  const pending = await db.verification.findFirst({
    where: {
      identifier: identifier(input.token),
      expiresAt: { gt: new Date() },
    },
  });
  if (!pending) return false;
  const invite = inviteData.parse(JSON.parse(pending.value));
  if (
    studio !== Boolean(invite.studioProjectId) ||
    (studio && config.databaseSchema !== sharedAuthSchema)
  )
    return false;
  const password = await (await auth.$context).password.hash(input.password);
  return db.$transaction(async tx => {
    const claimed = await tx.verification.deleteMany({
      where: { id: pending.id, expiresAt: { gt: new Date() } },
    });
    if (!claimed.count) return false;
    const newMember = 'invitedBy' in invite;
    const userId = newMember ? randomUUID() : invite.userId;
    if (
      invite.studioProjectId &&
      !(await ownsProject(tx, invite.studioProjectId, newMember ? invite.invitedBy : userId))
    )
      return false;
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${invite.email}, 0))`;
    if (await tx.user.findUnique({ where: { email: invite.email }, select: { id: true } }))
      return false;
    if (!newMember) {
      const domainUsers =
        config.databaseSchema === sharedAuthSchema
          ? Prisma.sql`"orchera_auth"."DomainUser"`
          : Prisma.sql`"public"."DomainUser"`;
      const users = await tx.$queryRaw<
        { id: string }[]
      >`SELECT "id" FROM ${domainUsers} WHERE "id" = ${userId}::uuid FOR UPDATE`;
      if (
        !users.length ||
        (await tx.identity.findFirst({ where: { issuer: config.issuer, userId } }))
      )
        return false;
    }
    const id = randomUUID();
    await tx.user.create({ data: { id, email: invite.email, name: 'Orchera user' } });
    await tx.account.create({
      data: { id: randomUUID(), accountId: id, userId: id, providerId: 'credential', password },
    });
    if (newMember) {
      await tx.domainUser.create({ data: { id: userId } });
      // The compatibility trigger records the same issuer/subject in public.UserIdentity.
      await tx.$executeRaw`
        INSERT INTO public."User" (id, issuer, subject) VALUES (${userId}::uuid, ${config.issuer}, ${id})
      `;
      await tx.$executeRaw`
        INSERT INTO public."ProjectMembership" ("projectId", "userId", role)
        VALUES (${invite.studioProjectId}::uuid, ${userId}::uuid, 'editor')
      `;
    } else if (invite.studioProjectId) {
      await tx.$executeRaw`
        INSERT INTO public."UserIdentity" (issuer, subject, "userId")
        VALUES (${config.issuer}, ${id}, ${userId}::uuid)
      `;
    }
    await tx.identity.create({ data: { issuer: config.issuer, subject: id, userId } });
    return true;
  });
}
