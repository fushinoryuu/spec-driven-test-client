# Client API

How a call works in this library, and what it returns. The design is decision record [0010](decisions/0010-call-shape.md).

This page grows with the slices (see [the roadmap](ROADMAP.md#slices)). Today it covers the client (`createClient`, with the services, versions, groups and operations of the Orders service), the call shape and the helpers `expectStatus` and `expectProblem`. The environment config, the API key and the default `apitest` export are not built yet, and each adds its own section here when it lands.

## The client

`createClient` gives the client of the services in the package. A call reads as `client.<service>.<version>.<group>.<operation>(request)`:

```ts
const client = createClient({ baseUrls: { ordersService: 'http://127.0.0.1:4011' }, headers: { 'x-api-key': key } });

const created = await client.ordersService.v1.orders.createOrder({ 'Idempotency-Key': key, createOrder: { customerId, items } });
const order = expectStatus(201, created);

const missing = await client.ordersService.v1.orders.getOrder({ orderId: 'unknown' });
expect(missing.status).toBe(404);

await client.ordersService.v0.operations.getVersion(); // an operation with no parameters takes no argument
```

| Part        | Comes from                                                                                            | Example                   |
| ----------- | ----------------------------------------------------------------------------------------------------- | ------------------------- |
| `service`   | the spec file name without the version suffix (`orders-service-v1.yaml`)                              | `ordersService`           |
| `version`   | the suffix of the spec file name. `v0` is the operational spec of each service, `v1` the business API | `v1`                      |
| `group`     | the OpenAPI tag, the exported class of the generated module, with the first letter in lower case      | `orders`, `products`      |
| `operation` | the `operationId`, the static method of that class                                                    | `createOrder`, `getOrder` |

The `0.1.0` package has the Orders service only:

| Version | Group        | Operations                                             |
| ------- | ------------ | ------------------------------------------------------ |
| `v0`    | `operations` | `getHealth`, `getVersion`                              |
| `v1`    | `orders`     | `listOrders`, `createOrder`, `getOrder`, `cancelOrder` |
| `v1`    | `products`   | `listProducts`                                         |

**Options of `createClient`:**

| Option     | Meaning                                                                                                                                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseUrls` | The base URL of each service, without the version (`http://127.0.0.1:4011`), because every route in a spec already starts with `/v0` or `/v1`. A service with no URL fails when it is first used, with an error that names it |
| `headers`  | Sent with every request to every service                                                                                                                                                                                      |
| `fetch`    | A custom `fetch`, for a proxy or for tests                                                                                                                                                                                    |

**The request.** A call takes one object with the fields of the generated request: the path, query and header parameters and the body, by name. It is optional when every field is optional (`listProducts()`), and there is no argument for an operation with no parameters (`getVersion()`). A call returns the response of [the call shape](#the-call-shape) below, typed with the success model of the operation.

**What is a type error.** The types come from the generated modules, so the editor completes every name, and these do not compile: a missing required field (`getOrder({})`), a field that the request does not have, an unknown version (`client.ordersService.v2`), an operation of another group or version (`client.ordersService.v0.operations.getOrder`), and a service that is not in the package (`client.customersService`). There is no `latest` version, because `v0` is operational and a test names the version it exercises.

**No code per operation.** The facade reads the exported classes and their static methods of each registered module, in the types and at run time. An operation, or a tag, added to a spec appears after `npm run generate`, with no change in the facade. A new service is its entry in `src/client/services.ts`, and a new version of a service is one line in that entry.

**Construction.** A service version is built the first time it is used, with its own generated client, and every group and call of it shares that client. Two clients from two `createClient` calls share nothing, so two tests can point at two servers.

## The call shape

- **One request object in.** Path, query and header parameters and the body are named fields of one object, and the names come from the generated request type. An operation with no parameters takes no argument.
- **One response object out**, for every HTTP response, success or error:

| Field     | Meaning                                                                                     |
| --------- | ------------------------------------------------------------------------------------------- |
| `ok`      | `true` for a 2xx status, `false` for any other status                                       |
| `status`  | the HTTP status code                                                                        |
| `headers` | the response headers (`Headers`), such as `x-correlation-id` or `retry-after`               |
| `data`    | the parsed body: the success model when `ok` is `true`, the error body when `ok` is `false` |

- **An HTTP error status does not throw.** A 404 or 409 is an expected outcome in a negative test, so it comes back as a response with `ok: false`.
- **A library error is thrown only when there is no HTTP response**: a network error, a timeout, an abort, or a 2xx whose body cannot be read. It is an `ApiTestError`. It is also thrown before any request when the client is set up wrongly (a service with no base URL). Later, the protected-environment guard blocking a write throws one as well.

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

A body longer than 1,000 characters is cut. If the pending call fails with no response, the promise rejects with the `ApiTestError`, as the call would. A copy of a response (a spread) loses its request summary, and the message then leaves out the `for GET ...` part.

## When a call throws

`ApiTestError` is thrown when there is no HTTP response. It has these fields, and it has no `status`, because there was no response:

| Field           | Meaning                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `message`       | what happened, with the method and path: `No response to GET /v1/orders/o-1: the request timed out`    |
| `request`       | `{ method, path }`, or `undefined` when the request could not be built. The path has no query string   |
| `correlationId` | the `x-correlation-id` the request was sent with, when it had one                                      |
| `cause`         | the original error. Read `cause.name` to tell a `TimeoutError` or an `AbortError` from a network error |

The error never carries a header, an API key or a query string.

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

To set a timeout on one call, pass a signal in the options: `{ ...options, signal: AbortSignal.timeout(5000) }`. A timeout that fires is an `ApiTestError`. Per-service timeouts as configuration come with the config and transport ticket.
