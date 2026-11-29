// The drift check. Run it with `npm run generate:check`. It regenerates every spec in specs/ into
// a temporary folder, with the same function, generator version and options as `npm run generate`
// (scripts/generate.ts), and compares the result with the committed src/generated/. It fails when
// the committed code is stale (a spec changed and nobody regenerated, or the generator version or
// an option changed) or was edited by hand (decision record 0003).
//
// It never writes to src/generated/. It does not typecheck: `npm run typecheck` covers the
// committed code, and `generate` typechecks before it replaces anything.
//
// Node runs this file directly, so keep to syntax it can strip.

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { generate, GenerateError } from './generate.ts';

export interface CheckOptions {
    /** The library's root folder. It holds `openapi-ts.config.mjs`, `tsconfig.json` and `node_modules`. */
    root: string;
    /** Where the specs are. Default `<root>/specs`. */
    specsDir?: string;
    /** The committed output to check. Default `<root>/src/generated`. */
    outDir?: string;
}

export interface DriftReport {
    /** Files that are in both and have different content, as `<folder>/<file>`, with the line where they first differ. */
    differ: { file: string; line: number }[];
    /** Files the generator writes that are not committed, which includes every file of a spec that was never generated. */
    missing: string[];
    /** Committed files that the generator does not write, which includes the folder of a spec that was removed. */
    extra: string[];
}

export interface CheckResult {
    /** The number of specs that were regenerated and compared. */
    specs: number;
    generatorVersion: string;
    drift: DriftReport;
}

/** Line endings do not count as a difference (`.gitattributes` makes git write LF, but a checkout can still have CRLF). */
function normalize(text: string): string {
    return text.replaceAll('\r\n', '\n');
}

function isNotFound(error: unknown): boolean {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/**
 * Every file in the folders directly under `outDir`, keyed by `<folder>/<path>`. Files that sit
 * next to the folders are left out, because `generate` never writes or removes those.
 */
async function readFolders(outDir: string): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    let entries;
    try {
        entries = await readdir(outDir, { withFileTypes: true });
    } catch (error) {
        if (isNotFound(error)) {
            return files;
        }
        throw error;
    }
    for (const folder of entries.filter((entry) => entry.isDirectory())) {
        for (const entry of await readdir(path.join(outDir, folder.name), { recursive: true, withFileTypes: true })) {
            if (entry.isFile()) {
                const file = path.join(entry.parentPath, entry.name);
                files.set(path.relative(outDir, file).split(path.sep).join('/'), normalize(await readFile(file, 'utf8')));
            }
        }
    }
    return files;
}

function firstDifferentLine(fresh: string, committed: string): number {
    const a = fresh.split('\n');
    const b = committed.split('\n');
    const length = Math.min(a.length, b.length);
    for (let index = 0; index < length; index++) {
        if (a[index] !== b[index]) {
            return index + 1;
        }
    }
    return length + 1;
}

/** Compares two sets of files. Both lists are sorted, so the report reads the same on every machine. */
export function compareTrees(fresh: Map<string, string>, committed: Map<string, string>): DriftReport {
    const differ: DriftReport['differ'] = [];
    const missing: string[] = [];
    for (const [file, text] of fresh) {
        const existing = committed.get(file);
        if (existing === undefined) {
            missing.push(file);
        } else if (existing !== text) {
            differ.push({ file, line: firstDifferentLine(text, existing) });
        }
    }
    const extra = [...committed.keys()].filter((file) => !fresh.has(file));
    differ.sort((a, b) => (a.file < b.file ? -1 : 1));
    return { differ, missing: missing.sort(), extra: extra.sort() };
}

export function hasDrift(drift: DriftReport): boolean {
    return drift.differ.length + drift.missing.length + drift.extra.length > 0;
}

/** Regenerates into a temporary folder and compares it with the committed output. Throws a `GenerateError` when a spec cannot be generated. */
export async function checkGenerated(options: CheckOptions): Promise<CheckResult> {
    const { root } = options;
    const outDir = options.outDir ?? path.join(root, 'src', 'generated');
    // Inside the root and not in the system temp folder: `generate` moves its work folder into the output folder, and a move across disks fails.
    // `.generate-*/` is gitignored and not linted.
    const fresh = await mkdtemp(path.join(root, '.generate-check-'));
    try {
        const result = await generate({ root, specsDir: options.specsDir, outDir: fresh, typecheck: async () => {} });
        return {
            specs: result.generated.length,
            generatorVersion: result.generatorVersion,
            drift: compareTrees(await readFolders(fresh), await readFolders(outDir))
        };
    } finally {
        await rm(fresh, { recursive: true, force: true });
    }
}

const MOST_LISTED = 25;

function list(label: string, files: string[]): string[] {
    if (files.length === 0) {
        return [];
    }
    const shown = files.slice(0, MOST_LISTED).map((file) => `    ${file}`);
    const more = files.length > shown.length ? [`    ... and ${files.length - shown.length} more`] : [];
    return [`  ${label} (${files.length}):`, ...shown, ...more];
}

/** The text printed when the committed code does not match. */
export function formatDrift(drift: DriftReport, outDirShown = 'src/generated'): string {
    return [
        `${outDirShown}/ does not match what the specs generate.`,
        ...list(
            'Changed: differs from what the spec generates',
            drift.differ.map(({ file, line }) => `${file} (first difference at line ${line})`)
        ),
        ...list('Missing: generated, but not committed', drift.missing),
        ...list('Extra: committed, but no spec generates it', drift.extra),
        `Run \`npm run generate\` and commit the result. Do not edit generated files by hand: change the spec, the generator options or the facade instead.`
    ].join('\n');
}

/** What `npm run generate:check` does: prints the result and returns the exit code (0 clean, 1 drift or a bad spec, 2 wrong usage). */
export async function runCli(options: { root: string; argv: string[] }): Promise<number> {
    try {
        parseArgs({ args: options.argv, options: {} });
    } catch (error) {
        console.error(`${(error instanceof Error ? error.message : String(error)).split('\n')[0]}\nUsage: npm run generate:check`);
        return 2;
    }
    try {
        const result = await checkGenerated({ root: options.root });
        if (hasDrift(result.drift)) {
            console.error(`generate:check failed. ${formatDrift(result.drift)}`);
            return 1;
        }
        console.log(`src/generated/ matches the ${result.specs} ${result.specs === 1 ? 'spec' : 'specs'} (@hey-api/openapi-ts ${result.generatorVersion}).`);
        return 0;
    } catch (error) {
        if (error instanceof GenerateError) {
            console.error(`generate:check failed. The specs cannot be generated, so there is nothing to compare.\n${error.message}`);
            return 1;
        }
        throw error;
    }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    process.exitCode = await runCli({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), argv: process.argv.slice(2) });
}
