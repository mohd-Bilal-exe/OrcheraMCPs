import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import { AuthoringRepository } from '../../src/modules/authoring/index.ts';
import { DirectToolDeployments } from '../../src/modules/deployments/index.ts';
import { McpGrants } from '../../src/modules/mcp-grants/index.ts';
import { stagingAddGraph, stagingAddName, stagingAddTitle } from './staging-add.ts';

export async function publishStagingAdd(
  pool: Pool,
  operatorId: string,
  projectId: string,
  ownerId: string
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const project = await client.query(
      'SELECT id FROM "Project" WHERE id = $1 AND "mcpEnabled" FOR UPDATE',
      [projectId]
    );
    const owners = await client.query<{ userId: string }>(
      `SELECT "userId" FROM "ProjectMembership"
       WHERE "projectId" = $1 AND role = 'owner' FOR SHARE`,
      [projectId]
    );
    if (project.rowCount !== 1 || owners.rows.length !== 1 || owners.rows[0]?.userId !== ownerId)
      throw new Error('The rehearsal project is paused or has different ownership');

    const repository = new AuthoringRepository(client);
    const deployments = new DirectToolDeployments(pool);
    const grants = new McpGrants(client);
    const existing = (await repository.listCapabilities(ownerId, projectId)).find(
      capability => capability.name === stagingAddName
    );
    if (existing) {
      const revision = await repository.getRevision(ownerId, projectId, existing.id, 1);
      const active = await client.query(
        `SELECT 1 FROM "ActiveDeployment" h JOIN "DeploymentApproval" a
           ON a."projectId" = h."projectId" AND a."capabilityId" = h."capabilityId"
           AND a.id = h."deploymentId"
         WHERE h."projectId" = $1 AND h."capabilityId" = $2 AND h.name = $3
           AND a.revision = 1 AND a."approvedBy" = $4`,
        [projectId, existing.id, stagingAddName, operatorId]
      );
      const permitted = await grants.listExecution(projectId, ownerId);
      if (
        existing.headRevision !== 1 ||
        revision?.createdBy !== operatorId ||
        !isDeepStrictEqual(revision.graph, stagingAddGraph(existing.id)) ||
        active.rowCount !== 1 ||
        !permitted.includes(existing.id)
      )
        throw new Error('Existing staging_add or its grant differs from the prepared fixture');
      await client.query('COMMIT');
      return;
    }

    await client.query(
      'INSERT INTO "ProjectMembership" ("projectId", "userId", role) VALUES ($1, $2, \'owner\')',
      [projectId, operatorId]
    );
    const capability = await repository.createCapability(
      operatorId,
      projectId,
      stagingAddName,
      stagingAddTitle
    );
    if (!capability) throw new Error('Failed to create the arithmetic fixture');
    const saved = await repository.saveRevision(
      operatorId,
      projectId,
      capability.id,
      0,
      stagingAddGraph(capability.id)
    );
    if (saved.status !== 'saved') throw new Error('Failed to save the arithmetic fixture');
    const approval = await deployments.approve(
      operatorId,
      projectId,
      capability.id,
      1,
      stagingAddName,
      undefined,
      client
    );
    if (!approval) throw new Error('Failed to approve the arithmetic fixture');
    const result = await deployments.publish(
      operatorId,
      projectId,
      capability.id,
      approval.id,
      null,
      client
    );
    if (result.status !== 'activated') throw new Error('Failed to activate the arithmetic fixture');
    if (!(await grants.setGrant(projectId, operatorId, ownerId, true, capability.id)))
      throw new Error('Failed to grant the arithmetic fixture to the staged owner');
    await client.query('DELETE FROM "ProjectMembership" WHERE "projectId" = $1 AND "userId" = $2', [
      projectId,
      operatorId,
    ]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
