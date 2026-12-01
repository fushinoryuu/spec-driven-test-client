import { execFile } from 'node:child_process';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { checkPackedFiles, packedFiles, registeredFolders } from '../../../scripts/check-package.ts';
import { ROOT } from './helpers.ts';

// The contents of the package: what `npm pack` puts in the tarball, from the real `dist/` of this repository. The install into an empty
// project is `npm run check:package`, which CI runs as its own step. A build and a pack take a few seconds, so the timeouts are long.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const run = promisify(execFile);
const ORDERS = ['orders-service-v0', 'orders-service-v1'];
const GOOD = ['package.json', 'LICENSE', 'README.md', 'dist/src/index.js', 'dist/src/index.d.ts', 'dist/config/environments.js', ...ORDERS.map((folder) => `dist/src/generated/${folder}/index.js`)];

describe('checkPackedFiles', () => {
    it('accepts built output, declarations, the license and the README', () => {
        expect(checkPackedFiles(GOOD, ORDERS)).toEqual([]);
    });

    it.each([
        ['TODO.md'],
        ['.env'],
        ['.env.example'],
        ['specs/orders-service-v1.yaml'],
        ['tests/unit/client/facade.test.ts'],
        ['scripts/check-package.ts'],
        ['spikes/generator/README.md'],
        ['demo/script.md'],
        ['docs/publishing.md'],
        ['src/index.ts'],
        ['openapi-ts.config.mjs'],
        ['coverage/lcov.info'],
        ['dist/src/index.js.map'],
        ['dist/src/index.ts'],
        ['dist/.env'],
        ['dist/tests/unit/client/facade.test.js'],
        ['dist/scripts/copy-specs.js'],
        ['dist/scripts/copy-specs.d.ts'],
        ['dist/spikes/generator/probe.js'],
        ['dist/mock/server.js'],
        ['dist/vitest.config.js']
    ])('refuses %s', (file) => {
        expect(checkPackedFiles([...GOOD, file], ORDERS)).toEqual([expect.stringContaining(file)]);
    });

    it('refuses the client of a service that the registry does not list', () => {
        const problems = checkPackedFiles([...GOOD, 'dist/src/generated/customers-service-v1/index.js', 'dist/src/generated/shipping-service-v0/sdk.gen.d.ts'], ORDERS);

        expect(problems).toHaveLength(2);
        expect(problems.join('\n')).toContain('customers-service-v1');
        expect(problems.join('\n')).toContain('shipping-service-v0');
    });

    it('names a file or a client that is missing', () => {
        expect(checkPackedFiles(['package.json', 'LICENSE', 'README.md', 'dist/src/index.js', 'dist/src/index.d.ts', 'dist/config/environments.js'], ORDERS).join('\n')).toContain('The client of orders-service-v0 is missing');
        expect(
            checkPackedFiles(
                GOOD.filter((file) => file !== 'dist/config/environments.js'),
                ORDERS
            )
        ).toEqual(['dist/config/environments.js is missing from the package.']);
    });
});

describe('the package of this repository', () => {
    beforeAll(async () => {
        // A file that no source produces must not survive a build.
        await mkdir(path.join(ROOT, 'dist'), { recursive: true });
        await writeFile(path.join(ROOT, 'dist', 'stale.js'), '');
        await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: ROOT, shell: process.platform === 'win32' });
    });

    it('removes what an older build left behind', async () => {
        await expect(stat(path.join(ROOT, 'dist', 'stale.js'))).rejects.toThrow();
    });

    it('lists the Orders clients of the registry and no others', async () => {
        expect(await registeredFolders(ROOT)).toEqual(ORDERS);
    });

    it('holds only the built output, the declarations, the license and the README, and the Orders clients', async () => {
        const files = await packedFiles(ROOT);

        expect(checkPackedFiles(files, await registeredFolders(ROOT))).toEqual([]);
        expect(files).toEqual(expect.arrayContaining(['LICENSE', 'README.md', 'package.json', 'dist/src/index.js', 'dist/src/index.d.ts', 'dist/config/environments.js']));
    });

    it('holds no client of the customers or shipping service', async () => {
        const files = await packedFiles(ROOT);

        expect(files.filter((file) => /customers-service|shipping-service/.test(file))).toEqual([]);
    });
});
