// The facade: `client.ordersService.v1.orders.createOrder(request)` over the generated clients (decision record 0004).
//
// Nothing here names a service, a version, a tag or an operation. The registry (`services.ts`) says which generated modules exist, and
// both the types and the run-time code read their classes and static methods. So an operation added to a spec shows up after a regenerate
// with no edit here.
//
//     service    from the registry key, which comes from the spec file name (`orders-service-v1.yaml` is `ordersService`)
//     version    from the registry, which comes from the suffix of the spec file name (`v1`)
//     group      the exported class of the generated module, with the first letter in lower case (`Orders` is `orders`)
//     operation  the static method of the class, named by `operationId`

import { ApiTestError } from './errors.ts';
import { callOperation, type ApiResponse, type GeneratedResult, type SuccessData } from './response.ts';
import { services, type Services, type ServiceRegistry, type ServiceVersion } from './services.ts';

// What a generated static method looks like once the facade has applied the call shape (decision record 0010). The generated signature is
// `(parameters, options?)`, `(parameters?, options?)` when every parameter is optional, or `(options?)` when the operation has none.
// The facade takes one request object, or nothing for an operation with no parameters, and returns the normalized response.
type Operation<TMethod> = TMethod extends (...args: infer TArgs) => Promise<infer TResult> ? ([TResult] extends [GeneratedResult] ? Call<TArgs, Promise<ApiResponse<SuccessData<TResult>>>> : never) : never;

type Call<TArgs extends unknown[], TReturn> = Required<TArgs>['length'] extends 1 ? () => TReturn : undefined extends TArgs[0] ? (request?: Exclude<TArgs[0], undefined>) => TReturn : (request: TArgs[0]) => TReturn;

// The static methods of one generated class. `prototype` and the other members that are not functions are left out.
type Operations<TClass> = { [K in keyof TClass as TClass[K] extends (...args: never[]) => unknown ? K : never]: Operation<TClass[K]> };

// The exported classes of one generated module, under their lower-cased names.
type Groups<TClasses> = { [K in keyof TClasses & string as TClasses[K] extends abstract new (...args: never[]) => unknown ? Uncapitalize<K> : never]: Operations<TClasses[K]> };

export type Facade<TRegistry extends ServiceRegistry> = { [S in keyof TRegistry]: { [V in keyof TRegistry[S]]: TRegistry[S][V] extends ServiceVersion<infer TClasses> ? Groups<TClasses> : never } };

export type FacadeOptions<TService extends string = string> = {
    // The base URL of each service, without the version (`http://localhost:4011`). A service that is not listed fails when it is first used.
    baseUrls: { [S in TService]?: string };
    // Sent with every request to every service.
    headers?: Record<string, string>;
    // A custom `fetch`, for a proxy or for tests.
    fetch?: typeof globalThis.fetch;
};

// The client of the published package: the registered services, each with its versions.
export type ApiClient = Facade<Services>;

export type CreateClientOptions = FacadeOptions<keyof Services & string>;

// Creates the client for the registered services.
//
//     const client = createClient({ baseUrls: { ordersService: 'http://127.0.0.1:4011' } });
//     const response = await client.ordersService.v1.orders.getOrder({ orderId });
//
// A service version is built on first use, with its own generated client, and shared by every call after that. Two clients made by two
// calls of `createClient` share nothing.
export function createClient(options: CreateClientOptions): ApiClient {
    return createFacade(services, options);
}

// The same for any registry. The package uses it with its own registry, and the tests with a registry they build.
export function createFacade<TRegistry extends ServiceRegistry>(registry: TRegistry, options: FacadeOptions<keyof TRegistry & string>): Facade<TRegistry> {
    const facade: Record<string, object> = {};
    for (const [service, versions] of Object.entries(registry)) {
        const serviceFacade = {};
        for (const [versionName, entry] of Object.entries(versions)) {
            defineLazy(serviceFacade, versionName, () => buildVersion(service, versionName, entry, options));
        }
        facade[service] = serviceFacade;
    }
    return facade as Facade<TRegistry>;
}

// Builds the groups of one version on its first access. The client is created here, once, and every group of the version shares it.
function buildVersion(service: string, versionName: string, entry: ServiceVersion, options: FacadeOptions): object {
    const baseUrl = (options.baseUrls as Record<string, string | undefined>)[service];
    if (baseUrl === undefined || baseUrl === '') {
        throw new ApiTestError(`No base URL for ${service}. Pass it as baseUrls.${service}, for example { baseUrls: { ${service}: 'http://localhost:4011' } }.`);
    }

    const client = entry.createClient({ baseUrl, ...(options.headers === undefined ? {} : { headers: { ...options.headers } }), ...(options.fetch === undefined ? {} : { fetch: options.fetch }) });

    const version = {};
    for (const [className, cls] of Object.entries(entry.classes)) {
        if (typeof cls !== 'function') continue;
        defineLazy(version, lowerFirst(className), () => buildGroup(`${service}.${versionName}.${lowerFirst(className)}`, cls as Record<string, unknown>, client));
    }
    return version;
}

// Wraps every static method of a generated class. The class is read at run time, so a method added by a regenerate is wrapped too.
function buildGroup(path: string, cls: Record<string, unknown>, client: unknown): object {
    const group: Record<string, unknown> = {};
    for (const name of Object.getOwnPropertyNames(cls)) {
        const method = cls[name];
        // `length`, `name` and `prototype` are on every class, and are not operations.
        if (typeof method !== 'function' || name === 'prototype') continue;
        group[name] = wrapMethod(`${path}.${name}`, cls, method as (...args: unknown[]) => Promise<GeneratedResult>, client);
    }
    return group;
}

// The generated signature is `(parameters, options?)` for an operation with parameters and `(options?)` for one without. The number of
// declared parameters tells them apart: the request object takes the first slot in the first case, and there is none in the second.
// Anything else means the generator changed its output, so it stops here with a clear error and does not guess.
function wrapMethod(path: string, cls: Record<string, unknown>, method: (...args: unknown[]) => Promise<GeneratedResult>, client: unknown): (request?: unknown) => Promise<ApiResponse> {
    if (method.length !== 1 && method.length !== 2) {
        throw new ApiTestError(`Cannot wrap ${path}: the generated method declares ${method.length} parameters, and the facade expects (options) or (parameters, options). The generator may have changed its output.`);
    }
    const takesRequest = method.length === 2;
    return (request) => callOperation(client, (options) => (takesRequest ? method.call(cls, request, options) : method.call(cls, options)));
}

// Defines a property that is built when it is first read, and then stays the same value.
function defineLazy(target: object, key: string, build: () => object): void {
    Object.defineProperty(target, key, {
        enumerable: true,
        configurable: true,
        get() {
            const value = build();
            Object.defineProperty(target, key, { value, enumerable: true });
            return value;
        }
    });
}

function lowerFirst(name: string): string {
    return name.charAt(0).toLowerCase() + name.slice(1);
}
