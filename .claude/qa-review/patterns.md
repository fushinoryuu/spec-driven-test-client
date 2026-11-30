# QA review patterns

Recurring gaps in this repo. The `/qa-review` skill reads the list below as a checklist before it concludes a review.

## Implementation Gaps

- **A decision record or design doc made stale by a code change.** When the ticket says a change to a design is a change to its record (for example the call shape and decision record 0010), check that the record was updated in the same PR. Compare the return shape, the field names and the helper behavior in the record with the code and `docs/client-api.md`.
