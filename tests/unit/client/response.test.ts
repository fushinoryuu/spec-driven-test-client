import { describe, expect, expectTypeOf, it } from 'vitest';
import { TestClientError, callOperation, type ApiResponse } from '../../../src/client/index.ts';
import { requestSummaryOf } from '../../../src/client/response.ts';
import { createClient, createConfig } from '../../../src/generated/orders-service-v1/client/index.ts';
import { Orders, Products } from '../../../src/generated/orders-service-v1/sdk.gen.ts';
import type { Order, Problem } from '../../../src/generated/orders-service-v1/types.gen.ts';
import { createClient as createClientV0, createConfig as createConfigV0 } from '../../../src/generated/orders-service-v0/client/index.ts';
import { Operations } from '../../../src/generated/orders-service-v0/sdk.gen.ts';
import type { GetVersionResponses } from '../../../src/generated/orders-service-v0/types.gen.ts';

// These tests use the real generated client of the Orders service with a fake `fetch`, so nothing touches the network.

const ORDER: Order = {
    orderId: 'o-1',
    customerId: 'c-1',
    status: 'PENDING',
    items: [{ productId: 'p-1', quantity: 2, unitPrice: 5 }],
    currency: 'USD',
    total: 10,
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z'
};

const PROBLEM: Problem = { type: 'https://example.test/problems/not-found', title: 'Not found', status: 404, detail: 'No such order.', correlationId: 'corr-1' };

// A fake key, to check that no key value ends up in an error.
const DUMMY_KEY = 'dummy-key-not-real';

type Fetch = typeof globalThis.fetch;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function clientWith(fetch: Fetch, headers: Record<string, string> = {}) {
    return createClient(createConfig({ baseUrl: 'http://orders.test', fetch, headers }));
}

const getOrder = (client: ReturnType<typeof clientWith>) => callOperation(client, (options) => Orders.getOrder({ orderId: 'o-1' }, options));

describe('callOperation: responses', () => {
    it('returns ok, status, headers and the parsed body for a 2xx', async () => {
        let seen: Request | undefined;
        const client = clientWith(async (input) => {
            seen = input as Request;
            return json(200, ORDER, { 'x-correlation-id': 'corr-1' });
        });

        const response = await getOrder(client);

        expect(response.ok).toBe(true);
        expect(response.status).toBe(200);
        expect(response.headers.get('x-correlation-id')).toBe('corr-1');
        expect(response.data).toEqual(ORDER);
        expect(Object.keys(response).sort()).toEqual(['data', 'headers', 'ok', 'status']);
        expect(seen?.method).toBe('GET');
        expect(new URL(seen!.url).pathname).toBe('/v1/orders/o-1');
    });

    it('sends the parameters and the body of an operation that has them', async () => {
        let seen: Request | undefined;
        const client = clientWith(async (input) => {
            seen = input as Request;
            return json(201, ORDER);
        });

        const response = await callOperation(client, (options) => Orders.createOrder({ 'Idempotency-Key': 'key-1', createOrder: { customerId: 'c-1', items: [{ productId: 'p-1', quantity: 2 }] } }, options));

        expect(response.status).toBe(201);
        expect(seen?.method).toBe('POST');
        expect(seen?.headers.get('idempotency-key')).toBe('key-1');
        expect(await seen?.json()).toEqual({ customerId: 'c-1', items: [{ productId: 'p-1', quantity: 2 }] });
    });

    it('works for an operation that takes no parameters', async () => {
        const client = createClientV0(createConfigV0({ baseUrl: 'http://orders.test', fetch: async () => json(200, { buildId: 'abc', stage: 'dev', specVersions: { v0: '1.0.0', v1: '1.0.0' } }) }));

        const response = await callOperation(client, (options) => Operations.getVersion(options));

        expect(response.ok).toBe(true);
        expect(response.data).toMatchObject({ stage: 'dev' });
    });

    it('calls an operation of another tag, as the documentation example does', async () => {
        const client = clientWith(async () => json(200, { items: [], nextCursor: null }));

        const response = await callOperation(client, (options) => Products.listProducts(undefined, options));

        expect(response.ok).toBe(true);
        expect(response.data).toEqual({ items: [], nextCursor: null });
    });

    it('returns a 404 with its Problem and does not throw', async () => {
        const response = await getOrder(clientWith(async () => json(404, PROBLEM)));

        expect(response.ok).toBe(false);
        expect(response.status).toBe(404);
        expect(response.data).toEqual(PROBLEM);
    });

    it('returns a 409 and does not throw', async () => {
        const problem = { ...PROBLEM, status: 409, title: 'Conflict' };
        const client = clientWith(async () => json(409, problem));

        const response = await callOperation(client, (options) => Orders.cancelOrder({ orderId: 'o-1' }, options));

        expect(response.ok).toBe(false);
        expect(response.status).toBe(409);
        expect(response.data).toEqual(problem);
    });

    it('returns a plain gateway body as it is, not as a Problem', async () => {
        const asJson = await getOrder(clientWith(async () => json(403, { message: 'Forbidden' })));
        expect(asJson.ok).toBe(false);
        expect(asJson.status).toBe(403);
        expect(asJson.data).toEqual({ message: 'Forbidden' });

        const asText = await getOrder(clientWith(async () => new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/plain' } })));
        expect(asText.status).toBe(403);
        expect(asText.data).toBe('Forbidden');
    });

    it('keeps the headers of an error response, such as Retry-After', async () => {
        const response = await getOrder(clientWith(async () => json(503, { ...PROBLEM, status: 503 }, { 'retry-after': '3' })));

        expect(response.status).toBe(503);
        expect(response.headers.get('retry-after')).toBe('3');
    });
});

describe('callOperation: no response', () => {
    it('throws the library error for a network error, with the request summary, the correlation id and the cause', async () => {
        const cause = new Error('connect ECONNREFUSED 127.0.0.1:1');
        const failure = new TypeError('fetch failed', { cause });
        const client = clientWith(
            async () => {
                throw failure;
            },
            { 'x-correlation-id': 'corr-7', 'x-api-key': DUMMY_KEY }
        );

        const error = await getOrder(client).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(TestClientError);
        const failed = error as TestClientError;
        expect(failed.request).toEqual({ method: 'GET', path: '/v1/orders/o-1' });
        expect(failed.correlationId).toBe('corr-7');
        expect(failed.cause).toBe(failure);
        expect(failed.message).toBe('No response to GET /v1/orders/o-1: fetch failed (connect ECONNREFUSED 127.0.0.1:1)');
        expect('status' in failed).toBe(false);
    });

    it('never puts a key or a query string in the error', async () => {
        const client = clientWith(
            async () => {
                throw new TypeError('fetch failed');
            },
            { 'x-api-key': DUMMY_KEY }
        );

        const error = (await callOperation(client, (options) => Orders.listOrders({ customerId: 'c-1', limit: 5 }, options)).catch((e: unknown) => e)) as TestClientError;

        expect(error.request).toEqual({ method: 'GET', path: '/v1/orders' });
        expect(JSON.stringify({ message: error.message, request: error.request, correlationId: error.correlationId })).not.toContain(DUMMY_KEY);
        expect(error.message).not.toContain('customerId');
    });

    it('throws the library error for a timeout that the fetch reports', async () => {
        const client = clientWith(async () => {
            throw new DOMException('The operation timed out.', 'TimeoutError');
        });

        const error = (await getOrder(client).catch((e: unknown) => e)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('No response to GET /v1/orders/o-1: the request timed out');
    });

    it('throws the library error when a signal from AbortSignal.timeout fires', async () => {
        const client = clientWith(
            (input) =>
                new Promise<Response>((_resolve, reject) => {
                    (input as Request).signal.addEventListener('abort', () => reject((input as Request).signal.reason));
                })
        );

        const error = (await callOperation(client, (options) => Orders.getOrder({ orderId: 'o-1' }, { ...options, signal: AbortSignal.timeout(20) })).catch((e: unknown) => e)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('No response to GET /v1/orders/o-1: the request timed out');
    });

    it('says so when the request was aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        const client = clientWith(async (input) => {
            throw (input as Request).signal.reason;
        });

        const error = (await callOperation(client, (options) => Orders.getOrder({ orderId: 'o-1' }, { ...options, signal: controller.signal })).catch((e: unknown) => e)) as TestClientError;

        expect(error.message).toBe('No response to GET /v1/orders/o-1: the request was aborted');
    });

    it('uses a string rejection as the reason', async () => {
        const client = clientWith(async () => {
            throw 'connection lost';
        });

        const error = (await getOrder(client).catch((e: unknown) => e)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('No response to GET /v1/orders/o-1: connection lost');
    });

    it('says there was no reason when the fetch rejects with nothing', async () => {
        const client = clientWith(async () => {
            throw undefined;
        });

        const error = (await getOrder(client).catch((e: unknown) => e)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('No response to GET /v1/orders/o-1: the request failed with no reason');
    });

    it('does not print a rejection that is not an Error or a string', async () => {
        const client = clientWith(async () => {
            throw { code: 'E_SOMETHING', token: DUMMY_KEY };
        });

        const error = (await getOrder(client).catch((e: unknown) => e)) as TestClientError;

        expect(error.message).toBe('No response to GET /v1/orders/o-1: the request failed with an unexpected object value');
        expect(error.message).not.toContain(DUMMY_KEY);
    });

    it('rethrows a library error from an interceptor as it is', async () => {
        const blocked = new TestClientError('Blocked by a guard.');
        const client = clientWith(async () => json(200, ORDER));
        client.interceptors.request.use(() => {
            throw blocked;
        });

        const error = await getOrder(client).catch((e: unknown) => e);

        expect(error).toBe(blocked);
    });

    it('throws the library error for a 2xx whose body cannot be read, and names the status', async () => {
        const client = clientWith(async () => new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } }));

        const error = (await getOrder(client).catch((e: unknown) => e)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toMatch(/^The 200 response to GET \/v1\/orders\/o-1 could not be read: /);
        expect(error.request).toEqual({ method: 'GET', path: '/v1/orders/o-1' });
    });

    it('throws the library error for an error status whose body fails part way, and does not return the failure as data', async () => {
        const body = new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode('{"type":'));
                controller.error(new TypeError('terminated'));
            }
        });
        const client = clientWith(async () => new Response(body, { status: 500, headers: { 'content-type': 'application/json' } }));

        const error = (await getOrder(client).catch((e: unknown) => e)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('The 500 response to GET /v1/orders/o-1 could not be read: terminated');
        expect(error.request).toEqual({ method: 'GET', path: '/v1/orders/o-1' });
        expect(error.cause).toBeInstanceOf(TypeError);
    });

    it('throws the library error when the call fails before a request is sent', async () => {
        const error = (await callOperation({}, () => {
            throw new Error('bad parameter');
        }).catch((e: unknown) => e)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('The call failed before a request was sent: bad parameter');
        expect(error.request).toBeUndefined();
    });
});

describe('request summary', () => {
    it('is kept for a response without being a field of it', async () => {
        const response = await getOrder(clientWith(async () => json(404, PROBLEM)));

        expect(requestSummaryOf(response)).toEqual({ method: 'GET', path: '/v1/orders/o-1' });
        expect(JSON.stringify(response)).not.toContain('/v1/orders');
        expect(requestSummaryOf({ ...response })).toBeUndefined();
    });
});

describe('types', () => {
    it('narrows data by ok', async () => {
        const response = await getOrder(clientWith(async () => json(200, ORDER)));

        expectTypeOf(response).toEqualTypeOf<ApiResponse<Order>>();
        if (response.ok) {
            expectTypeOf(response.data).toEqualTypeOf<Order>();
        } else {
            expectTypeOf(response.data).toBeUnknown();
        }
        expectTypeOf(response.status).toBeNumber();
        expectTypeOf(response.headers).toEqualTypeOf<Headers>();
    });

    it('takes the success body of an operation with no parameters from its generated type', async () => {
        const client = createClientV0(createConfigV0({ baseUrl: 'http://orders.test', fetch: async () => json(200, {}) }));

        const response = await callOperation(client, (options) => Operations.getVersion(options));

        expectTypeOf(response).toEqualTypeOf<ApiResponse<GetVersionResponses[200]>>();
    });
});
