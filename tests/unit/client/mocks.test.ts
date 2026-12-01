import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startMocks, type RunningMock } from '../../../mock/server.ts';
import { baseUrlVariable, createClient, expectStatus } from '../../../src/client/index.ts';

// The client against the real mocks, on free ports, with a real `fetch` and real sockets. The Storefront examples (tests/examples/storefront/)
// reach the mock without a socket. These tests keep the two ways to give a base URL working with a mock that listens on a port, which is how
// a run against `npm run mock` with `--port` works. TCP connections on the development machine sometimes stall, so the timeouts are long.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SPECS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'specs');
const KEY = { TESTCLIENT_LOCAL_TESTS_API_KEY: 'a-key-for-the-mocks' };

let mocks: RunningMock[];
const ordersUrl = (): string => mocks.find((mock) => mock.service === 'orders-service')!.url;

beforeAll(async () => {
    mocks = await startMocks({ specsDir: SPECS_DIR, basePort: 0, stage: 'local' });
});

afterAll(async () => {
    await Promise.all(mocks.map((mock) => mock.close()));
});

describe('the client against the mocks', () => {
    it('takes the base URL from the baseUrls option, and sends the key on a route that needs one', async () => {
        const client = createClient({ env: 'local', baseUrls: { ordersService: ordersUrl() }, variables: KEY });

        const version = await expectStatus(200, client.ordersService.v0.operations.getVersion());
        const products = await expectStatus(200, client.ordersService.v1.products.listProducts());

        expect(version.stage).toBe('local');
        expect(products.items.length).toBeGreaterThan(0);
    });

    it('takes the base URL from the variable of the stage and the service', async () => {
        const client = createClient({ env: 'local', variables: { ...KEY, [baseUrlVariable('local', 'ordersService')]: ordersUrl() } });

        await expectStatus(200, client.ordersService.v1.products.listProducts());
    });

    it('gets the 403 of the mock when it sends no key', async () => {
        const client = createClient({ env: 'local', baseUrls: { ordersService: ordersUrl() }, variables: {}, auth: () => ({}) });

        const response = await client.ordersService.v1.products.listProducts();

        expect(response.status).toBe(403);
    });
});
