const port = process.env.CONTROL_PORT ?? '3001';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error('CONTROL_PORT must be a valid TCP port');
}

export const controlOrigin = `http://127.0.0.1:${Number(port)}`;
