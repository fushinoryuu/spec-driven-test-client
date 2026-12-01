// The protected-environment guard. A stage flagged `protected` in `config/environments.ts` (`prod`) allows only the safe methods, so a test
// that points at it by accident cannot change anything there.
//
// It runs first in the request interceptor of every generated client (`transport.ts`), so it covers every call of every service and
// version, and a test cannot go around it. A blocked write throws before the auth step and before any network call.
//
// A write is allowed on purpose only when both are set, so neither a stray variable in a CI job nor one line in a test can do it alone:
//
//     the variable    TESTCLIENT_ALLOW_PROTECTED_WRITES=1
//     the option      createClient({ env: 'prod', allowProtectedWrites: true })
//
// The default client, `testclient`, has no options, so it can never write to a protected stage. The guard decides by the stage. It does not
// look at the base URL, so a base URL of `prod` given to another stage is not recognized.

import type { Stage } from '../../config/environments.ts';
import { isProtected, type Variables } from './config.ts';
import { TestClientError } from './errors.ts';

export const ALLOW_PROTECTED_WRITES_VARIABLE = 'TESTCLIENT_ALLOW_PROTECTED_WRITES';

// The methods that do not change anything. Every other method, including one this list does not know, is a write.
const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

export type Guard = (request: Request) => void;

export type GuardOptions = {
    stage: Stage;
    // The option half of the opt-in. The variable half is read from `variables` at every write, so unsetting it takes effect at once.
    allowProtectedWrites: boolean;
    variables: Variables;
};

// A JavaScript caller can pass anything, and `'false'` is truthy, so the option must be a boolean.
export function checkAllowProtectedWrites(value: unknown): boolean {
    if (value === undefined) return false;
    if (typeof value !== 'boolean') throw new TestClientError('allowProtectedWrites must be true or false.');
    return value;
}

export function createGuard({ stage, allowProtectedWrites, variables }: GuardOptions): Guard {
    if (!isProtected(stage)) return () => {};

    return (request) => {
        const method = request.method.toUpperCase();
        if (SAFE_METHODS.includes(method)) return;

        // The path only. A query string can carry a value that is not for a log.
        const path = new URL(request.url).pathname;
        const variableSet = variables[ALLOW_PROTECTED_WRITES_VARIABLE] === '1';

        if (allowProtectedWrites && variableSet) {
            console.warn(`WARNING: ${method} ${path} writes to the protected ${stage} environment. It is allowed by ${ALLOW_PROTECTED_WRITES_VARIABLE}=1 and allowProtectedWrites: true.`);
            return;
        }

        const missing = [...(variableSet ? [] : [`set ${ALLOW_PROTECTED_WRITES_VARIABLE}=1`]), ...(allowProtectedWrites ? [] : ['pass { allowProtectedWrites: true } to createClient'])];
        throw new TestClientError(
            `Blocked ${method} ${path}: the ${stage} environment is protected and allows only ${SAFE_METHODS.join(', ')}. No request was sent. ` +
                `To write there on purpose, both are needed: set ${ALLOW_PROTECTED_WRITES_VARIABLE}=1, and pass { allowProtectedWrites: true } to createClient. Still to do: ${missing.join(' and ')}.`,
            { request: { method, path } }
        );
    };
}

// The startup message of a client: the stage it targets, and whether a write is possible there. It holds no key and no URL.
export function describeTarget({ stage, allowProtectedWrites, variables }: GuardOptions): string {
    if (!isProtected(stage)) return `Targeting the ${stage} environment (not protected).`;
    const unlocked = allowProtectedWrites && variables[ALLOW_PROTECTED_WRITES_VARIABLE] === '1';
    return unlocked ? `Targeting the ${stage} environment (protected, and writes are allowed on purpose).` : `Targeting the ${stage} environment (protected: only ${SAFE_METHODS.join(', ')} are allowed).`;
}
