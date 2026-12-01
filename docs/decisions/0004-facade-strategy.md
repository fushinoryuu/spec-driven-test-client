# 0004: Facade strategy

- Status: Accepted
- Date: 2026-10-30
- Updated: 2026-11-29 (ALP-31). The mapping is written for the hey-api classes, and the registry is explicit, with Orders only in `0.1.0`.
- Updated: 2026-11-30 (ALP-33). The registry has one entry per service and a line per version, and the facade is built.

## Context

The generator emits one API class per spec tag, each taking a configuration object. Test authors should instead write `testclient.service.group.operation(request)` with full autocomplete, switch environments with one variable, and never wire up classes by hand. Adding an operation, a tag or a service to a spec should make it appear in the facade with no hand-written code per endpoint.

## Options considered

1. **Runtime facade with mapped types over the generated API classes.** At run time, the facade passes each service version's client to the generated static methods and wraps each method. At type level, mapped types take the exported classes of the generated module (one per tag, with no suffix, see [0011](0011-naming-across-services.md)), lower-case the first letter of each name and rewrite each method signature to the library's call shape ([0010](0010-call-shape.md)). No second code generator.
2. **Generate the facade as code.** A second generation step writes a typed facade file. Types are simple, but there is another generated artifact to keep in sync and to check for drift.
3. **Use the generated classes directly.** No facade code, but every test builds configuration, auth and classes itself, and the call shape is whatever the generator emits.
4. **Hand-write a wrapper per endpoint.** Simple types, but every spec change needs a facade change, which defeats the purpose.

## Decision

Option 1. The facade lives in `src/client/` (Phase 3). Names come from the structure of the specs:

| Part                      | Comes from                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| service (`ordersService`) | the spec file name without the version suffix, one registry entry per service                         |
| version (`v1`)            | the version suffix of the spec file (`orders-service-v1.yaml`). `v0` is the reserved operational spec |
| group (`orders`)          | the OpenAPI tag, which becomes a generated API class                                                  |
| operation (`createOrder`) | the `operationId`                                                                                     |

Transport concerns (auth, correlation id, timeouts, the protected-environment guard) are applied through the generated runtime's custom fetch or middleware hook, not by forking the runtime.

## Consequences

- The mapped types depend on how the generator exports its classes. A probe in [0011](0011-naming-across-services.md) showed the mapping works with hey-api's output, and the facade's type tests keep it checked.
- **The registry is explicit** (decided in ALP-31): one entry per service, with a line per version that names the generated module of that version and the runtime of its folder. The first published version, `0.1.0`, registers the Orders service only, and the build includes only the registered services. The other generated folders stay in `src/generated/`, checked in and drift-checked, and join the package in the slice that builds their service. Discovering the services from `src/generated/*` is possible later, and is what would make "adding a service" need no registry entry at all.
- Mapped types can become brittle. They stay small and are covered by `expectTypeOf` tests. If inference breaks down, the fallback is a one-line-per-group registry (still no per-endpoint code).
- A versioned service has one more segment between the service and the group (`testclient.ordersService.v1.orders.getOrder`, `testclient.ordersService.v0.operations.getVersion`). Every Storefront service is versioned. A spec file with no suffix has no version segment, which stays supported for services that are not versioned. The rules are decision record 0013, written in Phase 2.
- Adding a service is its registry entry (a line per version, and the two imports each version needs). Adding an operation needs only a spec change and a regenerate.
- The facade is step 2, and the transport hooks step 3, of the decision rule for shaping generated output in [0008](0008-custom-generator-templates.md), so they are tried before any template override.
