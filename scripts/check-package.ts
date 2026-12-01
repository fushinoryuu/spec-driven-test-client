// The check of the package, run with `npm run check:package` and in CI. It does what a person who installs the package does:
//
//   1. builds `dist/` (`npm run build`),
//   2. packs the tarball and checks the list of files in it,
//   3. installs the tarball into an empty project outside this repository,
//   4. typechecks one call there, with no `@types/node` and with the declaration files checked, and
//   5. runs that call, so a missing export or a wrong path in `exports` fails at run time.
//
// Nothing is published and nothing in the repository changes except `dist/` and a `.tgz` that is written to a temporary folder.
//
// Node runs this file directly, so keep to syntax it can strip.

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

export class CheckPackageError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'CheckPackageError';
    }
}

/** The files that may be in the tarball outside `dist/`. npm adds `package.json`, the license and the README on its own. */
const ROOT_FILES = ['package.json', 'LICENSE', 'README.md'];

/** The folders of `dist/` that hold the package: the library (`src/`) and the base URLs it reads (`config/`). `dist/tests/` or `dist/scripts/` would be a build of something that must not ship. */
const BUILT_FOLDERS = ['dist/src/', 'dist/config/'];

function isBuiltFile(file: string): boolean {
    return BUILT_FOLDERS.some((folder) => file.startsWith(folder)) && /\.(js|d\.ts)$/.test(file) && !file.includes('..');
}

/** The folders of generated clients that the registry lists, read from the imports of `src/client/services.ts`. */
export async function registeredFolders(root: string): Promise<string[]> {
    const source = await readFile(path.join(root, 'src', 'client', 'services.ts'), 'utf8');
    const folders = new Set([...source.matchAll(/^import .* from '\.\.\/generated\/([^/']+)\//gm)].map((match) => match[1]!));
    if (folders.size === 0) throw new CheckPackageError('No generated folder is imported in src/client/services.ts, so the registry cannot be read.');
    return [...folders].sort();
}

/**
 * The problems with the list of files of a tarball, one sentence each, or an empty list when it holds only what it should:
 * `package.json`, the license, the README, and built `.js` and `.d.ts` files in `dist/src/` and `dist/config/`. A generated client that is not in
 * `registered` is a problem, and so is any other file (source, tests, scripts, specs, `.env` files, `TODO.md`, maps, scratch folders).
 */
export function checkPackedFiles(files: string[], registered: string[]): string[] {
    const problems: string[] = [];
    const generated = /^dist\/src\/generated\/([^/]+)\//;
    for (const file of files) {
        const folder = generated.exec(file)?.[1];
        if (folder !== undefined && !registered.includes(folder)) {
            problems.push(`${file} is the client of ${folder}, which the registry does not list.`);
        } else if (!ROOT_FILES.includes(file) && !isBuiltFile(file)) {
            problems.push(`${file} must not be in the package.`);
        }
    }
    for (const required of [...ROOT_FILES, 'dist/src/index.js', 'dist/src/index.d.ts', 'dist/config/environments.js']) {
        if (!files.includes(required)) problems.push(`${required} is missing from the package.`);
    }
    for (const folder of registered) {
        if (!files.some((file) => file.startsWith(`dist/src/generated/${folder}/`))) problems.push(`The client of ${folder} is missing from the package.`);
    }
    return problems;
}

/** The files `npm pack` would put in the tarball, from what is on disk now. It runs no lifecycle script, so it never builds. */
export async function packedFiles(root: string): Promise<string[]> {
    const { stdout } = await run(NPM, ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, shell: process.platform === 'win32' });
    const [pack] = JSON.parse(stdout) as { files: { path: string }[] }[];
    return pack!.files.map((file) => file.path.replaceAll('\\', '/')).sort();
}

// What a test author writes, in a project that has only the tarball. It is typechecked and then run, as the same file. It imports the package
// by the name in `package.json`, so a scoped name needs no change here.
const consumer = (packageName: string): string => `import { createClient, expectStatus, testclient, TestClientError } from '${packageName}';

// Typecheck only: the default client and its calls have their types. This function is never called.
export async function types(): Promise<number> {
    const response = await testclient.ordersService.v0.operations.getVersion();
    return response.status;
}

const requests: string[] = [];
const client = createClient({
    env: 'local',
    baseUrls: { ordersService: 'http://orders.test' },
    variables: {},
    fetch: async (input, init) => {
        requests.push(new Request(input, init).url);
        return new Response(JSON.stringify({ service: 'orders-service', version: '0.1.0', stage: 'local' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
});

const version = await expectStatus(200, client.ordersService.v0.operations.getVersion());
if (version.stage !== 'local') throw new Error('The version call returned the wrong body.');
if (requests.join() !== 'http://orders.test/v0/version') throw new Error('The version call went to ' + requests.join());
if (typeof testclient !== 'object' || typeof TestClientError !== 'function') throw new Error('The default client or the error is not exported.');
console.log('The installed package works.');
`;

const CONSUMER_TSCONFIG = {
    compilerOptions: { target: 'ES2023', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, noEmit: true, skipLibCheck: false, types: [], lib: ['ES2023', 'DOM'] },
    files: ['check.ts']
};

/** Builds, packs and installs the package into an empty project, and typechecks and runs one call there. Returns what it proved. */
export async function checkPackage(root: string): Promise<{ files: string[] }> {
    const work = await mkdtemp(path.join(tmpdir(), 'check-package-'));
    try {
        await step('build', NPM, ['run', 'build'], root);

        const files = await packedFiles(root);
        const problems = checkPackedFiles(files, await registeredFolders(root));
        if (problems.length > 0) throw new CheckPackageError(`The tarball is wrong:\n- ${problems.join('\n- ')}`);

        const packDir = path.join(work, 'pack');
        const project = path.join(work, 'project');
        await Promise.all([mkdir(packDir), mkdir(project)]);

        const { stdout } = await run(NPM, ['pack', '--ignore-scripts', '--json', '--pack-destination', packDir], { cwd: root, shell: process.platform === 'win32' });
        const [tarball] = JSON.parse(stdout) as { filename: string }[];
        await writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'empty-project', private: true, type: 'module' }));
        await step('npm install', NPM, ['install', path.join(packDir, tarball!.filename), '--ignore-scripts', '--no-audit', '--no-fund', '--no-progress'], project);

        const { name } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { name: string };
        await writeFile(path.join(project, 'check.ts'), consumer(name));
        await writeFile(path.join(project, 'tsconfig.json'), JSON.stringify(CONSUMER_TSCONFIG));
        // The typecheck is the one of this repository, run on the project outside it. The project has no `@types/node` and no `typescript`.
        await step('typecheck', process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', project], project);
        await step('run', process.execPath, ['check.ts'], project);
        return { files };
    } finally {
        await rm(work, { recursive: true, force: true });
    }
}

async function step(name: string, command: string, args: string[], cwd: string): Promise<void> {
    try {
        await run(command, args, { cwd, shell: command === NPM && process.platform === 'win32' });
    } catch (cause) {
        const failed = cause as { stdout?: string; stderr?: string };
        throw new CheckPackageError(`The ${name} step failed:\n${failed.stdout ?? ''}${failed.stderr ?? ''}`.trimEnd(), { cause });
    }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    try {
        const { files } = await checkPackage(root);
        console.log(`The tarball holds ${files.length} files. The empty project installed it, typechecked one call and ran it.`);
    } catch (error) {
        if (!(error instanceof CheckPackageError)) throw error;
        console.error(error.message);
        process.exitCode = 1;
    }
}
