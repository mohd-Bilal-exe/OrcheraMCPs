import { listen } from '../../config/listen.ts';
import { buildDashboardApp, discoverDashboardProvider, readDashboardConfig } from './dashboard.ts';

try {
  const settings = readDashboardConfig(process.env);
  const app = settings && buildDashboardApp(settings, await discoverDashboardProvider(settings));
  await listen('control', 'CONTROL_PORT', 3001, app);
} catch {
  console.error('Control plane startup failed. Check dashboard configuration and OIDC discovery.');
  process.exitCode = 1;
}
