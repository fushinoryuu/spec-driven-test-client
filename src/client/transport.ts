// What happens to every request of a generated client. It is one request interceptor on the client, because the generated folders are
// never edited by hand (decision records 0003 and 0008). The interceptor runs after the request is built and before it is sent, and
// a failure in it ends the call with no response, which `callOperation` turns into a library error.

import type { AuthHeaders } from './auth.ts';
import { ApiTestError } from './errors.ts';

// The part of the options the interceptor reads. A generated route lists its security schemes in `security`, and an open route has none.
export type RequestOptions = { security?: ReadonlyArray<unknown> };

export type RequestHook = (request: Request, options: RequestOptions) => Request | Promise<Request>;

// The part of a generated client the transport uses.
export type TransportClient = { interceptors: { request: { use: (hook: RequestHook) => unknown } } };

export type Transport = {
    // The headers that authenticate a request to this service.
    authenticate: () => AuthHeaders | Promise<AuthHeaders>;
};

export function applyTransport(client: TransportClient, transport: Transport): void {
    client.interceptors.request.use(async (request, options) => {
        // Only a route that lists a security scheme needs a key.
        if (options.security !== undefined && options.security.length > 0) {
            for (const [name, value] of Object.entries(await authenticate(transport))) request.headers.set(name, value);
        }
        return request;
    });
}

// A provider can throw anything. The library error is passed on as it is, and any other error is wrapped without its message, because
// the message of a provider may hold what it was reading.
async function authenticate(transport: Transport): Promise<AuthHeaders> {
    try {
        return await transport.authenticate();
    } catch (error) {
        if (error instanceof ApiTestError) throw error;
        throw new ApiTestError(`The auth provider failed${error instanceof Error ? ` (${error.name})` : ''}.`, { cause: error });
    }
}
