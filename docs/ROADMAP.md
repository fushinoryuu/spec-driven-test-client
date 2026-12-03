# Spec-Driven Integration Test Client: Roadmap

A TypeScript library, run with vitest, that generates a typed client for every backend service from its OpenAPI spec so integration tests can call the services like ordinary functions. The central idea: **updating the library is "change the spec, rerun the generator, publish."**

## The target experience

```ts
import { expect } from 'vitest';
import { testclient, expectStatus } from 'spec-driven-test-client';

// library . service . version . endpoint group (spec tag) . operation (operationId)
// Every call takes one request object and returns { ok, status, headers, data }.
// HTTP error statuses do not throw, so a negative test asserts on the status.
const version = await testclient.ordersService.v0.operations.getVersion();
expect(version.status).toBe(200);

const created = await testclient.customersService.v1.customers.createCustomer({
    createCustomer: { email: 'jane@example.com', firstName: 'Jane', lastName: 'Doe' } // field names come from the generated request type
});
const customer = expectStatus(201, created); // the typed body, or a failure naming the status and correlation id

const missing = await testclient.ordersService.v1.orders.getOrder({ orderId: 'does-not-exist' });
expect(missing.status).toBe(404);
```

Every Storefront service publishes its API in versions: `v1` is the business API, `v2` will sit next to it, and the reserved `v0` holds the operational routes (health, version, readiness). The version is a segment of the call, taken from the spec file name (`orders-service-v1.yaml`), so a test names the version it exercises. Behavior behind a feature flag is handled the same explicit way: the flag state is read from LaunchDarkly and a test that needs a flag is skipped, with a reason, when it is off (decision records 0013 and 0014).

```ts
// Both business versions side by side, once the backend ships /v2.
await testclient.ordersService.v2.orders.getOrder({ orderId });

// A test that depends on a feature flag is skipped, with a reason, when the flag is off. The flag key is illustrative.
test('express shipping is offered', async ({ api, flags }) => {
    flags.require('express-shipping');
    // ...
});
```

**What lives where.** This repository holds the library and tests of the library itself: unit tests, pipeline tests, example suites that run against a small in-process stub service, and Storefront-shaped read-only examples that run against spec-driven mocks. The tests of the Storefront services live in the backend project, like the tests of any real service, and consume the published package. The package is published as `0.x` versions from slice A (the Orders service first, more services slice by slice, see [Slices](#slices)), so a project can start using it before v1.0.0 (all three services complete). The example consumer (Phase 5) is the template for that setup.

A consuming project points the same tests at an environment with `TEST_ENV=dev` or `TEST_ENV=prod`. The backend's `dev` stage exists only while one of its pull request runs is deployed, and `prod` is flagged protected, so it is read-only (smoke tests only) unless explicitly unlocked. The services authenticate with API keys sent in the `x-api-key` header, chosen per caller type (`tests` by default, `admin` only where a test needs it). A stretch goal adds automatic bearer token acquisition and refresh, for services that use tokens instead of keys.

## Assumptions

- The specs are **OpenAPI 3.0.3** specs, the version the backend uses. The generator is hey-api `openapi-ts`, chosen by the Phase 0 spike (decision record 0002).
- The project has its own name, examples and specs, all invented for the Storefront demo.
- The demo backend is the Storefront backend ([storefront-backend](https://github.com/fushinoryuu/storefront-backend), see its roadmap): three AWS microservices built with CDK, customers on Aurora, orders on DynamoDB, and shipping driven by events. Each publishes versioned OpenAPI 3.0.3 specs: a `v0` (operational) and a `v1` (business) for each service at first, `v2` later, named `<service>-service-v<N>.yaml`. They are the library's input. It lives in its own project and its API uses API Gateway API keys. It has two stages: `dev`, which each of its pull request runs deploys and destroys, and `prod`, which stays up. Its draft specs (v0.1.0) come first, and each business spec reaches v1.0.0 when its service ships. Feature flags are in LaunchDarkly, with no backend endpoint for flag state.
- Spec problems are raised as bug tickets in the backend project (BEP). [docs/backend-contract.md](backend-contract.md) lists what the library needs from the backend and the status of each need.

## Phases

| Phase | Doc                                                                                    | Outcome                                                                                                            |
| ----- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 0     | [Foundations and decisions](roadmap-phases/phase-0-foundations.md)                     | Repo, tooling, decision records, generator spike                                                                   |
| 1     | [Demo target](roadmap-phases/phase-1-demo-target.md)                                   | Consume the Storefront specs (`v0` and `v1` of three services), stage manifest, API keys and the flag source       |
| 2     | [Generation pipeline](roadmap-phases/phase-2-generation-pipeline.md)                   | One command turns specs into typed clients                                                                         |
| 3     | [Client facade and configuration](roadmap-phases/phase-3-client-facade.md)             | `testclient.service.version.group.operation()` plus environments, auth, flags, safety, and the first `0.x` publish |
| 4     | [Test authoring with vitest](roadmap-phases/phase-4-vitest-integration.md)             | Fixtures, cleanup, flags, example suites against a stub service                                                    |
| 5     | [Spec-change workflow, CI, release](roadmap-phases/phase-5-spec-change-and-release.md) | Spec change to released version, automated, and the v1.0.0 milestone                                               |
| 6     | [Polish](roadmap-phases/phase-6-polish.md)                                             | Docs, demo, measured results                                                                                       |

## Slices

The work is built in vertical slices that follow the Storefront backend's slices (its roadmap has slices A to E), not one phase at a time. A slice ends with something the backend can use: a published package version and a test that calls a service. The phase docs stay the detailed task lists, and "Phase N" in a doc names the plan that holds the details, not when the work happens. A slice takes the tasks it needs from them and ticks each box when that part is finished and true, with sub-bullets for a task that is only partly done. A slice is as many tickets as it needs, and each ticket is one pull request. Each slice is an epic in Jira (ALP-25 to ALP-30).

| Slice   | Backend counterpart           | Ends with                                                                                                                                                                                                                           | Published             | Tasks it takes                                                                                                                                                                                                                                                                                                                                               |
| ------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A       | Orders skeleton               | `testclient.ordersService.v1.orders.createOrder` and `getOrder`, and `v0.operations.getVersion`, work from an installed package, against the mocks and against a hand-deployed `dev` stage. The backend's first e2e test can use it | `0.1.x`, Orders only  | Phase 3: the call shape with `expectStatus` and `expectProblem`, the facade with the version segment, environment config and a base URL override, the static API key of the `tests` caller, correlation id and timeout, the protected-environment guard, build, release workflow and the first publish. Phase 4: the first Orders examples against the mocks |
| B       | Customers on Aurora           | The customers service is in the package, and a test can handle the first call after a database pause                                                                                                                                | Next `0.x`            | Phase 3: the warm-up hook, 503 and 504 handling, per-service timeouts, the response header helper (`Retry-After`, `Location`)                                                                                                                                                                                                                                |
| C       | Order events and shipments    | A test can place an order and wait for its shipment, with the helpers a test author needs                                                                                                                                           | Next `0.x`            | Phase 4: the `./testing` export and the `vitest` peer dependency, global setup, the fixtures (unique ids, cleanup), `expectEventually`, builders. Phase 3: the per-version spec check                                                                                                                                                                        |
| D       | The loop back                 | A test can drive an order through `SHIPPED` and `DELIVERED`, cancel it, and use the flag-gated simulation endpoint                                                                                                                  | Next `0.x`            | Phase 3: the `admin` caller (`as('admin')`), the feature flag providers and helpers (decision record 0014)                                                                                                                                                                                                                                                   |
| E       | CI runs the suite             | The backend's pull request runs can install the package and run the suite with no one running it by hand                                                                                                                            | Next `0.x`            | Phase 5: the example consumer, the stage manifest copy, `docs/backend-setup.md`. Phase 4: the `smoke` and `full` vitest recipe                                                                                                                                                                                                                               |
| After E | What is left of Phases 3 to 6 | The spec-change workflow is automated, all three services are complete, and the repo is presentable                                                                                                                                 | `1.0.0` when complete | Phase 5: spec diff, semver from the diff, changelog, release automation, generator upgrade workflow, scripted demo. Phase 4: the stub service and its suites, the compile-time safety proof. Phase 3: bearer and custom auth, redacted logging, opt-in retries, the token stretch goal. Phase 6                                                              |

**Slice A in tickets**, in order:

1. Reorganize the roadmap into slices (this document, ALP-31).
2. Call normalization: the wrapper over the generated static methods, the `{ ok, status, headers, data }` response, and the `expectStatus` and `expectProblem` helpers (both also accept the pending call), tested with a fake `fetch`.
3. The facade: an explicit registry, the version segment, mapped types and a type-level test. The Phase 2 box about custom plugins is settled here.
4. Environment selection, the base URL override, the `tests` API key, correlation id and timeout. It is built in two pull requests: environment and auth first, then the correlation id and timeouts.
5. The protected-environment guard.
6. The first Orders tests against the mocks (`getVersion`, `listProducts`, `createOrder` with an idempotency key, `getOrder`, a 404 and a 403).
7. Build and package: `dist/`, `exports`, declarations, a tarball check, and an install into an empty project in CI.
8. Publish `0.1.x`: decision record 0006 confirmed, the release workflow, `docs/publishing.md`, a short install section in the README, `"private": true` removed, and the hand-off to the backend project.
9. Switch the release workflow to npm trusted publishing (ALP-39), after the first publish and before January 2027.

**The first version is out.** `0.1.9`, with the Orders service only, was published on 2026-12-02. It was installed from the registry into an empty project and typechecked there, and the backend project has its name, install command and version (BEP-55). It has not been run against a deployed `dev` stage, so slice A is not finished.

**Decisions for the first publish** (ALP-31):

- **The name** is `spec-driven-test-client`, unscoped (free on npm on 2026-11-29). npm accepted it, so the fallback `@fushinoryuu/spec-driven-test-client` was not needed. The registry is public npm, and the license, `GPL-3.0-only`, is public with the package (decision record 0006).
- **`0.1.x` has the Orders service only.** The facade has an explicit registry, one entry per service, and the build includes only the registered services. The customers and shipping folders stay in `src/generated/`, checked in and drift-checked, and join the package in the slice that builds them (decision record 0004).
- **Versions** (ALP-38). A person sets the major and the minor in repository variables, and the release workflow sets the patch to its run number, so the first version is not `0.1.0`. A push to `main` that changes the package publishes the final version, a pull request only dry-runs, and another branch can publish a `-rc` release candidate by hand (decision record 0006).
- **`dev` base URLs are not known in advance.** A run of the backend deploys and destroys the stage, so until the stage manifest exists (slice E), the per-service base URL comes from an environment variable and the `local` stage keeps the mocks' URLs.
- **The stub service is deferred** (after slice E). The first examples run against the spec-driven mocks, and the same file can run against a deployed `dev` stage. The example suites that only the stub can show (API versions, flags, idempotency, warm-up) wait for it.

**What `0.1.x` leaves out:** the customers and shipping clients, the `admin` caller, feature flags, the warm-up hook, retries and request logging, the stage manifest, the `./testing` helpers, the bearer token stretch goal, and the stub service.

- **Why this order.** The generated Orders client already exists, and the mocks let every slice A ticket be proved offline, so the first publish does not wait for a deployed stage. Each later slice follows the backend slice that makes its service testable.
- **Deferred, not dropped.** The boxes in the checklist below say which slice or "after slice E" takes each one, and the epics in Jira hold the same list. Work after slice E happens when it makes sense, not on a schedule.

## Checklist

The boxes are ticked slice by slice (see [Slices](#slices)): a box is ticked when its work is finished, whichever slice finishes it. The note in brackets says which slice takes it.

### Phase 0: Foundations and decisions

- [x] Repo skeleton, TypeScript strict, ESM, lint and format
- [x] Decision records: spec version, generator, generated-code strategy, facade strategy, auth, publish target, call shape
- [x] Generator spike (OpenAPI Generator `typescript-fetch` and `typescript-axios`, plus at least one TypeScript-native generator for comparison), with no default generator
- [x] ~~Java requirement handled if OpenAPI Generator is chosen (local, CI, and Docker fallback)~~ Not needed: the spike chose hey-api, which needs no Java (decision record 0002)

### Phase 1: Demo target

- [x] Contract agreed with the backend project: versioned specs (`<service>-service-v<N>.yaml`, a `v0` operational and a `v1` business spec per service) with stable `operationId` and `tag` values, a shared `Problem` schema, an `apiKey` security scheme, `GET /v0/version` on every service, and LaunchDarkly as the flag source
- [x] `npm run copy-specs` copies the specs from the sibling service checkouts into `specs/`
- [x] Specs copied in (v0.1.0 drafts first), validated, and reviewed as generator input (including name collisions across services)
- [ ] Stage manifest and API keys (`tests`, `admin`) available for `dev` and `prod`
    - [x] API keys: the retrieval script exists and the platform stack is deployed to `dev` and `prod` (the script was run for `prod` on 2026-11-28)
    - [ ] Stage manifest with base URLs per stage: waits for the backend's Phase 5 and for a service API kept up on a stage (the library reads it in slice E)
- [x] Stage readiness check across the three services, with a per-version spec check and an opt-in Aurora warm-up (the script is built and tested; its first live run waits for a service API kept up on a stage)
- [x] Local mocks so library work is never blocked on AWS (request and response behavior only, not the event-driven flows)
- [x] Backend's planned v1.1.0 (non-breaking) changes and its `v2` specs (added beside `v1`) mapped to their effect on generated clients

### Phase 2: Generation pipeline

- [x] `@hey-api/openapi-ts` as a dev dependency, pinned to an exact version, with one shared configuration (`openapi-ts.config.mjs`)
- [x] One generator run per spec, output to `src/generated/<service>-service-v<N>/` (decision record 0011)
- [x] `generate` script with check, generate, typecheck and swap steps (`npm run generate`)
- [x] `generate:check` that fails when committed output is stale (it runs as a CI step and as a test; the pre-push hook is Phase 5)
- [x] Determinism test: two runs, identical output
- [x] Several API versions of one service generated side by side (`<service>-service-v<N>.yaml`), proven with fixture specs (decision record 0013)
- [x] ~~Custom generator plugins only if the Phase 2 decision rule justifies them (default is none, decision record 0008)~~ Not needed: the facade and the transport hooks cover everything (ALP-33, decision record 0008)

### Phase 3: Client facade and configuration

- [x] Document the call shape: one request object in, `{ ok, status, headers, data }` out, no throw on HTTP error statuses (slice A). `docs/client-api.md` covers the call shape, the helpers and the client
- [x] Typed facade over generated API classes, no hand edits per endpoint (slice A, with an explicit registry that holds Orders only in `0.1.x`)
- [ ] Version segment in the facade (`testclient.ordersService.v1.orders.getOrder`, with `v0` for the operational routes) (slice A) and a per-version spec version check (slice C)
    - Done (ALP-33): the version segment, with its own request and response types for each version.
    - Left: the per-version spec version check (slice C).
- [ ] Environment config and selection, fed by the backend's stage manifest (slice A: a static config and a base URL override; slice E: the manifest)
    - Done (ALP-34): the stages with the `protected` flag, the selection order (`env` option, `TEST_ENV`, `dev`), the base URL variable `TESTCLIENT_<STAGE>_<SERVICE>_BASE_URL`, the static URLs of `local`, and clear errors.
    - Left: the stage manifest (slice E).
- [ ] Auth providers: static API key in `x-api-key` (the Storefront default), plus none, bearer, and custom function, with named caller types (`tests`, `admin`) (slice A: the static key and none, for the `tests` caller; slice D: the `admin` caller; after slice E: bearer and custom function)
    - Done (ALP-34): the provider function, the static key (header name configurable), `noAuth`, the default `tests` key from `TESTCLIENT_<STAGE>_TESTS_API_KEY`, and a key sent only on routes that need one.
    - Left: the `admin` caller (slice D), and the bearer provider and token caching (after slice E).
- [ ] Warm-up hook for services with cold dependencies (an idle Aurora database) (slice B)
- [ ] Feature flags: a pluggable read-only flag provider (static map, environment variable, LaunchDarkly), flags resolved once per run, and helpers that skip a test with a stated reason (decision record 0014) (slice D)
- [ ] Stretch: automatic bearer token acquisition and refresh (OAuth2 client credentials) when no API key is configured, built and tested against a mock OAuth2 server first (after slice E, optional)
- [ ] Middleware: correlation id, redacted logging, timeouts, opt-in retries (slice A: correlation id and timeouts; after slice E: redacted logging and retries)
    - Done (ALP-34): the correlation id on every request, and the timeout with a default and a per-call override.
    - Left: redacted logging and opt-in retries (after slice E).
- [ ] Protected-environment guard (slice A)
    - Done (ALP-35): the guard in the transport, the unlock by `TESTCLIENT_ALLOW_PROTECTED_WRITES=1` and `allowProtectedWrites: true` together, the loud log of an allowed write, and the startup message.
    - Left: the per-test marker (slice C) and the refusal in global setup (slices C and E).
- [x] Build to `dist/` with type declarations, a release workflow with a tarball dry run, the registry confirmed (decision record 0006), and the first `0.x` version published (slice A)
    - Done (ALP-37): the build to `dist/` with declarations, the tarball check from an empty project, and its CI step. Done (ALP-38): the registry confirmed (decision record 0006 is Accepted), the release workflow, `docs/publishing.md`, and `package.json` no longer private. The major and minor of a release are repository variables, the patch is the run number of the workflow, the workflow makes the tag, and a branch can publish a `-rc` release candidate. `0.1.9`, the first version, was published on 2026-12-02.
- [x] The release workflow creates the GitHub release, with notes that GitHub generates, together with the tag (slice A)
    - Done (ALP-38): the `github-release` job of `release.yml` does it, with a unit test. Its first run is the release that merging the ALP-38 clean-up pull request starts. A pull request skips that job, so that run is the first test of it.
- [ ] The release workflow publishes with npm trusted publishing and no token, before npm ends publishing with the current token in January 2027 (slice A, ALP-39)
- [ ] Unit tests for all of the above (with each slice, for the boxes it takes)

### Phase 4: Test authoring with vitest

- [ ] Vitest config: global setup, reporters, and the `smoke` and `full` project recipe for consuming projects (slice C: global setup and the `./testing` export; slice E: the recipe)
- [ ] Fixtures: client, unique ids, cleanup registry (slice C)
- [ ] Test data builders typed from generated models (slice C)
- [ ] Storefront-shaped examples that run offline against the spec-driven mocks, and against a deployed `dev` stage with no change to the file (Orders in slice A, customers in slice B, shipping in slice C)
    - Done (ALP-36): `tests/examples/storefront/orders.test.ts` with `getVersion`, `listProducts`, `createOrder` (and a repeat with the same key), `getOrder`, a 404 and a 403, run by `npm test`, and the steps to run it against `dev` in `docs/client-api.md`. It was run against a mock on a port set up as `dev`, and not against a deployed `dev` stage.
    - Left: `getHealth`, the customers and shipping examples, and a run against a deployed `dev` stage.
- [ ] Example suites against an in-process stub service: lifecycle, negative cases, pagination, auth, idempotency, cleanup proof, warm-up (the Storefront suites are written in the backend project) (after slice E: the stub service is deferred, and the first Orders examples run against the mocks in slice A)
- [ ] Example suites for API versions and feature flags, against the stub service, with a run summary of tests skipped for a flag (after slice E, with the stub service)
- [ ] Stretch: token refresh suite against a mock OAuth2 server (after slice E, optional)
- [ ] Proof that a removed or changed operation, a `v1` to `v2` migration, or a retired version fails at typecheck (after slice E)

### Phase 5: Spec-change workflow, CI, release

- [ ] `copy-specs` extended to copy the stage manifest, plus documented update steps (slice E)
- [ ] Breaking-change detection on spec changes, including an added or removed API version of a service (after slice E)
- [ ] CI: lint, typecheck, unit, generate-check and the example suites. The scheduled smoke run against `prod` belongs to the backend project, with a recipe in `docs/backend-setup.md` (slice E: the example consumer job and the recipe; after slice E: the spec pull request job)
    - Done: lint, format check, typecheck, `generate:check` (ALP-24), the unit tests, the Storefront examples against the mocks (ALP-36) and the package check (ALP-37) run on every pull request and push to `main`.
    - Left: the example consumer job and the recipe (slice E), the spec pull request job (after slice E), and the example suites against the stub service.
- [ ] Semver rules driven by spec diff, changelog entry per release (after slice E)
- [ ] Release workflow finished (next version from the spec diff, GitHub release from the changelog entry) and an example consumer project that installs the published package. The build and the first `0.x` publish are slice A (slice E: the example consumer; after slice E: the finished release workflow)
    - Done (ALP-38): the release workflow that slice A needs, with the major and minor set by hand in repository variables, the run number as the patch, a publish on every push to `main` that changes the package, and a GitHub release with generated notes.
    - Left: the example consumer (slice E), and the next version from the spec diff and the release notes from the changelog (after slice E).
- [ ] Generator upgrade workflow: separate pull requests, drift check on the hey-api version and `openapi-ts.config.mjs`, tooling entries in the changelog (after slice E)
- [ ] Scripted demo: v1.0.0, v1.1.0 (non-breaking), `v2` added beside `v1` (non-breaking for the library), then `v1` retired (breaking) (after slice E)

### Phase 6: Polish

- [ ] README with pipeline diagram and quick start (after slice E; slice A adds a short install section when `0.1.x` is published)
    - Done (ALP-38): the install section.
    - Left: the pipeline diagram and the quick start.
- [ ] Short demo recording or annotated transcript (after slice E)
- [ ] Measured claims (time to add an endpoint, hand-written vs generated lines) (after slice E)
- [ ] Repo hygiene, AWS teardown instructions (after slice E)
    - Done: the license file, the repository description and topics, and a secret scan of every pull request.
    - Left: the rest of the repo hygiene list in Phase 6, including the AWS teardown instructions.
