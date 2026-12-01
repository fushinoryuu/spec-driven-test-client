import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { ALLOW_PROTECTED_WRITES_VARIABLE, TestClientError, createClient, noAuth, type CreateClientOptions } from '../../../src/client/index.ts';
import { createGuard } from '../../../src/client/safety.ts';

// These tests use the real generated Orders clients with a fake `fetch`, so nothing touches the network. The guard works on the stage, so
// `prod` gets a base URL through the option, which is what a run against a deployed `prod` does.

type Fetch = typeof globalThis.fetch;

const UNLOCK = { [ALLOW_PROTECTED_WRITES_VARIABLE]: '1' };
const KEY_VARIABLE = 'TESTCLIENT_PROD_TESTS_API_KEY';
const KEY = 'a-key-that-must-never-be-printed';

function recorder() {
    const requests: Request[] = [];
    const fetch: Fetch = (input) => {
        requests.push(input as Request);
        return Promise.resolve(new Response(JSON.stringify({ status: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    };
    return { requests, fetch };
}

function clientFor(env: 'dev' | 'prod' | 'local', options: Partial<CreateClientOptions> = {}) {
    const { requests, fetch } = recorder();
    const client = createClient({ env, baseUrls: { ordersService: 'http://orders.test' }, variables: {}, auth: noAuth, fetch, ...options });
    return { client, requests };
}

const newOrder = { 'Idempotency-Key': 'key-1', createOrder: { customerId: 'c-1', items: [{ productId: 'p-1', quantity: 1 }] } };

let info: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    info = vi.spyOn(console, 'info').mockImplementation(() => {});
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('a protected environment', () => {
    it('blocks a POST before any network call, with the library error that names the stage and how to unlock', async () => {
        const { client, requests } = clientFor('prod');

        const error = (await client.ordersService.v1.orders.createOrder(newOrder).catch((caught: unknown) => caught)) as TestClientError;

        expect(requests).toHaveLength(0);
        expect(error).toBeInstanceOf(TestClientError);
        expect(error.request).toEqual({ method: 'POST', path: '/v1/orders' });
        expect(error.message).toContain('Blocked POST /v1/orders');
        expect(error.message).toContain('the prod environment is protected');
        expect(error.message).toContain('No request was sent');
        expect(error.message).toContain(`set ${ALLOW_PROTECTED_WRITES_VARIABLE}=1`);
        expect(error.message).toContain('allowProtectedWrites: true');
    });

    it('blocks the other operations that write, on a path that has an id', async () => {
        const { client, requests } = clientFor('prod');

        await expect(client.ordersService.v1.orders.cancelOrder({ orderId: 'o-1' })).rejects.toThrow('Blocked POST /v1/orders/o-1/cancel');

        expect(requests).toHaveLength(0);
    });

    it('blocks a write before the auth step, so it needs no key and sets no id', async () => {
        const authenticate = vi.fn(() => ({ 'x-api-key': KEY }));
        const { client, requests } = clientFor('prod', { auth: authenticate });

        await expect(client.ordersService.v1.orders.createOrder(newOrder)).rejects.toThrow('Blocked POST');

        expect(authenticate).not.toHaveBeenCalled();
        expect(requests).toHaveLength(0);
    });

    it('lets a GET through, on a route that needs a key and on one that does not', async () => {
        const { client, requests } = clientFor('prod', { auth: () => ({ 'x-api-key': KEY }) });

        const read = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        const health = await client.ordersService.v0.operations.getHealth();

        expect(read.status).toBe(200);
        expect(health.status).toBe(200);
        expect(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual(['GET /v1/orders/o-1', 'GET /v0/health']);
        expect(warn).not.toHaveBeenCalled();
    });

    it('allows only GET, HEAD and OPTIONS, in any letter case, and treats a method it does not know as a write', () => {
        const guard = createGuard({ stage: 'prod', allowProtectedWrites: false, variables: {} });
        const at = (method: string) => () => guard(new Request('http://orders.test/v1/orders?customerId=c-1', { method }));

        for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) expect(at(method)).not.toThrow();
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'PURGE']) expect(at(method)).toThrow(`Blocked ${method} /v1/orders:`);
    });

    it('does not put the query string, the key or a header in the message', () => {
        const guard = createGuard({ stage: 'prod', allowProtectedWrites: false, variables: { [KEY_VARIABLE]: KEY } });
        const request = new Request('http://orders.test/v1/orders?token=in-the-query', { method: 'POST', headers: { 'x-api-key': KEY } });

        const error = (() => {
            try {
                guard(request);
            } catch (caught) {
                return caught as TestClientError;
            }
            throw new Error('the guard did not throw');
        })();

        expect(error.message).not.toContain(KEY);
        expect(error.message).not.toContain('in-the-query');
        expect(error.request).toEqual({ method: 'POST', path: '/v1/orders' });
    });
});

describe('the unlock of writes to a protected environment', () => {
    it('allows a write only when the variable and the option are both set', async () => {
        const variables: Record<string, string> = { ...UNLOCK };
        const { client, requests } = clientFor('prod', { variables, allowProtectedWrites: true });

        const response = await client.ordersService.v1.orders.createOrder(newOrder);

        expect(response.status).toBe(200);
        expect(requests).toHaveLength(1);
        expect(requests[0].method).toBe('POST');
    });

    it('blocks a write with the variable alone, and says that the option is missing', async () => {
        const { client, requests } = clientFor('prod', { variables: UNLOCK });

        const error = (await client.ordersService.v1.orders.createOrder(newOrder).catch((caught: unknown) => caught)) as TestClientError;

        expect(requests).toHaveLength(0);
        expect(error.message).toContain('Still to do: pass { allowProtectedWrites: true } to createClient.');
    });

    it('blocks a write with the option alone, and says that the variable is missing', async () => {
        const { client, requests } = clientFor('prod', { allowProtectedWrites: true });

        const error = (await client.ordersService.v1.orders.createOrder(newOrder).catch((caught: unknown) => caught)) as TestClientError;

        expect(requests).toHaveLength(0);
        expect(error.message).toContain(`Still to do: set ${ALLOW_PROTECTED_WRITES_VARIABLE}=1.`);
    });

    it('accepts only the value 1 for the variable', async () => {
        for (const value of ['0', 'true', 'yes', '']) {
            const { client, requests } = clientFor('prod', { variables: { [ALLOW_PROTECTED_WRITES_VARIABLE]: value }, allowProtectedWrites: true });

            await expect(client.ordersService.v1.orders.createOrder(newOrder)).rejects.toThrow('Blocked POST');

            expect(requests).toHaveLength(0);
        }
    });

    it('reads the variable at every write, so removing it blocks the next one', async () => {
        const variables: Record<string, string | undefined> = { ...UNLOCK };
        const { client, requests } = clientFor('prod', { variables, allowProtectedWrites: true });

        await client.ordersService.v1.orders.createOrder(newOrder);
        delete variables[ALLOW_PROTECTED_WRITES_VARIABLE];
        await expect(client.ordersService.v1.orders.createOrder(newOrder)).rejects.toThrow('Blocked POST');

        expect(requests).toHaveLength(1);
    });

    it('logs every write that it allows, with the stage, the method and the path, and no key', async () => {
        const { client } = clientFor('prod', { variables: { ...UNLOCK, [KEY_VARIABLE]: KEY }, allowProtectedWrites: true, auth: () => ({ 'x-api-key': KEY }) });

        await client.ordersService.v1.orders.createOrder(newOrder);
        await client.ordersService.v1.orders.cancelOrder({ orderId: 'o-1' });
        await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        // A read is not logged. Each write is.
        expect(warn).toHaveBeenCalledTimes(2);
        expect(warn.mock.calls[0][0]).toBe(`WARNING: POST /v1/orders writes to the protected prod environment. It is allowed by ${ALLOW_PROTECTED_WRITES_VARIABLE}=1 and allowProtectedWrites: true.`);
        expect(warn.mock.calls[1][0]).toContain('POST /v1/orders/o-1/cancel');
        expect(JSON.stringify([...warn.mock.calls, ...info.mock.calls])).not.toContain(KEY);
    });

    it('checks the option when the client is made, so a string is not taken for true', () => {
        expect(() => createClient({ env: 'prod', variables: {}, allowProtectedWrites: 'false' as unknown as boolean })).toThrow(new TestClientError('allowProtectedWrites must be true or false.'));
    });
});

describe('an environment that is not protected', () => {
    it.each(['dev', 'local'] as const)('lets a write through on %s, with no unlock and no warning', async (env) => {
        const { client, requests } = clientFor(env);

        const response = await client.ordersService.v1.orders.createOrder(newOrder);

        expect(response.status).toBe(200);
        expect(requests).toHaveLength(1);
        expect(warn).not.toHaveBeenCalled();
    });

    it('ignores the unlock, and does not warn about a write it did not have to allow', async () => {
        const { client, requests } = clientFor('dev', { variables: UNLOCK, allowProtectedWrites: true });

        await client.ordersService.v1.orders.createOrder(newOrder);

        expect(requests).toHaveLength(1);
        expect(warn).not.toHaveBeenCalled();
    });
});

describe('the startup message', () => {
    const messages = () => info.mock.calls.map((call: unknown[]) => call[0]);

    it('says that the stage is not protected', () => {
        createClient({ env: 'dev', variables: {} });

        expect(messages()).toEqual(['Targeting the dev environment (not protected).']);
    });

    it('says that a protected stage allows only safe methods', () => {
        createClient({ env: 'prod', variables: {} });

        expect(messages()).toEqual(['Targeting the prod environment (protected: only GET, HEAD, OPTIONS are allowed).']);
    });

    it('says that writes are allowed on purpose, only when both parts of the unlock are set', () => {
        createClient({ env: 'prod', variables: UNLOCK, allowProtectedWrites: true });
        createClient({ env: 'prod', variables: UNLOCK });

        expect(messages()).toEqual(['Targeting the prod environment (protected, and writes are allowed on purpose).', 'Targeting the prod environment (protected: only GET, HEAD, OPTIONS are allowed).']);
    });

    it('is printed once for each client, and not for each call', async () => {
        const { client } = clientFor('prod');

        await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        await client.ordersService.v1.orders.getOrder({ orderId: 'o-2' });
        await client.ordersService.v0.operations.getHealth();

        expect(info).toHaveBeenCalledTimes(1);
    });

    it('holds no key and no base URL', () => {
        createClient({ env: 'prod', baseUrls: { ordersService: 'http://user:pass@orders.test' }, variables: { [KEY_VARIABLE]: KEY }, auth: () => ({ 'x-api-key': KEY }) });

        expect(messages().join('\n')).not.toMatch(/a-key-that|orders\.test|pass/);
    });

    it('is not printed for a client that fails to build', () => {
        expect(() => createClient({ env: 'qa' as 'dev', variables: {} })).toThrow('Unknown environment');

        expect(info).not.toHaveBeenCalled();
    });
});

describe('the types', () => {
    it('has the option as a boolean', () => {
        expectTypeOf<CreateClientOptions['allowProtectedWrites']>().toEqualTypeOf<boolean | undefined>();
    });
});
