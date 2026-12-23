import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { chromium } from 'playwright';

const origin = new URL(process.env.AUTH_PROOF_ORIGIN);
assert.equal(origin.hostname, 'localhost');
assert.equal(origin.protocol, 'https:');
const password = await readFile(join(process.env.RUNNER_TEMP, 'orchera-auth-password'), 'utf8');
const certificateKey = process.env.ORCHERA_BROWSER_CERTIFICATE_KEY;
assert.match(certificateKey ?? '', /^[A-Za-z0-9+/]{43}=$/);
const publishedChatGptMetadata = process.argv.includes('--published-chatgpt-metadata');
const projectName = publishedChatGptMetadata ? 'ChatGPT metadata proof' : 'Browser proof';
const browser = await chromium.launch({
  channel: 'chrome',
  args: [`--ignore-certificate-errors-spki-list=${certificateKey}`],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(new URL('/studio', origin).href);
  await page.getByRole('link', { name: 'Sign in to Studio' }).click();
  await page.getByLabel('Email', { exact: true }).fill('operator@example.test');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor();

  await page.getByLabel('Project name', { exact: true }).fill(projectName);
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('heading', { name: projectName, exact: true }).waitFor();
  const project = new URL(page.url());
  await page.getByLabel('Display name', { exact: true }).fill('Browser addition');
  await page.getByLabel(/^Tool name/).fill('browser_add');
  await page.getByRole('button', { name: 'Create capability' }).click();
  await page.getByRole('link', { name: /Browser addition/ }).click();
  await page.getByRole('button', { name: 'Load addition example' }).click();

  await page.getByRole('button', { name: 'Configure Mathematical Expression' }).click();
  const inspector = page.getByRole('region', { name: /^Configure Mathematical Expression/ });
  await inspector.getByLabel(/^left · number/).selectOption('literal');
  await inspector.getByLabel('left fixed value', { exact: true }).fill('8');
  await inspector.getByRole('button', { name: 'Apply and confirm changes', exact: true }).click();
  await inspector.waitFor({ state: 'hidden' });
  await page.getByText('Tool argument left is unused.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Run saved draft' }).isDisabled(), true);

  await page.getByRole('button', { name: 'Configure Tool Input', exact: true }).click();
  const inputInspector = page.getByRole('region', { name: /^Configure Tool Input/ });
  await inputInspector.getByRole('button', { name: 'Remove field' }).first().click();
  await inputInspector.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await inputInspector.waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: 'Advanced JSON' }).click();
  await page.getByLabel('Test arguments (JSON)').fill('{"right":2}');
  await page.getByRole('button', { name: 'Run saved draft' }).click();
  await page.getByText(/"sum":\s*10/).waitFor();
  await page.getByRole('button', { name: /^Approve revision \d+ for publishing$/ }).click();
  await page.getByRole('button', { name: 'Publish approved revision' }).click();
  await page.getByText(/^Published revision \d+\.$/).waitFor();

  await page.reload();
  const activeVersion = page.getByText('Published version', { exact: true }).locator('..');
  await activeVersion.getByText(/^browser_add · r\d+$/).waitFor();
  await page.getByText(/^Revision \d+ is published\.$/).waitFor();
  await page.getByRole('link', { name: 'Connect an agent or manage permissions' }).click();
  await page.getByRole('button', { name: 'Copy URL to run tools' }).waitFor();
  await page.getByRole('button', { name: 'Copy URL to create drafts' }).waitFor();

  await page.getByRole('button', { name: 'Help: Execution URL', exact: true }).click();
  await page.getByText(/Paste this URL into ChatGPT as an OAuth connection/).waitFor();
  await page.keyboard.press('Escape');
  const executionGrant = page.getByRole('checkbox', { name: 'Run Browser addition' });
  await executionGrant.click();
  await page.getByText('Permissions saved.', { exact: true }).waitFor();
  assert.equal(await executionGrant.isChecked(), true);
  const resource = new URL(project.pathname.replace(/^\/studio/, '/mcp'), origin);
  const callback = publishedChatGptMetadata
    ? new URL('https://chatgpt.com/connector_platform_oauth_redirect')
    : new URL('/fixture-callback', origin);
  const issuer = new URL('/api/auth', origin).href;
  const clientId = publishedChatGptMetadata
    ? 'https://chatgpt.com/oauth/client.json'
    : 'orchera-browser-ci';
  const verifier = randomBytes(32).toString('base64url');
  const state = randomUUID();
  const authorize = new URL(`${issuer}/oauth2/authorize`);
  authorize.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callback.href,
    resource: resource.href,
    response_type: 'code',
    scope: 'mcp:tools offline_access',
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  let result;
  if (publishedChatGptMetadata) {
    const request = page.context().request;
    const begin = await request.get(authorize.href, { maxRedirects: 0 });
    const consent = new URL(begin.headers().location ?? '/missing', origin);
    assert.equal(consent.origin, origin.origin);
    assert.equal(
      consent.pathname,
      '/consent',
      `CIMD authorization did not reach consent (HTTP ${begin.status()})`
    );
    const approved = await request.post(`${issuer}/oauth2/consent`, {
      data: { accept: true, oauth_query: consent.searchParams.toString() },
      headers: { origin: origin.origin },
      maxRedirects: 0,
    });
    assert.equal(approved.status(), 200);
    result = new URL((await approved.json()).url);
  } else {
    await page.route(`${callback.href}**`, route =>
      route.fulfill({ body: 'Authorization received' })
    );
    await page.goto(authorize.href);
    await page.getByRole('button', { name: 'Allow', exact: true }).click();
    await page.waitForURL(url => url.origin + url.pathname === callback.href);
    result = new URL(page.url());
  }
  assert.equal(result.origin + result.pathname, callback.href);
  assert.equal(result.searchParams.get('state'), state);
  assert.equal(result.searchParams.get('iss'), issuer);
  const code = result.searchParams.get('code');
  assert.ok(code, 'Consent did not issue an authorization code');
  const oauth = (operation, fields) =>
    fetch(`${issuer}/oauth2/${operation}`, {
      method: 'POST',
      body: new URLSearchParams({ client_id: clientId, resource: resource.href, ...fields }),
      signal: AbortSignal.timeout(10_000),
    });
  const exchange = await oauth('token', {
    grant_type: 'authorization_code',
    code,
    redirect_uri: callback.href,
    code_verifier: verifier,
  });
  assert.equal(exchange.status, 200);
  const tokens = await exchange.json();
  async function invoke(token) {
    const client = new Client(
      { name: 'orchera-browser-ci', version: '1.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } }
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(resource, {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        })
      );
      assert.ok((await client.listTools()).tools.some(tool => tool.name === 'browser_add'));
      assert.deepEqual(
        (await client.callTool({ name: 'browser_add', arguments: { right: 2 } })).structuredContent,
        { sum: 10 }
      );
    } finally {
      await client.close();
    }
  }
  await invoke(tokens.access_token);
  const refresh = await oauth('token', {
    grant_type: 'refresh_token',
    refresh_token: tokens.refresh_token,
  });
  assert.equal(refresh.status, 200);
  const refreshed = await refresh.json();
  await invoke(refreshed.access_token);
  assert.equal(
    (await oauth('revoke', { token: refreshed.access_token, token_type_hint: 'access_token' }))
      .status,
    200
  );
  const revoked = await fetch(resource, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${refreshed.access_token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(revoked.status, 401);

  await page.goto(project.href);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('link', { name: 'Sign in to Studio' }).waitFor();
  console.log(
    `Studio browser passed: node editing, activation, OAuth consent, MCP invocation, refresh, revocation, sign-out${publishedChatGptMetadata ? ' using the published ChatGPT CIMD document' : ''}`
  );
} catch (error) {
  console.error(
    String(error)
      .replaceAll(password, '[password]')
      .replace(/\bcode=[^&\s'"]+/g, 'code=[redacted]')
      .replace(/\borchera_(?:at|rt)_\S+/g, '[token]')
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
