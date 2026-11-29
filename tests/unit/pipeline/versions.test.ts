// Decision record 0013: every API version of a service is generated into its own folder. These tests prove it with the `widgets`
// fixture service (`v0`, `v1` and `v2`), because the Storefront has no `v2` yet.

import { appendFile, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkGenerated } from '../../../scripts/check-generated.ts';
import { generate } from '../../../scripts/generate.ts';
import { addFixture, generateCommitted, readTree, skipTypecheck, useWorkspace, WIDGET_FIXTURES } from './helpers.ts';

const workspace = useWorkspace();

const FOLDERS = ['widgets-service-v0', 'widgets-service-v1', 'widgets-service-v2'];

async function widgetsTrees(typecheck = false): Promise<Map<string, Map<string, string>>> {
    for (const fixture of WIDGET_FIXTURES) {
        await addFixture(workspace, fixture);
    }
    await generateCommitted(workspace, { typecheck });
    const trees = new Map<string, Map<string, string>>();
    for (const folder of FOLDERS) {
        trees.set(folder, await readTree(path.join(workspace.outDir, folder)));
    }
    return trees;
}

/** The generated files of a folder as one text, to look for a name in. */
function allText(tree: Map<string, string>): string {
    return [...tree.values()].join('\n');
}

describe('API versions of one service', () => {
    it('generates the three versions side by side, each in its own folder, and the result compiles', async () => {
        const trees = await widgetsTrees(true);

        expect((await readdir(workspace.outDir)).sort()).toEqual(FOLDERS);
        for (const [folder, tree] of trees) {
            expect([...tree.keys()], folder).toEqual(expect.arrayContaining(['index.ts', 'sdk.gen.ts', 'types.gen.ts', 'client.gen.ts', 'client/client.gen.ts', 'core/types.gen.ts']));
        }
    }, 60_000);

    it('keeps an operation that exists only in v2 out of v1 and v0, in the methods and in the types', async () => {
        const trees = await widgetsTrees();

        expect(allText(trees.get('widgets-service-v2')!)).toContain('getWidgetHistory');
        expect(allText(trees.get('widgets-service-v2')!)).toContain('GetWidgetHistoryData');
        for (const folder of ['widgets-service-v0', 'widgets-service-v1']) {
            expect(allText(trees.get(folder)!), folder).not.toMatch(/getWidgetHistory|GetWidgetHistory|\/history/);
        }
        // The operation they share has the same name in both versions, which is what makes a version segment necessary (record 0013).
        expect(allText(trees.get('widgets-service-v1')!)).toContain('getWidget');
        expect(allText(trees.get('widgets-service-v2')!)).toContain('getWidget');
    });

    it('gives each version its own copy of the shared Problem schema and of Widget, so they do not collide', async () => {
        const trees = await widgetsTrees();

        for (const folder of FOLDERS) {
            expect(trees.get(folder)!.get('types.gen.ts'), folder).toMatch(/export type Problem = \{/);
        }
        // The same name, with a different shape in each version: v1 has `name`, v2 renamed it `title`.
        const widget = (folder: string) => /export type Widget = \{[^}]*\}/.exec(trees.get(folder)!.get('types.gen.ts')!)?.[0];
        expect(widget('widgets-service-v1')).toMatch(/name: string/);
        expect(widget('widgets-service-v1')).not.toMatch(/title: string/);
        expect(widget('widgets-service-v2')).toMatch(/title: string/);
        expect(widget('widgets-service-v2')).not.toMatch(/name: string/);
    });

    it('puts the routes of each version under its own prefix', async () => {
        const trees = await widgetsTrees();

        expect(allText(trees.get('widgets-service-v1')!)).toContain("url: '/v1/widgets/{widgetId}'");
        expect(allText(trees.get('widgets-service-v2')!)).toContain("url: '/v2/widgets/{widgetId}'");
        expect(allText(trees.get('widgets-service-v1')!)).not.toContain('/v2/');
        expect(allText(trees.get('widgets-service-v2')!)).not.toContain('/v1/');
    });

    it('lets a module import two versions at once, because each is its own module', async () => {
        await widgetsTrees();
        // Both folders export classes with the same names. Importing both is the case a test of a migration from v1 to v2 is in.
        const v1 = (await import(path.join(workspace.outDir, 'widgets-service-v1', 'index.ts'))) as Record<string, Record<string, unknown>>;
        const v2 = (await import(path.join(workspace.outDir, 'widgets-service-v2', 'index.ts'))) as Record<string, Record<string, unknown>>;

        expect(Object.keys(v1).sort()).toEqual(expect.arrayContaining(['Widgets']));
        expect(v1.Widgets).not.toBe(v2.Widgets);
        expect(typeof v1.Widgets.getWidget).toBe('function');
        expect(typeof v2.Widgets.getWidget).toBe('function');
        expect(typeof v2.Widgets.getWidgetHistory).toBe('function');
        expect(v1.Widgets.getWidgetHistory).toBeUndefined();
    });

    it('gives each version the same files whether it is generated with the others or alone', async () => {
        const together = await widgetsTrees();
        for (const folder of FOLDERS) {
            const outDir = path.join(workspace.work, `alone-${folder}`);
            await generate({ root: workspace.root, specsDir: workspace.specsDir, outDir, service: folder, typecheck: skipTypecheck });
            expect(await readTree(path.join(outDir, folder)), folder).toEqual(together.get(folder));
        }
    });
});

describe('the drift check covers every API version', () => {
    async function drift() {
        return (await checkGenerated({ root: workspace.root, specsDir: workspace.specsDir, outDir: workspace.outDir })).drift;
    }

    it('passes when the three versions are committed as generated', async () => {
        await widgetsTrees();
        expect(await drift()).toEqual({ differ: [], missing: [], extra: [] });
    });

    it.each(FOLDERS)('fails when a file of %s is edited by hand, and names that folder only', async (folder) => {
        await widgetsTrees();
        await appendFile(path.join(workspace.outDir, folder, 'sdk.gen.ts'), '// edited\n');

        const found = await drift();
        expect(found.differ.map(({ file }) => file)).toEqual([`${folder}/sdk.gen.ts`]);
        expect(found.missing).toEqual([]);
        expect(found.extra).toEqual([]);
    });

    it('fails when v2 is added to the specs and not generated', async () => {
        await addFixture(workspace, 'widgets-service-v0.yaml');
        await addFixture(workspace, 'widgets-service-v1.yaml');
        await generateCommitted(workspace);
        await addFixture(workspace, 'widgets-service-v2.yaml');

        const found = await drift();
        expect(found.missing).toContain('widgets-service-v2/sdk.gen.ts');
        expect(found.missing.every((file) => file.startsWith('widgets-service-v2/'))).toBe(true);
    });

    it('fails when v1 is retired from the specs and its folder is still committed', async () => {
        await widgetsTrees();
        await rm(path.join(workspace.specsDir, 'widgets-service-v1.yaml'));

        const found = await drift();
        expect(found.extra).toContain('widgets-service-v1/sdk.gen.ts');
        expect(found.extra.every((file) => file.startsWith('widgets-service-v1/'))).toBe(true);
        expect(found.differ).toEqual([]);
    });

    it('fails when the operation that only v2 has is removed from the spec and not regenerated', async () => {
        await widgetsTrees();
        const spec = path.join(workspace.specsDir, 'widgets-service-v2.yaml');
        const text = await readFile(spec, 'utf8');
        await writeFile(spec, text.slice(0, text.indexOf('  /v2/widgets/{widgetId}/history:')) + text.slice(text.indexOf('components:')));

        const found = await drift();
        expect(found.differ.map(({ file }) => file)).toEqual(expect.arrayContaining(['widgets-service-v2/sdk.gen.ts', 'widgets-service-v2/types.gen.ts']));
        expect(found.differ.every(({ file }) => file.startsWith('widgets-service-v2/'))).toBe(true);
    });
});
