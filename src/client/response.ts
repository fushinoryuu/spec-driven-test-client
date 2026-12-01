// The call shape of decision record 0010: one `{ ok, status, headers, data }` object for every HTTP response, and a library error only
// when there is no response. This file turns what a generated method returns (`{ data, error, request?, response? }`) into that shape.
//
// It knows nothing about a service. The generated client is passed in, so the same code serves every service and version.

import { TestClientError, describeRequest, type RequestSummary } from './errors.ts';

// What every generated method resolves to when it is called with `throwOnError: false`. `response` is missing when there was no
// HTTP response, and `request` is missing when the request could not be built.
export type GeneratedResult = {
    data?: unknown;
    error?: unknown;
    request?: Request;
    response?: Response;
};

// The body of a success, taken from the generated result type: the union of the success models the operation documents.
export type SuccessData<TResult extends GeneratedResult> = Extract<TResult, { error: undefined }>['data'];

// Discriminated by `ok` (true for 2xx). Read a success body after narrowing on `ok`, or through `expectStatus`.
// An error body is `unknown`: it is the shared `Problem` for the services' own errors, but not for a response API Gateway makes itself,
// which can be a plain `{"message":"Forbidden"}` or text.
export type ApiResponse<TSuccess = unknown> = { ok: true; status: number; headers: Headers; data: TSuccess } | { ok: false; status: number; headers: Headers; data: unknown };

// What the wrapper hands to the callback. A generated method takes `options` as its last argument.
export type CallOptions<TClient> = {
    client: TClient;
    throwOnError: false;
};

// The request summary of a response, kept out of the response object so the shape stays `{ ok, status, headers, data }`.
// A copy of a response (a spread, for example) loses it.
const summaries = new WeakMap<object, RequestSummary>();

export function requestSummaryOf(response: ApiResponse<unknown>): RequestSummary | undefined {
    return summaries.get(response);
}

// The correlation id the request was sent with, kept the same way. A response made by API Gateway itself can have none of its own.
const sentCorrelationIds = new WeakMap<object, string>();

export function sentCorrelationIdOf(response: ApiResponse<unknown>): string | undefined {
    return sentCorrelationIds.get(response);
}

// Calls a generated static method through the given client and returns the normalized response.
//
//     const response = await callOperation(client, (options) => Orders.getOrder({ orderId }, options));
//
// The callback receives `{ client, throwOnError: false }` and passes it on as the options argument. The wrapper does not build the
// parameters, so it works for both generated signatures: `(options?)` for an operation with no parameters and `(parameters, options?)`
// for the rest.
export async function callOperation<TClient, TResult extends GeneratedResult>(client: TClient, invoke: (options: CallOptions<TClient>) => Promise<TResult>): Promise<ApiResponse<SuccessData<TResult>>> {
    let result: GeneratedResult;
    try {
        result = await invoke({ client, throwOnError: false });
    } catch (error) {
        // The generated method catches everything while it runs, so this is a mistake before it starts, such as a parameter it cannot build.
        throw error instanceof TestClientError ? error : new TestClientError(`The call failed before a request was sent: ${describeFailure(error)}`, { cause: error });
    }

    const { request, response, error } = result;
    const summary = request === undefined ? undefined : { method: request.method, path: new URL(request.url).pathname };
    const correlationId = request?.headers.get('x-correlation-id') ?? undefined;

    if (response === undefined) {
        // An error that is already ours, such as the guard blocking a write, keeps its own message.
        if (error instanceof TestClientError) throw error;
        throw new TestClientError(`No response to ${describeRequest(summary)}: ${describeFailure(error)}`, { request: summary, correlationId, cause: error });
    }

    // A response whose body the client could not read has an `error` that says why, and there is nothing true to return. For a 2xx it is any
    // `error` (the body was not valid JSON, for example). For another status the client puts the parsed body in `error`, which is never an
    // `Error`, so an `Error` there means the read itself failed: a timeout or a dropped connection part way through the body.
    if (response.ok ? error !== undefined : error instanceof Error) {
        throw new TestClientError(`The ${response.status} response to ${describeRequest(summary)} could not be read: ${describeFailure(error)}`, { request: summary, correlationId, cause: error });
    }

    const normalized = { ok: response.ok, status: response.status, headers: response.headers, data: response.ok ? result.data : error } as ApiResponse<SuccessData<TResult>>;
    if (summary !== undefined) summaries.set(normalized, summary);
    if (correlationId !== undefined) sentCorrelationIds.set(normalized, correlationId);
    return normalized;
}

// A short reason for a failure that has no response. It reads the messages of the error and its cause only, never a header or a key.
function describeFailure(error: unknown): string {
    if (error instanceof Error) {
        if (error.name === 'TimeoutError') return 'the request timed out';
        if (error.name === 'AbortError') return 'the request was aborted';
        const cause = error.cause;
        const detail = cause instanceof Error ? cause.message : undefined;
        return detail === undefined || detail === error.message ? error.message : `${error.message} (${detail})`;
    }
    if (typeof error === 'string') return error;
    // The generated client replaces a rejection with no value (undefined, null, an empty string) by `{}`.
    if (typeof error === 'object' && error !== null && Object.keys(error).length === 0) return 'the request failed with no reason';
    // Any other value is not printed, because nothing says what it holds.
    return `the request failed with an unexpected ${typeof error} value`;
}
