# The generation pipeline

How a spec becomes a typed client in this repository, and how the repository makes sure that the committed clients are the ones the specs and the generator produce. The reasons for the choices are in the decision records: [0002](decisions/0002-generator.md) (generator), [0003](decisions/0003-generated-code-in-git.md) (generated code in git), [0008](decisions/0008-custom-generator-templates.md) (no custom plugin), [0011](decisions/0011-naming-across-services.md) (naming) and [0013](decisions/0013-api-versions.md) (API versions).

## The steps

```
specs/<service>-service-v<N>.yaml        copied from the backend by `npm run copy-specs`, never edited
        |
   1. validate                           valid YAML, an OpenAPI document, no duplicate operationId, every local $ref resolves
        |
   2. generate                           hey-api openapi-ts, one run per spec, into a work folder
        |
   3. typecheck                          the new code, under the repository's tsconfig.json
        |
   4. swap                               replace src/generated/<service>-service-v<N>/, remove folders of deleted specs
        |
   src/generated/<service>-service-v<N>/    committed, never edited by hand
        |
   5. drift check                        `npm run generate:check`: regenerate into a temporary folder and compare
```

Steps 1 to 4 are `npm run generate` ([scripts/generate.ts](../scripts/generate.ts)). It stops at the first problem, and `src/generated/` changes only if every step passes. Step 5 is `npm run generate:check` ([scripts/check-generated.ts](../scripts/check-generated.ts)), which never writes to `src/generated/`.

**There is no post-process step.** Generated code is not formatted, linted or patched after the generator writes it: it is excluded from ESLint and Prettier, and hey-api writes the `// This file is auto-generated` header itself ([0003](decisions/0003-generated-code-in-git.md)). If something seems to need a post-process step, the rule in [0008](decisions/0008-custom-generator-templates.md) says what to try first: a generator option, the facade, a transport hook, or a change to the spec in the backend.

## The commands

| Command                                           | What it does                                                                                         |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run copy-specs`                              | Copies the specs from the sibling service checkouts into `specs/`.                                   |
| `npm run generate`                                | Steps 1 to 4 for every spec in `specs/`.                                                             |
| `npm run generate -- --service orders-service-v1` | The same for one spec. The other folders are left alone.                                             |
| `npm run generate:check`                          | Step 5. Exit code 0 when `src/generated/` matches, 1 when it does not or a spec cannot be generated. |
| `npm run typecheck`                               | Typechecks everything, including the committed generated code.                                       |

## What each step does

**1. Validate.** hey-api has no validate command, and it misses two real problems: a duplicate `operationId` generates with no warning, and a `$ref` to a schema that does not exist fails with an unrelated message. The script checks both itself, with the YAML and the OpenAPI shape, and prints every problem of every spec together.

**2. Generate.** Each spec is generated on its own, into `<work folder>/staged/<spec name>/`, with the options in [openapi-ts.config.mjs](../openapi-ts.config.mjs) and the version in `package.json`. The input and the output folder are given on each run, so adding a spec needs no edit to a script or to the configuration. Anything hey-api prints as a warning or an error fails the run. The work folder is `.generate-<random>/` in the repository root, gitignored, and removed at the end.

**3. Typecheck.** One `tsc` run over everything that was generated, with the repository's compiler options. A generator or option change that produces code that does not compile fails here, not in someone's test.

**4. Swap.** The old folder of each spec is moved aside and the new one moved in, and if a move fails everything is put back. A deleted operation therefore leaves no stale file. A full run also removes the folders of specs that no longer exist (retiring `orders-service-v1.yaml` removes `src/generated/orders-service-v1/`).

**5. Drift check.** `generate:check` calls the same `generate` function as step 2 (same generator version, same options, same checks) with a temporary folder as the output, and compares that folder with `src/generated/`. It does not run the typecheck, because `npm run typecheck` covers the committed code. It reports three kinds of difference, each with the file name:

- **Changed**: the file is in both, and the content differs. The report gives the line where they first differ. This is a hand edit, or a spec, option or generator change that nobody regenerated.
- **Missing**: the generator writes a file that is not committed. This is a deleted file, or a new spec that was never generated.
- **Extra**: a file is committed, and no spec generates it. This is a file someone added, or the folder of a spec that was removed.

Line endings are not a difference (`CRLF` and `LF` compare equal). Files that sit beside the folders in `src/generated/` are not compared, because `generate` never writes or removes them. If a spec cannot be generated, the check fails and says there is nothing to compare, and the message of `generate` follows.

```
generate:check failed. src/generated/ does not match what the specs generate.
  Changed: differs from what the spec generates (1):
    orders-service-v1/types.gen.ts (first difference at line 417)
  Missing: generated, but not committed (1):
    shipping-service-v0/index.ts
Run `npm run generate` and commit the result. Do not edit generated files by hand: change the spec, the generator options or the facade instead.
```

**Where it runs.** It is a step of CI ([.github/workflows/ci.yaml](../.github/workflows/ci.yaml), after the typecheck), so a pull request with a stale or hand-edited tree fails with the file list. It also runs as a test: [tests/unit/pipeline/check-generated.test.ts](../tests/unit/pipeline/check-generated.test.ts) checks the real `specs/` against the real `src/generated/`, so `npm test` fails on a stale or hand-edited tree before anything is pushed. A pre-push hook, if wanted, is Phase 5.

## Adding or changing a spec

- **A new service or a new API version**: put `<service>-service-v<N>.yaml` in `specs/` (normally with `npm run copy-specs`), run `npm run generate`, and commit the spec and the new folder. A new version is a new folder, and an existing folder never changes because of it ([0013](decisions/0013-api-versions.md)). [tests/unit/pipeline/versions.test.ts](../tests/unit/pipeline/versions.test.ts) proves this with the three versions of a `widgets` fixture service in `tests/fixtures/specs/`.
- **A changed spec**: copy it, run `npm run generate`, and commit the spec change and the generated diff in the same pull request. The generated diff is the review of what the change does to the clients.
- **A retired spec**: delete the file, run `npm run generate` (a full run), and commit. Its folder is removed.
- **A hand edit to a generated file is never right.** `generate:check` names the file, and `npm run generate` writes it back.

## Upgrading the generator

Upgrade hey-api by hand, in a pull request of its own that holds nothing else. At 0.x a minor version can change both the generated code and the configuration, so Dependabot ignores minor updates and proposes each patch update in its own pull request.

1. Read the release notes of every version between the pinned one and the new one. Look for renamed or removed options and for changes to the generated runtime.
2. Branch from `main`. Change the exact version in `package.json` and update the lockfile in one command: `npm install --save-dev --save-exact @hey-api/openapi-ts@<new version>`. The version has no `^` or `~`.
3. Run `npm audit`. The `js-yaml` override in `package.json` stays until its alert is closed.
4. Run `npm run generate`. If hey-api rejects an option, fix [openapi-ts.config.mjs](../openapi-ts.config.mjs) and run it again. That file is the only place the options live.
5. Run `npm run generate:check`. It must pass right after a generate. If it does not, the generator is not deterministic, and the upgrade stops here.
6. Run `npm run lint`, `npm run format:check`, `npm run typecheck` and `npm test`. A test that fails shows a change in what the generated code exposes: fix the cause, not the test.
7. Review the generated diff. The runtime in `client/` and `core/` is identical in every folder, so one folder's diff is the diff of all of them. Look at how methods are named and grouped, at the parameter shapes, at the import lines and at the types of the errors. A change there reaches the facade (Phase 3).
8. Open the pull request with the new version, the lockfile, the configuration if it changed, and the regenerated `src/generated/`. Say in the description what changed in the output and why it is safe.

The generated runtime copies (`client/` and `core/`, about 1,700 lines per folder) and the generated folders do not count toward the pull request size limit.

## If something fails

| Message                                                         | Cause and fix                                                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `<file> is not valid YAML` or `is not an OpenAPI document`      | The spec is broken. Fix it in the backend and copy it again.                                                               |
| `operationId "<id>" is used by ... and by ...`                  | Two operations share an id. This is a bug in the backend spec: file it in BEP.                                             |
| `"#/components/..." does not exist`                             | A `$ref` points at nothing. Same: a BEP bug.                                                                               |
| `<spec>: hey-api reported: ...`                                 | hey-api warned or failed on that spec. Read its message, and check the spec before the options.                            |
| `The generated code does not compile`                           | The new code fails `tsc`. The first lines of the `tsc` output follow.                                                      |
| `src/generated/ does not match what the specs generate`         | The drift check found a difference. Run `npm run generate` and commit, unless a hand edit was the cause (then discard it). |
| `The specs cannot be generated, so there is nothing to compare` | Step 1 or 2 failed in the drift check. Fix the spec first.                                                                 |
