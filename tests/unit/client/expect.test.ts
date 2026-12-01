import { describe, expect, expectTypeOf, it } from 'vitest';
import { TestClientError, callOperation, ExpectationError, expectProblem, expectStatus, type ApiResponse, type Problem as LibraryProblem } from '../../../src/client/index.ts';
import { createClient, createConfig } from '../../../src/generated/orders-service-v1/client/index.ts';
import { Orders } from '../../../src/generated/orders-service-v1/sdk.gen.ts';
import type { Order, Problem } from '../../../src/generated/orders-service-v1/types.gen.ts';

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

const NOT_FOUND: Problem = { type: 'https://example.test/problems/not-found', title: 'Not found', status: 404, detail: 'No such order.', correlationId: 'corr-body' };

const VALIDATION: Problem = {
    type: 'https://example.test/problems/validation',
    title: 'Validation failed',
    status: 400,
    detail: 'The request is not valid.',
    correlationId: 'corr-400',
    errors: [
        { field: 'items[1].productId', message: 'unknown product' },
        { field: 'limit', message: 'too big' }
    ]
};

type Fetch = typeof globalThis.fetch;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

// The pending call of `getOrder`, answered by `answer`.
function pendingGetOrder(answer: () => Response | Promise<Response>) {
    const client = createClient(createConfig({ baseUrl: 'http://orders.test', fetch: (async () => answer()) as Fetch }));
    return callOperation(client, (options) => Orders.getOrder({ orderId: 'o-1' }, options));
}

async function settled(answer: () => Response): Promise<ApiResponse<Order>> {
    return pendingGetOrder(answer);
}

// Runs a function and returns what it throws, or fails the test when it does not throw.
function thrown(run: () => unknown): unknown {
    try {
        run();
    } catch (error) {
        return error;
    }
    throw new Error('Expected a throw, but the call returned.');
}

describe('expectStatus', () => {
    it('returns the typed body when the status matches', async () => {
        const response = await settled(() => json(200, ORDER));

        const order = expectStatus(200, response);

        expect(order).toEqual(ORDER);
        expectTypeOf(order).toEqualTypeOf<Order>();
    });

    it('works on the pending call, with no await before it', async () => {
        const order = expectStatus(
            200,
            pendingGetOrder(() => json(200, ORDER))
        );

        expectTypeOf(order).toEqualTypeOf<Promise<Order>>();
        expect(await order).toEqual(ORDER);
    });

    it('returns the body of an error status as unknown, so the Problem is read through expectProblem', async () => {
        const response = await settled(() => json(404, NOT_FOUND));

        const body = expectStatus(404, response);

        expect(body).toEqual(NOT_FOUND);
        expectTypeOf(body).toBeUnknown();
    });

    it('fails with the request, the statuses, the correlation id from the header, and the body', async () => {
        const response = await settled(() => json(404, NOT_FOUND, { 'x-correlation-id': 'corr-header' }));

        const error = thrown(() => expectStatus(200, response));

        expect(error).toBeInstanceOf(ExpectationError);
        expect((error as Error).message).toBe(
            [
                'Expected status 200 but got 404 for GET /v1/orders/o-1',
                '  correlation id: corr-header',
                '  response body: {',
                '    "type": "https://example.test/problems/not-found",',
                '    "title": "Not found",',
                '    "status": 404,',
                '    "detail": "No such order.",',
                '    "correlationId": "corr-body"',
                '  }'
            ].join('\n')
        );
    });

    it('reads the correlation id from the Problem when the response has no header', async () => {
        const response = await settled(() => json(404, NOT_FOUND));

        const error = thrown(() => expectStatus(200, response)) as Error;

        expect(error.message).toContain('correlation id: corr-body');
    });

    it('reads the correlation id from the Problem when the header is empty', async () => {
        const response = await settled(() => json(404, NOT_FOUND, { 'x-correlation-id': '' }));

        const error = thrown(() => expectStatus(200, response)) as Error;

        expect(error.message).toContain('correlation id: corr-body');
    });

    it('says there is no correlation id for a plain gateway body, and prints that body', async () => {
        const response = await settled(() => json(403, { message: 'Forbidden' }));

        const error = thrown(() => expectStatus(200, response)) as Error;

        expect(error.message).toBe(['Expected status 200 but got 403 for GET /v1/orders/o-1', '  correlation id: none', '  response body: {', '    "message": "Forbidden"', '  }'].join('\n'));
    });

    it('prints a text body as it is', async () => {
        const response = await settled(() => new Response('Service Unavailable', { status: 503, headers: { 'content-type': 'text/plain' } }));

        const error = thrown(() => expectStatus(200, response)) as Error;

        expect(error.message).toContain('response body: Service Unavailable');
    });

    it('cuts a long body', async () => {
        const response = await settled(() => new Response('x'.repeat(5000), { status: 500, headers: { 'content-type': 'text/plain' } }));

        const error = thrown(() => expectStatus(200, response)) as Error;

        expect(error.message.length).toBeLessThan(1300);
        expect(error.message).toContain('... (cut at 1000 characters)');
    });

    it('leaves out the request when the response is a copy that lost it', async () => {
        const response = await settled(() => json(404, NOT_FOUND));

        const error = thrown(() => expectStatus(200, { ...response })) as Error;

        expect(error.message.split('\n')[0]).toBe('Expected status 200 but got 404');
    });

    it('rejects with the same failure message when the pending call resolves to another status', async () => {
        const error = await expectStatus(
            200,
            pendingGetOrder(() => json(404, NOT_FOUND))
        ).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ExpectationError);
        expect((error as Error).message.split('\n')[0]).toBe('Expected status 200 but got 404 for GET /v1/orders/o-1');
    });

    it('rejects with the library error when the pending call has no response', async () => {
        const failing = pendingGetOrder(() => {
            throw new TypeError('fetch failed');
        });

        const error = await expectStatus(200, failing).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(TestClientError);
    });
});

describe('expectProblem', () => {
    it('returns the typed Problem when the response matches', async () => {
        const response = await settled(() => json(404, NOT_FOUND));

        const problem = expectProblem(response, { status: 404, title: 'Not found', detail: /no such/i });

        expect(problem).toEqual(NOT_FOUND);
        expectTypeOf(problem).toEqualTypeOf<LibraryProblem>();
    });

    it('works on the pending call, with no await before it', async () => {
        const problem = expectProblem(
            pendingGetOrder(() => json(404, NOT_FOUND)),
            { status: 404 }
        );

        expectTypeOf(problem).toEqualTypeOf<Promise<LibraryProblem>>();
        expect((await problem).correlationId).toBe('corr-body');
    });

    it('accepts a status alone, and any other fields of the Problem', async () => {
        const response = await settled(() => json(400, VALIDATION));

        expect(expectProblem(response, { status: 400 }).title).toBe('Validation failed');
    });

    it('checks that errors list the fields, and allows other entries', async () => {
        const response = await settled(() => json(400, VALIDATION));

        expect(expectProblem(response, { status: 400, fields: ['items[1].productId'] }).errors).toHaveLength(2);

        const error = thrown(() => expectProblem(response, { status: 400, fields: ['items[1].productId', 'customerId', 'quantity'] })) as Error;
        expect(error.message).toContain('  - errors does not list customerId, quantity (it lists items[1].productId, limit)');
    });

    it('says what is listed when a Problem has no errors at all', async () => {
        const response = await settled(() => json(404, NOT_FOUND));

        const error = thrown(() => expectProblem(response, { status: 404, fields: ['limit'] })) as Error;

        expect(error.message).toContain('  - errors does not list limit (it lists nothing)');
    });

    it('fails when the status is not the expected one, with the request, the correlation id and the body', async () => {
        const response = await settled(() => json(404, NOT_FOUND));

        const error = thrown(() => expectProblem(response, { status: 409 }));

        expect(error).toBeInstanceOf(ExpectationError);
        const lines = (error as Error).message.split('\n');
        expect(lines[0]).toBe('Expected a Problem with status 409 but got status 404 for GET /v1/orders/o-1');
        expect(lines[1]).toBe('  correlation id: corr-body');
        expect((error as Error).message).toContain('"title": "Not found"');
    });

    it('fails on a success response', async () => {
        const response = await settled(() => json(200, ORDER));

        const error = thrown(() => expectProblem(response, { status: 404 })) as Error;

        expect(error.message.split('\n')[0]).toBe('Expected a Problem with status 404 but got status 200 for GET /v1/orders/o-1');
    });

    it('fails when the body is a plain gateway body and not a Problem', async () => {
        const response = await settled(() => json(403, { message: 'Forbidden' }));

        const error = thrown(() => expectProblem(response, { status: 403 })) as Error;

        expect(error.message).toBe(['Expected a Problem body for GET /v1/orders/o-1, but the body is not one (it needs type, title, status and correlationId)', '  correlation id: none', '  response body: {', '    "message": "Forbidden"', '  }'].join('\n'));
    });

    it('fails when the body is text, and prints it', async () => {
        const response = await settled(() => new Response('Service Unavailable', { status: 503, headers: { 'content-type': 'text/plain' } }));

        const error = thrown(() => expectProblem(response, { status: 503 })) as Error;

        expect(error).toBeInstanceOf(ExpectationError);
        expect(error.message.split('\n')[0]).toBe('Expected a Problem body for GET /v1/orders/o-1, but the body is not one (it needs type, title, status and correlationId)');
        expect(error.message).toContain('response body: Service Unavailable');
    });

    it('fails when the error response has no content', async () => {
        const response = await settled(() => new Response(null, { status: 404 }));

        const error = thrown(() => expectProblem(response, { status: 404 })) as Error;

        expect(error).toBeInstanceOf(ExpectationError);
        expect(error.message).toContain('correlation id: none');
        expect(error.message).toContain('response body: {}');
    });

    it('fails when the status in the body is not the HTTP status', async () => {
        const response = await settled(() => json(404, { ...NOT_FOUND, status: 500 }));

        const error = thrown(() => expectProblem(response, { status: 404 })) as Error;

        expect(error.message).toContain('  - the status in the body is 500, the HTTP status is 404');
    });

    it('lists every field that does not match, for a string and for a regular expression', async () => {
        const response = await settled(() => json(404, NOT_FOUND));

        const error = thrown(() => expectProblem(response, { status: 404, type: 'https://example.test/problems/other', title: /^Gone/, detail: 'No such order.' })) as Error;

        const lines = error.message.split('\n');
        expect(lines[0]).toBe('The Problem for GET /v1/orders/o-1 does not match:');
        expect(lines[1]).toBe('  - type: expected "https://example.test/problems/other" but got "https://example.test/problems/not-found"');
        expect(lines[2]).toBe('  - title: expected /^Gone/ but got "Not found"');
        expect(lines).not.toContain('  - detail: expected "No such order." but got "No such order."');
        expect(lines[3]).toBe('  correlation id: corr-body');
    });

    it('fails when a field the matcher asks for is missing from the Problem', async () => {
        const response = await settled(() => json(404, { ...NOT_FOUND, detail: undefined }));

        const error = thrown(() => expectProblem(response, { status: 404, detail: 'No such order.' })) as Error;

        expect(error.message).toContain('  - detail: expected "No such order." but got undefined');
    });

    it('rejects with the failure message when the pending call resolves to another status', async () => {
        const error = await expectProblem(
            pendingGetOrder(() => json(404, NOT_FOUND)),
            { status: 409 }
        ).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ExpectationError);
        expect((error as Error).message.split('\n')[0]).toBe('Expected a Problem with status 409 but got status 404 for GET /v1/orders/o-1');
    });
});
