import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { stageSettings } from '../../../config/environments.ts';
import { TestClientError, apiKeyAuth, createClient, expectStatus, noAuth, type AuthContext, type CreateClientOptions } from '../../../src/client/index.ts';
import { apiKeyVariable, baseUrlVariable, selectStage } from '../../../src/client/config.ts';

// These tests use the real generated Orders clients with a fake `fetch`, so nothing touches the network and no real variable is read:
// every client gets its own `variables`.

// A fake key. Every test that could leak it checks the errors for this exact text.
const KEY = 'sentinel-key-0123456789';

type Fetch = typeof globalThis.fetch;

function recorder(respond: (request: Request) => Response | Promise<Response> = () => json(200, { status: 'ok' })) {
    const requests: Request[] = [];
    const fetch: Fetch = async (input) => {
        const request = input as Request;
        requests.push(request);
        return respond(request);
    };
    return { requests, fetch };
}

function json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const TESTS_KEY = { TESTCLIENT_DEV_TESTS_API_KEY: KEY };

describe('the environment', () => {
    it('is the env option first', () => {
        expect(selectStage('local', { TEST_ENV: 'prod' })).toBe('local');
    });

    it('is TEST_ENV when there is no option', () => {
        expect(selectStage(undefined, { TEST_ENV: 'prod' })).toBe('prod');
    });

    it('is dev when there is neither, and an empty TEST_ENV counts as not set', () => {
        expect(selectStage(undefined, {})).toBe('dev');
        expect(selectStage(undefined, { TEST_ENV: '' })).toBe('dev');
    });

    it('stops with the valid environments and where the wrong one came from', () => {
        expect(() => selectStage('staging', {})).toThrow(/Unknown environment "staging" \(from the env option\)\. The environments are dev, prod, local/);
        expect(() => selectStage(undefined, { TEST_ENV: 'qa' })).toThrow(/Unknown environment "qa" \(from TEST_ENV\)/);
        expect(() => createClient({ variables: { TEST_ENV: 'qa' } })).toThrow(TestClientError);
    });

    it('flags prod as protected, and dev and local as not', () => {
        expect(stageSettings).toEqual({ dev: { protected: false }, prod: { protected: true }, local: { protected: false } });
    });

    it('names the variables after the stage, the service and the caller', () => {
        expect(apiKeyVariable('dev', 'tests')).toBe('TESTCLIENT_DEV_TESTS_API_KEY');
        expect(apiKeyVariable('local', 'tests')).toBe('TESTCLIENT_LOCAL_TESTS_API_KEY');
        expect(baseUrlVariable('dev', 'ordersService')).toBe('TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL');
        expect(baseUrlVariable('prod', 'customersService')).toBe('TESTCLIENT_PROD_CUSTOMERS_SERVICE_BASE_URL');
    });
});

describe('the base URL of a service', () => {
    it('is the mock URL on local, from TEST_ENV', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ fetch, variables: { TEST_ENV: 'local', TESTCLIENT_LOCAL_TESTS_API_KEY: KEY } });

        await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(requests[0].url).toBe('http://127.0.0.1:4011/v1/orders/o-1');
    });

    it('is the variable on dev, where config has no URL', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ fetch, variables: { ...TESTS_KEY, TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'https://abc.example.test/dev' } });

        await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(requests[0].url).toBe('https://abc.example.test/dev/v1/orders/o-1');
    });

    it('takes the baseUrls option over the variable, and the variable over the config', async () => {
        const { requests, fetch } = recorder();
        const variables = { TEST_ENV: 'local', TESTCLIENT_LOCAL_TESTS_API_KEY: KEY, TESTCLIENT_LOCAL_ORDERS_SERVICE_BASE_URL: 'http://variable.test' };

        await createClient({ fetch, variables }).ordersService.v0.operations.getHealth();
        await createClient({ fetch, variables, baseUrls: { ordersService: 'http://option.test' } }).ordersService.v0.operations.getHealth();

        expect(requests.map((request) => new URL(request.url).host)).toEqual(['variable.test', 'option.test']);
    });

    it('has no trailing slash, so the path has no double slash', async () => {
        const { requests, fetch } = recorder();
        await createClient({ fetch, baseUrls: { ordersService: 'http://orders.test/' }, variables: {} }).ordersService.v0.operations.getHealth();
        expect(requests[0].url).toBe('http://orders.test/v0/health');
    });

    it('falls through to the next source when a baseUrls entry or a variable is empty', async () => {
        const { requests, fetch } = recorder();
        const local = { TEST_ENV: 'local', TESTCLIENT_LOCAL_TESTS_API_KEY: KEY };

        // An empty variable (an unset shell variable in CI, for example) falls to config/environments.ts.
        await createClient({ fetch, variables: { ...local, TESTCLIENT_LOCAL_ORDERS_SERVICE_BASE_URL: '' } }).ordersService.v0.operations.getHealth();
        // An empty baseUrls entry falls to the variable.
        await createClient({ fetch, baseUrls: { ordersService: '' }, variables: { ...local, TESTCLIENT_LOCAL_ORDERS_SERVICE_BASE_URL: 'http://variable.test' } }).ordersService.v0.operations.getHealth();
        // Both empty, on a stage with no static URL: nothing is left, and no request is sent.
        const none = await thrownBy(() => createClient({ fetch, baseUrls: { ordersService: '' }, variables: { TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: '' } }).ordersService.v0.operations.getHealth());

        expect(requests.map((request) => new URL(request.url).host)).toEqual(['127.0.0.1:4011', 'variable.test']);
        expect(none).toBeInstanceOf(TestClientError);
        expect((none as TestClientError).message).toContain('No base URL for ordersService in the dev environment');
    });

    it('is read when the service is first used, and never kept between clients', async () => {
        const { requests, fetch } = recorder();
        const variables: Record<string, string | undefined> = {};
        const first = createClient({ fetch, variables });
        variables.TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL = 'http://run-1.test';
        await first.ordersService.v0.operations.getHealth();

        variables.TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL = 'http://run-2.test';
        await createClient({ fetch, variables }).ordersService.v0.operations.getHealth();

        expect(requests.map((request) => new URL(request.url).host)).toEqual(['run-1.test', 'run-2.test']);
    });

    it('stops with the variable to set when a stage has no URL, and names the stages that have one', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ fetch, variables: {} });

        const error = await thrownBy(() => client.ordersService.v0.operations.getHealth());

        expect(error).toBeInstanceOf(TestClientError);
        expect((error as TestClientError).message).toContain('No base URL for ordersService in the dev environment');
        expect((error as TestClientError).message).toContain('TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL');
        expect((error as TestClientError).message).toContain('baseUrls.ordersService');
        expect((error as TestClientError).message).toContain('has a URL in config/environments.ts for local');
        expect(requests).toEqual([]);
    });

    it('stops at createClient for a service that is not in the package', () => {
        const baseUrls = { customersService: 'http://customers.test' } as unknown as CreateClientOptions['baseUrls'];
        expect(() => createClient({ baseUrls, variables: {} })).toThrow('Unknown service "customersService" in baseUrls. The services are ordersService.');
    });

    it('rejects a URL that is not http or https, and never prints it', async () => {
        const secret = 'ftp://user:pa55word@host.test';
        const client = createClient({ auth: noAuth, variables: { TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: secret } });

        const error = (await thrownBy(() => client.ordersService.v0.operations.getHealth())) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toContain('TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL');
        expect(error.message).not.toContain('pa55word');
        expect(() => createClient({ baseUrls: { ordersService: 'not a url' }, variables: {} })).toThrow('baseUrls.ordersService is not a URL');
    });
});

describe('the API key', () => {
    it('is sent on a route that needs one, in x-api-key', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ fetch, variables: { ...TESTS_KEY, TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'http://orders.test' } });

        await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        await client.ordersService.v1.products.listProducts();

        expect(requests.map((request) => request.headers.get('x-api-key'))).toEqual([KEY, KEY]);
    });

    it('is not sent on an open route, which also works with no key set', async () => {
        const { requests, fetch } = recorder();
        const client = createClient({ fetch, variables: { TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'http://orders.test' } });

        const response = await client.ordersService.v0.operations.getHealth();

        expect(response.status).toBe(200);
        expect(requests[0].headers.has('x-api-key')).toBe(false);
    });

    it('is read from the variable of the selected stage and caller only', async () => {
        const { requests, fetch } = recorder();
        const variables = { TEST_ENV: 'local', TESTCLIENT_DEV_TESTS_API_KEY: 'dev-key-value', TESTCLIENT_LOCAL_SERVICES_API_KEY: 'services-key-value', TESTCLIENT_LOCAL_TESTS_API_KEY: KEY };

        await createClient({ fetch, variables }).ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(requests[0].headers.get('x-api-key')).toBe(KEY);
    });

    it('is missing: the call stops before a request, and the error names the variable', async () => {
        const { requests, fetch } = recorder();
        const variables = { TEST_ENV: 'local', TESTCLIENT_LOCAL_SERVICES_API_KEY: 'services-key-value', TESTCLIENT_DEV_TESTS_API_KEY: 'dev-key-value' };

        const error = (await createClient({ fetch, variables })
            .ordersService.v1.orders.getOrder({ orderId: 'o-1' })
            .catch((caught: unknown) => caught)) as TestClientError;

        expect(error).toBeInstanceOf(TestClientError);
        expect(error.message).toBe('No API key for the tests caller on local. Set TESTCLIENT_LOCAL_TESTS_API_KEY, or pass auth: noAuth to call with no key.');
        expect(requests).toEqual([]);
    });

    it('never comes from the services key, and the services and admin callers are refused', () => {
        expect(() => createClient({ caller: 'services' as 'tests', variables: {} })).toThrow('The "services" caller is not supported, and the library never loads that key.');
        expect(() => createClient({ caller: 'admin' as 'tests', variables: {} })).toThrow('The "admin" caller is not supported yet.');
        expect(() => createClient({ caller: 'tests', variables: {} })).not.toThrow();
    });

    it('can be left out with noAuth, and an empty value counts as missing', async () => {
        const { requests, fetch } = recorder();
        const base = { TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'http://orders.test' };

        await createClient({ fetch, auth: noAuth, variables: base }).ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        const empty = await createClient({ fetch, variables: { ...base, TESTCLIENT_DEV_TESTS_API_KEY: '' } })
            .ordersService.v1.orders.getOrder({ orderId: 'o-1' })
            .catch((caught: unknown) => caught);

        expect(requests).toHaveLength(1);
        expect(requests[0].headers.has('x-api-key')).toBe(false);
        expect(empty).toBeInstanceOf(TestClientError);
    });

    it('goes in the header a provider names, and a provider can be a function of the context', async () => {
        const { requests, fetch } = recorder();
        const contexts: AuthContext[] = [];
        const base = { TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'http://orders.test' };

        await createClient({ fetch, variables: base, auth: apiKeyAuth('static-value', { header: 'x-other-key' }) }).ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        await createClient({
            fetch,
            variables: base,
            auth: async (context) => {
                contexts.push(context);
                return { authorization: 'Bearer token-value' };
            }
        }).ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(requests[0].headers.get('x-other-key')).toBe('static-value');
        expect(requests[0].headers.has('x-api-key')).toBe(false);
        expect(requests[1].headers.get('authorization')).toBe('Bearer token-value');
        expect(contexts).toEqual([{ stage: 'dev', caller: 'tests', service: 'ordersService' }]);
        expect(() => apiKeyAuth('')).toThrow(TestClientError);
    });

    it('does not appear in an error, a message, or a failed assertion', async () => {
        const base = { ...TESTS_KEY, TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'http://orders.test' };
        const failures: unknown[] = [];

        // A network error, with the key in the request that failed.
        const network = createClient({ variables: base, fetch: async () => Promise.reject(new TypeError('fetch failed')) });
        failures.push(await network.ordersService.v1.orders.getOrder({ orderId: 'o-1' }).catch((caught: unknown) => caught));
        // A missing base URL, an unknown environment, a bad caller and a provider that throws with a key in its message.
        failures.push(await thrownBy(() => createClient({ variables: TESTS_KEY }).ordersService.v1.orders.getOrder({ orderId: 'o-1' })));
        failures.push(captureThrown(() => createClient({ variables: { ...TESTS_KEY, TEST_ENV: 'staging' } })));
        failures.push(captureThrown(() => createClient({ variables: TESTS_KEY, caller: 'admin' as 'tests' })));
        const leaky = createClient({
            variables: base,
            fetch: recorder().fetch,
            auth: () => {
                throw new Error(`the key is ${KEY}`);
            }
        });
        failures.push(await leaky.ordersService.v1.orders.getOrder({ orderId: 'o-1' }).catch((caught: unknown) => caught));
        // A response of 403 and the assertion that fails on it.
        const forbidden = createClient({ variables: base, fetch: recorder(() => json(403, { message: 'Forbidden' })).fetch });
        const response = await forbidden.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        failures.push(captureThrown(() => expectStatus(200, response)));

        for (const failure of failures) {
            expect(failure).toBeInstanceOf(Error);
            const error = failure as Error;
            const printed = [error.message, error.stack, String(error), JSON.stringify(error), JSON.stringify(Object.entries(error))].join('\n');
            expect(printed, error.message).not.toContain(KEY);
        }
        const wrapped = failures.find((failure) => failure instanceof TestClientError && failure.message.startsWith('The auth provider failed')) as TestClientError;
        expect(wrapped.message).toBe('The auth provider failed (Error).');
        expect(wrapped.cause).toBeInstanceOf(Error);
    });
});

describe('the types of createClient', () => {
    it('accepts no options, a known environment and the tests caller only', () => {
        // Never called: these lines are checked by the typechecker.
        function typeChecks() {
            createClient();
            createClient({ env: 'local' });
            // @ts-expect-error not an environment
            createClient({ env: 'qa' });
            // @ts-expect-error only the tests caller exists
            createClient({ caller: 'admin' });
            // @ts-expect-error the customers service is not in the package
            createClient({ baseUrls: { customersService: 'http://customers.test' } });
        }
        expectTypeOf(typeChecks).toBeFunction();
    });
});

describe('the default client', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it('does not fail on import when TEST_ENV is wrong, and fails clearly when it is used', async () => {
        vi.stubEnv('TEST_ENV', 'staging');
        vi.resetModules();

        const { testclient } = await import('../../../src/client/index.ts');

        expect(Object.keys(testclient)).toEqual(['ordersService']);
        expect(() => testclient.ordersService).toThrow('Unknown environment "staging" (from TEST_ENV)');
    });

    it('is built from the variables on first use and then stays the same', async () => {
        const { requests, fetch } = recorder();
        vi.stubEnv('TEST_ENV', 'local');
        vi.stubEnv('TESTCLIENT_LOCAL_TESTS_API_KEY', KEY);
        vi.stubGlobal('fetch', fetch);
        vi.resetModules();

        const { testclient } = await import('../../../src/client/index.ts');
        const response = await testclient.ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(response.status).toBe(200);
        expect(requests[0].url).toBe('http://127.0.0.1:4011/v1/orders/o-1');
        expect(requests[0].headers.get('x-api-key')).toBe(KEY);
        expect(testclient.ordersService).toBe(testclient.ordersService);
    });

    it('can never write to a protected environment, even with the variable set, and still reads', async () => {
        const { requests, fetch } = recorder();
        vi.stubEnv('TEST_ENV', 'prod');
        vi.stubEnv('TESTCLIENT_ALLOW_PROTECTED_WRITES', '1');
        vi.stubEnv('TESTCLIENT_PROD_ORDERS_SERVICE_BASE_URL', 'http://orders.test');
        vi.stubEnv('TESTCLIENT_PROD_TESTS_API_KEY', KEY);
        vi.stubGlobal('fetch', fetch);
        vi.resetModules();

        // The module is imported again after the reset, so the error class is the one of this import.
        const { testclient, TestClientError: BlockedError } = await import('../../../src/client/index.ts');
        const error = await testclient.ordersService.v1.orders.createOrder({ 'Idempotency-Key': 'key-1', createOrder: { customerId: 'c-1', items: [{ productId: 'p-1', quantity: 1 }] } }).catch((caught: unknown) => caught);
        const read = await testclient.ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(error).toBeInstanceOf(BlockedError);
        expect((error as TestClientError).message).toContain('Blocked POST /v1/orders');
        expect(read.status).toBe(200);
        // Only the read reached `fetch`.
        expect(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual(['GET /v1/orders/o-1']);
    });
});

// Runs a call and returns what it threw. A service with no base URL throws when it is read, before any promise exists.
async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
    try {
        await run();
    } catch (error) {
        return error;
    }
    throw new Error('Expected the call to throw.');
}

function captureThrown(run: () => unknown): unknown {
    try {
        run();
    } catch (error) {
        return error;
    }
    throw new Error('Expected the call to throw.');
}
