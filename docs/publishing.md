# Publishing

How the package is built, checked and published. The registry is public npm, and the reasons are in [decision record 0006](decisions/0006-publish-target.md).

## The package

- **Name:** `spec-driven-test-client`, on the public registry (`https://registry.npmjs.org`). npm accepted the unscoped name, so the fallback `@fushinoryuu/spec-driven-test-client` was not needed.
- **License:** `GPL-3.0-only`. It is public with the package.
- **Versions:** a person sets the major and the minor in the repository variables `MAJOR_VERSION` and `MINOR_VERSION`, and the release workflow sets the patch to its own run number, so a version looks like `0.1.35`. The workflow writes that version into the package it builds, without committing it. The version in `package.json` is not used. For a final release the workflow creates the GitHub release `v0.1.35` and its tag. A release candidate from a branch is `0.1.35-rc` and has neither. Every run of the workflow counts, a pull request's dry run too, so the patch numbers have gaps. While the major version is `0`, a breaking change may come in a minor version. The spec-diff rules and the changelog arrive with Phase 5.
- **First version:** `0.1.9`, published on 2026-12-02, with the Orders service only. It is not `0.1.0`, because the runs of the workflow before it used the earlier numbers.

## What the package holds

`spec-driven-test-client` has one entry point, `import { testclient, createClient, expectStatus } from 'spec-driven-test-client'`. The contents of the tarball are:

- `dist/`: built `.js` files and `.d.ts` declarations, and nothing else.
- `package.json`, `LICENSE` and `README.md`.

The first version has the Orders service only. The build reaches the clients of the services in the registry ([src/client/services.ts](../src/client/services.ts)), so `src/generated/customers-service-*` and `src/generated/shipping-service-*` are not in `dist/`. A service joins the package when it is added to the registry, with no change to the build.

`dist/` mirrors the repository, so it holds `dist/src/` (the facade and the generated clients) and `dist/config/` (`environments.js`, which the client reads for the base URL of each stage). `exports` points at `dist/src/index.js` and its declarations.

## The build

`npm run build` runs `npm run clean`, which removes `dist/`, and then `tsc -p tsconfig.build.json`. It is plain `tsc`, with no bundler, so what runs in a consumer's project is the code of this repository, file for file. The clean step uses `fs.rmSync` from Node, so it needs no package and works on every system. It matters because `tsc` never removes a file that no source produces any more, and that file would go into the tarball. `tsc --build` is not used: it writes a `tsbuildinfo` file into `dist/`, and a build that starts from nothing has no use for it.

- **Entry point.** `tsconfig.build.json` lists only `src/index.ts` as a file. `tsc` writes what that file reaches, which is the facade, the registry and the generated clients that the registry imports. A file that nothing reaches is not built.
- **The `.ts` imports.** The source imports its own files with the `.ts` ending, because Node runs the repository directly (CLAUDE.md). `rewriteRelativeImportExtensions` makes `tsc` write them as `.js` in the output and in the declarations. The generated code already imports with `.js`, so the two meet in `dist/`. The other choices were a bundler, which hides the file layout, and writing `.js` in the source, which Node cannot run without a build step.
- **No maps.** The package has no source maps and no declaration maps, because the `.ts` files they point to are not in the package.
- **The Node types.** The facade reads `process.env`, so it is built with `@types/node`. No declaration uses a Node type, so a project that installs the package needs no `@types/node` to typecheck against it. The check below proves it.
- **`prepack`** runs the build, so `npm pack` and `npm publish` never ship a stale or missing `dist/`.

## The check of the package

`npm run check:package` ([scripts/check-package.ts](../scripts/check-package.ts)) runs in CI after the tests. It does what a person who installs the package does:

1. Runs `npm run build`.
2. Lists the files that `npm pack` would put in the tarball and refuses any file that is not built `.js` or `.d.ts` in `dist/src/` or `dist/config/`, `package.json`, `LICENSE` or `README.md`. So source, tests, scripts, specs, `spikes/`, `demo/`, `docs/`, `.env` files, `TODO.md`, coverage output, maps and scratch folders are all refused. A generated client of a service that the registry does not list is refused too.
3. Packs the tarball into a temporary folder and installs it into an empty project outside the repository.
4. Typechecks a file in that project that calls `testclient.ordersService.v0.operations.getVersion()`. The project has no `@types/node` and the declaration files are checked (`skipLibCheck` is off).
5. Runs the same file with Node: it builds a client with a fake `fetch` and calls `getVersion` through it, so a missing export, a wrong path in `exports` or a broken import in `dist/` fails there.

The list of files in step 2 is also a unit test ([tests/unit/pipeline/package.test.ts](../tests/unit/pipeline/package.test.ts)), which runs the real build and the real `npm pack --dry-run` and tests the rules with bad lists.

## How a project installs it

```sh
npm install --save-dev spec-driven-test-client
```

npm saves a range such as `^0.1.9` in `package.json`, and the lockfile fixes the version. While the major version is `0`, a minor version may break a project, and that range takes newer `0.1` versions and never `0.2.0`. To choose a version, add it: `spec-driven-test-client@0.1.9`. Then the project reads the variables in the [README](../README.md#environment-variables) and calls `testclient.ordersService.v1.orders.createOrder(...)`. The package needs no registry setting, no token and no `@types/node`. Node 26 or newer is what `engines` says.

To try a change from a branch before it is released, install its release candidate: `npm install --save-dev --save-exact spec-driven-test-client@rc` for the newest one, or `spec-driven-test-client@0.1.35-rc` for a given one. A plain `npm install spec-driven-test-client` never picks a release candidate.

## Cutting a release

**Once, before the first release** (the maintainer):

1. Have an npm account with two-factor authentication.
2. Create a granular access token on npmjs.com with read and write permission for packages, the "bypass 2FA" option (a workflow cannot type a code), and an expiry (90 days is the longest npm allows). The form on npmjs.com lists only packages that exist, so until the first publish the token cannot be limited to this one. Limit it to this package for the next token.
3. Add it to the repository as the secret `NPM_TOKEN` (Settings, Secrets and variables, Actions). It is never written in a file, a commit, a pull request or a log. The workflow gives it to the publish step only.
4. Set the repository variables `MAJOR_VERSION` and `MINOR_VERSION` (the Variables tab of the same page). Each is a whole number, such as `0` and `1`. `gh variable list` shows what they hold now.

**This way of logging in ends in January 2027.** [npm will remove](https://docs.npmjs.com/about-access-tokens) publishing new versions directly with a granular token that bypasses 2FA (checked on 2026-12-02, no day is given). The [switch to trusted publishing](#switching-to-trusted-publishing) (ALP-39) has to happen before then.

### What publishes

Every run of the Release workflow publishes, except on a pull request. There is no switch.

| Run                                                 | Result                                          |
| --------------------------------------------------- | ----------------------------------------------- |
| Pull request to `main`                              | Every step, ending with `npm publish --dry-run` |
| Push to `main` that changes one of the paths below  | A final release, and its GitHub release and tag |
| Actions, Release, Run workflow, on `main`           | The same final release                          |
| Actions, Release, Run workflow, on any other branch | A [release candidate](#release-candidates)      |
| Run workflow on a tag                               | Refused                                         |

The paths are what goes into the package and the workflow: `src/`, `config/`, `package.json`, `tsconfig.json`, `tsconfig.build.json`, `README.md`, `LICENSE` and `.github/workflows/release.yml`. So merging a pull request that changes one of them publishes, with nothing more to press. A change to `package.json` counts even when the package comes out the same, such as an update of a development dependency.

### A final release

1. **Choose the major and the minor**, before you merge. Most releases need no change, because the run number makes a new patch version. To start a new minor or major version, raise the repository variable: `gh variable set MINOR_VERSION --body <number>`, or Settings, Secrets and variables, Actions, Variables. It applies at once, to every run after it. No pull request is involved and git does not record it, so the tags and releases are the history. The name of a run shows the version it builds.
2. **Look at the tarball** ([the dry run](#the-dry-run), below) and check the Release run of the pull request. A published version cannot be fully taken back.
3. **Merge into `main`.** To release without a change to one of the paths, use Run workflow on `main`. It publishes at once. The workflow:
    1. Builds the version from the two variables and its run number. It stops if that is not a plain `MAJOR.MINOR.PATCH`, or if a tag for it already exists.
    2. Runs lint, the format check, the typecheck, `generate:check` and the tests. Then it writes the version into `package.json` (not committed) and runs `npm run check:package`.
    3. Publishes with provenance, only if all of those passed.
    4. Creates the GitHub release `v<version>` and its tag on the commit, in a second job that starts only after the publish worked. GitHub generates the notes from the pull requests merged since the last release.
4. **Read the release notes** on GitHub, and edit them there if a user of the package needs more than the list of pull requests. The notes of `0.1.9` were written by hand. Phase 5 writes them from the changelog.
5. **Check the published version** from an empty project. The registry can take a few minutes to show it (the publish step logs "Your package is being processed"). Run `npm install spec-driven-test-client@<version>`, typecheck a call such as `testclient.ordersService.v0.operations.getVersion()`, and run `npm audit signatures` to see the provenance. When the release changes something the backend project uses, tell it the version.

### Release candidates

A release candidate is for trying a change before it is released. Run the workflow by hand on the branch. It publishes at once, after every check, including the package check, as `MAJOR.MINOR.<run number>-rc`, such as `0.1.35-rc`, with the npm tag `rc` and with provenance. It gets no git tag and no GitHub release. Because it is published with the tag `rc`, it does not move `latest`, so `npm install spec-driven-test-client` still gets the last final version. The workflow passes `--tag rc` on every branch run, because npm refuses a prerelease version without a tag.

**The first publish of a package name must be a final version from `main`.** npm may give the very first version of a new package the `latest` tag, whatever tag it was published with. npm's documentation does not say, and it was not tested. This package has `0.1.9`, so it matters again only if the name ever changes. The workflow does not check it.

- **It is public and permanent.** Anyone can install it, it shows in the list of versions, and its number cannot be used again. Within 72 hours, and if no other package depends on it, `npm unpublish spec-driven-test-client@0.1.35-rc` removes it. Otherwise run `npm deprecate` on it, for example once the change is released.
- **A branch can read the token.** A workflow started from any branch runs the copy of the workflow on that branch, and it can read `NPM_TOKEN`. That is fine while you are the only one who can push branches. If more people get write access, move the token to a GitHub environment that needs approval, or limits the branches, before they do.
- **The release from `main` is a different version.** The run number is part of it, so the final release of the same change is `0.1.40`, not `0.1.35`. A final release is always newer than the release candidates before it.

### The dry run

A pull request to `main` runs the whole Release workflow and ends with `npm publish --dry-run`, so nothing is published. There is no dry run by hand, because Run workflow always publishes.

To look at the tarball yourself, run `npm run build` and then `npm pack --dry-run --ignore-scripts`. It must list only built `.js` and `.d.ts` files in `dist/src/` and `dist/config/`, `package.json`, `LICENSE` and `README.md`. Check for yourself that no `TODO.md`, key, `.env` or scratch file is there, because a published version is public and cannot be fully taken back. `npm run check:package` runs the same check, and then installs the tarball into an empty project.

## If the publish fails

Look at which step of the Release run failed.

- **A step before the publish** (the ref, the version check, the tag check, lint, the tests, the package check): nothing was published and nothing was tagged. A missing or mistyped version variable, such as `v1` or `02`, fails the version check at the start. Fix the cause and start a new run, by merging the fix or with Run workflow. It has a new run number, so the version skips a number, which is fine.
- **A publish run was cancelled while it waited:** publishes run one at a time, and GitHub keeps only the newest waiting one. A newer run on `main` holds the older changes too. If a release candidate replaced a waiting run of `main`, use Run workflow on `main`.
- **The publish step** (a `401` or `403` from the registry, a token that expired, `EOTP`, or from January 2027 a token that npm no longer lets publish): npm accepts a version in one request, so a failed publish leaves nothing behind, and nothing is tagged. Fix the cause (a new token in `NPM_TOKEN`), then use "Re-run failed jobs" on the same run. It keeps the run number, so it publishes the same version.
- **The publish step says `EOTP`** ("This operation requires a one-time password"): the token was made without the "bypass 2FA" option. Create a new token with it, put it in `NPM_TOKEN`, use "Re-run failed jobs", and revoke the old token on npmjs.com.
- **The publish worked but the `github-release` job failed:** the version is on npm and has no GitHub release, and maybe no tag. Use "Re-run failed jobs" on the same run, which runs only that job, with the version that was published. It works whether or not the tag is there. Or create both by hand: `gh release create v<version> --target <sha> --title v<version> --generate-notes`, with the full SHA of the commit that the run used. Do not start a new run, because it would publish another version.
- **The version was published but is wrong:** the number can never be used again, even after an unpublish. Merge the fix, or use Run workflow on it, which publishes the next patch version. Within 72 hours of the publish, and if no other package depends on it, `npm unpublish spec-driven-test-client@<version>` removes it. Otherwise run `npm deprecate spec-driven-test-client@<version> "<what to use instead>"`. The provenance statement stays in the public log.
- **The tag is there and the GitHub release is not** (it was deleted, for example): `gh release create v<version> --verify-tag --title v<version> --generate-notes`. The package does not depend on it.

## The `0.0.0-stage` version

The list of versions on npm holds `0.0.0-stage` besides the releases. The workflow did not ask for it. npm created it on 2026-12-02 while it took in the first publish: it is dated inside the publish step, and `0.1.9` appeared about three minutes later. npm describes it as a "Temporary package placeholder for staged publishing". It holds a stub `package.json` and a README, and no code. npm's documentation was not found to mention it.

It does no harm: `latest` is a release, and because it is a prerelease, a plain install and a version range do not pick it. `npm unpublish spec-driven-test-client@0.0.0-stage` printed success on 2026-12-02, and the registry still listed it afterwards. If it stays, `npm deprecate` marks it. Never use `npm unpublish --force` on the package, which removes every version.

## Switching to trusted publishing

A token expires, trusted publishing needs none, and npm ends direct publishing with this kind of token in January 2027. Do this right after the first publish, and before then (ALP-39):

1. On npmjs.com, open the package, Settings, Trusted Publisher, GitHub Actions. Enter the owner `fushinoryuu`, the repository `spec-driven-test-client` and the workflow file name `release.yml`, and allow `npm publish` (a configuration created after 2026-09-03 permits staged publishing only unless you allow it). It must complete its first publish within 2 days.
2. Remove `env: NODE_AUTH_TOKEN: ...` from the Publish step of [release.yml](../.github/workflows/release.yml), and update the tests in [tests/unit/pipeline/release.test.ts](../tests/unit/pipeline/release.test.ts) that expect the token and `registry-url`, which is there to pass the token to npm.
3. Release once more to prove it works, then delete the `NPM_TOKEN` secret and revoke the token on npmjs.com.

Trusted publishing needs npm 11.5.1 or later and a GitHub-hosted runner, which the workflow already uses.

## Not here yet

- The `./testing` subpath and the `vitest` peer dependency: slice C.
- Versions chosen by the spec diff, the changelog and release notes written from it: Phase 5.
