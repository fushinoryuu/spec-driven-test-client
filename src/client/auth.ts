// Auth providers (decision record 0005). A provider is a function from a context to the headers that authenticate a request.
// The transport calls it only for a route that needs a key (the generated client marks those with `security`), so the open routes
// such as `GET /v0/health` never carry one.
//
// A provider never prints a key. An error names the variable to set and never its value.

import type { Stage } from '../../config/environments.ts';
import { apiKeyVariable, type Caller, type Variables } from './config.ts';
import { TestClientError } from './errors.ts';

export type AuthContext = {
    stage: Stage;
    caller: Caller;
    // The registry name of the service, such as `ordersService`.
    service: string;
};

export type AuthHeaders = Record<string, string>;

export type AuthProvider = (context: AuthContext) => AuthHeaders | Promise<AuthHeaders>;

export const API_KEY_HEADER = 'x-api-key';

// No credentials, on purpose. Use it against a service that has no auth. A client with no provider never falls back to this.
export const noAuth: AuthProvider = () => ({});

// A static API key, or a function that returns one, in the `x-api-key` header unless another name is given.
export function apiKeyAuth(key: string | ((context: AuthContext) => string), options: { header?: string } = {}): AuthProvider {
    const header = options.header ?? API_KEY_HEADER;
    if (typeof key === 'string') requireKey(key, 'The API key is empty.');
    return (context) => {
        const value = typeof key === 'string' ? key : key(context);
        requireKey(value, `The API key for the ${context.caller} caller on ${context.stage} is empty.`);
        return { [header]: value };
    };
}

// The default: the key of the caller on the stage, read from `TESTCLIENT_<STAGE>_<CALLER>_API_KEY` when a route needs it.
export function apiKeyFromVariables(variables: Variables): AuthProvider {
    return apiKeyAuth((context) => {
        const variable = apiKeyVariable(context.stage, context.caller);
        const value = variables[variable];
        if (value === undefined || value === '') {
            throw new TestClientError(`No API key for the ${context.caller} caller on ${context.stage}. Set ${variable}, or pass auth: noAuth to call with no key.`);
        }
        return value;
    });
}

function requireKey(value: string, message: string): void {
    if (value === '') throw new TestClientError(message);
}
