import type { Plane } from '@orchera/contracts';
import { z } from 'zod';
import { buildHealthApp } from '../shared/health-app.ts';

const portSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(65535));

export async function listen(
  plane: Plane,
  portVariable: string,
  defaultPort: number,
  app = buildHealthApp(plane, true)
) {
  try {
    const port = portSchema.parse(process.env[portVariable] ?? String(defaultPort));
    await app.listen({ host: '127.0.0.1', port });
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        void app.close().catch((error: unknown) => {
          app.log.error(error);
          process.exitCode = 1;
        });
      });
    }
  } catch (error) {
    app.log.error(error);
    await app.close();
    process.exitCode = 1;
  }
}
