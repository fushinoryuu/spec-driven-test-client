# Client API

How a call works in this library, and what it returns. The design is decision record [0010](decisions/0010-call-shape.md).

This page grows with the slices (see [the roadmap](ROADMAP.md#slices)). Today it covers the client (`createClient`, with the services, versions, groups and operations of the Orders service), the environment and the API key, the default `testclient` client, the correlation id and the timeouts, the protected-environment guard, the call shape, the helpers `expectStatus` and `expectProblem`, and the first Storefront examples.

## The client

`createClient` gives the client of the services in the package. A call reads as `client.<service>.<version>.<group>.<operation>(request)`:

```ts
const client = createClient({ env: 'local' }); // or set TEST_ENV=local and use `testclient`, below

const created = await client.ordersService.v1.orders.createOrder({ 'Idempotency-Key': key, createOrder: { customerId, items } });
const order = expectStatus(201, created);

const missing = await client.ordersService.v1.orders.getOrder({ orderId: 'unknown' });
expect(missing.status).toBe(404);

await client.ordersService.v0.operations.getVersion(); // an operation with no parameters takes no request
```

| Part        | Comes from                                                                                            | Example                   |
| ----------- | ----------------------------------------------------------------------------------------------------- | ------------------------- |
| `service`   | the spec file name without the version suffix (`orders-service-v1.yaml`)                              | `ordersService`           |
| `version`   | the suffix of the spec file name. `v0` is the operational spec of each service, `v1` the business API | `v1`                      |
| `group`     | the OpenAPI tag, the exported class of the generated module, with the first letter in lower case      | `orders`, `products`      |
| `operation` | the `operationId`, the static method of that class                                                    | `createOrder`, `getOrder` |

The `0.1.x` package has the Orders service only:

| Version | Group        | Operations                                             |
| ------- | ------------ | ------------------------------------------------------ |
| `v0`    | `operations` | `getHealth`, `getVersion`                              |
| `v1`    | `orders`     | `listOrders`, `createOrder`, `getOrder`, `cancelOrder` |
| `v1`    | `products`   | `listProducts`                                         |

**Options of `createClient`.** All of them are optional.

| Option                 | Meaning                                                                                                                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`                  | The environment: `dev`, `prod` or `local`. Without it, the `TEST_ENV` variable, then `dev`. See [Environments](#environments-and-the-api-key)                                                              |
| `baseUrls`             | The base URL of each service, without the version (`http://127.0.0.1:4011`), because every route in a spec already starts with `/v0` or `/v1`. It wins over the variable and over `config/environments.ts` |
| `auth`                 | The headers that authenticate a route that needs a key, as a provider function. The default sends the `tests` key. `noAuth` sends nothing                                                                  |
| `caller`               | Who the client calls as. Only `tests` is supported                                                                                                                                                         |
| `allowProtectedWrites` | Half of the unlock for writes to a protected environment, with `true`. See [the guard](#the-protected-environment-guard)                                                                                   |
| `headers`              | Sent with every request to every service                                                                                                                                                                   |
| `fetch`                | A custom `fetch`, for a proxy or for tests                                                                                                                                                                 |
| `timeoutMs`            | How long a request may take, in milliseconds. The default is 30 seconds. See [the timeout](#correlation-id-and-timeouts)                                                                                   |
| `variables`            | Where `TEST_ENV` and the other variables are read from. The default is `process.env`. A test passes its own, so it never depends on the machine                                                            |

**The request.** A call takes one object with the fields of the generated request: the path, query and header parameters and the body, by name. It is optional when every field is optional (`listProducts()`), and there is no request for an operation with no parameters (`getVersion()`). The settings of one call (`{ timeoutMs }`) are an optional last argument, after the request, and are never part of it. A call returns the response of [the call shape](#the-call-shape) below, typed with the success model of the operation.

**What is a type error.** The types come from the generated modules, so the editor completes every name, and these do not compile: a missing required field (`getOrder({})`), a field that the request does not have, an unknown version (`client.ordersService.v2`), an operation of another group or version (`client.ordersService.v0.operations.getOrder`), and a service that is not in the package (`client.customersService`). There is no `latest` version, because `v0` is operational and a test names the version it exercises.

**No code per operation.** The facade reads the exported classes and their static methods of each registered module, in the types and at run time. An operation, or a tag, added to a spec appears after `npm run generate`, with no change in the facade. A new service is its entry in `src/client/services.ts`, and a new version of a service is one line in that entry.

**Construction.** A service version is built the first time it is used, with its own generated client, and every group and call of it shares that client. Two clients from two `createClient` calls share nothing, so two tests can point at two servers.

## Environments and the API key

**The environment** is chosen in this order: the `env` option of `createClient`, then the `TEST_ENV` variable, then `dev`. An unknown value stops `createClient` with the valid ones and where the wrong one came from. `prod` is flagged `protected` in `config/environments.ts`, and `dev` and `local` are not. The flag is read by [the protected-environment guard](#the-protected-environment-guard).

**The base URL of a service** is chosen in this order, and the first one found wins:

1. The `baseUrls` option of `createClient`.
2. The variable `TESTCLIENT_<STAGE>_<SERVICE>_BASE_URL`, where `<SERVICE>` is the spec name in upper case with underscores. For Orders on `dev` it is `TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL`.
3. `config/environments.ts`. `local` has the URLs of the [mocks](../mock/README.md). `dev` and `prod` have none, because no service API is kept up on either stage.

The `dev` stage is recreated on every backend run and its URLs change each time, so the URL is read when a service is first used and is never kept between clients or runs. A service with no URL stops that call with the variable to set. A URL that is not `http` or `https` is refused, and the error names the variable and never prints the value. A trailing slash is removed.

**The API key** is the `tests` key, sent in the `x-api-key` header, and only on a route that needs one. The generated client marks those routes in the spec, so `GET /v0/health` and `GET /v0/version` never carry it. It is read from `TESTCLIENT_<STAGE>_TESTS_API_KEY` when a route first needs it (for example `TESTCLIENT_DEV_TESTS_API_KEY`), so an open route works with no key set.

- A missing or empty key stops the call before any request, with an `TestClientError` that names the variable: `No API key for the tests caller on local. Set TESTCLIENT_LOCAL_TESTS_API_KEY, or pass auth: noAuth to call with no key.`
- The mocks answer 403 on a protected route with no key and accept any non-empty value, so `local` needs the variable set to anything.
- The library reads `process.env` only. It does not load a `.env` file. Use `node --env-file=.env` or the test runner's own loading.
- Only the key of the stage and the caller that were selected is read. The `services` key is never loaded, and `caller: 'services'` is refused. `caller: 'admin'` is refused until it is supported.

**An auth provider** is a function from a context (`{ stage, caller, service }`) to the headers, so another scheme fits without a change to the library:

```ts
import { apiKeyAuth, createClient, noAuth } from 'spec-driven-test-client';

createClient({ auth: noAuth }); // no credentials, on purpose
createClient({ auth: apiKeyAuth('a-key', { header: 'x-other-key' }) }); // a static key, in another header
createClient({ auth: async ({ stage }) => ({ authorization: `Bearer ${await tokenFor(stage)}` }) }); // any scheme
```

The provider runs for every request to a route that needs a key, so a provider that fetches a token has to cache it itself (built-in token caching comes after slice E). An error that is not a library error is wrapped as `The auth provider failed (<name>).`, without its message, because the message of a provider may hold what it was reading. The original is in `cause`.

**The key never appears** in an error, a message or a failed assertion, and the library does not log request headers. A test checks the errors for the key value. The `cause` of a library error is the original error, which holds whatever the caller's own code put in it.

## Correlation id and timeouts

**The correlation id.** Every request carries an `x-correlation-id` header with a new UUID. The backend returns the same header, and it keeps an incoming id of 1 to 128 letters, digits and `. _ : -`, so the id of a failing test is the one to search the backend logs for. The id is in:

- `TestClientError.correlationId`, for a call with no response.
- The failure message of `expectStatus` and `expectProblem`. The response header or the `correlationId` of a `Problem` comes first. A plain API Gateway answer has neither, so the message then shows the id the request was sent with and says so: `correlation id: 7c1e... (sent with the request, the response has none)`.

An id that you set yourself in the `headers` option is kept. The library does not log requests or headers.

**The timeout.** A request that is not answered in time stops, and the call throws an `TestClientError` (`No response to GET /v1/orders/o-1: the request timed out`, with `cause.name` set to `TimeoutError`). The default is 30 seconds, a little over the 29 seconds of an API Gateway integration, so the gateway's own 503 or 504 comes back as a response before the client gives up. The time covers reading the body as well.

```ts
const client = createClient({ timeoutMs: 10_000 }); // the default of every call of this client

await client.ordersService.v1.orders.getOrder({ orderId }, { timeoutMs: 2_000 }); // one call
await client.ordersService.v0.operations.getVersion({ timeoutMs: 2_000 }); // an operation with no request
await client.ordersService.v1.products.listProducts(undefined, { timeoutMs: 2_000 }); // an optional request left out
```

The settings of a call are the last argument and not a field of the request, so the request stays one object (decision record [0010](decisions/0010-call-shape.md)). The value is a whole number of milliseconds from 1 to 2,147,483,647, and anything else, or a setting with another name, is an `TestClientError` before any request is sent. A timeout of the client is checked when `createClient` runs.

## The protected-environment guard

An environment flagged `protected` in `config/environments.ts` (`prod`) allows only `GET`, `HEAD` and `OPTIONS`. Any other method is blocked with an `TestClientError` before the key is read and before any network call, so a test that points at `prod` by accident cannot change anything there. `dev` and `local` are not protected.

The guard is the first step of the request interceptor of every generated client, so it applies to every call of every service and version. It decides by the stage, not by the base URL: a `prod` URL given to the `dev` stage is not recognized.

A blocked write reads:

```text
Blocked POST /v1/orders: the prod environment is protected and allows only GET, HEAD, OPTIONS. No request was sent. To write there on purpose, both are needed: set TESTCLIENT_ALLOW_PROTECTED_WRITES=1, and pass { allowProtectedWrites: true } to createClient. Still to do: set TESTCLIENT_ALLOW_PROTECTED_WRITES=1.
```

**The unlock** needs both parts, so neither a variable left in a CI job nor one line in a test can open `prod` alone:

```sh
TESTCLIENT_ALLOW_PROTECTED_WRITES=1 TEST_ENV=prod npx vitest run
```

```ts
const client = createClient({ env: 'prod', allowProtectedWrites: true });
```

- Only the value `1` counts for the variable. It is read at every write, so removing it blocks the next one.
- The default client `testclient` has no options, so it can never write to a protected environment.
- Every write that the unlock allows is logged as a warning with the method, the path and the stage, and no key or query string. A read is not logged.
- On a stage that is not protected, the unlock does nothing and nothing is logged.
- The per-test marker of the Phase 3 plan arrives with the fixtures (slice C), and the `full` project refuses a protected stage in global setup (slices C and E).

**The startup message.** `createClient` prints one line, once per client, with the target and whether a write is possible there. It holds no key and no URL:

```text
Targeting the prod environment (protected: only GET, HEAD, OPTIONS are allowed).
Targeting the dev environment (not protected).
Targeting the prod environment (protected, and writes are allowed on purpose).
```

It goes to `console.info`, and the warning of an allowed write goes to `console.warn`. Routing them is part of the logging that comes after slice E.

## The default client

`testclient` is the client for the common case, built from `TEST_ENV` and the `TESTCLIENT_*` variables:

```ts
import { testclient, expectStatus } from 'spec-driven-test-client';

const response = await testclient.ordersService.v1.orders.getOrder({ orderId });
```

It is built when a service is first read, not when the package is imported, so a wrong `TEST_ENV` never breaks the import of `expectStatus`, and the error appears at the first call. Use `createClient` to choose the options.

## The call shape

- **One request object in.** Path, query and header parameters and the body are named fields of one object, and the names come from the generated request type. An operation with no parameters takes no request.
- **One response object out**, for every HTTP response, success or error:

| Field     | Meaning                                                                                     |
| --------- | ------------------------------------------------------------------------------------------- |
| `ok`      | `true` for a 2xx status, `false` for any other status                                       |
| `status`  | the HTTP status code                                                                        |
| `headers` | the response headers (`Headers`), such as `x-correlation-id` or `retry-after`               |
| `data`    | the parsed body: the success model when `ok` is `true`, the error body when `ok` is `false` |

- **An HTTP error status does not throw.** A 404 or 409 is an expected outcome in a negative test, so it comes back as a response with `ok: false`.
- **A library error is thrown only when there is no HTTP response**: a network error, a timeout, an abort, or a response whose body cannot be read (a 2xx that is not valid JSON, or any status whose body stops part way). It is an `TestClientError`. It is also thrown before any request when the client is set up wrongly (an unknown environment, a service with no base URL, or a missing API key). [The protected-environment guard](#the-protected-environment-guard) blocking a write throws one as well, before any request, so it has no correlation id.

## Types

`ApiResponse<TSuccess>` is a union discriminated by `ok`. Check `ok` before you read a success body:

```ts
const response = await callOperation(client, (options) => Orders.getOrder({ orderId }, options));

if (response.ok) {
    response.data.total; // Order
} else {
    response.data; // unknown
}

expect(response.status).toBe(200); // works on any response, with no narrowing
```

- **The success body** is the union of the success models the operation documents in its spec. It is not split by status code. An operation that documents one success status, as every Orders operation does, has one model.
- **The error body is `unknown`.** It is the shared `Problem` for the errors a service makes itself. It can be something else for a response API Gateway makes (a missing key answers 403), such as `{ "message": "Forbidden" }` or plain text, so the type does not promise a `Problem`. The body of an error response with no content is `{}`.

## Helpers: `expectStatus` and `expectProblem`

Asserting a status, or a 404 or 409 with its error body, is one line. Both helpers accept the response or the pending call, so `await` is optional. Given a pending call, they return a promise.

```ts
const found = await callOperation(client, (options) => Orders.getOrder({ orderId }, options));
const order = expectStatus(200, found); // the typed body (Order), or a failure

const missing = callOperation(client, (options) => Orders.getOrder({ orderId: 'unknown' }, options));
const problem = await expectProblem(missing, { status: 404, title: 'Not found' }); // the typed Problem
```

**`expectStatus(status, response)`** returns the body when the status matches, and fails when it does not.

- For a 2xx status the body is typed as the success model of the operation.
- For any other status the body is `unknown`, because an error body is a `Problem` only when a service made it. Use `expectProblem` to read it.

**`expectProblem(response, matcher)`** asserts that the response is a `Problem` and returns it, typed. The matcher is an object:

| Field    | Meaning                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------- |
| `status` | the expected HTTP status. It is required, so a test cannot pass on any error by leaving it out      |
| `type`   | optional. A string is an exact match, a regular expression is a test                                |
| `title`  | optional, as `type`                                                                                 |
| `detail` | optional, as `type`                                                                                 |
| `fields` | optional. Field names that `errors` must list, such as `['items[1].productId']`. Others are allowed |

It also fails when the body is not a `Problem` (a plain gateway body such as `{ "message": "Forbidden" }`), and when the `status` in the body is not the HTTP status. Every mismatch of the matcher is listed in one message.

**A failure is an `ExpectationError`** and its message names the request, the status, the correlation id and the body. The correlation id is the `x-correlation-id` response header, or the `correlationId` of a `Problem` body, and reads `none` when the response has neither:

```
Expected status 200 but got 403 for GET /v1/orders/o-1
  correlation id: none
  response body: {
    "message": "Forbidden"
  }
```

A body longer than 1,000 characters is cut. If the pending call fails with no response, the promise rejects with the `TestClientError`, as the call would. A copy of a response (a spread) loses its request summary, and the message then leaves out the `for GET ...` part.

## When a call throws

`TestClientError` is thrown when there is no HTTP response. It has these fields, and it has no `status`, because there was no response:

| Field           | Meaning                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `message`       | what happened, with the method and path: `No response to GET /v1/orders/o-1: the request timed out`    |
| `request`       | `{ method, path }`, or `undefined` when the request could not be built. The path has no query string   |
| `correlationId` | the `x-correlation-id` the request was sent with, when it had one                                      |
| `cause`         | the original error. Read `cause.name` to tell a `TimeoutError` or an `AbortError` from a network error |

The error never carries a header, an API key or a query string.

## Running the Storefront examples

[tests/examples/storefront/orders.test.ts](../tests/examples/storefront/orders.test.ts) holds the first Storefront-shaped tests of the Orders service. Each one says in a comment which feature of the library it shows: `getVersion`, `listProducts` (a route that needs the `tests` key), `createOrder` with an `Idempotency-Key` and a repeat of the same key, `getOrder`, a 404 checked with `expectProblem`, and a 403 with `auth: noAuth`.

**Against the mocks** (the default). `npm test` runs them with no network, no secrets and no server, whatever `TEST_ENV` holds in your shell, because the file takes its stage from `TESTCLIENT_EXAMPLES_STAGE` and never from `TEST_ENV`: a fake `fetch` hands each request to the mock of the Orders service, in memory. The mocks keep no state, so two things differ from a real stage, and the file says so in comments:

- `getOrder` answers with the example order for any id, so the 404 is asked for with the header `Prefer: code=404`, which the test adds to its own `fetch`.
- Idempotency is not modeled. The repeated `createOrder` proves that both calls went out with the same header and that the answers agree. It does not prove that the service placed one order.

**Against a deployed `dev` stage.** The same file runs with nothing changed in it, when you ask for it on purpose. Set these and run it:

```sh
TESTCLIENT_EXAMPLES_STAGE=dev \
TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL=<the base URL of the service, with no /v1> \
TESTCLIENT_DEV_TESTS_API_KEY=<the tests key> \
TESTCLIENT_EXAMPLE_CUSTOMER_ID=<the id of a customer that exists on the stage> \
npx vitest run tests/examples/storefront/orders.test.ts
```

| Variable                                 | Why                                                                                                                                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TESTCLIENT_EXAMPLES_STAGE=dev`          | Picks the stage for these examples only. The file runs against the mocks when it is unset, and refuses any value but `dev`. It sets `TEST_ENV` itself, so the `TEST_ENV` of your shell is ignored                               |
| `TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL` | The `dev` stage is recreated by every backend run, so its URL is not in the repository. See [Environments](#environments-and-the-api-key)                                                                                       |
| `TESTCLIENT_DEV_TESTS_API_KEY`           | The `tests` key of the stage                                                                                                                                                                                                    |
| `TESTCLIENT_EXAMPLE_CUSTOMER_ID`         | Only these examples read it. `createOrder` answers 422 for a customer that does not exist, and the customers service is not in the package yet, so a test cannot create one. The mocks accept any id, so it is not needed there |

Run it against `dev` only. `createOrder` writes, and the guard refuses it on `prod`. The orders it places stay on the stage, because cleanup comes with the fixtures (slice C). The first call after a pause of the customers database can answer 503 until the warm-up hook arrives (slice B), so run it again.

Run against a mock that listens on a port, with the stage set to `dev`, the file passes except the 404 test, because the mock has no state (see above). That was checked by hand for this ticket. It was not run against a deployed `dev` stage, because none is up.

## `callOperation`

`callOperation(client, invoke)` is what the facade builds on, and it works on its own. It calls `invoke` with `{ client, throwOnError: false }`, and `invoke` passes that on as the `options` argument of a generated static method:

```ts
import { callOperation } from 'spec-driven-test-client';
import { createClient, createConfig } from './generated/orders-service-v1/client/index.ts';
import { Orders, Products } from './generated/orders-service-v1/sdk.gen.ts';

const client = createClient(createConfig({ baseUrl: 'http://127.0.0.1:4011' }));

const found = await callOperation(client, (options) => Orders.getOrder({ orderId: 'o-1' }, options));
const none = await callOperation(client, (options) => Products.listProducts(undefined, options));
```

The callback builds the parameters, so the wrapper works for both generated signatures: `(options?)` for an operation with no parameters, and `(parameters, options?)` for the others. Each generated service version has its own `client`, with its own `baseUrl`, headers, `fetch` and interceptors.

A client from `createClient` has the correlation id, the key and the timeout. A client you build as above has none of them, so to set a timeout on one call there, pass a signal in the options: `{ ...options, signal: AbortSignal.timeout(5000) }`. A timeout that fires is an `TestClientError`.
