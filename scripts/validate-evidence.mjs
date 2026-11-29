import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../CODEX_EVIDENCE.md', import.meta.url), 'utf8').replaceAll(
  '\r\n',
  '\n'
);
const section = source.split(/^## SECTION B[^\n]*$/m)[1] ?? '';
const entries = [
  ...section.matchAll(/^## CODEX-(\d{4}) — (\S[^\n]*)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm),
];
const expectedHeadings = [
  'User prompt',
  'User intent',
  'Initial repository state',
  'Context consulted',
  'Implementation approach',
  'Decisions',
  'Changes made',
  'Verification',
  'Issues encountered',
  'Corrections and iterations',
  'Outcome',
  'Next steps',
  'Evidence references',
];
const failures = [];
if (!entries.length || entries.length !== (section.match(/^## CODEX-/gm) ?? []).length) {
  failures.push('Expected sequential entries with valid CODEX headings.');
}
for (const [index, [, id, , body]] of entries.entries()) {
  const label = `CODEX-${id}`;
  if (Number(id) !== index + 1) failures.push(`${label} must be entry ${index + 1}.`);
  for (const field of ['Date', 'Agent/tool', 'Git branch', 'Starting commit', 'Resulting commit']) {
    if (
      !body
        .split('\n')
        .some(line => line.startsWith(`${field}: `) && line.slice(field.length + 2).trim())
    ) {
      failures.push(`${label} is missing ${field}.`);
    }
  }
  if (!/^Status: (In progress|Complete|Partial|Blocked|Failed|Reverted)$/m.test(body)) {
    failures.push(`${label} has an invalid status.`);
  }
  if (!/^Prompt fidelity: (Exact|Redacted|Summarized)$/m.test(body)) {
    failures.push(`${label} is missing valid prompt fidelity.`);
  }
  const sections = new Map(
    [...body.matchAll(/^### ([^\n]+)\n([\s\S]*?)(?=^### |(?![\s\S]))/gm)].map(
      ([, heading, content]) => [heading, content.trim()]
    )
  );
  for (const heading of expectedHeadings) {
    if (!sections.get(heading)) failures.push(`${label} is missing content for ${heading}.`);
  }
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Validated structure for ${entries.length} evidence entries.`);
}
