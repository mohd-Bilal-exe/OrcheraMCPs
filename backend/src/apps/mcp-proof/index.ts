import { createProofServer } from './server.ts';

const server = createProofServer();
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(3003, '127.0.0.1', () => {
  console.log('Orchera MCP proof listening on http://127.0.0.1:3003/mcp');
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close());
}
