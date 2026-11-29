import { appendFile, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkGenerated, compareTrees, formatDrift, hasDrift, runCli } from '../../../scripts/check-generated.ts';
import { generate } from '../../../scripts/generate.ts';
import { addFixture, generateCommitted, leftoverWorkFolders, readTree, ROOT, skipTypecheck, useWorkspace, WIDGET_FIXTURES } from './helpers.ts';

const workspace = useWorkspace();

/** A workspace with the widgets fixture specs in `specs/` and their generated clients committed in `src/generated/`. */
async function cleanTree(...fixtures: string[]): Promise<void> {
    for (const fixture of fixtures.length > 0 ? fixtures : WIDGET_FIXTURES) {
        await addFixture(workspace, fixture);
    }
    await generateCommitted(workspace);
}

function check() {
    return checkGenerated({ root: workspace.root, specsDir: workspace.specsDir, outDir: workspace.outDir });
}

describe('compareTrees', () => {
    it('is empty for equal trees, whatever the order', () => {
        const a = new Map([
            ['x/one.ts', '1'],
            ['x/two.ts', '2']
        ]);
        const b = new Map([
            ['x/two.ts', '2'],
            ['x/one.ts', '1']
        ]);
        const drift = compareTrees(a, b);
        expect(drift).toEqual({ differ: [], missing: [], extra: [] });
        expect(hasDrift(drift)).toBe(false);
    });

    it('lists what differs (with the first line), what is missing and what is extra, each sorted', () => {
        const fresh = new Map([
            ['b/same.ts', 'same'],
            ['b/changed.ts', 'one\ntwo\nthree'],
            ['a/changed.ts', 'x'],
            ['b/new.ts', 'n'],
            ['a/new.ts', 'n']
        ]);
        const committed = new Map([
            ['b/same.ts', 'same'],
            ['b/changed.ts', 'one\ntwo\nTHREE'],
            ['a/changed.ts', 'y'],
            ['z/old.ts', 'o'],
            ['c/old.ts', 'o']
        ]);
        const drift = compareTrees(fresh, committed);
        expect(drift).toEqual({
            differ: [
                { file: 'a/changed.ts', line: 1 },
                { file: 'b/changed.ts', line: 3 }
            ],
            missing: ['a/new.ts', 'b/new.ts'],
            extra: ['c/old.ts', 'z/old.ts']
        });
        expect(hasDrift(drift)).toBe(true);
    });

    it('points at the line where a shorter or longer file starts to differ', () => {
        expect(compareTrees(new Map([['a.ts', 'one\ntwo']]), new Map([['a.ts', 'one']])).differ).toEqual([{ file: 'a.ts', line: 2 }]);
        expect(compareTrees(new Map([['a.ts', 'one']]), new Map([['a.ts', 'one\ntwo']])).differ).toEqual([{ file: 'a.ts', line: 2 }]);
    });
});

describe('checkGenerated', () => {
    it('passes on a clean tree, and counts the specs it regenerated', async () => {
        await cleanTree();
        const result = await check();
        expect(result.specs).toBe(3);
        expect(result.generatorVersion).toMatch(/^\d+\.\d+\.\d+$/);
        expect(result.drift).toEqual({ differ: [], missing: [], extra: [] });
    });

    it('fails when a generated file was edited by hand, and names the file and the line', async () => {
        await cleanTree();
        const file = path.join(workspace.outDir, 'widgets-service-v1', 'types.gen.ts');
        const lines = (await readFile(file, 'utf8')).split('\n');
        lines[4] += ' // edited by hand';
        await writeFile(file, lines.join('\n'));

        const { drift } = await check();
        expect(drift).toEqual({ differ: [{ file: 'widgets-service-v1/types.gen.ts', line: 5 }], missing: [], extra: [] });
        expect(formatDrift(drift)).toContain('widgets-service-v1/types.gen.ts (first difference at line 5)');
    });

    it('fails when a generated file was deleted, and names it', async () => {
        await cleanTree();
        await rm(path.join(workspace.outDir, 'widgets-service-v2', 'sdk.gen.ts'));

        const { drift } = await check();
        expect(drift).toEqual({ differ: [], missing: ['widgets-service-v2/sdk.gen.ts'], extra: [] });
        expect(formatDrift(drift)).toContain('widgets-service-v2/sdk.gen.ts');
    });

    it('fails when a file was added to a generated folder, and when a whole folder has no spec', async () => {
        await cleanTree();
        await writeFile(path.join(workspace.outDir, 'widgets-service-v0', 'notes.ts'), '// mine\n');
        await mkdir(path.join(workspace.outDir, 'gone-service-v1'));
        await writeFile(path.join(workspace.outDir, 'gone-service-v1', 'index.ts'), 'export {};\n');

        const { drift } = await check();
        expect(drift.extra).toEqual(['gone-service-v1/index.ts', 'widgets-service-v0/notes.ts']);
        expect(drift.differ).toEqual([]);
        expect(drift.missing).toEqual([]);
    });

    it('fails when a spec changed and nobody regenerated, and says which files change', async () => {
        await cleanTree();
        const spec = path.join(workspace.specsDir, 'widgets-service-v1.yaml');
        await writeFile(spec, (await readFile(spec, 'utf8')).replace('operationId: getWidget', 'operationId: fetchWidget'));

        const { drift } = await check();
        expect(drift.differ.map(({ file }) => file)).toEqual(expect.arrayContaining(['widgets-service-v1/sdk.gen.ts', 'widgets-service-v1/types.gen.ts']));
        expect(drift.differ.every(({ file }) => file.startsWith('widgets-service-v1/'))).toBe(true);
    });

    it('fails when a spec was added and not generated, and when a spec was removed and its folder kept', async () => {
        await cleanTree('widgets-service-v0.yaml', 'widgets-service-v1.yaml');
        await addFixture(workspace, 'widgets-service-v2.yaml');
        await rm(path.join(workspace.specsDir, 'widgets-service-v0.yaml'));

        const { drift } = await check();
        expect(drift.missing.length).toBeGreaterThan(5);
        expect(drift.missing.every((file) => file.startsWith('widgets-service-v2/'))).toBe(true);
        expect(drift.extra.length).toBeGreaterThan(5);
        expect(drift.extra.every((file) => file.startsWith('widgets-service-v0/'))).toBe(true);
        expect(drift.differ).toEqual([]);
    });

    it('fails when the committed folder is missing altogether', async () => {
        await addFixture(workspace, 'widgets-service-v1.yaml');
        const { drift } = await check();
        expect(drift.missing.length).toBeGreaterThan(5);
        expect(drift.differ).toEqual([]);
        expect(drift.extra).toEqual([]);
    });

    it('fails when a generator option changed, because it uses the same options as generate', async () => {
        await addFixture(workspace, 'widgets-service-v1.yaml');
        // The committed code is generated with grouped parameters, and the options of the library (flat parameters) are what the check uses.
        // A second root is needed because hey-api keeps a configuration file it has loaded for the rest of the process.
        const other = path.join(workspace.work, 'grouped-root');
        await mkdir(other);
        await writeFile(path.join(other, 'tsconfig.json'), JSON.stringify({ extends: path.join(ROOT, 'tsconfig.json') }));
        await symlink(path.join(ROOT, 'node_modules'), path.join(other, 'node_modules'), 'junction');
        await writeFile(path.join(other, 'openapi-ts.config.mjs'), (await readFile(path.join(ROOT, 'openapi-ts.config.mjs'), 'utf8')).replace("paramsStructure: 'flat'", "paramsStructure: 'grouped'"));
        await generate({ root: other, specsDir: workspace.specsDir, outDir: workspace.outDir, typecheck: skipTypecheck });

        const { drift } = await check();
        expect(drift.differ.map(({ file }) => file)).toEqual(['widgets-service-v1/sdk.gen.ts']);
        expect(drift.missing).toEqual([]);
        expect(drift.extra).toEqual([]);
    });

    it('does not fail when a file differs only in line endings', async () => {
        await cleanTree();
        for (const file of ['widgets-service-v1/types.gen.ts', 'widgets-service-v2/sdk.gen.ts', 'widgets-service-v0/client/client.gen.ts']) {
            const full = path.join(workspace.outDir, file);
            const text = await readFile(full, 'utf8');
            expect(text).toContain('\n');
            await writeFile(full, text.replaceAll('\n', '\r\n'));
        }

        expect((await check()).drift).toEqual({ differ: [], missing: [], extra: [] });
    });

    it('still fails for a real change in a file that also has CRLF line endings', async () => {
        await cleanTree('widgets-service-v1.yaml');
        const full = path.join(workspace.outDir, 'widgets-service-v1', 'types.gen.ts');
        await writeFile(full, (await readFile(full, 'utf8')).replaceAll('\n', '\r\n') + '// edited\r\n');

        expect((await check()).drift.differ).toHaveLength(1);
    });

    it('ignores a file that sits beside the folders, which generate never writes or removes', async () => {
        await cleanTree('widgets-service-v1.yaml');
        await writeFile(path.join(workspace.outDir, 'README.md'), 'about this folder\n');

        expect((await check()).drift).toEqual({ differ: [], missing: [], extra: [] });
    });

    it('never writes to the committed folder, even when it fails', async () => {
        await cleanTree();
        await appendFile(path.join(workspace.outDir, 'widgets-service-v1', 'types.gen.ts'), '// edited\n');
        await rm(path.join(workspace.outDir, 'widgets-service-v2', 'index.ts'));
        const before = await readTree(workspace.outDir);

        expect(hasDrift((await check()).drift)).toBe(true);
        expect(await readTree(workspace.outDir)).toEqual(before);
    });

    it('leaves no work folder behind, after a pass, a drift or a spec that cannot be generated', async () => {
        await cleanTree();
        await check();
        await rm(path.join(workspace.outDir, 'widgets-service-v1', 'index.ts'));
        await check();
        await writeFile(path.join(workspace.specsDir, 'broken-service-v1.yaml'), 'paths: [\n');
        await expect(check()).rejects.toThrow('not valid YAML');
        expect(await leftoverWorkFolders(workspace)).toEqual([]);
    });
});

describe('the committed clients', () => {
    it('match the specs in specs/, so a stale or hand-edited src/generated/ fails the tests', async () => {
        // The real specs and the real committed output. The work folders go in the workspace, not in the repository root.
        const result = await checkGenerated({ root: workspace.root, specsDir: path.join(ROOT, 'specs'), outDir: path.join(ROOT, 'src', 'generated') });
        const specs = (await readdir(path.join(ROOT, 'specs'))).filter((file) => file.endsWith('.yaml'));
        expect(result.specs).toBe(specs.length);
        expect(result.drift, 'Run `npm run generate` and commit the result.').toEqual({ differ: [], missing: [], extra: [] });
    }, 60_000);
});

describe('formatDrift', () => {
    it('names every kind of difference, and says what to do', () => {
        const text = formatDrift({ differ: [{ file: 'a-service-v1/types.gen.ts', line: 12 }], missing: ['b-service-v1/index.ts'], extra: ['c-service-v1/index.ts'] });
        expect(text).toContain('src/generated/ does not match what the specs generate.');
        expect(text).toContain('a-service-v1/types.gen.ts (first difference at line 12)');
        expect(text).toContain('Missing: generated, but not committed (1):\n    b-service-v1/index.ts');
        expect(text).toContain('Extra: committed, but no spec generates it (1):\n    c-service-v1/index.ts');
        expect(text).toContain('Run `npm run generate` and commit the result.');
    });

    it('leaves out a kind that has no files, and cuts a long list', () => {
        const text = formatDrift({ differ: [], missing: Array.from({ length: 40 }, (_, index) => `a-service-v1/file-${String(index).padStart(2, '0')}.ts`), extra: [] });
        expect(text).not.toContain('Changed');
        expect(text).not.toContain('Extra');
        expect(text).toContain('Missing: generated, but not committed (40):');
        expect(text).toContain('file-24.ts');
        expect(text).not.toContain('file-25.ts');
        expect(text).toContain('... and 15 more');
    });
});

describe('runCli', () => {
    let log: ReturnType<typeof vi.spyOn>;
    let error: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        log = vi.spyOn(console, 'log').mockImplementation(() => {});
        error = vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 0 and prints one line on a clean tree', async () => {
        await cleanTree();
        expect(await runCli({ root: workspace.root, argv: [] })).toBe(0);
        expect(error).not.toHaveBeenCalled();
        expect(String(log.mock.calls[0][0])).toMatch(/^src\/generated\/ matches the 3 specs \(@hey-api\/openapi-ts \d+\.\d+\.\d+\)\.$/);
    });

    it('returns 1 and names the edited file when committed code was changed by hand', async () => {
        await cleanTree();
        await appendFile(path.join(workspace.outDir, 'widgets-service-v2', 'types.gen.ts'), '// edited\n');

        expect(await runCli({ root: workspace.root, argv: [] })).toBe(1);
        expect(log).not.toHaveBeenCalled();
        const text = String(error.mock.calls[0][0]);
        expect(text).toContain('generate:check failed.');
        expect(text).toContain('widgets-service-v2/types.gen.ts');
    });

    it('returns 1 and says there is nothing to compare when a spec cannot be generated', async () => {
        await cleanTree();
        await writeFile(path.join(workspace.specsDir, 'broken-service-v1.yaml'), 'paths: [\n');

        expect(await runCli({ root: workspace.root, argv: [] })).toBe(1);
        const text = String(error.mock.calls[0][0]);
        expect(text).toContain('The specs cannot be generated, so there is nothing to compare.');
        expect(text).toContain('broken-service-v1.yaml is not valid YAML');
    });

    it('returns 2 for an option it does not know', async () => {
        expect(await runCli({ root: workspace.root, argv: ['--service', 'x'] })).toBe(2);
        expect(String(error.mock.calls[0][0])).toContain('Usage: npm run generate:check');
    });
});
