# Phase 3: Client Facade and Configuration

The generated code gives you one API class per spec tag. This phase wraps it so test authors write `testclient.ordersService.v1.orders.createOrder(...)`, switch environments with one variable, and cannot accidentally write to a protected environment.

This document is the detailed task list. The work is built in slices that follow the backend's, with the Orders service first (see [Slices in the roadmap](../ROADMAP.md#slices)). The table below says which slice takes each part, and a box is ticked in the slice that finishes it.

## Slices

| Part of this plan                                                         | Slice                                                                                                                      |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Call shape, errors and negative testing (`expectStatus`, `expectProblem`) | A                                                                                                                          |
| Facade over generated classes, versioned services                         | A, with an explicit registry that holds Orders only in `0.1.x`                                                             |
| The version check against `GET /v0/version`                               | C, in global setup                                                                                                         |
| Environments                                                              | A: static config, `TEST_ENV` and a base URL override per service. E: the stage manifest                                    |
| Auth                                                                      | A: the static key and none, for the `tests` caller. D: the `admin` caller. After E: bearer, custom function, token caching |
| Stretch: bearer token acquisition and refresh                             | After E, optional                                                                                                          |
| Transport and middleware                                                  | A: correlation id and timeouts. After E: redacted logging and opt-in retries                                               |
| Protected-environment guard                                               | A                                                                                                                          |
| Warm-up for cold dependencies, the 503 and `Retry-After` handling         | B                                                                                                                          |
| Feature flags                                                             | D                                                                                                                          |
| What the Storefront drafts need from the facade                           | A: response headers readable. B: the `Retry-After` helper and the 503. D: caller types in prose, the flag-off 404          |
| Build and publish                                                         | A, except the `./testing` subpath, which arrives with the helpers in C                                                     |

## Goals

- A single entry point that exposes every generated service, endpoint group, and operation with full type inference.
- No hand-written code per endpoint. Adding an operation to a spec adds it to the facade automatically.
- Environment, auth, and safety handled in one place, not in every test.
- A call shape that suits tests: one request object in, `{ ok, status, headers, data }` out, and no throw on HTTP error statuses (decision record 0010).
- The package can be built and published as `0.x` versions, so a project outside this repository can install it and the release path is proven early. A person sets the major and the minor in repository variables, and the release workflow sets the patch to its run number, until Phase 5 chooses them from the spec diff.

## Deliverables

| Deliverable                                                     | Location                                                                                                 |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Facade and service registry                                     | `src/client/facade.ts`, `src/client/services.ts`                                                         |
| Environment config                                              | `src/client/config.ts`, `config/environments.ts` (created in Phase 1 with base URLs only, extended here) |
| Auth providers                                                  | `src/client/auth.ts`                                                                                     |
| Fetch wrapper (middleware)                                      | `src/client/transport.ts`                                                                                |
| Call normalization and response type                            | `src/client/response.ts`                                                                                 |
| Protected-environment guard                                     | `src/client/safety.ts`                                                                                   |
| Feature flag providers and helpers                              | `src/client/flags.ts`                                                                                    |
| Public exports                                                  | `src/index.ts`                                                                                           |
| Build and packaging config                                      | `package.json` (`exports`, `files`, scripts), `tsconfig.build.json`                                      |
| Package check (tarball contents, empty-project install)         | `scripts/check-package.ts`, `tests/unit/pipeline/package.test.ts`, a CI step                             |
| Release workflow, with the version of a release                 | `.github/workflows/release.yml`, `tests/unit/pipeline/release.test.ts`                                   |
| Publishing guide (name, registry, `0.x` release steps, dry run) | `docs/publishing.md`                                                                                     |
| Unit tests                                                      | `tests/unit/client/`                                                                                     |
| API reference doc (including versioned services)                | `docs/client-api.md`                                                                                     |
| Feature flag guide                                              | `docs/feature-flags.md`                                                                                  |

## Public API shape

The public shape is `library.service.version.group.operation(request)`. Map it to the spec:

| Part             | Comes from                                                                                                                                                                                                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `testclient`     | the library's exported client                                                                                                                                                                                                                                                                                                                          |
| `.ordersService` | the service (one registry entry per service). The name comes from the spec file name without the version suffix, so `orders-service-v1.yaml` becomes `ordersService`                                                                                                                                                                                   |
| `.v1`            | the API version. It comes from the suffix of the spec file (`orders-service-v1.yaml`). `v0` is the reserved operational spec of each service. Every Storefront service is versioned. A spec file with no suffix has no version segment, which stays supported for services that are not versioned (decision record 0013). See Versioned services below |
| `.orders`        | the endpoint group (an OpenAPI `tag`, which becomes a generated API class)                                                                                                                                                                                                                                                                             |
| `.getOrder(...)` | the operation (`operationId`)                                                                                                                                                                                                                                                                                                                          |

The Storefront services give calls such as `testclient.customersService.v1.customers.createCustomer(...)`, `testclient.ordersService.v1.orders.createOrder(...)`, and `testclient.shippingService.v1.shipments.getShipment(...)`. The operational routes are on `v0`, in a group called `operations`: `testclient.ordersService.v0.operations.getVersion()` and, on customers, `testclient.customersService.v0.operations.getReadiness()`. The `Service` suffix avoids the awkward `testclient.customers.customers` reading when a service and its main tag share a name.

### Call shape (decision record 0010)

- **Inputs:** one request object per call. Path, query and header parameters and the body are named fields of that object, and the field names come from the generated request type. There are no positional parameters, so adding a parameter to an operation never shifts the meaning of existing arguments or breaks existing calls. An operation with no parameters takes no request.
- **Settings of one call:** an optional last argument, after the request, such as `{ timeoutMs: 5000 }`. It is not part of the request, so the request stays one object.
- **Return value:** `{ ok, status, headers, data }`. The type is a union discriminated by `ok` (true for 2xx). On success `data` is the operation's success model. Otherwise `data` is the parsed error body (the shared error schema), or text or `unknown` when the body is not that shape, as with API Gateway's own responses. Reading a success field directly needs narrowing: check `ok`, or use `expectStatus`, which returns the typed body. `expect(response.status).toBe(200)` works on any response.
- **Failures:** HTTP error statuses do not throw. A library error is thrown only when there is no HTTP response (a network error or a timeout), when the client is set up wrongly (an unknown environment, a service with no base URL, or a missing API key), or when the protected-environment guard blocks a write.

```ts
const found = await testclient.customersService.v1.customers.getCustomer({ customerId });
const customer = expectStatus(200, found); // typed body

const missing = await testclient.customersService.v1.customers.getCustomer({ customerId: 'unknown' });
expect(missing.status).toBe(404);
```

## Design

### Facade over generated classes

The generator (hey-api, decision record [0002](../decisions/0002-generator.md)) emits one class per tag in each spec's folder. The class is named after the tag with no suffix (`Orders`, `Products`, `Operations`, see [0011](../decisions/0011-naming-across-services.md)), and its methods are static and named by `operationId`. A method takes the parameters as one flat object and an options object, and sends the request through the `client` of its folder. Each folder has its own copy of the runtime and its own `client` (exported by `client.gen.ts`), configured with `setConfig({ baseUrl, headers, fetch })`, with `interceptors` for request, response and error hooks. A call can also pass its own `client`, and `throwOnError` is false by default. A result is `{ data, error, request?, response? }`, and `response` is missing when there was no HTTP response. The facade holds one client per service version, passes it to the static methods, and exposes the classes by lower-cased tag name.

The facade is step 2 of the Phase 2 decision rule for shaping generated output, and the transport hooks below are step 3. Use them before reaching for a custom generator plugin.

- [x] Registry: one entry per service, with a line per version that names the generated module and the runtime of its folder (`ordersService: { v0: version(ordersServiceV0, ordersServiceV0Runtime), v1: version(ordersServiceV1, ordersServiceV1Runtime) }` in `src/client/services.ts`, with the namespace imports above it). The imports are static, because `testclient.ordersService.v1.orders.getOrder(...)` is not asynchronous. Slice A uses this explicit registry, so `0.1.x` has Orders only, and the build includes only the registered services (decision record 0004). Auto-discovery from `src/generated/*`, where the folder name gives the service and the version, can replace it later.
- [x] Mapped types so the facade is fully typed with no codegen of its own: take the exported classes of the generated module (its `index.ts` exports `Orders` and `Products`, for example), lower-case the first letter of each name, and map every static method to the call shape above (the generated flat parameters and options become one request object in, a response object out). The `expectTypeOf` tests are in `tests/unit/client/facade.test.ts`.
- [x] Call normalization: a runtime wrapper around each generated method calls it with the version's `client` (and `throwOnError: false`, the default), and turns the generated result into `{ ok, status, headers, data }` without throwing on HTTP statuses. When the result has no `response`, there was no HTTP response (a network error or a timeout), and the wrapper throws the library error. The hand-written code lives in the wrapper, never per endpoint.
    - The wrapper is `callOperation(client, invoke)` (ALP-32), which does not know any service. The facade applies it to every static method of every registered class at run time (ALP-33). A generated method declares `(parameters, options)`, or `(options)` when the operation has none, and the facade tells them apart by the number of declared parameters. Anything else stops with a clear error, so a generator change shows up at once.
- [x] Lazy construction: a client is created on first access and shared by every class of one service version in one environment.
- [x] Result: adding an operation or a tag to a spec, regenerating, and rebuilding makes it appear in autocomplete with no facade edits. Adding a whole service is its registry entry.

### Versioned services

Every Storefront service is versioned (decision record 0013, written in Phase 2). The version is a segment between the service and the group, taken from the spec file name, so `orders-service-v1.yaml` gives `testclient.ordersService.v1`. `v0` is the reserved operational spec of each service, with the health, version and (customers only) readiness operations. The API version is not the spec's `info.version` and not the package version (decision record 0012): those change over time, while API versions coexist. The Storefront adds `/v2` next to `/v1` in its Phase 5, so until then only the fixtures (a small stub service with `v0`, `v1` and `v2` specs) show two business versions side by side.

```ts
await testclient.ordersService.v0.operations.getVersion(); // operational: which spec versions the service serves
await testclient.ordersService.v1.orders.getOrder({ orderId }); // business, version 1
await testclient.ordersService.v2.orders.getOrder({ orderId }); // business, version 2 (once the backend ships it)
```

- [ ] The registry derives the service and its versions from the spec file names (`<service>-service-v<N>.yaml`). Adding a version is dropping in a spec file and regenerating, with no per-version code. A spec file with no suffix is a service with no version segment, kept for fixtures and for services that are not versioned.
    - Done (ALP-33): the registry is explicit. It is written by hand with the names of the spec files, and a new version is one line in it.
    - Left: deriving it from `src/generated/*`, and the form with no suffix.
- [x] Mapped types add the version segment for a versioned service. Each version carries its own request and response types, so a field that exists only in `v2` is a type error on `v1`, and `.v3` on a service with two versions is a type error.
- [ ] One generated `client` per service, version and environment, configured with `setConfig`. All versions share the service's base URL by default, because the version is part of the path in the spec, and config can override a base URL for one version.
    - Done (ALP-33): one client per service version, made on first use with `createConfig` (the same options `setConfig` takes, on a new client, so two `createClient` calls share nothing). All versions of a service share its base URL.
    - Left: the environment, and the base URL override for one version (ALP-34).
- [ ] Auth, the protected-environment guard, logging, timeouts and the warm-up hook apply to every version of a service the same way, with per-version overrides only where config sets them.
    - Done (ALP-34, ALP-35): auth, the correlation id, the timeout and the guard apply to every version of a service the same way, through one interceptor on each client.
    - Left: logging, the warm-up hook (slice B), and per-version overrides.
- [ ] A clear error when a version is unknown at run time (for example a version named in a base URL override), listing the versions that exist.
    - Done (ALP-33): an unknown version is a type error.
    - Left: the run-time error, which matters once a version can come from config (ALP-34).
- [ ] **Version check.** The readiness check and global setup compare each entry of `specVersions` (from `GET /v0/version`) with the `info.version` of the spec whose file suffix matches the key. They match by suffix, never by the major of `info.version`, because the 0.x business drafts use `/v1`. A prefix that the service serves but the library has no spec for, or the other way round, is reported.
- [x] No `latest` alias: `v0` is operational, so "the highest version" is ambiguous, and a test names the version it exercises.
- [ ] Unit tests with the fixture specs and the stub service: both business versions are callable and reach their own paths, `expectTypeOf` shows different request types per version, a spec with no suffix has no version segment, an unknown version fails clearly, and the version check reports a missing or extra prefix.
    - Done (ALP-33): `v0` and `v1` of Orders reach their own paths and do not share a client, and an unknown version and an operation of another version are type errors. Two business versions of one service with different request types wait for the fixture specs and the stub service.
    - Left: the no-suffix form, the run-time error and the version check.

### Environments

- [x] A config file maps `{ environment: { service: baseUrl } }` plus a flag per environment (`protected`). `prod` is flagged `protected`. `dev` is not.
    - Done (ALP-34): `config/environments.ts` has the URLs and `stageSettings` with `protected`. The names of the services in it come from the spec file names, and the registry maps its camel-case names to them.
    - There is no `allowWrites` flag (ALP-35). The unlock of writes is a variable and an option, because a flag in a checked-in file would be a third way to open `prod` by accident.
- [ ] Base URLs normally come from the backend's stage manifest (service names, base URLs per stage, secret names, deployed spec versions), loaded at startup. A checked-in static config is the fallback when the manifest is unavailable, which is the case until the backend publishes it (its Phase 5). The `dev` stage is recreated on every backend pull request run, so its URLs change each time: read the manifest at the start of every run and never cache URLs between runs.
- [x] Selection order: explicit `createClient({ env })` argument, then `TEST_ENV` environment variable, then a default (`dev`).
- [x] Base URLs can be overridden per service by environment variable for ad hoc targets (for example a local mock or a preview deployment). The variable is `TESTCLIENT_<STAGE>_<SERVICE>_BASE_URL`, such as `TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL`.
- [x] Clear error when an environment or service is unknown, or not currently deployed (for example `dev` outside a backend pull request run), listing the valid options.

### Auth

- [x] An auth provider is a function `(context) => headers | Promise<headers>`, so any scheme fits. The context is `{ stage, caller, service }`, and the provider runs only for a route that needs a key.
- [ ] Built-ins: static API key (header name configurable, default `x-api-key`, which is what the Storefront backend uses), none, bearer token from an environment variable, and a custom async function (for fetching a token). Automatic bearer token acquisition and refresh is the stretch goal described below.
    - Done (ALP-34): the static key and none. Any function is a provider already.
    - Left: the bearer token from an environment variable (after slice E).
- [ ] Token caching with expiry for the custom-function provider, so tests do not fetch a token per request. A static API key needs no caching.
- [ ] Per-service and per-environment overrides.
- [ ] **Named caller types.** The backend issues separate keys for `tests` and `admin` (and `services`, which tests should never use). Config maps a caller type to a secret per environment, with `tests` as the default. A test that needs admin behavior, such as advancing a shipment through the simulation endpoint, asks for an admin client explicitly, for example `testclient.as('admin').shippingService.v1.simulation.advanceShipment(...)`. An admin client is created only on request, so ordinary tests never hold admin credentials.
    - Done (ALP-34): the `caller` option exists with `tests` only, and `services` and `admin` are refused with a clear error.
    - Left: the `admin` caller and `as('admin')` (slice D).
- [x] Secrets come from environment variables or the test runner's secret store, never from files in the repo. Keys are retrieved after deploy by the backend's key retrieval script and are never printed. Environment variables are named `TESTCLIENT_<ENV>_<CALLER>_API_KEY` with the environment and caller type in upper case, for example `TESTCLIENT_DEV_TESTS_API_KEY` and `TESTCLIENT_PROD_ADMIN_API_KEY` (`TESTCLIENT` follows the placeholder library name). A local untracked `.env` file may set them, and the library reads `process.env` only, so the runner loads the file. The `services` caller type is not supported: the library never loads that key.

### Stretch: bearer token acquisition and refresh

Real services usually use bearer tokens, not API keys. When no API key is configured for a caller but a token source is, the library gets a token itself, caches it, and refreshes it, so tests never handle tokens by hand. This is a **stretch goal**. The baseline with API keys is complete without it, and the deployed Storefront demo keeps using API keys.

**Provider selection** (per service, per environment, per caller type):

1. An explicit provider in config wins.
2. Otherwise a configured API key is used.
3. Otherwise, if a token endpoint and client credentials are configured, the token provider is used.
4. Otherwise fail at startup with a message listing what is missing. Never fall back to sending no credentials, except for a provider explicitly set to `none`.

**Token flow:** OAuth 2.0 client credentials. The library posts the client id and secret (plus an optional scope or audience) to the token endpoint and reads `access_token`, `expires_in`, and `token_type` from the response.

- [ ] Config per caller type: token endpoint (or an OIDC discovery URL), client id and client secret from environment variables or the secret store, optional scope and audience. The stage manifest may carry the token endpoint and the secret names, never the secrets.
- [ ] In-memory cache keyed by environment, caller type, and scope. Tokens are never written to disk.
- [ ] **Proactive refresh:** treat a token as expired a safety margin before `expires_in` elapses (for example 60 seconds, configurable), to cover clock skew and request latency.
- [ ] **Single flight:** concurrent requests that find an expired token share one in-flight token request.
- [ ] **Reactive refresh:** if a call returns 401 with a token the cache believed valid, force a refresh and retry once. A 401 means the request was not processed, so the retry is safe for every method. Never loop.
- [ ] "Refresh" under client credentials means requesting a new token, because this grant normally returns no refresh token. If a flow does return a `refresh_token`, use the refresh grant first and fall back to a new token request. Treat that as a stretch within the stretch.
- [ ] If `expires_in` is missing, read the `exp` claim from the token payload only to schedule the refresh. Never verify or trust tokens client-side. The server does that.
- [ ] Failure handling: unreachable token endpoint, rejected client credentials, and malformed responses each produce a clear library error naming the caller type and environment, without the secret or token. Retry with backoff for network errors only, with a cap.
- [ ] Logging and redaction: tokens, client secrets, and the `Authorization` header never appear in logs. Extend the redaction tests to cover them.
- [ ] Admin credentials are requested only when an admin client is created, and the protected-environment guard still applies.
- [ ] Global setup acquires tokens up front (Phase 4), so token problems show before the first test.

**Where tokens could come from.** The library only needs an OAuth2 client-credentials token endpoint. Which provider issues the tokens, and any authorizer the backend's APIs would need, are backend decisions outside this library's scope. Cost is the open question, so the options are listed with it:

| Option                                                                                                       | Cost                  | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mock OAuth2 server inside the tests (for example the `oauth2-mock-server` npm package)                       | Free                  | Supports client credentials and refresh grants, starts in-process from a test, and lets you change token expiry and claims before signing, which makes expiry and refresh easy to test. Its tokens cannot be verified against a real issuer, so this proves the library, not a backend. Recommended for building and testing this feature                                                                                                                                                                                                                                                 |
| Keycloak (or similar) in Docker on your machine                                                              | Free                  | A realistic identity provider for local demos. Heavier to run and not part of a hosted demo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Amazon Cognito user pool with a resource server and client credentials                                       | Small, but not zero   | When checked in late October 2026, M2M token requests were charged per successful token response (the pricing page example is $0.00225 per request in US East), with no free tier for token requests and no monthly charge per app client (that charge was removed in November 2025). A pool with no end users stays within the free monthly active user tier. With in-memory caching a test run requests only a couple of tokens, so a demo should cost cents. Check current pricing and keep the budget alarm. It also means the backend must add a Cognito authorizer to its REST APIs |
| Another hosted identity provider that supports client credentials (for example Microsoft Entra ID)           | Check current pricing | Limits and terms change, so check before relying on one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A small token endpoint you write yourself (a Lambda that signs short-lived tokens, plus a Lambda authorizer) | Pennies               | Works for a demo, but it is hand-rolled auth. Label it demo-only and never present it as a pattern to copy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Keep API keys on the deployed demo and show bearer tokens only against the mock server                       | Free                  | The least effort, and it still demonstrates the library capability                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

**Recommendation:** build and test the token provider against the mock server. Decide later, as a separate optional step, whether to wire a real identity provider into the backend. That choice belongs to the backend project, because it would need a token issuer and a matching authorizer. Record it in decision record 0009 if it is ever made.

**Stretch tasks:**

- [ ] Implement the token provider with the cache, safety margin, single flight, and reactive refresh.
- [ ] Unit tests with a fake `fetch` and vitest fake timers: token reuse, refresh before expiry, single flight under concurrency, one retry on 401 and then failure, rejected credentials, missing `expires_in`, and redaction.
- [ ] Integration tests against an in-process mock OAuth2 server and a small stub API that validates bearer tokens: a short token lifetime forces a refresh mid-run, and a revoked token forces a reactive refresh.
- [ ] Give the stub API a tiny spec of its own with a bearer (`http`) security scheme, so the full path from spec to generated client to token-bearing call is exercised.
- [ ] Document the configuration and the options table in `docs/auth.md`.
- [ ] Optional: wire a real identity provider into the backend, run one manual end-to-end test, and record the cost you observed.

**Stretch acceptance criteria:** with no API key configured and a token endpoint configured, the example tests run against the stub API using bearer tokens that refresh automatically. No token or secret appears in logs. The baseline API key flow behaves the same with the feature present or absent.

### Transport and middleware

The `client` of each generated folder is the hook for a custom transport: its config takes a custom `fetch`, and `client.interceptors` has request, response and error hooks. Use them, not a fork of the runtime, because the generated folders are never edited by hand ([0003](../decisions/0003-generated-code-in-git.md)). The transport ticket confirms the exact option names against the generated runtime.

- [ ] **Correlation id** header on every request, logged so a failing test can be matched to backend logs.
    - Done (ALP-34): the header on every request (a UUID, or the one the caller set), in `TestClientError.correlationId` and in the failure message of `expectStatus` and `expectProblem`, which falls back to the id the request was sent with when the response has none.
    - Left: logging it, which comes with redacted logging (after slice E).
- [ ] **Logging** of method, path, status, and duration, with auth headers and configured fields redacted. Quiet by default, verbose with an env var.
- [x] **Timeouts** with a sensible default and a per-call override. The default is 30 seconds and the override is `{ timeoutMs }` as the last argument of a call. Per-service defaults come with the warm-up hook (slice B).
- [ ] **Retries** off by default. When enabled, retry only network errors and 502, 503, 504 on idempotent methods, with a cap, and log every retry so it never hides a real problem. The warm-up call has its own bounded retry rule (see Warm-up).
- [x] **Safety guard** (below) runs first in the chain. It is the first step of the request interceptor (ALP-35).

### Errors and negative testing

Generated clients usually throw on non-2xx responses. This library does not (decision record 0010), because a 404 or 409 is an expected outcome in a negative test.

- [x] A call returns `{ ok, status, headers, data }` for every HTTP response, success or error. It throws a library error only when there is no HTTP response: a network error, a timeout, or the protected-environment guard blocking a write.
    - Done (ALP-32, part 1): the wrapper `callOperation` returns `{ ok, status, headers, data }` and throws `TestClientError` for a network error, a timeout or an abort.
    - Done (ALP-34): a client from `createClient` times out after 30 seconds by default, and the timeout is the library error.
    - Done (ALP-35): the guard blocking a write throws the same error.
- [x] Provide `expectStatus(status, response)` and `expectProblem(response, matcher)` helpers (Phase 4 uses them). Both also accept the pending call, so `await` is optional. `expectStatus` returns the typed body, and a mismatch fails with a message that includes the request summary, status, error body, and correlation id. Asserting a 404 or 409 is one line. For a 2xx status the body is typed as the success model, and for any other status it is `unknown`, because an error body is a `Problem` only when a service made it (`expectProblem` reads it).
- [x] The library error type for thrown failures carries the request summary and correlation id. It has no status, because there was no response.
- [x] Cope with responses produced by API Gateway itself (a missing or invalid key returning 403, throttling returning 429). The backend customizes these to the shared error shape, but `data` must still handle a plain gateway body, typed as text or `unknown` and not as the shared error schema.

### Warm-up for cold dependencies

The customers service uses an Aurora Serverless v2 database that can pause when idle. The first request after a pause typically takes about 15 seconds, and 30 seconds or more after a long idle period. The API Gateway integration timeout is 29 seconds by default, and API Gateway returns a 504 when it is exceeded, so a long resume could surface as a 504. The backend's intended design is for the readiness Lambda to give up before the gateway does and return a 503 in the shared error shape, so the library treats both 503 and 504 as "retry". What API Gateway returns if the readiness Lambda times out before the gateway does is unverified, and the retry rule handles it the same way. The backend has not settled whether `prod` may pause at all (its ADR 0007), so the library always plans for a cold first call.

- [ ] An optional per-service `warmup` hook (a call to a readiness operation: `testclient.customersService.v0.operations.getReadiness`, which needs a key and touches the database) that global setup runs before the `full` project, never before `smoke`. It retries on 503 and 504 within an overall time budget of roughly 60 to 90 seconds (a budget, not an attempt count, to cover a resume of 30 seconds or more), honoring a `Retry-After` header in seconds when present, with at least 1 second between calls (the spec allows `Retry-After: 0`). The backend has put the header in the spec, on the 503 of every customers route (BEP-31), but a response can still lack it (it is not in the generated types, and a 504 may come from the gateway), so the hook works without it. A cold database then reads as a slow start and not a failure. This is the only place the library retries on those statuses by default.
- [ ] Per-service default timeouts, with a longer allowance for the first call to customers.
- [ ] Retries stay off by default. Warm-up is the intended fix, not blanket retries. Nothing calls the readiness operation on a schedule, because that keeps the database awake, so scheduled `smoke` runs skip warm-up.

### Feature flags

Behavior that sits behind a feature flag differs by environment. A test written for the new behavior fails, or passes for the wrong reason, where the flag is off. The library lets a test ask for a flag, and skip with a stated reason when the flag is in the wrong state (decision record 0014, written in this phase).

The Storefront uses LaunchDarkly, with two environments, `dev` and `prod`. The backend exposes **no endpoint** for flag state, so the library reads it from LaunchDarkly itself, through a provider. The Storefront's flags are plain booleans with no targeting rules, so a flag's state is its environment's `on` value. The library only reads flags and never writes one: every backend pull request run shares the `dev` environment, and the library's runs are not coordinated with them. The backend documents flag-gated behavior in the spec as a response (for example `advanceShipment` returns 404 with a `Problem` when the simulation flag is off), so a test can assert the documented response for whichever state the flag is in. Flag keys are decided in the backend's Phase 1, so the names below are illustrative.

```ts
test('advancing a shipment depends on the simulation flag', async ({ api, flags }) => {
    const response = await api.as('admin').shippingService.v1.simulation.advanceShipment({ shipmentId });
    expect(response.status).toBe(flags.isEnabled('shipment-simulation') ? 200 : 404);
});

test('express shipping is offered', async ({ api, flags }) => {
    flags.require('express-shipping'); // skips with a reason when the flag is off in this environment
    // ...
});
```

- [ ] A flag provider is a function `(flag, context) => boolean | Promise<boolean>`, where the context holds the environment and caller type. Providers are read-only.
- [ ] Built-ins: a static map per environment in the config (the default, and what the stub service uses), an environment variable override named `TESTCLIENT_FLAG_<NAME>` for ad hoc runs, a **LaunchDarkly provider**, and a custom async function for any other source.
- [ ] The LaunchDarkly provider reads a flag's state from the LaunchDarkly REST API with a read-only API token (the Reader role should be enough, and the backend confirms it when the token is created). The token comes from an environment variable, is never printed or logged, and is redacted like the other secrets. The project key, the environment key per stage and the flag keys come from config, fed by the backend's hand-off doc. It takes the environment's `on` value, and fails with a clear message for a flag that has targeting rules or is not a boolean, because it supports only the simple flags the Storefront uses. It retries only on rate limiting, with a cap. Check the endpoint and field names against the current LaunchDarkly documentation when building it. Whether REST calls count against the free plan's connection limits is unverified, so check it before relying on it.
- [ ] Flags are resolved once in global setup (Phase 4) and cached for the run, never once per test. The startup message lists the resolved flags for the selected environment.
- [ ] A flag the provider does not know is an error naming the flag and the environment, not a silent "off". A flag declared optional in config may default to off.
- [ ] Helpers: `flags.isEnabled(name)`, `flags.require(name)` and `flags.requireOff(name)`, which skip the test with a reason. Flag names are a union type declared in the config, so a typo fails at typecheck.
- [ ] Skips are visible. The run summary lists the tests skipped because of a flag, grouped by flag, so a flag that quietly disables a whole suite shows up.
- [ ] No flag writes. A provider has no `set`, and nothing in the library changes a flag's state.
- [ ] Document the providers, the helpers and the skip reporting in `docs/feature-flags.md`.

### What the Storefront drafts need from the facade

These come from the spec review in ALP-12 (see the review section of [backend-contract.md](../backend-contract.md#review-of-the-drafts-as-generator-input-alp-12)). The generator does not cover them.

- [ ] **Response headers.** The generated types describe bodies only, so `Retry-After` (seconds, on the 503) and `Location` (on the 201 of `createCustomer`, `addAddress` and `createOrder`) have no type. The `headers` of a call result are read at run time. Provide a small helper for `Retry-After`, which warm-up uses, and keep `Location` available to tests.
    - Done (ALP-32): every call result has the response `headers`, so `Location` is available.
    - Left: the `Retry-After` helper (slice B).
- [ ] **A flag-off 404 looks like an unknown id.** `advanceShipment` answers 404 with the same `Problem` and problem `type` whether the simulation flag is off or the shipment does not exist, and the API does not report the flag. A flag-aware test reads the flag state first and uses a shipment that exists, as in the example above.
- [ ] **Caller types are in prose.** The specs say in text that `advanceShipment` and a `listOrders` call without `customerId` need the `admin` key. No machine-readable field says which key a route takes, so the test or the config chooses the caller type (`api.as('admin')`).
- [ ] **`specVersions` is a string map.** Its keys are not typed, so the version check compares them with the spec file suffixes at run time (ALP-13).
- [ ] **Every customers route can answer 503.** Since customers `v1` 0.2.0 (BEP-31) each business route documents the shared 503 with `Retry-After`, so the error type of a customers call includes it. The facade passes it through like any other status, and only warm-up and the opt-in retries act on it.

### Protected-environment guard

Integration tests that can point at any environment need a seatbelt.

- [x] Environments flagged `protected` (`prod` is flagged by default) allow only safe methods (GET, HEAD, OPTIONS) by default.
- [ ] Writes to a protected environment require an explicit opt-in that is hard to set by accident (for example both an environment variable and a per-test marker), and are logged loudly.
    - Done (ALP-35): the opt-in is the variable `TESTCLIENT_ALLOW_PROTECTED_WRITES=1` and the option `allowProtectedWrites: true`, and both are needed. Every write that it allows is logged as a warning.
    - Left: the per-test marker, which arrives with the fixtures (slice C).
- [x] The guard lives in the transport layer, so it applies to every call and a test cannot bypass it. It decides by the stage, so a `prod` base URL given to another stage is not recognized.
- [x] Startup message states which environment is targeted and whether it is protected. `createClient` prints it once per client (ALP-35). The global setup message (slice C) is separate.
- [x] Unit tests prove a write to a protected environment is blocked before any network call.

### Build and publish (`0.x` releases)

The package is published from slice A, as `0.x` versions, so publishing is exercised long before v1.0.0 and the backend project can adopt the package as soon as the services it tests are deployed. Phase 5 adds the spec-diff version rules, the changelog and the example consumer on top of this.

- [x] Build to a `dist/` folder with type declarations, including the generated clients of the registered services. Choose a build tool you can explain (plain `tsc` or a bundler such as tsup). `package.json` `exports` for the main entry. The `./testing` subpath and the `vitest` peer dependency arrive with the helpers in Phase 4. (ALP-37: plain `tsc`, `tsconfig.build.json`, `rewriteRelativeImportExtensions`, see [docs/publishing.md](../publishing.md).)
- [x] Confirm the registry in decision record 0006 (public npm or GitHub Packages), checking name availability, install friction, provenance support and cost at that time, and set the record's status to Accepted. Remove `"private": true` only in the pull request that does the first publish. (ALP-38: the record is Accepted with the facts of 2026-12-01 and 2026-12-02, `"private": true` is removed and `package.json` is at `0.1.0`.)
- [x] Release workflow (`release.yml`): started by a push to `main` or by hand, it builds, runs lint, format check, typecheck, the unit tests and `generate:check`, then publishes with provenance if the registry supports it, and tags the commit. Registry credentials are repository secrets, never in files.
    - Done (ALP-38): `.github/workflows/release.yml`, with unit tests. Every run publishes, except on a pull request to `main`, which ends with `npm publish --dry-run`. A push to `main` that changes the package or the workflow, or a run by hand on `main`, publishes the final version, and a second job creates the GitHub release and its tag. A run by hand on any other branch publishes a public release candidate (`0.1.35-rc`, npm tag `rc`, no git tag). The token is the repository secret `NPM_TOKEN`, given to the publish step alone. The dry run passed on the ALP-38 pull request. A publish started by a push to `main` first runs when the ALP-38 clean-up is merged.
    - Done (ALP-38): the first publish, run by hand on `main`, published `0.1.9` with provenance and tagged `v0.1.9` (2026-12-02).
- [ ] Switch the release workflow to npm trusted publishing, which needs no token (ALP-39). npm ends publishing with the current token in January 2027. It comes after the first publish, because the setting is made on a package that exists.
- [x] Versions: a person sets the major and the minor (the repository variables `MAJOR_VERSION` and `MINOR_VERSION`), and the release workflow sets the patch to its run number (`0.1.35`) and tags `v0.1.35`. A branch publishes a release candidate (`0.1.35-rc`) to try a change before it is released. While the major version is `0`, a breaking change may come in a minor version. Release notes come from GitHub until Phase 5 writes them from the changelog.
    - Done (ALP-38): the rule, the workflow that applies it, and `docs/publishing.md` with the steps.
    - Done (ALP-38): `0.1.9` is published and tagged `v0.1.9`, with release notes written by hand. No release candidate has been published yet.
- [x] The release workflow creates the GitHub release, with notes that GitHub generates, together with the tag (slice A)
    - Done (ALP-38): the `github-release` job of `release.yml` does it, with a unit test. Its first run is the release that merging the ALP-38 clean-up pull request starts. A pull request skips that job, so that run is the first test of it.
- [x] Dry run first: `npm pack` and inspect the tarball before the first real publish. It must hold built output and type declarations, with no secrets, `.env` files, `TODO.md`, test output, scratch folders or generator inputs. Published versions cannot be fully taken back.
    - Done (ALP-37): the script and the unit test that list the files of `npm pack --dry-run` and refuse anything but built output, declarations, `package.json`, the license and the README, and the clients of unregistered services.
    - Done (ALP-38): the workflow ends with `npm publish --dry-run` on a pull request, and `docs/publishing.md` says what to look for in the tarball.
    - Done (ALP-38): the maintainer looked at the tarball before the first publish. The published `0.1.9` holds 95 files: built output, declarations, `package.json`, the license and the README.
- [x] A check that the packed tarball works from outside the repository: install it into an empty project and typecheck one call such as `testclient.ordersService.v0.operations.getVersion()`. (ALP-37: `npm run check:package`, a CI step. It also runs the call.)
- [x] `docs/publishing.md`: the package name, the registry, how to cut a `0.x` release, how to run the dry run, and how a project installs a version. (ALP-37: what the package holds, the build and the check of the package. ALP-38: the name, the registry, the release steps, the dry run, how a project installs a version, what to do if the publish fails, and the switch to trusted publishing.)
- [x] Hand-off: after the first publish, tell the backend project the package name, how to install it and which version to use. Until it adopts the package, its suites keep calling the API with plain `fetch`. (ALP-38: a comment on BEP-55, the backend's ticket for adopting the package, on 2026-12-02.)

## Tasks

- [x] Document the call shape (decision record 0010) in `docs/client-api.md`. The facade and config sections are added as they are built.
- [x] Implement config loading and environment selection.
- [ ] Implement auth providers (static API key first), caller types, and token caching for custom providers.
    - Done (ALP-34): the provider function, the static key, `noAuth` and the `tests` caller.
    - Left: the `admin` caller (slice D), and token caching and the bearer provider (after slice E).
- [ ] Implement the warm-up hook and the stage manifest loader.
- [ ] Stretch: implement automatic bearer token acquisition and refresh (see the stretch section above).
- [ ] Implement the transport wrapper with correlation id, logging, timeout, optional retry, and the guard.
    - Done (ALP-34): the correlation id and the timeout, in `src/client/transport.ts`, with the auth step.
    - Done (ALP-35): the guard, in `src/client/safety.ts`, run first by the transport.
    - Left: logging and retries (after slice E).
- [x] Implement the facade with mapped types and call normalization, and a typed `createClient` for custom setups. (`createClient` took the base URLs, headers and a `fetch` in ALP-33. The environment selection and the default `testclient` export came with ALP-34.)
- [ ] Add the version segment (every Storefront service is versioned) and the per-version spec version check. Decision record 0013 is written in Phase 2.
    - Done (ALP-33): the version segment. Left: the per-version spec version check (slice C).
- [ ] Implement the feature flag providers (static map, environment variable, LaunchDarkly, custom function) and helpers, and write decision record 0014.
- [x] Export a ready-to-use default client for the common case. (`testclient`, built from `TEST_ENV` on first use.)
- [x] Build the package, confirm the registry, add the release workflow and publish the first `0.x` version (see Build and publish above).
    - Done (ALP-37): the build, the tarball check and the CI step. Done (ALP-38): the registry is confirmed, the release workflow and `docs/publishing.md` are written, and `0.1.9` is published.
- [ ] Write unit tests using a fake `fetch`, covering: environment selection order, unknown environment errors, each auth provider, token caching, redaction, retry rules, the guard, call normalization (HTTP error statuses do not throw), thrown transport errors, the facade's lazy construction, versioned services, and the flag providers (known and unknown flags, one lookup per flag per run, the LaunchDarkly provider against a fake `fetch` including rules it does not support, and the token never appearing in output).
    - Done (ALP-32): call normalization (HTTP error statuses do not throw), thrown transport errors (network, timeout, abort), and the helpers `expectStatus` and `expectProblem`.
    - Done (ALP-33): the facade's lazy construction and versioned services (`v0` and `v1` reach their own paths and share nothing).
    - Done (ALP-34, part 2): the correlation id on every request, the timeout (default, per client and per call, and a bad value), the id in the library error and in the failure message, and the per-call settings types.
    - Done (ALP-34, part 1): environment selection order, an unknown environment, the base URL options and the variable, a stage with no URL, the key header on a protected route and not on an open one, a missing key, the key never in an error, and the default client.
    - Done (ALP-35): the guard (a write to `prod` is blocked before any network call, a read passes, a write passes only with both parts of the unlock and is logged, `dev` and `local` are not affected, and the message names the stage and the unlock and holds no key), and the startup message.
    - Done (ALP-37): the contents of the tarball (built output and declarations only, no unregistered client, no stray file).
    - Done (ALP-38): the version of a release and a release candidate, when the release workflow publishes and when it only dry-runs, its guards, and the GitHub release it creates.
    - Left: the rest of the list, with each ticket that builds it.
- [x] Add a type-level test (for example with `expectTypeOf` in vitest) confirming that `testclient.ordersService.v1.orders.createOrder` accepts the generated request type and returns the response object, with `data` typed from the generated models and narrowed by `ok`.

## Acceptance criteria

- A test can call any generated operation through `testclient.<service>.<group>.<operation>()` with full autocomplete.
- Adding an operation to a Storefront spec (for example the planned `getOrderTimeline` in v1.1.0) and regenerating makes it available with zero facade edits.
- Switching `TEST_ENV` changes the target for every call.
- Every versioned service is callable as `testclient.<service>.v1.<group>.<operation>()` (and `.v0` for the operational routes, and `.v2` once it exists), each version with its own types.
- A test that requires a feature flag is skipped, with a reason, when the flag is off, and the unknown-flag and skip-reporting cases are covered by unit tests.
- A write against a protected environment is blocked by default and covered by a unit test.
- Unit tests for config, auth, transport, and the guard pass in CI without network access.
- A `0.x` version is published by the release workflow. The dry run showed only built output and declarations, and an empty project that installs the package typechecks a call such as `testclient.ordersService.v0.operations.getVersion()`.

## Risks and notes

- **Publishing something private, or something broken.** A published version is public and cannot be fully taken back. Use the dry run, and prefer a registry-side check from an empty project before telling anyone to adopt a version.
- **A version that is not the one in the repository.** The workflow builds the version from the repository variables and its run number and does not commit it, so `package.json` says nothing about what was published. The tag is the record of what was published. The workflow makes the tag itself, after the publish, so the two cannot differ.

- **Type gymnastics.** Mapped types over generated modules can get complicated. Keep them small, tested with `expectTypeOf`, and fall back to a one-line-per-group registry if inference becomes brittle.
- **Hiding too much.** A facade that swallows status codes or headers makes negative tests painful. The response object always carries the status and headers, so negative tests never need a separate raw call.
- **Secrets in logs.** Redaction needs tests, because a leaked API key in CI output is a real incident.
- **Retry masking flakiness.** Retries are off by default for a reason. If they are on, surface the retry count in the test output.
