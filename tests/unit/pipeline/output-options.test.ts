// The `output` options of openapi-ts.config.mjs must reach hey-api. `generate` used to give the output folder as a string, which
// replaces the whole `output` object of the configuration file, so `module.extension` was ignored (ALP-24).

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generate } from '../../../scripts/generate.ts';
import { addFixture, makeRoot, readTree, skipTypecheck, useWorkspace } from './helpers.ts';

const workspace = useWorkspace();

/** The module specifiers of the relative imports and exports of one generated folder, with the file that has them. */
async function relativeSpecifiers(folder: string): Promise<Map<string, string[]>> {
    const found = new Map<string, string[]>();
    for (const [file, text] of await readTree(folder)) {
        const specifiers = [...text.matchAll(/\bfrom '(\.[^']*)'/g)].map((match) => match[1]);
        if (specifiers.length > 0) {
            found.set(file, specifiers);
        }
    }
    return found;
}

describe('the output options of openapi-ts.config.mjs', () => {
    it('are applied by generate: another module.extension changes every relative import', async () => {
        await addFixture(workspace, 'widgets-service-v1.yaml');
        const other = await makeRoot(workspace, 'mjs-root', (config) => config.replace("extension: '.js'", "extension: '.mjs'"));
        await generate({ root: other, specsDir: workspace.specsDir, outDir: workspace.outDir, typecheck: skipTypecheck });

        const imports = await relativeSpecifiers(path.join(workspace.outDir, 'widgets-service-v1'));
        const specifiers = [...imports.values()].flat();
        expect(imports.get('index.ts'), 'index.ts imports its sibling files').toEqual(['./sdk.gen.mjs', './types.gen.mjs']);
        expect(specifiers.length).toBeGreaterThan(5);
        expect(
            specifiers.filter((specifier) => !specifier.endsWith('.mjs')),
            'every relative import has the configured extension'
        ).toEqual([]);
    });

    it('give .js with the configuration of the library, because the configuration says so', async () => {
        await addFixture(workspace, 'widgets-service-v1.yaml');
        await generate({ root: workspace.root, specsDir: workspace.specsDir, outDir: workspace.outDir, typecheck: skipTypecheck });

        const imports = await relativeSpecifiers(path.join(workspace.outDir, 'widgets-service-v1'));
        expect(imports.get('index.ts')).toEqual(['./sdk.gen.js', './types.gen.js']);
        expect([...imports.values()].flat().filter((specifier) => !specifier.endsWith('.js'))).toEqual([]);
    });
});
