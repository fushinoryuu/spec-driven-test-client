// The default client, `testclient`, for the common case: the environment and the keys come from `TEST_ENV` and the `TESTCLIENT_*` variables.
//
//     import { testclient } from 'spec-driven-test-client';
//     const response = await testclient.ordersService.v1.orders.getOrder({ orderId });
//
// It is built when a service is first read, not when the package is imported, so a wrong `TEST_ENV` never breaks an import of
// `expectStatus` or another helper. Use `createClient` to choose the options.

import { createClient, type ApiClient } from './facade.ts';
import { services } from './services.ts';

let shared: ApiClient | undefined;

export const testclient = {} as ApiClient;

for (const service of Object.keys(services)) {
    Object.defineProperty(testclient, service, {
        enumerable: true,
        get: () => (shared ??= createClient())[service as keyof ApiClient]
    });
}
