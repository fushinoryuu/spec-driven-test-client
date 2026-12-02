import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { packageVersion, releaseVersion } from '../../../scripts/check-release.ts';
import { ROOT } from './helpers.ts';

// The release: how the version is worked out, and the shape of the workflow that publishes. The workflow itself runs on GitHub, so what can be
// tested here is what it is allowed to do: publish only on request, a final version only from main and a release candidate (never `latest`) from
// any other branch, only after the other checks, with the credential in the publish step alone, and create the GitHub release and its tag only after a final publish worked. Starting a Node process takes a moment, so the timeouts are long.
vi.setConfig({ testTimeout: 30_000 });

const run = promisify(execFile);
const SCRIPT = path.join(ROOT, 'scripts', 'check-release.ts');

describe('releaseVersion', () => {
    it('keeps the major and the minor of package.json and uses the run number as the patch', () => {
        expect(releaseVersion('0.1.0', '35')).toBe('0.1.35');
        expect(releaseVersion('1.3.0', '1')).toBe('1.3.1');
        expect(releaseVersion('12.40.0', '1204')).toBe('12.40.1204');
    });

    it('adds -rc to the patch of a release candidate', () => {
        expect(releaseVersion('0.1.0', '35', { rc: true })).toBe('0.1.35-rc');
        expect(releaseVersion('0.1.0', '35', { rc: false })).toBe('0.1.35');
    });

    it.each([['0.1.1'], ['0.1'], ['0.1.0-rc.1'], ['v0.1.0'], ['0.1.0 '], ['']])('refuses the version "%s" in package.json, because the patch is the run number', (base) => {
        expect(() => releaseVersion(base, '5')).toThrow(/MAJOR\.MINOR\.0/);
    });

    it.each([[''], ['0'], ['-3'], ['007'], ['1.5'], ['12a'], [' 12']])('refuses the run number "%s"', (runNumber) => {
        expect(() => releaseVersion('0.1.0', runNumber)).toThrow(/run number/);
    });
});

describe('scripts/check-release.ts', () => {
    it('prints the version of package.json with the run number as the patch, and nothing else', async () => {
        const [major, minor] = (await packageVersion(ROOT)).split('.');

        const { stdout } = await run(process.execPath, [SCRIPT, '35'], { cwd: ROOT });

        expect(stdout).toBe(`${major}.${minor}.35\n`);
    });

    it('prints the release candidate with --rc', async () => {
        const [major, minor] = (await packageVersion(ROOT)).split('.');

        const { stdout } = await run(process.execPath, [SCRIPT, '35', '--rc'], { cwd: ROOT });

        expect(stdout).toBe(`${major}.${minor}.35-rc\n`);
    });

    it('fails with a run number that is not a number', async () => {
        const failure = await run(process.execPath, [SCRIPT, 'abc'], { cwd: ROOT }).catch((error: { code: number; stderr: string }) => error);

        expect(failure).toMatchObject({ code: 1 });
        expect((failure as { stderr: string }).stderr).toContain('run number');
    });

    it('is a usage error with no run number, with a second number, and with another flag', async () => {
        for (const args of [[], ['1', '2'], ['1', '--final'], ['1', '--rc', '--rc']]) {
            const failure = await run(process.execPath, [SCRIPT, ...args], { cwd: ROOT }).catch((error: { code: number; stderr: string }) => error);

            expect(failure).toMatchObject({ code: 2 });
        }
    });

    it('accepts the version that package.json has now', async () => {
        expect(releaseVersion(await packageVersion(ROOT), '1')).toMatch(/^\d+\.\d+\.1$/);
    });
});

type Step = { id?: string; name?: string; uses?: string; with?: Record<string, string>; run?: string; if?: string; env?: Record<string, string> };
type Job = { needs?: string; if?: string; env?: Record<string, string>; outputs?: Record<string, string>; permissions: Record<string, string>; steps: Step[] };

const WORKFLOW_PATH = path.join(ROOT, '.github', 'workflows', 'release.yml');
const workflowText = await readFile(WORKFLOW_PATH, 'utf8');
const workflow = parse(workflowText) as { on: Record<string, { inputs?: Record<string, { type: string; default: boolean }>; paths?: string[] } | null>; permissions: Record<string, string>; jobs: { release: Job; tag: Job } };
const { release, tag } = workflow.jobs;
const steps = release.steps;
const indexOfRun = (command: string): number => steps.findIndex((step) => step.run?.includes(command));
const publishSteps = steps.filter((step) => step.run?.includes('npm publish'));
// `if: ${{ !inputs.publish }}` and `if: !inputs.publish` mean the same.
const ON_MAIN = "github.ref == 'refs/heads/main'";
const condition = (value: string | undefined): string | undefined => value?.replace(/^\$\{\{\s*|\s*\}\}$/g, '');

describe('the release workflow', () => {
    it('starts by hand, never on a tag or a push, and a change to the workflow gets a dry run', () => {
        expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'workflow_dispatch']);
        expect(workflow.on.pull_request?.paths).toContain('.github/workflows/release.yml');
    });

    it('publishes only when asked, and the ask defaults to a dry run', () => {
        expect(workflow.on.workflow_dispatch?.inputs?.publish).toMatchObject({ type: 'boolean', default: false });
    });

    it('is a release candidate on every ref but main, from one value that the version and both npm commands read', () => {
        expect(release.env).toEqual({ RC: "${{ github.ref != 'refs/heads/main' && 'true' || '' }}" });
        expect(steps.find((step) => step.run?.includes('scripts/check-release.ts'))!.run).toContain('${RC:+--rc}');
        for (const step of publishSteps) expect(step.run, step.name).toContain('${RC:+--tag rc}');
    });

    it('publishes in one step, only when asked, with provenance, and dry-runs the publish otherwise', () => {
        expect(publishSteps).toHaveLength(2);
        const real = publishSteps.find((step) => !step.run?.includes('--dry-run'))!;
        const dry = publishSteps.find((step) => step.run?.includes('--dry-run'))!;

        expect(condition(real.if)).toBe('inputs.publish');
        expect(real.run).toContain('--provenance');
        expect(condition(dry.if)).toBe('!inputs.publish');
    });

    it('never publishes from a tag or a pull request, before it does anything else', () => {
        const guard = steps[0]!;

        expect(condition(guard.if)).toBe("inputs.publish && github.ref_type != 'branch'");
        expect(guard.run).toContain('exit 1');
    });

    it('works the version out of package.json and the run number, and checks that a final version has no tag, before it installs or runs anything', () => {
        const version = indexOfRun('scripts/check-release.ts');
        const untagged = indexOfRun('ls-remote --exit-code --tags');

        expect(version).toBeGreaterThan(-1);
        expect(steps[version]!.run).toContain('$GITHUB_RUN_NUMBER');
        expect(steps[version]!.run).not.toContain('npm version');
        expect(untagged).toBeGreaterThan(-1);
        expect(condition(steps[untagged]!.if)).toBe(`inputs.publish && ${ON_MAIN}`);
        expect(Math.max(version, untagged)).toBeLessThan(indexOfRun('npm ci'));
    });

    it('writes the version into package.json only after the tests, which read it as it is committed, and before the package check and the publish', () => {
        const write = indexOfRun('npm version "$VERSION" --no-git-tag-version');
        const firstPublish = Math.min(...publishSteps.map((step) => steps.indexOf(step)));

        expect(write).toBeGreaterThan(-1);
        expect(write).toBeGreaterThan(indexOfRun('npm test'));
        expect(write).toBeLessThan(indexOfRun('npm run check:package'));
        expect(write).toBeLessThan(firstPublish);
    });

    it('runs every check of CI, and the tarball check, before the publish', () => {
        const firstPublish = Math.min(...publishSteps.map((step) => steps.indexOf(step)));

        for (const command of ['npm run lint', 'npm run format:check', 'npm run typecheck', 'npm run generate:check', 'npm test', 'npm run check:package']) {
            const index = indexOfRun(command);
            expect(index, command).toBeGreaterThan(-1);
            expect(index, command).toBeLessThan(firstPublish);
            expect(steps[index]!.if, command).toBeUndefined();
        }
    });

    it('lets no step or job fail without failing the run, so a failed check or guard stops the publish', () => {
        expect(JSON.stringify(workflow)).not.toContain('continue-on-error');
    });

    it('gives the registry credential to the publish step alone, from a repository secret, and names no secret anywhere else', () => {
        const real = publishSteps.find((step) => !step.run?.includes('--dry-run'))!;
        // The whole workflow without the env of the publish step: the env of the workflow and of each job, every other step, and `secrets: inherit`.
        const elsewhere = JSON.stringify(workflow, (_key, value: unknown) => (value === real.env ? undefined : value));

        expect(real.env).toEqual({ NODE_AUTH_TOKEN: '${{ secrets.NPM_TOKEN }}' });
        expect(elsewhere).not.toMatch(/NODE_AUTH_TOKEN|\bsecrets\b/);
        expect(workflowText).not.toMatch(/npm_[A-Za-z0-9]{20,}/);
    });

    it('fails the run when the tag of a final version exists', () => {
        const check = steps[indexOfRun('ls-remote --exit-code --tags')]!;

        expect(check.env).toEqual({ VERSION: '${{ steps.version.outputs.version }}' });
        expect(check.run).toContain('if git ls-remote --exit-code --tags origin "refs/tags/v$VERSION"');
        expect(check.run).toMatch(/then\s[\s\S]*exit 1[\s\S]*fi/);
    });

    it('hands the version of the release job to the tag job', () => {
        const version = steps[indexOfRun('scripts/check-release.ts')]!;

        expect(version.id).toBe('version');
        expect(version.run).toContain('echo "version=$VERSION" >> "$GITHUB_OUTPUT"');
        expect(release.outputs).toEqual({ version: '${{ steps.version.outputs.version }}' });
    });

    it('sets the registry up for the publish, without which npm never reads the token', () => {
        // With `registry-url`, setup-node writes the .npmrc line that reads NODE_AUTH_TOKEN. npm does not read that variable by itself, and
        // a dry run does not log in, so only a real publish would show that it is missing.
        const setup = steps.findIndex((step) => step.uses?.startsWith('actions/setup-node@'));

        expect(setup).toBeGreaterThan(-1);
        expect(steps[setup]!.with).toMatchObject({ 'registry-url': 'https://registry.npmjs.org' });
        expect(setup).toBeLessThan(Math.min(...publishSteps.map((step) => steps.indexOf(step))));
    });

    it('keeps the release job read-only, with the identity token that provenance needs, and gives write access to the tag job alone', () => {
        expect(workflow.permissions).toEqual({ contents: 'read' });
        expect(release.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
        expect(tag.permissions).toEqual({ contents: 'write' });
    });

    it('creates the GitHub release and its tag only for a final release from main, and only after the release job passed', () => {
        expect(tag.needs).toBe('release');
        expect(condition(tag.if)).toBe(`inputs.publish && ${ON_MAIN}`);
        expect(tag.steps).toHaveLength(1);
        expect(tag.steps[0]!.env).toMatchObject({ VERSION: '${{ needs.release.outputs.version }}' });
    });

    it('makes the release of the published version on the commit that was published, with generated notes, in one command', () => {
        const command = tag.steps[0]!.run!;

        expect(command).toMatch(/^gh release create "v\$VERSION" /);
        expect(command).toContain('--target "$GITHUB_SHA"');
        expect(command).toContain('--generate-notes');
        // The tag job has no checkout, so gh cannot work out the repository by itself.
        expect(command).toContain('--repo "$GITHUB_REPOSITORY"');
        expect(command).not.toMatch(/--draft|--prerelease/);
    });
});
