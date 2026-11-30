// The shared error shape of every Storefront service (RFC 9457 problem details, plus a correlation id). Each generated folder has its own
// copy of this type, identical in shape (decision record 0011), so the library keeps one of its own and does not depend on one service.

export type FieldError = {
    field: string;
    message: string;
};

export type Problem = {
    type: string;
    title: string;
    status: number;
    detail?: string;
    correlationId: string;
    errors?: FieldError[];
};

// True when the value has the required fields of a `Problem` with the right types. A response API Gateway makes itself, such as
// `{ "message": "Forbidden" }`, is not one.
export function isProblem(value: unknown): value is Problem {
    if (typeof value !== 'object' || value === null) return false;
    const candidate = value as Record<string, unknown>;
    return typeof candidate.type === 'string' && typeof candidate.title === 'string' && typeof candidate.status === 'number' && typeof candidate.correlationId === 'string';
}
