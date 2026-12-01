// Which environment a client talks to, and where the base URL of each service comes from.
//
// The stage is chosen in this order: the `env` option of `createClient`, then the `TEST_ENV` variable, then `dev`. A base URL is chosen
// in this order: the `baseUrls` option, then the variable `TESTCLIENT_<STAGE>_<SERVICE>_BASE_URL`, then `config/environments.ts`. The
// variable exists because the `dev` stage is recreated on every backend run and its URLs change each time, so a URL is never cached
// between runs and is read when the service is first used.
//
// Every error here names a variable and never prints a value, because a URL can carry credentials.

import { environments, STAGES, stageSettings, type Stage } from '../../config/environments.ts';
import { TestClientError } from './errors.ts';

// Who the client calls as. `admin` is slice D, and `services` is never supported: the library never loads that key.
export type Caller = 'tests';

// Where the variables are read from. The default is `process.env`, and a test passes its own.
export type Variables = Record<string, string | undefined>;

export const DEFAULT_STAGE: Stage = 'dev';

export const STAGE_VARIABLE = 'TEST_ENV';

export function selectStage(env: string | undefined, variables: Variables): Stage {
    const fromVariable = variables[STAGE_VARIABLE];
    const [value, source] = env !== undefined ? [env, 'the env option'] : fromVariable !== undefined && fromVariable !== '' ? [fromVariable, STAGE_VARIABLE] : [DEFAULT_STAGE, 'the default'];
    if (!isStage(value)) {
        throw new TestClientError(`Unknown environment "${value}" (from ${source}). The environments are ${STAGES.join(', ')}. Pass { env } to createClient, or set ${STAGE_VARIABLE}.`);
    }
    return value;
}

export function isProtected(stage: Stage): boolean {
    return stageSettings[stage].protected;
}

export function checkCaller(caller: string | undefined): Caller {
    if (caller === undefined || caller === 'tests') return 'tests';
    if (caller === 'services') throw new TestClientError('The "services" caller is not supported, and the library never loads that key. Use "tests".');
    throw new TestClientError(`The "${caller}" caller is not supported yet. The only caller is "tests".`);
}

// The variable that holds the API key of a caller on a stage, for example `TESTCLIENT_DEV_TESTS_API_KEY`.
export function apiKeyVariable(stage: Stage, caller: Caller): string {
    return `TESTCLIENT_${stage.toUpperCase()}_${caller.toUpperCase()}_API_KEY`;
}

// The variable that overrides the base URL of a service on a stage, for example `TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL`.
export function baseUrlVariable(stage: Stage, service: string): string {
    return `TESTCLIENT_${stage.toUpperCase()}_${specName(service).toUpperCase().replaceAll('-', '_')}_BASE_URL`;
}

// The registry name of a service (`ordersService`) and its name in `config/environments.ts` (`orders-service`) both come from the spec
// file name (decision records 0011 and 0013).
export function specName(service: string): string {
    return service.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

// The base URL of a service on a stage, or an error that says what to set.
export function resolveBaseUrl(stage: Stage, service: string, variables: Variables): string {
    const variable = baseUrlVariable(stage, service);
    const override = variables[variable];
    if (override !== undefined && override !== '') return normalizeBaseUrl(override, variable);

    const configured = environments[stage][specName(service)];
    if (configured !== undefined && configured !== '') return normalizeBaseUrl(configured, `config/environments.ts (${stage}, ${specName(service)})`);

    const withUrl = STAGES.filter((other) => (environments[other][specName(service)] ?? '') !== '');
    const hint = withUrl.length === 0 ? '' : ` ${service} has a URL in config/environments.ts for ${withUrl.join(', ')}.`;
    throw new TestClientError(`No base URL for ${service} in the ${stage} environment. Set ${variable} (for example ${variable}=http://localhost:4011), or pass baseUrls.${service} to createClient.${hint}`);
}

// A base URL has no version and no trailing slash, because every route in a spec starts with `/v0` or `/v1`.
export function normalizeBaseUrl(value: string, source: string): string {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new TestClientError(`The base URL from ${source} is not a URL. It must start with http:// or https://.`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new TestClientError(`The base URL from ${source} is not an http or https URL.`);
    }
    return value.replace(/\/+$/, '');
}

function isStage(value: string): value is Stage {
    return (STAGES as readonly string[]).includes(value);
}
