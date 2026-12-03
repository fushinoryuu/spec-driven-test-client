import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ROOT } from './helpers.ts';

// The shape of the workflow that publishes. The workflow itself runs on GitHub, so what can be tested here is what it is built to do: take the
// major and minor from the repository variables and the patch from the run number, publish on every run but a pull request, which only does a
// dry run, a final version only from main and a release candidate (`-rc`, never `latest`) from any other branch, only after the other checks,
// with the credential in the publish step alone, and create the GitHub release and its tag only after a final publish worked, in the one job
// that can write to the repository.

type Step = { name?: string; uses?: string; with?: Record<string, string>; run?: string; if?: string; env?: Record<string, string> };
type Job = { needs?: string; if?: string; env?: Record<string, string>; outputs?: Record<string, string>; permissions: Record<string, string>; 'timeout-minutes'?: number; steps: Step[] };
type Workflow = {
    'run-name': string;
    on: Record<string, { branches?: string[]; paths?: string[] } | null>;
    env: Record<string, string>;
    concurrency: { group: string; 'cancel-in-progress': boolean };
    permissions: Record<string, string>;
    jobs: { release: Job; 'github-release': Job };
};

const WORKFLOW_PATH = path.join(ROOT, '.github', 'workflows', 'release.yml');
const workflowText = await readFile(WORKFLOW_PATH, 'utf8');
const workflow = parse(workflowText) as Workflow;
const release = workflow.jobs.release;
const githubRelease = workflow.jobs['github-release'];
const steps = release.steps;
const indexOfRun = (command: string): number => steps.findIndex((step) => step.run?.includes(command));
const publishSteps = steps.filter((step) => step.run?.includes('npm publish'));
const firstPublish = Math.min(...publishSteps.map((step) => steps.indexOf(step)));
// `if: ${{ !inputs.publish }}` and `if: !inputs.publish` mean the same.
const ON_MAIN = "github.ref == 'refs/heads/main'";
const condition = (value: string | undefined): string | undefined => value?.replace(/^\$\{\{\s*|\s*\}\}$/g, '');

const VERSION = "${{ vars.MAJOR_VERSION }}.${{ vars.MINOR_VERSION }}.${{ github.run_number }}${{ github.ref != 'refs/heads/main' && '-rc' || '' }}";

describe('the release workflow', () => {
    it('starts on a push to main, on a pull request to main, and by hand, with no switch', () => {
        expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push', 'workflow_dispatch']);
        expect(workflow.on.workflow_dispatch).toBeNull();
        expect(workflow.on.pull_request).toEqual({ branches: ['main'] });
        expect(workflow.on.push?.branches).toEqual(['main']);
    });

    it('releases on a push that changes what goes into the package, or the workflow', async () => {
        const paths = workflow.on.push?.paths ?? [];
        const manifest = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8')) as { files: string[] };

        expect(paths.slice().sort()).toEqual(['.github/workflows/release.yml', 'LICENSE', 'README.md', 'config/**', 'package.json', 'src/**', 'tsconfig.build.json', 'tsconfig.json']);
        // Every file that package.json puts in the tarball. `dist` is built, from the sources and settings listed above.
        for (const file of manifest.files.filter((entry) => entry !== 'dist')) expect(paths, file).toContain(file);
    });

    it('queues publishes one at a time, and keeps the runs of pull requests out of that queue', () => {
        expect(workflow.concurrency).toEqual({ group: "release-${{ github.event_name == 'pull_request' && github.ref || 'publish' }}", 'cancel-in-progress': false });
    });

    it('takes the major and minor from the repository variables and the patch from the run number, with -rc on every ref but main', () => {
        expect(workflow.env.NEW_PACKAGE_VERSION).toBe(VERSION);
        expect(workflow['run-name']).toBe(`Release v${VERSION}`);
        // The release job has no env of its own, which would take over from the workflow's.
        expect(release.env).toBeUndefined();
    });

    it('publishes a release candidate with the rc tag on every ref but main, so it never becomes latest', () => {
        expect(workflow.env.RC).toBe("${{ github.ref != 'refs/heads/main' && 'true' || '' }}");
        for (const step of publishSteps) expect(step.run, step.name).toContain('${RC:+--tag rc}');
    });

    it('publishes on every run but a pull request, in one step with provenance, and dry-runs the publish on a pull request', () => {
        expect(publishSteps).toHaveLength(2);
        const real = publishSteps.find((step) => !step.run?.includes('--dry-run'))!;
        const dry = publishSteps.find((step) => step.run?.includes('--dry-run'))!;

        // The two conditions are opposites, so a run that is not a dry run always publishes. The GitHub release counts on that.
        expect(condition(real.if)).toBe("github.event_name != 'pull_request'");
        expect(condition(dry.if)).toBe("github.event_name == 'pull_request'");
        // The whole command, so nothing such as `|| true` can hide a failed publish from the GitHub release job.
        expect(real.run).toBe('npm publish --provenance --access public ${RC:+--tag rc}');
    });

    it('never publishes from a tag, before it does anything else', () => {
        const guard = steps[0]!;

        expect(condition(guard.if)).toBe("github.ref_type == 'tag'");
        expect(guard.run).toContain('exit 1');
    });

    it('fails the run unless the version is a strict MAJOR.MINOR.PATCH, before it looks for the tag or installs anything', () => {
        const check = steps.findIndex((step) => step.name === 'Check that the version is well formed');
        const script = steps[check]!.run!;
        // The pattern of the step itself, so what it accepts is tested without a shell. It reads the same in bash and in JavaScript.
        const pattern = new RegExp(/=~ (\S+) \]\]/.exec(script)![1]!);

        for (const version of ['0.1.13', '0.1.13-rc', '12.0.1204']) expect(pattern.test(version), version).toBe(true);
        for (const version of ['v0.1.13', '0.02.13', '02.1.13', '0..13', '..13', '0.1 .13', '0.1.13 ', '0.1.13-rc.1', '0.1', '']) expect(pattern.test(version), version).toBe(false);
        expect(script).toContain('if ! [[ "$NEW_PACKAGE_VERSION" =~ ');
        expect(script).toMatch(/then\s[\s\S]*exit 1[\s\S]*fi/);
        expect(check).toBeLessThan(indexOfRun('ls-remote --exit-code --tags'));
        expect(check).toBeLessThan(indexOfRun('npm ci'));
    });

    it('fails a final release whose tag exists, before it installs or runs anything', () => {
        const check = indexOfRun('ls-remote --exit-code --tags');

        expect(check).toBeGreaterThan(-1);
        expect(condition(steps[check]!.if)).toBe(ON_MAIN);
        expect(steps[check]!.run).toContain('if git ls-remote --exit-code --tags origin "refs/tags/v$NEW_PACKAGE_VERSION"');
        expect(steps[check]!.run).toMatch(/then\s[\s\S]*exit 1[\s\S]*fi/);
        expect(check).toBeLessThan(indexOfRun('npm ci'));
    });

    it('writes the version into package.json after the tests, and before the package check and the publish', () => {
        const write = indexOfRun('npm version "$NEW_PACKAGE_VERSION" --no-git-tag-version');

        expect(write).toBeGreaterThan(indexOfRun('npm test'));
        expect(write).toBeLessThan(indexOfRun('npm run check:package'));
        expect(write).toBeLessThan(firstPublish);
    });

    it('runs every check of CI, and the tarball check, before the publish', () => {
        for (const command of ['npm run lint', 'npm run format:check', 'npm run typecheck', 'npm run generate:check', 'npm test', 'npm run check:package']) {
            // The whole command, so nothing such as `|| true` can hide a failed check.
            const index = steps.findIndex((step) => step.run === command);
            expect(index, command).toBeGreaterThan(-1);
            expect(index, command).toBeLessThan(firstPublish);
        }
    });

    it('switches off no step but by the conditions of the guards and the two publish steps', () => {
        // An `if` on any other step could skip a check, or the writing of the version, and the run would still publish.
        expect(steps.filter((step) => step.if !== undefined).map((step) => step.name)).toEqual(['Refuse a publish from anything but a branch', 'Check that the version has no tag yet', 'Dry run of the publish', 'Publish']);
        expect(githubRelease.steps[0]!.if).toBeUndefined();
    });

    it('lets no step or job fail without failing the run, so a failed check or guard stops the publish', () => {
        expect(JSON.stringify(workflow)).not.toContain('continue-on-error');
    });

    it('limits how long each job may run', () => {
        expect(release['timeout-minutes']).toBeGreaterThan(0);
        expect(githubRelease['timeout-minutes']).toBeGreaterThan(0);
    });

    it('sets the registry up for the publish, without which npm never reads the token', () => {
        // With `registry-url`, setup-node writes the .npmrc line that reads NODE_AUTH_TOKEN. npm does not read that variable by itself, and
        // a dry run does not log in, so only a real publish would show that it is missing.
        const setup = steps.findIndex((step) => step.uses?.startsWith('actions/setup-node@'));

        expect(setup).toBeGreaterThan(-1);
        expect(steps[setup]!.with).toMatchObject({ 'registry-url': 'https://registry.npmjs.org' });
        expect(setup).toBeLessThan(firstPublish);
    });

    it('gives the registry credential to the publish step alone, from a repository secret, and names no secret anywhere else', () => {
        const real = publishSteps.find((step) => !step.run?.includes('--dry-run'))!;
        // The whole workflow without the env of the publish step: the env of the workflow and of each job, every other step, and `secrets: inherit`.
        const elsewhere = JSON.stringify(workflow, (_key, value: unknown) => (value === real.env ? undefined : value));

        expect(real.env).toEqual({ NODE_AUTH_TOKEN: '${{ secrets.NPM_TOKEN }}' });
        expect(elsewhere).not.toMatch(/NODE_AUTH_TOKEN|\bsecrets\b/);
        expect(workflowText).not.toMatch(/npm_[A-Za-z0-9]{20,}/);
    });

    it('keeps the release job read-only, with the identity token that provenance needs, and gives write access to the GitHub release job alone', () => {
        expect(workflow.permissions).toEqual({ contents: 'read' });
        expect(release.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
        expect(githubRelease.permissions).toEqual({ contents: 'write' });
    });

    it('hands the published version to the GitHub release job, which does not work it out again', () => {
        expect(release.outputs).toEqual({ version: '${{ env.NEW_PACKAGE_VERSION }}' });
        expect(githubRelease.env).toEqual({ NEW_PACKAGE_VERSION: '${{ needs.release.outputs.version }}' });
    });

    it('creates the GitHub release only for a final release from main, and only after the release job passed', () => {
        expect(githubRelease.needs).toBe('release');
        // A pull request is never on main, so this job runs only where the publish step ran.
        expect(condition(githubRelease.if)).toBe(ON_MAIN);
        expect(githubRelease.steps).toHaveLength(1);
        expect(githubRelease.steps[0]!.env).toEqual({ GH_TOKEN: '${{ github.token }}' });
    });

    it('makes the release and its tag on the commit that was published, with generated notes, in one command', () => {
        const command = githubRelease.steps[0]!.run!;

        expect(command).toMatch(/^gh release create "v\$NEW_PACKAGE_VERSION" /);
        expect(command).toContain('--target "$GITHUB_SHA"');
        expect(command).toContain('--generate-notes');
        // The job has no checkout, so gh cannot work out the repository by itself.
        expect(command).toContain('--repo "$GITHUB_REPOSITORY"');
        expect(command).not.toMatch(/--draft|--prerelease/);
    });
});
