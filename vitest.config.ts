import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['tests/unit/**/*.test.ts'],
        // Every client prints its target once (the protected-environment guard), so the output of passing tests stays hidden.
        silent: 'passed-only',
        coverage: {
            provider: 'v8',
            reporter: ['text-summary', 'html', 'lcov', 'json-summary'],
            reportsDirectory: 'coverage'
        }
    }
});
