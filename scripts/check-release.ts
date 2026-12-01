// The check of a release tag, run by the release workflow (`.github/workflows/release.yml`) before it publishes:
//
//   node scripts/check-release.ts v0.1.0
//
// A tag must be `v` and the version in `package.json`, so the version that goes to the registry is the one that was tagged, reviewed and
// written in the release notes. Nothing is published here, and nothing changes in the repository.
//
// Node runs this file directly, so keep to syntax it can strip.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** A plain `MAJOR.MINOR.PATCH` version. A pre-release or a build suffix is not a version this workflow publishes. */
const RELEASE_VERSION = /^\d+\.\d+\.\d+$/;

/** The problems with a tag and the version of `package.json`, one sentence each, or an empty list when the tag is the one to publish. */
export function checkReleaseTag(tag: string, version: string): string[] {
    const problems: string[] = [];
    if (!RELEASE_VERSION.test(version)) {
        problems.push(`The version in package.json is "${version}". A release is a plain MAJOR.MINOR.PATCH version, such as 0.1.0.`);
    } else if (tag !== `v${version}`) {
        problems.push(`The tag is "${tag}", but package.json has version ${version}. The tag for it is v${version}.`);
    }
    return problems;
}

/** The version in the `package.json` of the repository at `root`. */
export async function packageVersion(root: string): Promise<string> {
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : '';
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const tag = process.argv[2];
    if (tag === undefined || process.argv.length > 3) {
        console.error('Usage: node scripts/check-release.ts <tag>');
        process.exitCode = 2;
    } else {
        const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
        const problems = checkReleaseTag(tag, await packageVersion(root));
        if (problems.length > 0) {
            console.error(problems.join('\n'));
            process.exitCode = 1;
        } else {
            console.log(`The tag ${tag} is the version in package.json.`);
        }
    }
}
