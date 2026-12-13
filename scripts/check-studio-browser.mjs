import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const origin = new URL(process.env.AUTH_PROOF_ORIGIN);
assert.equal(origin.hostname, '127.0.0.1');
assert.equal(origin.protocol, 'https:');
const password = await readFile(join(process.env.RUNNER_TEMP, 'orchera-auth-password'), 'utf8');
const certificateKey = process.env.ORCHERA_BROWSER_CERTIFICATE_KEY;
assert.match(certificateKey ?? '', /^[A-Za-z0-9+/]{43}=$/);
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

  await page.getByLabel('Project name', { exact: true }).fill('Browser proof');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('heading', { name: 'Browser proof', exact: true }).waitFor();
  await page.getByLabel('Display name', { exact: true }).fill('Browser addition');
  await page.getByLabel(/^Tool name/).fill('browser_add');
  await page.getByRole('button', { name: 'Create capability' }).click();
  await page.getByRole('link', { name: /Browser addition/ }).click();

  await page.getByRole('button', { name: 'Configure Add numbers' }).click();
  const dialog = page.getByRole('dialog');
  const left = dialog.getByLabel('left constant', { exact: true });
  await left.fill('8');
  await left.press('Enter');
  await dialog.getByRole('button', { name: 'Apply and confirm changes', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });

  await page.getByLabel('Test arguments (JSON)').fill('{"left":4,"right":2}');
  await page.getByRole('button', { name: 'Run saved draft' }).click();
  await page.getByText(/"sum":\s*10/).waitFor();
  await page.getByRole('button', { name: /^Approve revision \d+$/ }).click();
  await page.getByRole('button', { name: 'Activate approved revision' }).click();
  await page.getByText(/^Activated revision \d+\.$/).waitFor();

  await page.reload();
  const activeVersion = page.getByText('Active version', { exact: true }).locator('..');
  await activeVersion.getByText(/^browser_add · r\d+$/).waitFor();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('link', { name: 'Sign in to Studio' }).waitFor();
  console.log('Studio browser passed: sign-in, node editing, run, approval, activation, sign-out');
} catch (error) {
  console.error(String(error).replaceAll(password, '[password]'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
