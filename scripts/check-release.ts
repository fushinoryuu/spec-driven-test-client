// The version of a release, worked out by the release workflow (`.github/workflows/release.yml`):
//
//   node scripts/check-release.ts <run number>         prints the version, such as 0.1.35
//   node scripts/check-release.ts <run number> --rc    prints the release candidate, such as 0.1.35-rc
//
// A person sets the major and minor version, in `package.json` as `MAJOR.MINOR.0`. The workflow sets the patch to its own run number, so every
// release has a new version and a person never has to bump it. The workflow writes that version into the package it builds and publishes. A
// final release from `main` is tagged with it. A release candidate (`-rc`) comes from any other branch, so a change to the library can be tried
// in a project before it is released. Nothing is published here, and nothing changes in the repository.
//
// Node runs this file directly, so keep to syntax it can strip.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export class ReleaseError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'ReleaseError';
    }
}

const BASE_VERSION = /^(\d+)\.(\d+)\.0$/;
const RUN_NUMBER = /^[1-9]\d*$/;

/**
 * The version to release: the major and minor of `base` (the `version` of `package.json`, which must end in `.0`) and the run number as the patch.
 * A release candidate has `-rc` after the patch. It sorts before the final version of the same number, and npm never makes it the `latest` version.
 */
export function releaseVersion(base: string, runNumber: string, options: { rc?: boolean } = {}): string {
    const match = BASE_VERSION.exec(base);
    if (match === null) {
        throw new ReleaseError(`The version in package.json is "${base}". It must be MAJOR.MINOR.0, such as 0.1.0, because the release workflow sets the patch to its run number.`);
    }
    if (!RUN_NUMBER.test(runNumber)) {
        throw new ReleaseError(`The run number is "${runNumber}". It must be a whole number from 1.`);
    }
    return `${match[1]}.${match[2]}.${runNumber}${options.rc === true ? '-rc' : ''}`;
}

/** The version in the `package.json` of the repository at `root`. */
export async function packageVersion(root: string): Promise<string> {
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : '';
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [runNumber, flag] = process.argv.slice(2);
    if (runNumber === undefined || process.argv.length > 4 || (flag !== undefined && flag !== '--rc')) {
        console.error('Usage: node scripts/check-release.ts <run number> [--rc]');
        process.exitCode = 2;
    } else {
        const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
        try {
            // Only the version goes to stdout, so the workflow can capture it.
            console.log(releaseVersion(await packageVersion(root), runNumber, { rc: flag === '--rc' }));
        } catch (error) {
            if (!(error instanceof ReleaseError)) throw error;
            console.error(error.message);
            process.exitCode = 1;
        }
    }
}
