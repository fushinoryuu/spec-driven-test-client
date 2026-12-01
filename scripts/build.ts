// Builds the package into `dist/` with plain `tsc` and `tsconfig.build.json`. Run it with `npm run build`.
//
// The old `dist/` is removed first, so a file that no source produces any more never stays in a tarball. `tsc` starts from
// `src/index.ts` and writes only the files that the entry point reaches, so the generated folders of a service that the registry
// (`src/client/services.ts`) does not list are never built.
//
// Node runs this file directly, so keep to syntax it can strip.

import { execFile } from 'node:child_process';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

export class BuildError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'BuildError';
    }
}

/** Removes `<root>/dist` and compiles the package into it. Throws a `BuildError` with the output of `tsc` when it fails. */
export async function build(root: string): Promise<void> {
    await rm(path.join(root, 'dist'), { recursive: true, force: true });
    try {
        await run(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', path.join(root, 'tsconfig.build.json')], { cwd: root });
    } catch (cause) {
        const failed = cause as { stdout?: string; stderr?: string };
        throw new BuildError(`tsc failed:\n${failed.stdout ?? ''}${failed.stderr ?? ''}`.trimEnd(), { cause });
    }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    try {
        await build(root);
        console.log('Built dist/.');
    } catch (error) {
        if (!(error instanceof BuildError)) throw error;
        console.error(error.message);
        process.exitCode = 1;
    }
}
