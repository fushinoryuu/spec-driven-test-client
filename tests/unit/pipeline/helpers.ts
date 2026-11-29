// Shared by the drift check and API version tests. Both build a stand-in library root inside a folder of their own,
// so the work folders of `generate` and of the drift check never appear in the repository root, where the tests of
// scripts/generate.ts look for leftovers.

import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach } from 'vitest';
import { generate } from '../../../scripts/generate.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'specs');

export const skipTypecheck = async () => {};

export interface Workspace {
    /** The test's own folder. `.generate-test-*` is gitignored. */
    work: string;
    /** A stand-in for the library's root: its own `tsconfig.json`, `openapi-ts.config.mjs`, `specs/` and a link to `node_modules`. */
    root: string;
    specsDir: string;
    /** The committed output. */
    outDir: string;
}

/** Gives each test a fresh workspace. Call it once inside a `describe`, and read the fields in the tests. */
export function useWorkspace(): Workspace {
    const workspace = {} as Workspace;
    beforeEach(async () => {
        workspace.work = await mkdtemp(path.join(ROOT, '.generate-test-'));
        workspace.root = path.join(workspace.work, 'root');
        workspace.specsDir = path.join(workspace.root, 'specs');
        workspace.outDir = path.join(workspace.root, 'src', 'generated');
        await mkdir(workspace.specsDir, { recursive: true });
        await writeFile(path.join(workspace.root, 'tsconfig.json'), JSON.stringify({ extends: path.join(ROOT, 'tsconfig.json') }));
        await cp(path.join(ROOT, 'openapi-ts.config.mjs'), path.join(workspace.root, 'openapi-ts.config.mjs'));
        await symlink(path.join(ROOT, 'node_modules'), path.join(workspace.root, 'node_modules'), 'junction');
    });
    afterEach(async () => {
        await rm(workspace.work, { recursive: true, force: true });
    });
    return workspace;
}

/**
 * A second stand-in root next to the workspace's, with its own copy of the configuration changed by `edit`.
 * hey-api keeps a configuration file it has loaded for the rest of the process, so a test that needs
 * another configuration needs another root.
 */
export async function makeRoot(workspace: Workspace, name: string, edit: (config: string) => string): Promise<string> {
    const root = path.join(workspace.work, name);
    await mkdir(root);
    await writeFile(path.join(root, 'tsconfig.json'), JSON.stringify({ extends: path.join(ROOT, 'tsconfig.json') }));
    await symlink(path.join(ROOT, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    await writeFile(path.join(root, 'openapi-ts.config.mjs'), edit(await readFile(path.join(ROOT, 'openapi-ts.config.mjs'), 'utf8')));
    return root;
}

export async function addFixture(workspace: Workspace, fixture: string): Promise<void> {
    await cp(path.join(FIXTURES, fixture), path.join(workspace.specsDir, fixture));
}

/** The three versions of the `widgets` fixture service. */
export const WIDGET_FIXTURES = ['widgets-service-v0.yaml', 'widgets-service-v1.yaml', 'widgets-service-v2.yaml'];

/** Generates the specs of the workspace into its committed output folder, the way `npm run generate` does. */
export async function generateCommitted(workspace: Workspace, options: { typecheck?: boolean } = {}): Promise<void> {
    await generate({ root: workspace.root, specsDir: workspace.specsDir, outDir: workspace.outDir, typecheck: options.typecheck === true ? undefined : skipTypecheck });
}

/** Every file under a folder, keyed by its relative path. */
export async function readTree(folder: string): Promise<Map<string, string>> {
    const tree = new Map<string, string>();
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) {
            const file = path.join(entry.parentPath, entry.name);
            tree.set(path.relative(folder, file).split(path.sep).join('/'), await readFile(file, 'utf8'));
        }
    }
    return tree;
}

/** Work folders of `generate` or of the drift check that a run left in the root of the workspace. */
export async function leftoverWorkFolders(workspace: Workspace): Promise<string[]> {
    return (await readdir(workspace.root)).filter((entry) => entry.startsWith('.generate-'));
}
