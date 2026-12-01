import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMockServices, type MockService } from '../../../mock/server.ts';
import { testclient, createClient, expectProblem, expectStatus, noAuth } from '../../../src/client/index.ts';

// The first Storefront-shaped examples: what a test of the Orders service looks like with this library. Each test says which feature it shows.
//
// By default they run against the spec-driven mocks (mock/README.md), with no network, no secrets and no running server: a fake `fetch`
// hands each request to the mock of the service, as the mock tests do. The same file runs against a deployed `dev` stage when
// TESTCLIENT_EXAMPLES_STAGE is `dev`, with nothing changed in it. The variables to set are in docs/client-api.md ("Running the Storefront
// examples"):
//
//     TESTCLIENT_EXAMPLES_STAGE=dev \
//     TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL=<the base URL, with no /v1> \
//     TESTCLIENT_DEV_TESTS_API_KEY=<the tests key> \
//     TESTCLIENT_EXAMPLE_CUSTOMER_ID=<the id of a customer that exists on the stage> \
//     npx vitest run tests/examples/storefront/orders.test.ts
//
// What differs between the two is only what the setup below says. The mocks have no state and answer `getOrder` with the example order
// for any id, so a 404 is asked for with `Prefer: code=404`. The mocks do not model idempotency either. Run this file only against `dev`:
// `createOrder` writes, and the guard of the library refuses it on `prod`.
//
// The stage comes from TESTCLIENT_EXAMPLES_STAGE and never from TEST_ENV, which a shell may export for other work. So `npm test` stays
// offline, whatever the shell holds, and the file sets TEST_ENV itself for the client.

// A real stage can be slow, notably on the first call after a pause of the customers database.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const SPECS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'specs');
const requestedStage = process.env.TESTCLIENT_EXAMPLES_STAGE || 'local';
if (requestedStage !== 'local' && requestedStage !== 'dev') {
    throw new Error(`TESTCLIENT_EXAMPLES_STAGE must be dev, or unset to use the mocks. These examples write data, so they never run against ${requestedStage}.`);
}
const stage: 'local' | 'dev' = requestedStage;
const onMocks = stage === 'local';

// The customer of the order. The mocks accept any id, and a real stage needs one that exists (the customers service joins the package in a
// later slice, so a test cannot create one yet). The default is the customer in the example of the Orders spec.
const customerId = process.env.TESTCLIENT_EXAMPLE_CUSTOMER_ID || '3f6c2a1e-8b1d-4c52-9a53-0f4f6d2b7a10';

// The requests that the client sent, so a test can look at the headers of a call.
type Sent = { method: string; path: string; headers: Headers };
let sent: Sent[] = [];

// The `fetch` of the run. With the mocks it answers from the mock of the Orders service, in memory. On a stage it is the real one. Either
// way it records the requests. The generated client hands it a `Request`.
function recordingFetch(inner: typeof globalThis.fetch): typeof globalThis.fetch {
    return (input, init) => {
        const request = input as Request;
        sent.push({ method: request.method, path: new URL(request.url).pathname, headers: new Headers(request.headers) });
        return inner(input, init);
    };
}

function fetchFromMock(service: MockService, extraHeaders: Record<string, string> = {}): typeof globalThis.fetch {
    return async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        const answer = service.respond({ method: request.method, url: `${url.pathname}${url.search}`, headers: { ...Object.fromEntries(request.headers), ...extraHeaders }, body: await request.text() });
        return new Response(answer.status === 204 ? null : answer.body, { status: answer.status, headers: answer.headers });
    };
}

let mock: MockService | undefined;

beforeAll(async () => {
    // The default client reads TEST_ENV and the key from the environment, as it does in a real project. The stage is set here, so a TEST_ENV
    // from the shell never changes where these examples go.
    vi.stubEnv('TEST_ENV', stage);
    if (onMocks) {
        mock = (await loadMockServices(SPECS_DIR, { stage: 'local' })).find((service) => service.service === 'orders-service');
        // The mocks accept any non-empty key.
        vi.stubEnv('TESTCLIENT_LOCAL_TESTS_API_KEY', 'a-key-for-the-mocks');
    }
    vi.stubGlobal('fetch', recordingFetch(onMocks ? fetchFromMock(mock!) : globalThis.fetch));
});

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

beforeEach(() => {
    sent = [];
});

// A client for the calls that need something the default client does not do. On the mocks the 404 is asked for with `Prefer`. On a stage
// an unknown id is a real 404, so nothing is added.
function clientThatAsksFor404() {
    return createClient({ fetch: recordingFetch(onMocks ? fetchFromMock(mock!, { prefer: 'code=404' }) : globalThis.fetch) });
}

describe('the Orders service', () => {
    // Shows: the default client `testclient`, an operation with no request (`getVersion` takes nothing), `expectStatus` returning the typed body,
    // and that an open route needs no key.
    it('reports the build and the spec versions it serves', async () => {
        const version = await expectStatus(200, testclient.ordersService.v0.operations.getVersion());

        expect(version.stage).toBe(stage);
        expect(version.buildId).not.toBe('');
        expect(version.specVersions).toHaveProperty('v1');
        expect(sent[0].headers.has('x-api-key')).toBe(false);
    });

    // Shows: the `tests` key sent on a route that needs one (the mock answers 403 without it), and the optional request (`listProducts()`).
    it('lists the products, with the key of the tests caller', async () => {
        const page = await expectStatus(200, testclient.ordersService.v1.products.listProducts());

        expect(page.items.length).toBeGreaterThan(0);
        expect(page.items[0]).toMatchObject({ productId: expect.any(String), name: expect.any(String), unitPrice: expect.any(Number) });
        expect(sent[0].headers.get('x-api-key')).toBeTruthy();
    });

    // Shows: a request typed by the spec (the `Idempotency-Key` header and the body in one object), `expectStatus` on a 201, a response header
    // (`Location`), and the correlation id the library puts on every request.
    it('places an order', async () => {
        const products = await expectStatus(200, testclient.ordersService.v1.products.listProducts());

        const response = await testclient.ordersService.v1.orders.createOrder({
            'Idempotency-Key': crypto.randomUUID(),
            createOrder: { customerId, items: [{ productId: products.items[0].productId, quantity: 2 }] }
        });
        const order = expectStatus(201, response);

        expect(order.orderId).toEqual(expect.any(String));
        expect(order.status).toBe('PENDING');
        expect(response.headers.get('location')).toMatch(/^\/v1\/orders\//);
        expect(sent.at(-1)?.headers.get('x-correlation-id')).toBeTruthy();
    });

    // Shows: the same call sent twice with one `Idempotency-Key`. The real service answers the second call with the first order. The mock does
    // not model idempotency (it answers every call with the example order), so here the repeat only proves that both calls went out with
    // the same header, and that the answers agree.
    it('sends a repeated createOrder with the same idempotency key', async () => {
        const products = await expectStatus(200, testclient.ordersService.v1.products.listProducts());
        const request = { 'Idempotency-Key': crypto.randomUUID(), createOrder: { customerId, items: [{ productId: products.items[0].productId, quantity: 1 }] } };

        const first = expectStatus(201, await testclient.ordersService.v1.orders.createOrder(request));
        const second = expectStatus(201, await testclient.ordersService.v1.orders.createOrder(request));

        const posts = sent.filter((request) => request.method === 'POST' && request.path === '/v1/orders');
        expect(posts).toHaveLength(2);
        expect(posts[1].headers.get('idempotency-key')).toBe(posts[0].headers.get('idempotency-key'));
        expect(second.orderId).toBe(first.orderId);
    });

    // Shows: a path parameter, and reading back what a call created. The mock answers with the example order for any id, and its order id is
    // the one of the example that `createOrder` answers with, so the ids agree there too.
    it('gets an order by its id', async () => {
        const products = await expectStatus(200, testclient.ordersService.v1.products.listProducts());
        const created = expectStatus(201, await testclient.ordersService.v1.orders.createOrder({ 'Idempotency-Key': crypto.randomUUID(), createOrder: { customerId, items: [{ productId: products.items[0].productId, quantity: 1 }] } }));

        const order = await expectStatus(200, testclient.ordersService.v1.orders.getOrder({ orderId: created.orderId }));

        expect(order.orderId).toBe(created.orderId);
        expect(sent.at(-1)?.path).toBe(`/v1/orders/${created.orderId}`);
    });

    // Shows: `expectProblem` on an error the service made. An error status is a response, not a thrown error, and the matcher needs the status.
    it('answers 404 with a Problem for an order that does not exist', async () => {
        const client = clientThatAsksFor404();

        const problem = await expectProblem(client.ordersService.v1.orders.getOrder({ orderId: 'ord_that_does_not_exist' }), { status: 404, type: /\/not-found$/ });

        expect(problem.correlationId).toEqual(expect.any(String));
    });

    // Shows: `auth: noAuth` to call with no key on purpose, and `expectProblem` on a 403. On a stage this is the answer of API Gateway.
    it('answers 403 with a Problem when there is no key', async () => {
        const client = createClient({ auth: noAuth });

        await expectProblem(client.ordersService.v1.products.listProducts(), { status: 403, type: /\/forbidden$/ });
    });
});
