import { listen } from '../../config/listen.ts';

await listen('control', 'CONTROL_PORT', 3001);
