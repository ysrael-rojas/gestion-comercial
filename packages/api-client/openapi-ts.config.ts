import { defineConfig } from '@hey-api/openapi-ts';

export default defineConfig({
  input: '../../apps/api/spec.json',
  output: {
    path: 'src/generated',
  },
  plugins: [
    {
      name: '@hey-api/client-fetch',
    },
    '@hey-api/typescript',
    '@hey-api/sdk',
  ],
});
