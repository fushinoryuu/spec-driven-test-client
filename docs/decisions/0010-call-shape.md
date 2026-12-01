# 0010: Call shape

- Status: Accepted
- Date: 2026-10-30
- Updated: 2026-12-01 (ALP-34). A call can take its own settings, such as a timeout, as an optional last argument.

## Context

Test authors call operations thousands of times, and they test failures as often as successes. Two things hurt in generated clients:

- **Positional parameters.** Adding a parameter early in a signature silently shifts the meaning of arguments, and many tests break at once. Long argument lists are also hard to read.
- **Throwing on non-2xx statuses.** A 404 or 409 is an expected outcome in a negative test, not an exception, and wrapping every such call in a try/catch hides the status and headers the test wants to assert on.

## Options considered

1. **Generator default.** Whatever the generator emits, which varies by tool and usually throws on errors.
2. **One request object in, body out, throwing on errors.** Fixes the parameter problem only.
3. **One request object in, `{ ok, status, headers, data }` out, no throw on HTTP error statuses.** Fixes both, at the cost of a normalization wrapper.

## Decision

Option 3.

- **Inputs:** one request object per call. Path, query and header parameters and the body are named fields of that object, and the field names come from the generated request type. There are no positional parameters. An operation with no parameters takes no request.
- **Settings of one call:** an optional last argument, after the request, such as `{ timeoutMs: 5000 }`. It is never a field of the request, so the request stays one object and a setting never shares a name with a parameter. An operation with no parameters takes the settings as its only argument (`getVersion({ timeoutMs })`), and an operation whose request is optional takes `undefined` first (`listProducts(undefined, { timeoutMs })`). Only `timeoutMs` exists, and an unknown setting is a library error, so a typo does not pass quietly.
- **Return value:** `{ ok, status, headers, data }`, typed as a union discriminated by `ok` (true for 2xx). On success, `data` is the operation's success model. Otherwise `data` is the parsed error body (the shared error schema), or text or `unknown` when the body is not that shape, as with API Gateway's own responses. Reading a success field needs narrowing: check `ok`, or use `expectStatus`, which returns the typed body for a 2xx status (for any other status the body is `unknown`, and `expectProblem` reads it as a `Problem`). `expect(response.status).toBe(200)` works on any response.
- **Failures:** HTTP error statuses do not throw. A library error is thrown only when there is no HTTP response (a network error or a timeout), when the client is set up wrongly (an unknown environment, a service with no base URL, or a missing API key), or when the protected-environment guard blocks a write. That error carries the request summary and correlation id, and has no status.

```ts
const found = await testclient.customersService.v1.customers.getCustomer({ customerId });
const customer = expectStatus(200, found); // typed body

const missing = await testclient.customersService.v1.customers.getCustomer({ customerId: 'unknown' });
expect(missing.status).toBe(404);
```

## Consequences

- These are hard requirements for the generator spike ([0002](0002-generator.md)), checked for every candidate: a single request object per call is available by option or by default, status and headers are available without throwing on non-2xx, and OpenAPI 3.0.3 is handled cleanly ([0001](0001-spec-format.md)). A candidate that needs hand edits to generated code to meet one is out.
- The facade ([0004](0004-facade-strategy.md)) holds a normalization wrapper around every generated method. How it works depends on the generator: call the raw-response variants (fetch-style clients) or turn off status validation (axios-style clients). The wrapper is written once, never per endpoint.
- Helpers `expectStatus` and `expectProblem` make asserting a 404 or 409 one line, and a mismatch fails with the request summary, status, error body and correlation id.
- Narrowing by `ok` is one extra step when reading a success body. That is accepted to keep negative tests simple.
- Documented for users in `docs/client-api.md` (Phase 3).
