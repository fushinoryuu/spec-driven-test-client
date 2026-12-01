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

import type { Stage } from '../../config/environments.ts';
import { apiKeyFromVariables, type AuthProvider } from './auth.ts';
import { checkCaller, normalizeBaseUrl, resolveBaseUrl, selectStage, type Caller, type Variables } from './config.ts';
import { TestClientError } from './errors.ts';
import { callOperation, type ApiResponse, type GeneratedResult, type SuccessData } from './response.ts';
import { checkAllowProtectedWrites, createGuard, describeTarget } from './safety.ts';
import { services, type Services, type ServiceRegistry, type ServiceVersion } from './services.ts';
import { applySettings, applyTransport, checkTimeout, type CallSettings, type TransportClient } from './transport.ts';

// What a generated static method looks like once the facade has applied the call shape (decision record 0010). The generated signature is
// `(parameters, options?)`, `(parameters?, options?)` when every parameter is optional, or `(options?)` when the operation has none.
// The facade takes one request object, or nothing for an operation with no parameters, and returns the normalized response. The settings of
// the call (`{ timeoutMs }`) are the optional last argument, and are never part of the request.
type Operation<TMethod> = TMethod extends (...args: infer TArgs) => Promise<infer TResult> ? ([TResult] extends [GeneratedResult] ? Call<TArgs, Promise<ApiResponse<SuccessData<TResult>>>> : never) : never;

type Call<TArgs extends unknown[], TReturn> = Required<TArgs>['length'] extends 1 ? (settings?: CallSettings) => TReturn : undefined extends TArgs[0] ? (request?: Exclude<TArgs[0], undefined>, settings?: CallSettings) => TReturn : (request: TArgs[0], settings?: CallSettings) => TReturn;

// The static methods of one generated class. `prototype` and the other members that are not functions are left out.
type Operations<TClass> = { [K in keyof TClass as TClass[K] extends (...args: never[]) => unknown ? K : never]: Operation<TClass[K]> };

// The exported classes of one generated module, under their lower-cased names.
type Groups<TClasses> = { [K in keyof TClasses & string as TClasses[K] extends abstract new (...args: never[]) => unknown ? Uncapitalize<K> : never]: Operations<TClasses[K]> };

export type Facade<TRegistry extends ServiceRegistry> = { [S in keyof TRegistry]: { [V in keyof TRegistry[S]]: TRegistry[S][V] extends ServiceVersion<infer TClasses> ? Groups<TClasses> : never } };

export type FacadeOptions<TService extends string = string> = {
    // The base URL of each service, without the version (`http://localhost:4011`). It wins over `resolveBaseUrl`.
    baseUrls?: { [S in TService]?: string };
    // Gives the base URL of a service that `baseUrls` does not list. It runs when the service is first used, and throws when there is none.
    resolveBaseUrl?: (service: TService) => string;
    // Sent with every request to every service.
    headers?: Record<string, string>;
    // A custom `fetch`, for a proxy or for tests.
    fetch?: typeof globalThis.fetch;
    // Runs once for each client the facade builds, to set up its transport.
    prepareClient?: (service: TService, client: TransportClient) => void;
};

// The client of the published package: the registered services, each with its versions.
export type ApiClient = Facade<Services>;

export type CreateClientOptions = {
    // The environment (`dev`, `prod` or `local`). Without it, the `TEST_ENV` variable, then `dev`.
    env?: Stage;
    // The base URL of each service, without the version (`http://127.0.0.1:4011`). It wins over the variable
    // `TESTCLIENT_<STAGE>_<SERVICE>_BASE_URL` and over `config/environments.ts`.
    baseUrls?: { [S in keyof Services & string]?: string };
    // Sent with every request to every service.
    headers?: Record<string, string>;
    // A custom `fetch`, for a proxy or for tests.
    fetch?: typeof globalThis.fetch;
    // Gives the headers that authenticate a route that needs a key. The default sends the `tests` key from `TESTCLIENT_<STAGE>_TESTS_API_KEY`.
    // Use `noAuth` to send nothing.
    auth?: AuthProvider;
    // Who the client calls as. Only `tests` is supported.
    caller?: Caller;
    // Half of the unlock for writes to a protected environment (`prod`). The other half is `TESTCLIENT_ALLOW_PROTECTED_WRITES=1`. Both are needed.
    allowProtectedWrites?: boolean;
    // How long a request may take, in milliseconds. The default is 30 seconds. A call can set its own as `{ timeoutMs }` after the request.
    timeoutMs?: number;
    // Where `TEST_ENV` and the other variables are read from. The default is `process.env`.
    variables?: Variables;
};

// Creates the client for the registered services.
//
//     const client = createClient({ env: 'local' });
//     const response = await client.ordersService.v1.orders.getOrder({ orderId });
//
// The environment, the base URL of each service and the API key come from the options, the variables and `config/environments.ts`
// (see `config.ts`). A problem with the environment, the caller or a base URL in the options stops here. A service with no base URL,
// and a missing key, stop when the service or the route is first used.
//
// A service version is built on first use, with its own generated client, and shared by every call after that. Two clients made by two
// calls of `createClient` share nothing.
export function createClient(options: CreateClientOptions = {}): ApiClient {
    const variables = options.variables ?? process.env;
    const stage = selectStage(options.env, variables);
    const caller = checkCaller(options.caller);
    const auth = options.auth ?? apiKeyFromVariables(variables);
    const baseUrls = checkBaseUrls(options.baseUrls);
    const timeoutMs = options.timeoutMs === undefined ? undefined : checkTimeout(options.timeoutMs, 'timeoutMs');
    const guardOptions = { stage, allowProtectedWrites: checkAllowProtectedWrites(options.allowProtectedWrites), variables };
    const guard = createGuard(guardOptions);

    // Once per client, so a run states its target before the first call.
    console.info(describeTarget(guardOptions));

    return createFacade(services, {
        baseUrls,
        resolveBaseUrl: (service) => resolveBaseUrl(stage, service, variables),
        headers: options.headers,
        fetch: options.fetch,
        prepareClient: (service, client) => applyTransport(client, { guard, authenticate: () => auth({ stage, caller, service }), timeoutMs })
    });
}

// A service that is not registered, or a URL that is not one, is a mistake that a JavaScript caller can make, so it is checked at run time.
function checkBaseUrls(baseUrls: CreateClientOptions['baseUrls']): Record<string, string> | undefined {
    if (baseUrls === undefined) return undefined;
    const known = Object.keys(services);
    const checked: Record<string, string> = {};
    for (const [service, url] of Object.entries(baseUrls)) {
        if (!known.includes(service)) throw new TestClientError(`Unknown service "${service}" in baseUrls. The services are ${known.join(', ')}.`);
        if (url !== undefined && url !== '') checked[service] = normalizeBaseUrl(url, `baseUrls.${service}`);
    }
    return checked;
}

// The same for any registry. The package uses it with its own registry, and the tests with a registry they build.
export function createFacade<TRegistry extends ServiceRegistry>(registry: TRegistry, options: FacadeOptions<keyof TRegistry & string>): Facade<TRegistry> {
    const facade: Record<string, object> = {};
    for (const [service, versions] of Object.entries(registry)) {
        const serviceFacade = {};
        for (const [versionName, entry] of Object.entries(versions)) {
            defineLazy(serviceFacade, versionName, () => buildVersion(service, versionName, entry, options as FacadeOptions));
        }
        facade[service] = serviceFacade;
    }
    return facade as Facade<TRegistry>;
}

// Builds the groups of one version on its first access. The client is created here, once, and every group of the version shares it.
function buildVersion(service: string, versionName: string, entry: ServiceVersion, options: FacadeOptions): object {
    const listed = options.baseUrls?.[service];
    const baseUrl = listed !== undefined && listed !== '' ? listed : options.resolveBaseUrl?.(service);
    if (baseUrl === undefined || baseUrl === '') {
        throw new TestClientError(`No base URL for ${service}. Pass it as baseUrls.${service}, for example { baseUrls: { ${service}: 'http://localhost:4011' } }.`);
    }

    const client = entry.createClient({ baseUrl, ...(options.headers === undefined ? {} : { headers: { ...options.headers } }), ...(options.fetch === undefined ? {} : { fetch: options.fetch }) });
    options.prepareClient?.(service, client);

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
// The facade adds the settings of the call as its own last argument, and hands them on in the options.
function wrapMethod(path: string, cls: Record<string, unknown>, method: (...args: unknown[]) => Promise<GeneratedResult>, client: unknown): (...args: unknown[]) => Promise<ApiResponse> {
    if (method.length !== 1 && method.length !== 2) {
        throw new TestClientError(`Cannot wrap ${path}: the generated method declares ${method.length} parameters, and the facade expects (options) or (parameters, options). The generator may have changed its output.`);
    }
    const takesRequest = method.length === 2;
    return takesRequest
        ? (request, settings) => callOperation(client, (options) => method.call(cls, request, applySettings(options, settings as CallSettings | undefined)))
        : (settings) => callOperation(client, (options) => method.call(cls, applySettings(options, settings as CallSettings | undefined)));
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
