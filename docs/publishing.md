# Publishing

How the package is built and checked before it is published. Nothing here publishes. The release steps (the registry, the name, how to cut a `0.x` release) are added by the ticket that publishes `0.1.0`, and the choice of registry is in [decision record 0006](decisions/0006-publish-target.md). `package.json` keeps `"private": true` until then.

## What the package holds

`spec-driven-test-client` has one entry point, `import { testclient, createClient, expectStatus } from 'spec-driven-test-client'`. The contents of the tarball are:

- `dist/`: built `.js` files and `.d.ts` declarations, and nothing else.
- `package.json`, `LICENSE` and `README.md`.

`0.1.0` has the Orders service only. The build reaches the clients of the services in the registry ([src/client/services.ts](../src/client/services.ts)), so `src/generated/customers-service-*` and `src/generated/shipping-service-*` are not in `dist/`. A service joins the package when it is added to the registry, with no change to the build.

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

To look at the tarball by hand, run `npm run build` and then `npm pack --dry-run --ignore-scripts`.

## Not here yet

- The registry, the name check, `"private": true` removed, the release workflow and the install section of the README: the ticket that publishes `0.1.0`.
- The `./testing` subpath and the `vitest` peer dependency: slice C.
