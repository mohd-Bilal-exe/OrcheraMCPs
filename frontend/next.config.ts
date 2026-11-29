import type { NextConfig } from 'next';
import { controlOrigin } from './control-origin.ts';

const config: NextConfig = {
  logging: { incomingRequests: { ignore: [/^\/api\/auth(?:[/?]|$)/] } },
  async rewrites() {
    return ['/api/auth/:path*', '/api/projects/:path*'].map(path => ({
      source: path,
      destination: controlOrigin + path,
    }));
  },
};

export default config;
