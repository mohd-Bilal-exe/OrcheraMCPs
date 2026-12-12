import type { ProofConfig, ProofDatabase } from './config.ts';
import { sharedAuthSchema } from './database.ts';

const projectionIssuer = 'https://staging-projection.orchera.invalid/';

export async function prepareStudioOwner(
  db: ProofDatabase,
  config: ProofConfig,
  projection: { userId: string; projectId: string; name: string }
) {
  if (!config.includeManagement || config.databaseSchema !== sharedAuthSchema)
    throw new Error('Studio account linking requires the combined rehearsal database');

  const { userId, projectId, name } = projection;
  await db.$transaction(async tx => {
    const user = await tx.domainUser.upsert({
      where: { id: userId },
      create: { id: userId },
      update: {},
    });
    if (user.admin) throw new Error('The staged owner collides with the rehearsal administrator');
    await tx.$executeRaw`
      INSERT INTO public."User" (id, issuer, subject)
      VALUES (${userId}::uuid, ${projectionIssuer}, ${userId})
      ON CONFLICT (id) DO NOTHING
    `;
    const [origin] = await tx.$queryRaw<{ issuer: string; subject: string }[]>`
      SELECT issuer, subject FROM public."User" WHERE id = ${userId}::uuid FOR SHARE
    `;
    const created = await tx.$executeRaw`
      INSERT INTO public."Project" (id, name) VALUES (${projectId}::uuid, ${name})
      ON CONFLICT (id) DO NOTHING
    `;
    if (created) {
      if (origin?.issuer !== projectionIssuer || origin.subject !== userId)
        throw new Error('A new projection cannot assign an existing Studio identity');
      await tx.$executeRaw`
        INSERT INTO public."ProjectMembership" ("projectId", "userId", role)
        VALUES (${projectId}::uuid, ${userId}::uuid, 'owner')
      `;
    } else {
      const owners = await tx.$queryRaw<{ userId: string }[]>`
        SELECT "userId" FROM public."ProjectMembership"
        WHERE "projectId" = ${projectId}::uuid AND role = 'owner' FOR SHARE
      `;
      if (owners.length !== 1 || owners[0]?.userId !== userId)
        throw new Error('The staged project conflicts with existing ownership');
    }
  });
}
