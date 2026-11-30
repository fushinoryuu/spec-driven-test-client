import { describe, expect, it } from 'vitest';
import { isProblem } from '../../../src/client/index.ts';

const VALID = { type: 'https://example.test/problems/not-found', title: 'Not found', status: 404, correlationId: 'corr-1' };

describe('isProblem', () => {
    it('accepts a body with type, title, status and correlationId, with or without the optional fields', () => {
        expect(isProblem(VALID)).toBe(true);
        expect(isProblem({ ...VALID, detail: 'No such order.', errors: [{ field: 'limit', message: 'too big' }] })).toBe(true);
    });

    it.each([
        ['null', null],
        ['undefined', undefined],
        ['a string', 'Service Unavailable'],
        ['a number', 404],
        ['an empty object (an error response with no content)', {}],
        ['a plain gateway body', { message: 'Forbidden' }]
    ])('rejects %s', (_name, value) => {
        expect(isProblem(value)).toBe(false);
    });

    it.each(['type', 'title', 'status', 'correlationId'])('rejects a body with no %s', (key) => {
        const without = Object.fromEntries(Object.entries(VALID).filter(([name]) => name !== key));

        expect(isProblem(without)).toBe(false);
    });

    it('rejects a body whose required fields have the wrong type', () => {
        expect(isProblem({ ...VALID, status: '404' })).toBe(false);
        expect(isProblem({ ...VALID, correlationId: 1 })).toBe(false);
    });
});
