// What happens to every request of a generated client. It is one request interceptor on the client, because the generated folders are
// never edited by hand (decision records 0003 and 0008). The interceptor runs after the request is built and before it is sent, and
// a failure in it ends the call with no response, which `callOperation` turns into a library error.
//
// In order, it runs the protected-environment guard, gives the request a correlation id, adds the auth headers when the route needs a key,
// and sets the timeout. The guard is first, so a blocked write needs no key and sends nothing.

import type { AuthHeaders } from './auth.ts';
import { TestClientError } from './errors.ts';
import type { Guard } from './safety.ts';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

// Longer than the 29 seconds of an API Gateway integration, so the gateway's own 503 or 504 comes back as a response before the client gives up.
export const DEFAULT_TIMEOUT_MS = 30_000;

// The longest wait a timer can hold. A longer one makes Node fire it at once.
export const MAX_TIMEOUT_MS = 2_147_483_647;

// What a call can set for itself, as the optional last argument of an operation. It is never part of the request, so the request stays one
// object (decision record 0010).
export type CallSettings = {
    // Replaces the timeout of the client for this call, in milliseconds.
    timeoutMs?: number;
};

// The part of the options the interceptor reads. A generated route lists its security schemes in `security`, and an open route has none.
// The facade passes the settings of a call in `meta`, which the generated client hands to every interceptor unchanged.
export type RequestOptions = { security?: ReadonlyArray<unknown>; meta?: Record<string, unknown> };

export type RequestHook = (request: Request, options: RequestOptions) => Request | Promise<Request>;

// The part of a generated client the transport uses.
export type TransportClient = { interceptors: { request: { use: (hook: RequestHook) => unknown } } };

export type Transport = {
    // Throws the library error for a request the environment does not allow. It is required, so no client is built without one.
    guard: Guard;
    // The headers that authenticate a request to this service.
    authenticate: () => AuthHeaders | Promise<AuthHeaders>;
    // How long a request may take, in milliseconds. The default is `DEFAULT_TIMEOUT_MS`.
    timeoutMs?: number;
};

export function applyTransport(client: TransportClient, transport: Transport): void {
    const defaultTimeoutMs = transport.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : checkTimeout(transport.timeoutMs, 'timeoutMs');

    client.interceptors.request.use(async (request, options) => {
        transport.guard(request);

        // An id that the caller set (in `headers`) is kept, so a test can search the backend logs for a value it chose.
        if (!request.headers.has(CORRELATION_ID_HEADER)) request.headers.set(CORRELATION_ID_HEADER, globalThis.crypto.randomUUID());

        // Only a route that lists a security scheme needs a key.
        if (options.security !== undefined && options.security.length > 0) {
            for (const [name, value] of Object.entries(await authenticate(transport))) request.headers.set(name, value);
        }

        const timeoutMs = options.meta?.timeoutMs === undefined ? defaultTimeoutMs : checkTimeout(options.meta.timeoutMs, 'timeoutMs');
        // A copy with one more signal. The request keeps its method, headers and body, and still stops on a signal the caller passed.
        return new Request(request, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]) });
    });
}

// The settings of a call, as the options of the generated method. A mistake is reported before any request is made.
export function applySettings<T extends object>(options: T, settings: CallSettings | undefined): T {
    if (settings === undefined) return options;
    if (typeof settings !== 'object' || settings === null) throw new TestClientError('The settings of a call must be an object, such as { timeoutMs: 5000 }.');
    const unknown = Object.keys(settings).filter((key) => key !== 'timeoutMs');
    if (unknown.length > 0) throw new TestClientError(`Unknown call setting ${unknown.map((key) => `"${key}"`).join(', ')}. The only setting is timeoutMs.`);
    if (settings.timeoutMs === undefined) return options;
    return { ...options, meta: { timeoutMs: checkTimeout(settings.timeoutMs, 'timeoutMs') } };
}

export function checkTimeout(value: unknown, name: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_TIMEOUT_MS) {
        throw new TestClientError(`${name} must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS}.`);
    }
    return value;
}

// A provider can throw anything. The library error is passed on as it is, and any other error is wrapped without its message, because
// the message of a provider may hold what it was reading.
async function authenticate(transport: Transport): Promise<AuthHeaders> {
    try {
        return await transport.authenticate();
    } catch (error) {
        if (error instanceof TestClientError) throw error;
        throw new TestClientError(`The auth provider failed${error instanceof Error ? ` (${error.name})` : ''}.`, { cause: error });
    }
}
