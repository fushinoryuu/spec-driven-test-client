import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { TestClientError, createClient, expectStatus, noAuth, type ApiClient, type ApiResponse, type CallSettings } from '../../../src/client/index.ts';
import { createFacade } from '../../../src/client/facade.ts';
import { services, version, type ServiceVersion } from '../../../src/client/services.ts';
import * as ordersRuntime from '../../../src/generated/orders-service-v1/client/index.ts';
import type { Client } from '../../../src/generated/orders-service-v1/client/index.ts';
import type { Orders } from '../../../src/generated/orders-service-v1/sdk.gen.ts';
import type { CreateOrder, CreateOrderResponse, GetOrderResponse, ListOrdersResponse, ListProductsResponse, Order, Problem } from '../../../src/generated/orders-service-v1/types.gen.ts';
import type { GetVersionResponse } from '../../../src/generated/orders-service-v0/types.gen.ts';

// These tests use the real generated Orders clients with a fake `fetch`, so nothing touches the network.

const BASE_URL = 'http://orders.test';

// Most clients here are built with no `variables`, so they read the shell. This sets what they depend on, so a TEST_ENV or a base URL that is
// exported in the shell never changes these tests. An empty base URL counts as not set.
beforeEach(() => {
    vi.stubEnv('TEST_ENV', 'dev');
    vi.stubEnv('TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL', '');
});

afterEach(() => {
    vi.unstubAllEnvs();
});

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

const NOT_FOUND: Problem = { type: 'https://example.test/problems/not-found', title: 'Not found', status: 404, detail: 'No such order.', correlationId: 'corr-1' };

type Fetch = typeof globalThis.fetch;

type Seen = { method: string; url: string; headers: Headers; body: string };

function json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// A fake `fetch` that records every request and answers with `answer`.
function recordingFetch(answer: (seen: Seen) => Response | Promise<Response> = () => json(200, {})) {
    const seen: Seen[] = [];
    const fetch = (async (input: Request) => {
        const record = { method: input.method, url: input.url, headers: input.headers, body: await input.text() };
        seen.push(record);
        return answer(record);
    }) as unknown as Fetch;
    return { fetch, seen };
}

describe('the types of the client', () => {
    // Nothing here sends a request: the calls are inside functions that are never called, and this `fetch` fails the test if one is sent.
    const noRequest = (async () => {
        throw new Error('A type test sent a request.');
    }) as unknown as Fetch;
    // Built while the file loads, before any hook runs, so it takes its variables from the options and not from the shell.
    const client = createClient({ auth: noAuth, baseUrls: { ordersService: BASE_URL }, variables: {}, fetch: noRequest });

    it('offers the services, the versions, the groups and the operations of the registry, and nothing else', () => {
        expectTypeOf<keyof ApiClient>().toEqualTypeOf<'ordersService'>();
        expectTypeOf<keyof ApiClient['ordersService']>().toEqualTypeOf<'v0' | 'v1'>();
        expectTypeOf<keyof ApiClient['ordersService']['v0']>().toEqualTypeOf<'operations'>();
        expectTypeOf<keyof ApiClient['ordersService']['v1']>().toEqualTypeOf<'orders' | 'products'>();
        expectTypeOf<keyof ApiClient['ordersService']['v0']['operations']>().toEqualTypeOf<'getHealth' | 'getVersion'>();
        expectTypeOf<keyof ApiClient['ordersService']['v1']['orders']>().toEqualTypeOf<'listOrders' | 'createOrder' | 'getOrder' | 'cancelOrder'>();
        expectTypeOf<keyof ApiClient['ordersService']['v1']['products']>().toEqualTypeOf<'listProducts'>();
    });

    it('createOrder takes the generated request and returns a response of the order model', () => {
        expectTypeOf(client.ordersService.v1.orders.createOrder).parameter(0).toEqualTypeOf<{ 'Idempotency-Key': string; createOrder: CreateOrder }>();
        expectTypeOf(client.ordersService.v1.orders.createOrder).parameter(0).toEqualTypeOf<Parameters<typeof Orders.createOrder>[0]>();
        expectTypeOf(client.ordersService.v1.orders.createOrder).returns.toEqualTypeOf<Promise<ApiResponse<CreateOrderResponse>>>();
        expectTypeOf<CreateOrderResponse>().toEqualTypeOf<Order>();
    });

    it('getOrder, listOrders, listProducts and getVersion return the success model of their own operation', () => {
        expectTypeOf(client.ordersService.v1.orders.getOrder).parameter(0).toEqualTypeOf<{ orderId: string }>();
        expectTypeOf(client.ordersService.v1.orders.getOrder).returns.toEqualTypeOf<Promise<ApiResponse<GetOrderResponse>>>();
        expectTypeOf(client.ordersService.v1.orders.listOrders).returns.toEqualTypeOf<Promise<ApiResponse<ListOrdersResponse>>>();
        expectTypeOf(client.ordersService.v1.products.listProducts).returns.toEqualTypeOf<Promise<ApiResponse<ListProductsResponse>>>();
        expectTypeOf(client.ordersService.v0.operations.getVersion).returns.toEqualTypeOf<Promise<ApiResponse<GetVersionResponse>>>();
    });

    it('narrows the body by `ok`, and expectStatus returns the typed body of a success status', () => {
        const narrow = (response: Awaited<ReturnType<typeof client.ordersService.v1.orders.getOrder>>) => {
            if (response.ok) expectTypeOf(response.data).toEqualTypeOf<Order>();
            else expectTypeOf(response.data).toBeUnknown();
        };
        expect(narrow).toBeTypeOf('function');
        const status = () => expectStatus(200, client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }));
        expectTypeOf(status).returns.resolves.toEqualTypeOf<Order>();
    });

    it('takes an optional request when every parameter is optional, and only the settings when there is no request', () => {
        expectTypeOf(client.ordersService.v1.products.listProducts).parameters.toEqualTypeOf<[request?: { cursor?: string; limit?: number }, settings?: CallSettings]>();
        expectTypeOf(client.ordersService.v0.operations.getVersion).parameters.toEqualTypeOf<[settings?: CallSettings]>();
        expectTypeOf(client.ordersService.v0.operations.getHealth).parameters.toEqualTypeOf<[settings?: CallSettings]>();
    });

    // Never called: each line is a compile error, and `@ts-expect-error` fails the typecheck if one stops being an error.
    function theseAreTypeErrors(): void {
        // A required field is missing.
        // @ts-expect-error getOrder needs an orderId
        void client.ordersService.v1.orders.getOrder({});
        // @ts-expect-error createOrder needs the Idempotency-Key header
        void client.ordersService.v1.orders.createOrder({ createOrder: { customerId: 'c-1', items: [] } });
        // @ts-expect-error a field that the request does not have
        void client.ordersService.v1.orders.getOrder({ orderId: 'o-1', unknown: true });
        // @ts-expect-error a request is required when a parameter is
        void client.ordersService.v1.orders.getOrder();
        // @ts-expect-error getVersion takes no request, and the settings have no field of that name
        void client.ordersService.v0.operations.getVersion({ orderId: 'o-1' });
        // An unknown version.
        // @ts-expect-error orders-service has no v2
        void client.ordersService.v2;
        // An operation of another group, version or service.
        // @ts-expect-error getOrder is in the orders group of v1, not in the operations group of v0
        void client.ordersService.v0.operations.getOrder;
        // @ts-expect-error getVersion is on v0, not on v1
        void client.ordersService.v1.operations;
        // @ts-expect-error the customers service is not registered in 0.1.0
        void client.customersService;
        // @ts-expect-error there is no createCustomer in the orders service
        void client.ordersService.v1.orders.createCustomer;
    }

    it('rejects the calls above at compile time', () => {
        expect(theseAreTypeErrors).toBeTypeOf('function');
    });
});

describe('a call through the client', () => {
    it.each([
        { name: 'getOrder', run: (c: ApiClient) => c.ordersService.v1.orders.getOrder({ orderId: 'o-1' }), method: 'GET', url: `${BASE_URL}/v1/orders/o-1` },
        { name: 'cancelOrder', run: (c: ApiClient) => c.ordersService.v1.orders.cancelOrder({ orderId: 'o-1' }), method: 'POST', url: `${BASE_URL}/v1/orders/o-1/cancel` },
        { name: 'listOrders', run: (c: ApiClient) => c.ordersService.v1.orders.listOrders({ customerId: 'c-1', limit: 5 }), method: 'GET', url: `${BASE_URL}/v1/orders?customerId=c-1&limit=5` },
        { name: 'listProducts with a request', run: (c: ApiClient) => c.ordersService.v1.products.listProducts({ limit: 3 }), method: 'GET', url: `${BASE_URL}/v1/products?limit=3` },
        { name: 'listProducts with no request', run: (c: ApiClient) => c.ordersService.v1.products.listProducts(), method: 'GET', url: `${BASE_URL}/v1/products` },
        { name: 'getVersion', run: (c: ApiClient) => c.ordersService.v0.operations.getVersion(), method: 'GET', url: `${BASE_URL}/v0/version` },
        { name: 'getHealth', run: (c: ApiClient) => c.ordersService.v0.operations.getHealth(), method: 'GET', url: `${BASE_URL}/v0/health` }
    ])('$name reaches its own path', async ({ run, method, url }) => {
        const { fetch, seen } = recordingFetch();
        await run(createClient({ auth: noAuth, baseUrls: { ordersService: BASE_URL }, fetch }));
        expect(seen.map(({ method, url }) => ({ method, url }))).toEqual([{ method, url }]);
    });

    it('sends the header and the body of createOrder', async () => {
        const { fetch, seen } = recordingFetch(() => json(201, ORDER));
        const client = createClient({ auth: noAuth, baseUrls: { ordersService: BASE_URL }, fetch });
        const body: CreateOrder = { customerId: 'c-1', items: [{ productId: 'p-1', quantity: 2 }] };

        const order = expectStatus(201, await client.ordersService.v1.orders.createOrder({ 'Idempotency-Key': 'key-1', createOrder: body }));

        expect(order).toEqual(ORDER);
        expect(seen).toHaveLength(1);
        expect(seen[0]?.method).toBe('POST');
        expect(seen[0]?.url).toBe(`${BASE_URL}/v1/orders`);
        expect(seen[0]?.headers.get('idempotency-key')).toBe('key-1');
        expect(seen[0]?.headers.get('content-type')).toBe('application/json');
        expect(JSON.parse(seen[0]?.body ?? '')).toEqual(body);
    });

    it('sends the headers of the client on every request, to every version', async () => {
        const { fetch, seen } = recordingFetch();
        const client = createClient({ auth: noAuth, baseUrls: { ordersService: BASE_URL }, headers: { 'x-api-key': 'test-key' }, fetch });

        await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        await client.ordersService.v0.operations.getVersion();

        expect(seen.map((request) => request.headers.get('x-api-key'))).toEqual(['test-key', 'test-key']);
    });

    it('returns an HTTP error status as a response, and does not throw', async () => {
        const { fetch } = recordingFetch(() => json(404, NOT_FOUND));
        const client = createClient({ auth: noAuth, baseUrls: { ordersService: BASE_URL }, fetch });

        const response = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(response).toMatchObject({ ok: false, status: 404, data: NOT_FOUND });
    });

    it('throws the library error when there is no response, naming the request', async () => {
        const fetch = (async () => {
            throw new TypeError('fetch failed');
        }) as unknown as Fetch;
        const client = createClient({ auth: noAuth, baseUrls: { ordersService: BASE_URL }, fetch });

        const error = await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }).catch((reason: unknown) => reason);

        expect(error).toBeInstanceOf(TestClientError);
        expect((error as TestClientError).request).toEqual({ method: 'GET', path: '/v1/orders/o-1' });
    });

    it('works with the helpers, on the response and on the pending call', async () => {
        const { fetch } = recordingFetch(() => json(200, ORDER));
        const client = createClient({ auth: noAuth, baseUrls: { ordersService: BASE_URL }, fetch });

        expect(expectStatus(200, await client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }))).toEqual(ORDER);
        expect(await expectStatus(200, client.ordersService.v1.orders.getOrder({ orderId: 'o-1' }))).toEqual(ORDER);
    });

    it('does not share a base URL or a client between two clients', async () => {
        const first = recordingFetch();
        const second = recordingFetch();
        const a = createClient({ auth: noAuth, baseUrls: { ordersService: 'http://first.test' }, fetch: first.fetch });
        const b = createClient({ auth: noAuth, baseUrls: { ordersService: 'http://second.test' }, fetch: second.fetch });

        await a.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        await b.ordersService.v1.orders.getOrder({ orderId: 'o-1' });

        expect(first.seen.map((request) => request.url)).toEqual(['http://first.test/v1/orders/o-1']);
        expect(second.seen.map((request) => request.url)).toEqual(['http://second.test/v1/orders/o-1']);
    });

    it('fails with a clear error when the service has no base URL', () => {
        const client = createClient({ auth: noAuth, baseUrls: {} });

        const error = (() => {
            try {
                return client.ordersService.v1;
            } catch (reason) {
                return reason;
            }
        })();

        expect(error).toBeInstanceOf(TestClientError);
        expect((error as TestClientError).message).toContain('No base URL for ordersService');
        expect((error as TestClientError).message).toContain('baseUrls.ordersService');
    });
});

// A registry of the tests, with a client factory that counts. The classes are the generated Orders classes of the package.
function countingRegistry() {
    const created: { service: string; version: string; client: unknown; baseUrl: string }[] = [];
    const counted = <TClasses extends object>(service: string, versionName: string, entry: ServiceVersion<TClasses>): ServiceVersion<TClasses> => ({
        classes: entry.classes,
        createClient: (config) => {
            const client = entry.createClient(config);
            created.push({ service, version: versionName, client, baseUrl: config.baseUrl });
            return client;
        }
    });
    const registry = { ordersService: { v0: counted('ordersService', 'v0', services.ordersService.v0), v1: counted('ordersService', 'v1', services.ordersService.v1) } };
    return { registry, created };
}

describe('the construction of a client', () => {
    it('creates nothing until a version is used, and one client for each version used', () => {
        const { registry, created } = countingRegistry();
        const facade = createFacade(registry, { baseUrls: { ordersService: BASE_URL } });
        expect(created).toHaveLength(0);

        void facade.ordersService.v1.orders;
        void facade.ordersService.v1.products;
        void facade.ordersService.v1.orders.getOrder;
        expect(created.map((entry) => entry.version)).toEqual(['v1']);

        void facade.ordersService.v0.operations;
        expect(created.map((entry) => entry.version)).toEqual(['v1', 'v0']);
    });

    it('creates a client once and gives back the same objects after that', async () => {
        const { registry, created } = countingRegistry();
        const { fetch } = recordingFetch();
        const facade = createFacade(registry, { baseUrls: { ordersService: BASE_URL }, fetch });

        await facade.ordersService.v1.orders.getOrder({ orderId: 'o-1' });
        await facade.ordersService.v1.orders.getOrder({ orderId: 'o-2' });
        await facade.ordersService.v1.orders.listOrders({ customerId: 'c-1' });
        await facade.ordersService.v1.products.listProducts();

        expect(created).toHaveLength(1);
        expect(facade.ordersService.v1).toBe(facade.ordersService.v1);
        expect(facade.ordersService.v1.orders).toBe(facade.ordersService.v1.orders);
        expect(facade.ordersService.v1.orders.getOrder).toBe(facade.ordersService.v1.orders.getOrder);
    });

    it('does not share an instance between v0 and v1', () => {
        const { registry, created } = countingRegistry();
        const facade = createFacade(registry, { baseUrls: { ordersService: BASE_URL } });

        void facade.ordersService.v0.operations;
        void facade.ordersService.v1.orders;

        expect(created).toHaveLength(2);
        expect(created[0]?.client).not.toBe(created[1]?.client);
        expect(facade.ordersService.v0).not.toBe(facade.ordersService.v1);
    });

    it('lists the services and the versions without building them', () => {
        const { registry, created } = countingRegistry();
        const facade = createFacade(registry, { baseUrls: { ordersService: BASE_URL } });

        expect(Object.keys(facade)).toEqual(['ordersService']);
        expect(Object.keys(facade.ordersService)).toEqual(['v0', 'v1']);
        expect(created).toHaveLength(0);
    });

    it('passes the base URL of its own service to each client', () => {
        const orders = countingRegistry();
        const other = countingRegistry();
        const registry = { ordersService: orders.registry.ordersService, otherService: other.registry.ordersService };
        const facade = createFacade(registry, { baseUrls: { ordersService: 'http://orders.test', otherService: 'http://other.test' } });

        void facade.ordersService.v1.orders;
        void facade.otherService.v1.orders;

        expect(orders.created.map((entry) => entry.baseUrl)).toEqual(['http://orders.test']);
        expect(other.created.map((entry) => entry.baseUrl)).toEqual(['http://other.test']);
    });

    it('fails only for the service that has no base URL', () => {
        const orders = countingRegistry();
        const registry = { ordersService: orders.registry.ordersService, otherService: orders.registry.ordersService };
        const facade = createFacade(registry, { baseUrls: { ordersService: BASE_URL } });

        expect(() => facade.ordersService.v1.orders).not.toThrow();
        expect(() => facade.otherService.v1.orders).toThrow(/No base URL for otherService/);
    });

    it('treats an empty base URL as missing', () => {
        const facade = createFacade(countingRegistry().registry, { baseUrls: { ordersService: '' } });

        expect(() => facade.ordersService.v1).toThrow(/No base URL for ordersService/);
    });
});

describe('an operation that the facade has not seen before', () => {
    type Result<TData> = Promise<({ data: TData; error: undefined } | { data: undefined; error: Problem }) & { request?: Request; response?: Response }>;
    type Options = { client: Client };
    type Widget = { widgetId: string; name: string };

    // A module as hey-api writes it, for a service the facade has no code for. It has an operation with a request, one with an optional
    // request, one with none, and a second tag.
    class Widgets {
        public static getWidget(parameters: { widgetId: string }, options: Options): Result<Widget> {
            return options.client.get({ url: '/v1/widgets/{widgetId}', path: parameters, throwOnError: false }) as unknown as Result<Widget>;
        }
        public static listWidgets(parameters: { limit?: number } | undefined, options: Options): Result<{ items: Widget[] }> {
            return options.client.get({ url: '/v1/widgets', query: parameters, throwOnError: false }) as unknown as Result<{ items: Widget[] }>;
        }
        public static getWidgetTimeline(parameters: { widgetId: string }, options: Options): Result<{ events: string[] }> {
            return options.client.get({ url: '/v1/widgets/{widgetId}/timeline', path: parameters, throwOnError: false }) as unknown as Result<{ events: string[] }>;
        }
    }
    class Gadgets {
        public static ping(options: Options): Result<{ pong: true }> {
            return options.client.get({ url: '/v1/ping', throwOnError: false }) as unknown as Result<{ pong: true }>;
        }
    }
    const registry = { widgetService: { v1: version({ Widgets, Gadgets }, ordersRuntime) } };

    it('is in the types, with the request of the method', () => {
        const facade = createFacade(registry, { baseUrls: { widgetService: BASE_URL } });

        expectTypeOf<keyof typeof facade.widgetService.v1>().toEqualTypeOf<'widgets' | 'gadgets'>();
        expectTypeOf<keyof typeof facade.widgetService.v1.widgets>().toEqualTypeOf<'getWidget' | 'listWidgets' | 'getWidgetTimeline'>();
        expectTypeOf(facade.widgetService.v1.widgets.getWidgetTimeline).parameters.toEqualTypeOf<[request: { widgetId: string }, settings?: CallSettings]>();
        expectTypeOf(facade.widgetService.v1.widgets.getWidgetTimeline).returns.toEqualTypeOf<Promise<ApiResponse<{ events: string[] }>>>();
        expectTypeOf(facade.widgetService.v1.widgets.listWidgets).parameters.toEqualTypeOf<[request?: { limit?: number }, settings?: CallSettings]>();
        expectTypeOf(facade.widgetService.v1.gadgets.ping).parameters.toEqualTypeOf<[settings?: CallSettings]>();
    });

    it('is called, with no edit of the facade', async () => {
        const { fetch, seen } = recordingFetch((request) => json(200, request.url.endsWith('/timeline') ? { events: ['created'] } : { pong: true }));
        const facade = createFacade(registry, { baseUrls: { widgetService: BASE_URL }, fetch });

        const timeline = expectStatus(200, await facade.widgetService.v1.widgets.getWidgetTimeline({ widgetId: 'w-1' }));
        const pong = expectStatus(200, await facade.widgetService.v1.gadgets.ping());

        expect(timeline).toEqual({ events: ['created'] });
        expect(pong).toEqual({ pong: true });
        expect(seen.map((request) => request.url)).toEqual([`${BASE_URL}/v1/widgets/w-1/timeline`, `${BASE_URL}/v1/ping`]);
    });

    it('gives each version of one service its own request and response types, and its own path', async () => {
        type WidgetV2 = Widget & { history: string[] };
        // The same operation in two versions: version 2 takes one more field and returns one more field.
        class WidgetsV1 {
            public static getWidget(parameters: { widgetId: string }, options: Options): Result<Widget> {
                return options.client.get({ url: '/v1/widgets/{widgetId}', path: parameters, throwOnError: false }) as unknown as Result<Widget>;
            }
        }
        class WidgetsV2 {
            public static getWidget(parameters: { widgetId: string; includeHistory?: boolean }, options: Options): Result<WidgetV2> {
                return options.client.get({ url: '/v2/widgets/{widgetId}', path: parameters, throwOnError: false }) as unknown as Result<WidgetV2>;
            }
        }
        const { fetch, seen } = recordingFetch();
        const facade = createFacade({ widgetService: { v1: version({ Widgets: WidgetsV1 }, ordersRuntime), v2: version({ Widgets: WidgetsV2 }, ordersRuntime) } }, { baseUrls: { widgetService: BASE_URL }, fetch });

        expectTypeOf(facade.widgetService.v1.widgets.getWidget).parameter(0).toEqualTypeOf<{ widgetId: string }>();
        expectTypeOf(facade.widgetService.v2.widgets.getWidget).parameter(0).toEqualTypeOf<{ widgetId: string; includeHistory?: boolean }>();
        expectTypeOf(facade.widgetService.v1.widgets.getWidget).returns.toEqualTypeOf<Promise<ApiResponse<Widget>>>();
        expectTypeOf(facade.widgetService.v2.widgets.getWidget).returns.toEqualTypeOf<Promise<ApiResponse<WidgetV2>>>();

        // Never called: both lines are compile errors.
        const theseAreTypeErrors = () => {
            // @ts-expect-error includeHistory exists only in v2
            void facade.widgetService.v1.widgets.getWidget({ widgetId: 'w-1', includeHistory: true });
            // @ts-expect-error a service with two versions has no v3
            void facade.widgetService.v3;
        };
        expect(theseAreTypeErrors).toBeTypeOf('function');

        await facade.widgetService.v1.widgets.getWidget({ widgetId: 'w-1' });
        await facade.widgetService.v2.widgets.getWidget({ widgetId: 'w-1', includeHistory: true });
        expect(seen.map((request) => request.url)).toEqual([`${BASE_URL}/v1/widgets/w-1`, `${BASE_URL}/v2/widgets/w-1`]);
    });

    it('stops with a clear error when the generator changes the signature of a method', () => {
        class Broken {
            public static odd(first: unknown, second: unknown, third: unknown): unknown {
                return [first, second, third];
            }
        }
        const facade = createFacade({ brokenService: { v1: version({ Broken }, ordersRuntime) } }, { baseUrls: { brokenService: BASE_URL } });

        expect(() => facade.brokenService.v1.broken).toThrow(/Cannot wrap brokenService\.v1\.broken\.odd: the generated method declares 3 parameters/);
    });
});

describe('the generated modules of the registry', () => {
    // Every static method of every class of every registered module must be in the facade, with no list of names in the library.
    it('has every static method of every class as an operation', () => {
        const client = createClient({ auth: noAuth, baseUrls: { ordersService: BASE_URL } }) as unknown as Record<string, Record<string, Record<string, Record<string, unknown>>>>;
        const seen: string[] = [];

        for (const [service, versions] of Object.entries(services)) {
            for (const [versionName, entry] of Object.entries(versions)) {
                for (const [className, cls] of Object.entries(entry.classes as unknown as Record<string, Record<string, unknown>>)) {
                    const methods = Object.getOwnPropertyNames(cls).filter((name) => typeof cls[name] === 'function');
                    const group = className.charAt(0).toLowerCase() + className.slice(1);
                    expect(Object.keys(client[service]?.[versionName]?.[group] ?? {}).sort()).toEqual(methods.sort());
                    seen.push(...methods.map((method) => `${service}.${versionName}.${group}.${method}`));
                }
            }
        }

        expect(seen.sort()).toEqual([
            'ordersService.v0.operations.getHealth',
            'ordersService.v0.operations.getVersion',
            'ordersService.v1.orders.cancelOrder',
            'ordersService.v1.orders.createOrder',
            'ordersService.v1.orders.getOrder',
            'ordersService.v1.orders.listOrders',
            'ordersService.v1.products.listProducts'
        ]);
    });

    it('declares each method with the arity that the facade expects', () => {
        // The facade tells an operation with parameters, `(parameters, options)`, from one without, `(options)`, by the number of declared parameters.
        const arities = (cls: Record<string, unknown>) => Object.getOwnPropertyNames(cls).flatMap((name) => (typeof cls[name] === 'function' && name !== 'prototype' ? [(cls[name] as (...args: never[]) => unknown).length] : []));

        for (const versions of Object.values(services)) {
            for (const entry of Object.values(versions)) {
                for (const cls of Object.values(entry.classes as unknown as Record<string, Record<string, unknown>>)) {
                    expect(arities(cls).every((length) => length === 1 || length === 2)).toBe(true);
                }
            }
        }
        expect(arities(services.ordersService.v0.classes.Operations as unknown as Record<string, unknown>)).toEqual([1, 1]);
        expect(arities(services.ordersService.v1.classes.Orders as unknown as Record<string, unknown>)).toEqual([2, 2, 2, 2]);
    });
});
