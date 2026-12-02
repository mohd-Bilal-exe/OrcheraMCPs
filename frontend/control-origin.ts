const port = process.env.CONTROL_PORT ?? '3001';
const host = process.env.CONTROL_HOST ?? '127.0.0.1';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error('CONTROL_PORT must be a valid TCP port');
}
if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host)) {
  throw new Error('CONTROL_HOST must be a hostname or IPv4 address');
}

export const controlOrigin = `http://${host}:${Number(port)}`;
