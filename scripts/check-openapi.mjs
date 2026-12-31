import { execSync } from 'node:child_process';

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });

run('pnpm --filter @gestion-comercial/api openapi:export');
run('pnpm --filter @gestion-comercial/api-client generate');
run('git diff --exit-code apps/api/spec.json packages/api-client/src/generated');
