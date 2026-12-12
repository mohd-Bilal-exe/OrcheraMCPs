import { createProvider } from './provider.ts';

export const auth = createProvider({
  baseURL: 'https://schema.invalid',
  secret: 'schema-generation-only-never-used-at-runtime',
});
