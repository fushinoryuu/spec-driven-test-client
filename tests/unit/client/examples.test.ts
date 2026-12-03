import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';

// The Storefront examples (tests/examples/storefront/) take their stage from TESTCLIENT_EXAMPLES_STAGE and never from TEST_ENV, so `npm test`
// stays offline when a shell exports TEST_ENV for other work. These tests run the examples in a child process, the way a person runs them
// with the variables of the shell, because the claim is about what happens at that start. A run takes a few seconds, so the timeouts are long.
vi.setConfig({ testTimeout: 60_000 });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const run = promisify(execFile);

// The variables of the shell, minus the ones that vitest sets in its own workers, and the ones that change how the child prints, measures or
// reports: CI sets FORCE_COLOR, which puts escape codes inside "Tests  7 passed", `--coverage` sets NODE_V8_COVERAGE, which would make the
// child write into the coverage of this run, and GitHub Actions sets GITHUB_ACTIONS and GITHUB_STEP_SUMMARY, with which the child would write
// annotations and a report into the summary of the job. Some of these runs are meant to fail. A test adds its own variables on top.
const LEFT_OUT = ['TEST_ENV', 'FORCE_COLOR', 'NODE_V8_COVERAGE', 'GITHUB_ACTIONS', 'GITHUB_STEP_SUMMARY'];

function environment(extra: Record<string, string>): Record<string, string> {
    const kept = Object.entries(process.env).filter(([name, value]) => value !== undefined && !name.startsWith('VITEST') && !name.startsWith('TESTCLIENT_') && !LEFT_OUT.includes(name));
    return { ...Object.fromEntries(kept as [string, string][]), NO_COLOR: '1', ...extra };
}

async function runExamples(extra: Record<string, string>): Promise<{ ok: boolean; output: string }> {
    try {
        const { stdout, stderr } = await run(process.execPath, [path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), 'run', 'tests/examples'], { cwd: ROOT, env: environment(extra) });
        return { ok: true, output: `${stdout}${stderr}` };
    } catch (error) {
        const failed = error as { stdout?: string; stderr?: string };
        return { ok: false, output: `${failed.stdout ?? ''}${failed.stderr ?? ''}` };
    }
}

describe('the Storefront examples', () => {
    it('stay on the mocks when the shell exports TEST_ENV=dev, with a base URL and a key that nothing listens on', async () => {
        // Port 9 is the discard port. A request to it fails, so a pass means that no request went there.
        const result = await runExamples({ TEST_ENV: 'dev', TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'http://127.0.0.1:9', TESTCLIENT_DEV_TESTS_API_KEY: 'a-key-that-goes-nowhere' });

        expect(result.output).toMatch(/Tests\s+7 passed \(7\)/);
        expect(result.ok).toBe(true);
    });

    it('stay on the mocks when the shell exports TEST_ENV=prod', async () => {
        const result = await runExamples({ TEST_ENV: 'prod' });

        expect(result.output).toMatch(/Tests\s+7 passed \(7\)/);
        expect(result.ok).toBe(true);
    });

    it('run against a stage only when TESTCLIENT_EXAMPLES_STAGE=dev asks for it, and then use the base URL of the variable', async () => {
        const result = await runExamples({ TESTCLIENT_EXAMPLES_STAGE: 'dev', TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'http://127.0.0.1:9', TESTCLIENT_DEV_TESTS_API_KEY: 'a-key-that-goes-nowhere' });

        // Nothing listens on that port, so the calls fail. This proves that the stage was taken from the variable and that the URL was used.
        expect(result.ok).toBe(false);
        expect(result.output).toMatch(/No response to (GET|POST) \/v[01]\//);
    });

    it('refuse any stage but dev, because the examples write', async () => {
        const result = await runExamples({ TESTCLIENT_EXAMPLES_STAGE: 'prod' });

        expect(result.ok).toBe(false);
        expect(result.output).toContain('TESTCLIENT_EXAMPLES_STAGE must be dev, or unset to use the mocks');
    });
});
