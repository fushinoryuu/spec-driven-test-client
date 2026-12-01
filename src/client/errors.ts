// The error the library throws when a call has no HTTP response: a network error, a timeout, an abort, or the protected-environment
// guard blocking a write. It is also thrown before any request when the client is set up wrongly, such as an unknown environment, a service with no base URL or a missing API key. An HTTP error status is never thrown, it comes back as a response (decision record 0010).
//
// It has no status, because there was no response. It never carries a header or a key: the request summary is the method and the path
// without the query string, and the correlation id is the one the request was sent with.

export type RequestSummary = {
    method: string;
    path: string;
};

export type TestClientErrorDetails = {
    request?: RequestSummary | undefined;
    correlationId?: string | undefined;
    cause?: unknown;
};

export class TestClientError extends Error {
    // `undefined` when the request was never built, so there is nothing to summarize.
    request: RequestSummary | undefined;
    // The `x-correlation-id` the request was sent with, when it had one.
    correlationId: string | undefined;

    constructor(message: string, details: TestClientErrorDetails = {}) {
        super(message, details.cause === undefined ? undefined : { cause: details.cause });
        this.name = 'TestClientError';
        this.request = details.request;
        this.correlationId = details.correlationId;
    }
}

export function describeRequest(request: RequestSummary | undefined): string {
    return request === undefined ? 'a request that was not sent' : `${request.method} ${request.path}`;
}
