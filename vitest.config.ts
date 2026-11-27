import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: [
      'services/fleet-dispatch/__tests__/**/*.test.ts',
      'services/zatca-tax/__tests__/**/*.test.ts',
      'services/wallet-ledger/__tests__/**/*.test.ts',
      'services/city-sim-core/__tests__/**/*.test.ts',
      'apps/**/__tests__/**/*.test.ts',
    ],
    setupFiles: [],
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
});
