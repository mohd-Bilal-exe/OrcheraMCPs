import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { openProof, readConfig } from './config.ts';
import { resourceUrl, setResource } from './domain.ts';
import { issueLinkInvite } from './link-invite.ts';
import { publishStagingAdd } from './publish-staging-add.ts';
import { prepareStudioOwner } from './studio-projection.ts';
import { initializeStudioAdmin, openStudioRehearsal } from './studio-rehearsal.ts';

const [projectionPath, invitationPath, email, ...options] = process.argv.slice(2);
const publishFixture = options.length === 1 && options[0] === '--publish-fixture';
if (
  !['oauth', 'test'].includes(process.env.AUTH_PROOF_MODE ?? '') ||
  !projectionPath ||
  !invitationPath ||
  !email ||
  (options.length > 0 && !publishFixture)
) {
  throw new Error(
    'Use OAuth or test proof mode and supply a staging projection, invitation file and rehearsal email'
  );
}
const projection = z
  .strictObject({
    userId: z.uuid(),
    projectId: z.uuid(),
    name: z.string().min(1).max(256),
    role: z.literal('owner'),
  })
  .parse(JSON.parse((await readFile(projectionPath, 'utf8')).replace(/^\uFEFF/, '')));
const config = readConfig(process.env);
const { db } = openProof(config);

async function prepareStandalone() {
  const user = await db.domainUser.upsert({
    where: { id: projection.userId },
    update: {},
    create: { id: projection.userId },
  });
  if (user.admin) throw new Error('The staging identity collides with the proof administrator');
  if (await db.resource.findUnique({ where: { id: projection.projectId } })) {
    await db.permission.findUniqueOrThrow({
      where: {
        resourceId_userId: { resourceId: projection.projectId, userId: user.id },
        member: true,
      },
    });
  }
  const endpoint = await setResource(
    db,
    config,
    'projects',
    projection.projectId,
    projection.projectId,
    true,
    { ownerId: user.id }
  );
  await db.oauthResource.update({
    where: { identifier: endpoint },
    data: {
      name: projection.name,
      metadata: { rehearsalRole: projection.role },
    },
  });
  return endpoint;
}

try {
  const studio = config.includeManagement;
  if (publishFixture && !studio)
    throw new Error('Fixture publishing requires the combined Studio rehearsal');
  let endpoint: string;
  if (studio) {
    await prepareStudioOwner(db, config, projection);
    if (publishFixture) {
      const pool = openStudioRehearsal(process.env);
      try {
        const operatorId = await initializeStudioAdmin(pool, db, config);
        await publishStagingAdd(pool, operatorId, projection.projectId, projection.userId);
      } finally {
        await pool.end();
      }
    }
    endpoint = resourceUrl(config, 'projects', projection.projectId);
  } else {
    endpoint = await prepareStandalone();
  }
  const token = await issueLinkInvite(
    db,
    projection.userId,
    email,
    studio ? projection.projectId : undefined
  );
  const invite = new URL('/rehearsal/link', config.origin);
  invite.hash = token;
  await writeFile(
    invitationPath,
    `One-time Orchera staging rehearsal link (expires in 60 minutes):\n${invite.href}\n\nRehearsal email: ${email}\n\nMCP endpoint: ${endpoint}\n`,
    { flag: 'wx', mode: 0o600 }
  );
  console.log(`Staging rehearsal MCP endpoint ${endpoint}`);
} finally {
  await db.$disconnect();
}
