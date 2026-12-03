# Phase 6: Polish

Make the project easy to understand and easy to try. A reader should get the idea in two minutes, see the "update the spec, regenerate, publish" story working, and find every claim backed by something in the repo.

All of this phase comes after slice E (see [Slices in the roadmap](../ROADMAP.md#slices)), and it is worked when it makes sense. The one exception is a short install section in the README (the package name, the install command and one call), which slice A added with the first publish (ALP-38).

## Goals

- A README that explains the idea, shows it working, and gets someone running quickly.
- A short demo of the core story.
- Measured claims instead of adjectives.
- A clean, safe, shareable repo.

## Deliverables

| Deliverable                            | Location                         |
| -------------------------------------- | -------------------------------- |
| Final README                           | `README.md`                      |
| Pipeline and architecture diagram      | `docs/architecture.md` (Mermaid) |
| Demo recording or annotated transcript | `docs/demo/`                     |
| Measured results                       | `docs/results.md`                |
| Decision records, finalized            | `docs/decisions/`                |
| Limitations and roadmap                | `docs/limitations.md`            |

## Tasks

### 1. README

- [ ] A one-paragraph summary: what the library is and the problem it solves (hand-written clients for many services drift and cost time).
- [ ] The target experience snippet from the roadmap, right at the top.
- [ ] A diagram of the pipeline: specs, validate, generate, facade, tests, publish.
- [ ] Quick start: prerequisites (Node, at the version in `.nvmrc`), install, generate, run the example suites against the stub service and the Storefront-shaped examples against the mocks.
- [ ] "Add a service" and "Update a spec" in a few lines each, linking to the runbook.
- [ ] Configuration reference: environments, auth (API keys, and bearer tokens if the stretch goal is built), protected environments, logging.
- [ ] Testing section: unit tests, the example suites, and how a consuming project sets up `smoke` versus `full`.
- [ ] Design notes: why generated clients, why a facade, why commit generated code, why a protected-environment guard, and why there is no custom generator plugin (or which one exists and why). Also how several API versions of one service and feature flags are handled, with a short example of each from the fixtures.
- [ ] Badges for CI and package version.

### 2. Demo

Pick one format and do it well.

- **Short screen recording or GIF**, under two minutes: edit the spec, run generate, show the new method appear in the editor, write a test, run it against the stub service or the mocks.
- **Annotated transcript** of the same sequence with callouts.

Include the moment where `tsc` points at the tests that no longer match the spec: an example migrated from `v1` to `v2`, and retiring `v1`. It shows the value faster than any description.

- [ ] Script it so it is repeatable.
- [ ] Use only the Storefront demo and invented data. Never show an API key in the recording or the README.

### 3. Measured results

Only claim what you measured.

- [ ] Time from "spec changed" to "new operation callable in a test," from the Phase 5 rehearsal.
- [ ] Lines of hand-written library code versus lines of generated code for the demo services.
- [ ] Number of operations covered, and how many required zero hand-written client code.
- [ ] What happened on the breaking change: how many tests were flagged at typecheck, and how long it took to fix them.
- [ ] Note the generator version, date, and machine for the numbers, and include the command to reproduce them.

### 4. Limitations

An honest limitations page builds credibility.

- [ ] What the library does not do (non-REST protocols, specs with unsupported features, response validation beyond what is implemented).
- [ ] Known generator quirks encountered and how they were handled.
- [ ] Generator upgrades change generated code, and a custom plugin, if one is ever added, adds work to every upgrade. Say how upgrades are handled (Phase 5).
- [ ] What would change at larger scale (many services, spec registry, parallel test sharding, per-team config).

### 5. Repo hygiene

- [ ] Secrets scan across files and history.
    - Done: TruffleHog scans the commits of every pull request (`secret-scanner.yaml`), and reports the secrets it can verify.
    - Left: a scan of all files and the whole history.
- [ ] Check names, URLs, specs and commit messages for anything that does not belong to this project or the Storefront demo.
- [ ] Remove dead code, stale TODOs, and unused scripts.
- [x] License file and repository description and topics. (Checked 2026-12-02: `LICENSE` holds GPL-3.0, and the GitHub repository has a description and topics.)
- [ ] Verify a fresh clone follows the README without help.
- [ ] AWS: the budget alarm, throttling, and teardown instructions live in the backend project, so confirm they are in place and link to them. Decide whether to leave the Storefront stack running or provide mocks for visitors. Because the services use API keys, do not leave a working key anywhere public.

## Acceptance criteria

- A stranger can read the README, watch the demo, and run the example suites in under ten minutes.
- Every claim in the README maps to something in the repo: a test, a measurement, or a script.
- The repo contains no secrets and nothing unrelated to this project or the Storefront demo.

## Risks and notes

- **Overclaiming.** Report measured numbers with their conditions, and claim only what the repo demonstrates.
- **Scope creep.** If earlier phases are thin, ship a smaller feature set with better documentation instead of adding features.
- **Cost surprise.** Check the AWS bill and the budget alarm before sharing the repo widely.
