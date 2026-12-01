// The registry: one entry per service, and in each entry one line per API version, naming the generated folder of that version
// (decision record 0004). The facade is built from it, and the build includes only the services listed here.
//
// `0.1.0` has the Orders service only. The customers and shipping folders stay in `src/generated/` and join the package in the slice
// that builds their service. Adding a service is its imports and one entry below. Adding an operation, a tag or a version of a listed
// service is a spec change and a regenerate, with no edit here (a new version needs one more line).
//
// The names come from the spec file names (decision records 0011 and 0013): `orders-service-v1.yaml` is the service `ordersService`,
// version `v1`. `v0` is the operational spec of each service.

import * as ordersServiceV0 from '../generated/orders-service-v0/index.ts';
import * as ordersServiceV0Runtime from '../generated/orders-service-v0/client/index.ts';
import * as ordersServiceV1 from '../generated/orders-service-v1/index.ts';
import * as ordersServiceV1Runtime from '../generated/orders-service-v1/client/index.ts';
import type { TransportClient } from './transport.ts';

// What the facade sets on the client of one service version.
export type ClientConfig = {
    // The base URL of the service, without the version: every route in a spec already starts with `/v0` or `/v1`.
    baseUrl: string;
    // Sent with every request.
    headers?: Record<string, string>;
    // A custom `fetch`, for a proxy or for tests.
    fetch?: typeof globalThis.fetch;
};

// One API version of a service, as the facade needs it.
export type ServiceVersion<TClasses extends object = object> = {
    // The exported classes of the generated module: one per tag, with static methods named by `operationId`.
    classes: TClasses;
    // A new client of this version's folder. Each folder has its own runtime, so a client cannot be shared between versions.
    createClient: (config: ClientConfig) => TransportClient;
};

export type ServiceRegistry = Record<string, Record<string, ServiceVersion>>;

// Describes one version from its generated module and the runtime of the same folder (`<folder>/client/index.ts`).
// Both are passed as namespace imports, so no name of an operation or a tag is written anywhere.
export function version<TClasses extends object, TConfig>(classes: TClasses, runtime: { createClient: (config: TConfig) => TransportClient; createConfig: (override: ClientConfig) => TConfig }): ServiceVersion<TClasses> {
    return { classes, createClient: (config) => runtime.createClient(runtime.createConfig(config)) };
}

export const services = {
    ordersService: {
        v0: version(ordersServiceV0, ordersServiceV0Runtime),
        v1: version(ordersServiceV1, ordersServiceV1Runtime)
    }
};

export type Services = typeof services;
