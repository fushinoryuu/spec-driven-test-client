import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { checkReleaseTag, packageVersion } from '../../../scripts/check-release.ts';
import { ROOT } from './helpers.ts';

// The release: the check of a tag against the version in `package.json`, and the shape of the workflow that publishes. The workflow itself runs
// on GitHub, so what can be tested here is what it is allowed to do: publish only a tag, only after the tag check and the other checks, and with
// the credential in the publish step alone. Starting a Node process takes a moment, so the timeouts are long.
vi.setConfig({ testTimeout: 30_000 });

const run = promisify(execFile);
const SCRIPT = path.join(ROOT, 'scripts', 'check-release.ts');

describe('checkReleaseTag', () => {
    it('accepts the tag that is v and the version', () => {
        expect(checkReleaseTag('v0.1.0', '0.1.0')).toEqual([]);
        expect(checkReleaseTag('v12.3.45', '12.3.45')).toEqual([]);
    });

    it.each([
        ['v0.1.1', '0.1.0'],
        ['v0.2.0', '0.1.0'],
        ['0.1.0', '0.1.0'],
        ['V0.1.0', '0.1.0'],
        ['v0.1.0-rc.1', '0.1.0'],
        ['v0.1.0 ', '0.1.0'],
        ['v0.1', '0.1.0'],
        ['', '0.1.0']
    ])('refuses the tag "%s" when package.json has %s', (tag, version) => {
        const problems = checkReleaseTag(tag, version);

        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain(`v${version}`);
    });

    it.each([['0.1.0-rc.1'], ['0.1'], ['v0.1.0'], ['0.1.0+build.5'], ['']])('refuses the version "%s", even when the tag says the same', (version) => {
        expect(checkReleaseTag(`v${version}`, version)).toHaveLength(1);
    });
});

describe('scripts/check-release.ts', () => {
    it('passes for the tag of the version in package.json', async () => {
        const version = await packageVersion(ROOT);

        const { stdout } = await run(process.execPath, [SCRIPT, `v${version}`], { cwd: ROOT });

        expect(stdout).toContain(`The tag v${version} is the version in package.json.`);
    });

    it('fails, with the tag it expected, for a tag that is not the version in package.json', async () => {
        const version = await packageVersion(ROOT);

        const failure = await run(process.execPath, [SCRIPT, 'v99.0.0'], { cwd: ROOT }).catch((error: { code: number; stderr: string }) => error);

        expect(failure).toMatchObject({ code: 1 });
        expect((failure as { stderr: string }).stderr).toContain(`v${version}`);
    });

    it('is a usage error with no tag, and with two', async () => {
        for (const args of [[], ['v0.1.0', 'v0.1.1']]) {
            const failure = await run(process.execPath, [SCRIPT, ...args], { cwd: ROOT }).catch((error: { code: number; stderr: string }) => error);

            expect(failure).toMatchObject({ code: 2 });
        }
    });
});

type Step = { name?: string; uses?: string; run?: string; if?: string; env?: Record<string, string> };

const WORKFLOW_PATH = path.join(ROOT, '.github', 'workflows', 'release.yml');
const workflowText = await readFile(WORKFLOW_PATH, 'utf8');
const workflow = parse(workflowText) as { on: Record<string, { tags?: string[]; paths?: string[] } | null>; permissions: Record<string, string>; jobs: { release: { steps: Step[] } } };
const steps = workflow.jobs.release.steps;
const indexOfRun = (command: string): number => steps.findIndex((step) => step.run?.includes(command));
const publishSteps = steps.filter((step) => step.run?.includes('npm publish'));
const ON_TAG = "github.ref_type == 'tag'";

describe('the release workflow', () => {
    it('starts on a v tag and by hand, and a change to the workflow gets a dry run', () => {
        expect(workflow.on.push?.tags).toEqual(['v*']);
        expect(workflow.on).toHaveProperty('workflow_dispatch');
        expect(workflow.on.pull_request?.paths).toContain('.github/workflows/release.yml');
    });

    it('asks for read access to the code and the identity token that provenance needs, and nothing else', () => {
        expect(workflow.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
    });

    it('publishes in one step, for a tag only, with provenance, and dry-runs the publish for anything else', () => {
        expect(publishSteps).toHaveLength(2);
        const real = publishSteps.find((step) => !step.run?.includes('--dry-run'))!;
        const dry = publishSteps.find((step) => step.run?.includes('--dry-run'))!;

        expect(real.if).toBe(ON_TAG);
        expect(real.run).toContain('--provenance');
        expect(dry.if).toBe("github.ref_type != 'tag'");
    });

    it('checks the tag against package.json and against main before it installs or runs anything', () => {
        const tagCheck = indexOfRun('scripts/check-release.ts');
        const onMain = indexOfRun('merge-base --is-ancestor');

        expect(tagCheck).toBeGreaterThan(-1);
        expect(onMain).toBeGreaterThan(-1);
        expect(steps[tagCheck]!.if).toBe(ON_TAG);
        expect(steps[onMain]!.if).toBe(ON_TAG);
        expect(Math.max(tagCheck, onMain)).toBeLessThan(indexOfRun('npm ci'));
    });

    it('runs every check of CI, and the tarball check, before the publish', () => {
        const firstPublish = Math.min(...publishSteps.map((step) => steps.indexOf(step)));

        for (const command of ['npm run lint', 'npm run format:check', 'npm run typecheck', 'npm run generate:check', 'npm test', 'npm run check:package']) {
            const index = indexOfRun(command);
            expect(index, command).toBeGreaterThan(-1);
            expect(index, command).toBeLessThan(firstPublish);
        }
    });

    it('gives the registry credential to the publish step alone, from a repository secret', () => {
        const real = publishSteps.find((step) => !step.run?.includes('--dry-run'))!;
        const others = steps.filter((step) => step !== real);

        expect(real.env).toEqual({ NODE_AUTH_TOKEN: '${{ secrets.NPM_TOKEN }}' });
        expect(JSON.stringify(others)).not.toMatch(/NODE_AUTH_TOKEN|secrets\./);
        expect(workflowText).not.toMatch(/npm_[A-Za-z0-9]{20,}/);
    });
});
