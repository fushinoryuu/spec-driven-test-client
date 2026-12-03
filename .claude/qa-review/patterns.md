# QA review patterns

Recurring gaps in this repo. The `/qa-review` skill reads the list below as a checklist before it concludes a review.

## Implementation Gaps

- **A decision record or design doc made stale by a code change.** When the ticket says a change to a design is a change to its record (for example the call shape and decision record 0010), check that the record was updated in the same PR. Compare the return shape, the field names and the helper behavior in the record with the code and `docs/client-api.md`.
- **A timeout or abort that fires after the response headers arrive.** The generated hey-api client reports a failed body read as `error` next to a defined `response`. Code that treats "a response is present" as "no failure" returns the error object as `data` for a non-2xx status. Check that a timeout, an abort or a dropped connection while the body is read ends in the library error for every status.
- **Release docs that rely on an outside service's rules.** npm's token types and dist-tag behavior change on npm's side, so a statement that was true when written can be wrong or about to expire. Check such claims against the service's current docs, and read the log of the publish dry run for `npm notice` warnings.
- **A release or deploy that depends on a setting outside git.** A repository variable can change what gets published with no diff to review. Compare the live values (`gh variable list`) with what the docs, roadmap and PR description say will be published, and check how the workflow handles a missing or mistyped value.

## Test Gaps

- **A timeout or abort test that covers only the wait for headers.** Add a test that sends part of a body and then stalls or drops the connection, for both a 2xx and a non-2xx status, and check that the call throws the library error with the correlation id and the original cause.
- **A claim about the default client (`testclient`) with no test through it.** The unit tests build clients with `createClient`, so a statement in the docs or the PR about `testclient` (for example "it can never write to a protected environment") is not proven by them. For a safety rule such as the protected-environment guard, check that a test imports `testclient` with the variables set and shows the rule holds.
- **A test file that switches between mocks and a real stage by an environment variable.** `npm test` also runs it on a machine that exports that variable. Check that the docs do not call `npm test` offline without that condition, and that a stray `TEST_ENV` cannot send writes to a real stage.
- **A package-contents check that allows files by extension, not by the folders the build should produce.** A rule such as "any `.js` or `.d.ts` under `dist/`" lets a built test, script or spike file pass. Probe the check with such a file, and check that it allows only the exact output folders.
- **A workflow test that checks only step settings.** A rule such as "only the publish step gets the token" can be broken from the job-level or workflow-level `env`. In a copy of the workflow, move the forbidden value or setting to job and workflow level, and check that the test fails.
- **A workflow test that checks a step exists but not that its failure counts.** A guard or check step that is there, in the right order, still stops nothing with `continue-on-error: true` or `if: false`. In a copy of the workflow, add each to a guard and a check step, and check that the test fails.
