import { describe, expect, expectTypeOf, it } from 'vitest';
import { TestClientError, CORRELATION_ID_HEADER, DEFAULT_TIMEOUT_MS, createClient, expectStatus, noAuth, type CallSettings, type CreateClientOptions } from '../../../src/client/index.ts';
import { MAX_TIMEOUT_MS } from '../../../src/client/transport.ts';

// These tests use the real generated Orders clients with a fake `fetch`, so nothing touches the network. The fake honors the abort signal of
// the request the way `fetch` does: it rejects with the reason of the signal.

type Fetch = typeof globalThis.fetch;

const BASE = { baseUrls: { ordersService: 'http://orders.test' }, variables: {}, auth: noAuth };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

// Answers after `delayMs` (at once when it is 0), unless the request is aborted first.
function recorder(delayMs = 0, respond: (request: Request) => Response = () => json(200, { status: 'ok' })) {
    const requests: Request[] = [];
    const fetch: Fetch = (input) => {
        const request = input as Request;
        requests.push(request);
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                try {
                    resolve(respond(request));
                } catch (error) {
                    reject(error);
                }
            }, delayMs);
            request.signal.addEventListener(
                'abort',
                () => {
                    clearTimeout(timer);
                    reject(request.signal.reason);
                },
                { once: true }
            );
        });
    };
    return { requests, fetch };
}

describe('the correlation id', () => {
    it('is on every request, on a protected route and on an open one, and is different for each', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ ...BASE, fetch });

        await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        await client.ordersService.v0.operations.getHealth();

        const ids = requests.map((request) => request.headers.get(CORRELATION_ID_HEADER));
        expect(CORRELATION_ID_HEADER).toBe('x-correlation-id');
        expect(new Set(ids).size).toBe(3);
        // The backend keeps an incoming id of 1 to 128 letters, digits and . _ : -, and replaces any other.
        for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
    });

    it('is kept when the caller sets one in headers', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ ...BASE, fetch, headers: { 'x-correlation-id': 'my-own-id' } });

        await client.ordersService.v0.operations.getHealth();

        expect(requests[0].headers.get('x-correlation-id')).toBe('my-own-id');
    });

    it('is in the library error, and is the one the request was sent with', async () => {
        const { requests, fetch } = recorder(0, () => {
            throw new TypeError('fetch failed');
        });
        const client = createClient({ ...BASE, fetch });

        const error = (await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }).catch((caught: unknown) => caught)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.correlationId).toBe(requests[0].headers.get('x-correlation-id'));
        expect(error.correlationId).toBeDefined();
    });

    it('is in the failure message when the response has none of its own', async () => {
        const { requests, fetch } = recorder(0, () => json(403, { message: 'Forbidden' }));
        const client = createClient({ ...BASE, fetch });

        const response = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        const sent = requests[0].headers.get('x-correlation-id');

        expect(() => expectStatus(200, response)).toThrow(`correlation id: ${sent} (sent with the request, the response has none)`);
    });

    it('is not replaced by the sent one when the response has its own', async () => {
        const { fetch } = recorder(0, () => json(404, { type: 'not-found', title: 'Not found', status: 404, correlationId: 'from-body' }));
        const client = createClient({ ...BASE, fetch });

        const response = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(() => expectStatus(200, response)).toThrow('correlation id: from-body\n');
    });
});

describe('the timeout', () => {
    it('is 30 seconds by default, a little over the 29 seconds of API Gateway', () => {
        expect(DEFAULT_TIMEOUT_MS).toBe(30_000);
    });

    it('makes a call that takes longer fail with the library error, with the request and the correlation id', async () => {
        const { requests, fetch } = recorder(500);
        const client = createClient({ ...BASE, fetch, timeoutMs: 20 });

        const error = (await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }).catch((caught: unknown) => caught)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('No response to GET /v1/orders/o-1: the request timed out');
        expect(error.request).toEqual({ method: 'GET', path: '/v1/orders/o-1' });
        expect(error.correlationId).toBe(requests[0].headers.get('x-correlation-id'));
        expect((error.cause as Error).name).toBe('TimeoutError');
    });

    it('leaves a call that answers in time alone', async () => {
        const { fetch } = recorder(5);
        const client = createClient({ ...BASE, fetch, timeoutMs: 1000 });

        const response = await client.ordersService.v0.operations.getHealth();

        expect(response.status).toBe(200);
    });

    it('can be set for one call, shorter than the client default', async () => {
        const { fetch } = recorder(500);
        const client = createClient({ ...BASE, fetch, timeoutMs: 5000 });

        const started = Date.now();
        const error = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }, { timeoutMs: 20 }).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(TestClientError);
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it('can be set for one call, longer than the client default', async () => {
        const { fetch } = recorder(80);
        const client = createClient({ ...BASE, fetch, timeoutMs: 20 });

        const slow = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }, { timeoutMs: 2000 });
        const fast = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }).catch((caught: unknown) => caught);

        expect(slow.status).toBe(200);
        expect(fast).toBeInstanceOf(TestClientError);
    });

    it('is the first argument of an operation with no request, and the second after an optional request', async () => {
        const { fetch } = recorder(500);
        const client = createClient({ ...BASE, fetch });

        const noRequest = await client.ordersService.v0.operations.getVersion({ timeoutMs: 20 }).catch((caught: unknown) => caught);
        const optionalRequest = await client.ordersService.v1.products.listProducts(undefined, { timeoutMs: 20 }).catch((caught: unknown) => caught);

        expect(noRequest).toBeInstanceOf(TestClientError);
        expect(optionalRequest).toBeInstanceOf(TestClientError);
    });

    it('applies to every version of a service', async () => {
        const { fetch } = recorder(500);
        const client = createClient({ ...BASE, fetch, timeoutMs: 20 });

        const v0 = await client.ordersService.v0.operations.getHealth().catch((caught: unknown) => caught);
        const v1 = await client.ordersService.v1.products.listProducts().catch((caught: unknown) => caught);

        expect(v0).toBeInstanceOf(TestClientError);
        expect(v1).toBeInstanceOf(TestClientError);
    });

    it('keeps the method, the headers and the body of the request it copies', async () => {
        const seen: { method: string; key: string | null; type: string | null; body: string }[] = [];
        const fetch: Fetch = async (input) => {
            const request = input as Request;
            seen.push({ method: request.method, key: request.headers.get('x-api-key'), type: request.headers.get('content-type'), body: await request.text() });
            return json(201, {});
        };
        const client = createClient({ ...BASE, fetch, auth: () => ({ 'x-api-key': 'a-key' }) });

        await client.ordersService.v1.orders.createOrder({ 'Idempotency-Key': 'k-1', createOrder: { customerId: 'c-1', items: [{ productId: 'p-1', quantity: 1 }] } });

        expect(seen).toEqual([{ method: 'POST', key: 'a-key', type: 'application/json', body: JSON.stringify({ customerId: 'c-1', items: [{ productId: 'p-1', quantity: 1 }] }) }]);
    });

    it('is refused when it is not a whole number of milliseconds in range, before any request', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ ...BASE, fetch });

        for (const timeoutMs of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_TIMEOUT_MS + 1, '5000' as unknown as number]) {
            expect(() => createClient({ ...BASE, fetch, timeoutMs }), String(timeoutMs)).toThrow('timeoutMs must be a whole number of milliseconds from 1 to 2147483647.');
            const error = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }, { timeoutMs }).catch((caught: unknown) => caught);
            expect(error, String(timeoutMs)).toBeInstanceOf(TestClientError);
        }
        expect(() => createClient({ ...BASE, fetch, timeoutMs: MAX_TIMEOUT_MS })).not.toThrow();
        expect(requests).toEqual([]);
    });

    it('refuses a setting it does not know, so a typo does not pass quietly', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ ...BASE, fetch });
        const typo = { timeout: 5 } as unknown as CallSettings;

        const error = (await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }, typo).catch((caught: unknown) => caught)) as TestClientError;
        const notAnObject = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }, 5000 as unknown as CallSettings).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('Unknown call setting "timeout". The only setting is timeoutMs.');
        expect(notAnObject).toBeInstanceOf(TestClientError);
        expect(requests).toEqual([]);
    });
});

describe('the timeout while the body is read', () => {
    // Sends the headers and the start of a body, then stalls. The body stream fails with the reason of the abort signal, as it does in `fetch`.
    function stalledBody(status: number): Fetch {
        return (input) => {
            const request = input as Request;
            const body = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('{"a":'));
                    request.signal.addEventListener('abort', () => controller.error(request.signal.reason), { once: true });
                }
            });
            return Promise.resolve(new Response(body, { status, headers: { 'content-type': 'application/json' } }));
        };
    }

    it('fails a 2xx response with the library error and the correlation id', async () => {
        const client = createClient({ ...BASE, fetch: stalledBody(200), timeoutMs: 20 });

        const error = (await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }).catch((caught: unknown) => caught)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('The 200 response to GET /v1/orders/o-1 could not be read: the request timed out');
        expect(error.correlationId).toBeDefined();
        expect((error.cause as Error).name).toBe('TimeoutError');
    });

    it('fails a response with an error status with the library error, and does not return the timeout as its data', async () => {
        const client = createClient({ ...BASE, fetch: stalledBody(500), timeoutMs: 20 });

        const error = (await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }).catch((caught: unknown) => caught)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('The 500 response to GET /v1/orders/o-1 could not be read: the request timed out');
        expect(error.request).toEqual({ method: 'GET', path: '/v1/orders/o-1' });
        expect(error.correlationId).toBeDefined();
        expect((error.cause as Error).name).toBe('TimeoutError');
    });
});

describe('the types of the call settings', () => {
    it('are the last, optional argument, and a timeout option exists on the client', () => {
        // Never called: these lines are checked by the typechecker.
        function typeChecks() {
            const client = createClient();
            void client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }, { timeoutMs: 5000 });
            void client.ordersService.v0.operations.getVersion({ timeoutMs: 5000 });
            // @ts-expect-error the settings have no other field
            void client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }, { retries: 3 });
            // @ts-expect-error the timeout is a number
            void client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }, { timeoutMs: '5s' });
        }
        expectTypeOf(typeChecks).toBeFunction();
        expectTypeOf<CreateClientOptions['timeoutMs']>().toEqualTypeOf<number | undefined>();
    });
});
