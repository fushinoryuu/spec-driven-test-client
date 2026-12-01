// Helpers that make a status or a Problem assertion one line, and that fail with what a person needs to find the request in the logs:
// the request summary, the status, the error body and the correlation id.
//
// Both accept the response or the pending call (the promise a call returns), so `await` is optional. Given a promise, they return a promise.

import { describeRequest } from './errors.ts';
import { isProblem, type Problem } from './problem.ts';
import { requestSummaryOf, sentCorrelationIdOf, type ApiResponse } from './response.ts';

// Thrown when an expectation does not hold. The message says what was expected and what the response was.
export class ExpectationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ExpectationError';
    }
}

// The body `expectStatus` returns. For a 2xx status it is the success model of the operation. For any other status it is `unknown`, because
// an error body is the shared `Problem` only when a service made it (use `expectProblem` for that).
export type ExpectedBody<TSuccess, TStatus extends number> = `${TStatus}` extends `2${string}` ? TSuccess : unknown;

export type ProblemMatcher = {
    // The HTTP status. It is required, so that a test cannot pass on any error by leaving it out.
    status: number;
    // A string is an exact match, a regular expression is a test.
    type?: string | RegExp;
    title?: string | RegExp;
    detail?: string | RegExp;
    // Field names that `errors` must list, such as `items[1].productId`. Other entries in `errors` are allowed.
    fields?: string[];
};

const MAX_BODY_LENGTH = 1000;

// Returns the typed body of a response with the expected status, and fails with the request, the status, the body and the correlation id.
export function expectStatus<TSuccess, TStatus extends number>(status: TStatus, response: PromiseLike<ApiResponse<TSuccess>>): Promise<ExpectedBody<TSuccess, TStatus>>;
export function expectStatus<TSuccess, TStatus extends number>(status: TStatus, response: ApiResponse<TSuccess>): ExpectedBody<TSuccess, TStatus>;
export function expectStatus(status: number, response: ApiResponse | PromiseLike<ApiResponse>): unknown {
    return whenSettled(response, (settled) => {
        if (settled.status !== status) throw new ExpectationError(`Expected status ${status} but got ${settled.status}${describeTarget(settled)}${describeDetails(settled)}`);
        return settled.data;
    });
}

// Asserts that a response is a `Problem` that matches, and returns it. It fails when the status is not the expected one, when the body is not
// a `Problem` (a plain gateway body, for example), when the status in the body differs from the HTTP status, or when a field of the matcher differs.
export function expectProblem(response: PromiseLike<ApiResponse>, matcher: ProblemMatcher): Promise<Problem>;
export function expectProblem(response: ApiResponse, matcher: ProblemMatcher): Problem;
export function expectProblem(response: ApiResponse | PromiseLike<ApiResponse>, matcher: ProblemMatcher): unknown {
    return whenSettled(response, (settled) => {
        if (settled.status !== matcher.status) throw new ExpectationError(`Expected a Problem with status ${matcher.status} but got status ${settled.status}${describeTarget(settled)}${describeDetails(settled)}`);
        const body = settled.data;
        if (!isProblem(body)) throw new ExpectationError(`Expected a Problem body${describeTarget(settled)}, but the body is not one (it needs type, title, status and correlationId)${describeDetails(settled)}`);
        const mismatches: string[] = [];
        if (body.status !== settled.status) mismatches.push(`the status in the body is ${body.status}, the HTTP status is ${settled.status}`);
        for (const key of ['type', 'title', 'detail'] as const) {
            const wanted = matcher[key];
            if (wanted !== undefined && !matches(wanted, body[key])) mismatches.push(`${key}: expected ${describeWanted(wanted)} but got ${JSON.stringify(body[key])}`);
        }
        if (matcher.fields !== undefined) {
            const listed = (body.errors ?? []).map((entry) => entry.field);
            const missing = matcher.fields.filter((field) => !listed.includes(field));
            if (missing.length > 0) mismatches.push(`errors does not list ${missing.join(', ')} (it lists ${listed.length === 0 ? 'nothing' : listed.join(', ')})`);
        }
        if (mismatches.length > 0) throw new ExpectationError(`The Problem${describeTarget(settled)} does not match:\n${mismatches.map((line) => `  - ${line}`).join('\n')}${describeDetails(settled)}`);
        return body;
    });
}

// Runs a check on a response, or on the response a pending call resolves to.
function whenSettled(response: ApiResponse | PromiseLike<ApiResponse>, check: (settled: ApiResponse) => unknown): unknown {
    return isPromiseLike(response) ? Promise.resolve(response).then(check) : check(response);
}

function isPromiseLike(value: unknown): value is PromiseLike<ApiResponse> {
    return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}

function matches(wanted: string | RegExp, actual: unknown): boolean {
    if (typeof actual !== 'string') return false;
    return typeof wanted === 'string' ? wanted === actual : wanted.test(actual);
}

function describeWanted(wanted: string | RegExp): string {
    return typeof wanted === 'string' ? JSON.stringify(wanted) : String(wanted);
}

// ` for GET /v1/orders/o-1`, or nothing when the response is a copy that lost its request summary.
function describeTarget(response: ApiResponse): string {
    const request = requestSummaryOf(response);
    return request === undefined ? '' : ` for ${describeRequest(request)}`;
}

// The correlation id and the body, as lines under the message. The correlation id is the response header, or the one in a Problem. A
// response with neither (a plain API Gateway answer) falls back to the id the request was sent with, which says so.
function describeDetails(response: ApiResponse): string {
    return `\n  correlation id: ${correlationIdOf(response) ?? describeSentId(response)}\n  response body: ${formatBody(response.data)}`;
}

function correlationIdOf(response: ApiResponse): string | undefined {
    const fromHeader = response.headers.get('x-correlation-id');
    if (fromHeader !== null && fromHeader !== '') return fromHeader;
    return isProblem(response.data) ? response.data.correlationId : undefined;
}

function describeSentId(response: ApiResponse): string {
    const sent = sentCorrelationIdOf(response);
    return sent === undefined ? 'none' : `${sent} (sent with the request, the response has none)`;
}

function formatBody(data: unknown): string {
    let text: string;
    if (typeof data === 'string') {
        text = data;
    } else {
        try {
            text = JSON.stringify(data, null, 2) ?? String(data);
        } catch {
            text = String(data);
        }
    }
    const indented = text.split('\n').join('\n  ');
    return indented.length > MAX_BODY_LENGTH ? `${indented.slice(0, MAX_BODY_LENGTH)}... (cut at ${MAX_BODY_LENGTH} characters)` : indented;
}
