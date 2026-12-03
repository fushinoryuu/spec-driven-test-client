# 0006: Publish target

- Status: Accepted. Public npm, confirmed on 2026-12-01 (ALP-38), before the first publish.
- Date: 2026-10-30
- Updated: 2026-12-02 (ALP-38). `0.1.9` was published, npm accepted the unscoped name, the workflow now creates the GitHub release with the tag, the major and minor version moved from `package.json` to repository variables, and every run but a pull request now publishes. 2026-12-01 (ALP-38). The choice is confirmed with the facts of that day, and the way the release workflow logs in is decided. 2026-11-29 (ALP-31): the name, the fallback and the license were decided, and the first publish became slice A. 2026-11-09: publishing moved from Phase 5 to Phase 3.

## Context

The library is meant to be installed by test projects, so it needs a registry. The choice affects the package name, who can install it, and how the release workflow authenticates.

The first publish moved from Phase 5 to Phase 3. Publishing is then exercised early, with `0.x` versions, and the backend project can start using the package before the library reaches v1.0.0. Phase 5 still owns the version rules driven by the spec diff, the changelog and v1.0.0.

## Options considered

1. **Public npm.** Anyone can install it with no setup, and it supports provenance statements for builds from CI. The package name must be free on npm, and everything published is public and cannot be fully taken back.
2. **GitHub Packages (npm registry).** Lower stakes for a demo, and it publishes with the repository's own token. Packages live under the owner's scope, so the package name would need a scope (such as the GitHub account name), and consumers need registry configuration and a token to install.

## Decision

**Public npm.**

- **The name is `spec-driven-test-client`**, unscoped, so people can find it by search. npm accepted it at the first publish, so the fallback `@fushinoryuu/spec-driven-test-client`, kept in case npm refused a name too close to an existing one, was not needed.
- **The license is `GPL-3.0-only`**, and the maintainer accepts that it is public with the package.
- **The first publish is `0.1.x`, with the Orders service only** (slice A in the [roadmap](../ROADMAP.md#slices), decision record 0004).
- **A person sets the major and the minor version, and the release workflow sets the patch to its run number** (`0.1.35`), the way the maintainer's other packages are versioned. The major and minor are the repository variables `MAJOR_VERSION` and `MINOR_VERSION`, and the workflow file builds the version from them, so no script is needed. The version in `package.json` is not used. `0.1.9` was built the earlier way, from `package.json` and a script, which the maintainer found more complicated than needed. The cost is that a change of the major or minor needs no pull request and is not in git history. After the publish worked, the workflow also creates the GitHub release and its tag `v<version>`, so a tag can never differ from the published version. GitHub generates the release notes from the merged pull requests (the notes of `0.1.9` were written by hand). Every run publishes, except on a pull request, which ends with a dry run. A push to `main` that changes what goes into the package, or the workflow, releases the final version, and so does a run by hand on `main`. Until `0.1.9` the workflow was started by hand with a "publish" switch. The maintainer chose to publish on every merge, and accepts that a merge then releases a permanent version with no further step. The check of the tarball is the pull request's dry run. Phase 5 decides how the spec diff sets the major and the minor (decision record 0012).
- **A branch can publish a release candidate**, by running the workflow by hand (`0.1.35-rc`, the same run-number patch), with the npm tag `rc` and no git tag, so a change to the library can be tried in a project before it is released. A release from `main` is the final version and the `latest` one. The first publish had to be a final version, because npm may give a new package's first version `latest` whatever its tag (not stated in npm's documentation, not tested). The workflow refused a release candidate until the package was on npm, and that check was removed after `0.1.9`. The maintainer did this at work, and it is why the patch is automatic.
- **The release workflow logs in with a granular npm token, kept in the repository secret `NPM_TOKEN`, for the first publish.** Right after the first publish, and before January 2027, when npm ends direct publishing with such a token, the maintainer sets up trusted publishing on npmjs.com (ALP-39), deletes the token and removes one line from the workflow ([docs/publishing.md](../publishing.md#switching-to-trusted-publishing)). Provenance is generated either way.

## Facts checked on 2026-12-01

- **Name availability.** `npm view` for `spec-driven-test-client` and for `@fushinoryuu/spec-driven-test-client` both returned 404 from the registry, so both were free. npm can still refuse a name at publish time, and that cannot be tested before it.
- **Install friction.** None for a project on the default registry: `npm install spec-driven-test-client` needs no `.npmrc` and no token. GitHub Packages needs a scope-to-registry mapping in `.npmrc` and a token for every consumer and every CI job, even for a public package.
- **Provenance.** [npm generates a provenance statement](https://docs.npmjs.com/generating-provenance-statements) for a package published from a supported CI provider on a cloud-hosted runner (GitHub Actions is one), with npm 9.5 or later, the `id-token: write` permission, and a `repository` field in `package.json` that matches the repository the package is published from (case-sensitive). The repository is public, the workflow runs on `ubuntu-latest`, Node 26 comes with npm 11, and `package.json` has the `repository` field. The statement goes into a public log that is permanent.
- **Cost.** Publishing a public package on the public registry is free ([npm Open-Source Terms](https://docs.npmjs.com/policies/open-source-terms/)). A scoped package is private by default and is refused on a free account, so `publishConfig.access` is `public`, which also covers the fallback name.
- **Logging in from CI.** npm revoked classic tokens in December 2025. A granular token that can write lasts at most 90 days, and it needs the "bypass 2FA" option to publish from CI, so the token is rotated at least every 90 days. [Trusted publishing](https://docs.npmjs.com/trusted-publishers/) needs no token. It needs npm 11.5.1 or later, a GitHub-hosted runner, a workflow file name that matches the setting on npmjs.com, and a `repository` field that matches. A new trusted publisher must complete its first publish within 2 days, and one created after 2026-09-03 must also be allowed to run `npm publish` (it defaults to staged publishing). npm's page does not say whether a trusted publisher can be set up before the package exists. That is why the first publish uses the token.
- **The end of token publishing** (checked on 2026-12-02). [npm's token documentation](https://docs.npmjs.com/about-access-tokens) says that publishing new versions directly with a granular token will be removed in January 2027, for tokens that bypass 2FA, with no day given. The alternatives it names are staged publishing, where a person approves each version with 2FA, and trusted publishing.
- **Taking a version back.** A version number that was published can never be used again. Within 72 hours of the publish, a version that no other package depends on can be unpublished. After that, only a package with no dependents, fewer than 300 downloads in the last week and one owner can be unpublished ([npm Unpublish Policy](https://docs.npmjs.com/policies/unpublish/)). Anything else is deprecated with `npm deprecate`.

## Consequences

- Everything in the tarball is public. Before the first publish, the maintainer checks the tarball by hand (a dry run), and the release workflow runs the tarball check (`npm run check:package`).
- A release candidate is public and permanent, like any version, and the token can be read by a workflow that runs from any branch. Both are fine for one maintainer, and the second one needs an environment with an approval before more people can push branches ([docs/publishing.md](../publishing.md#cutting-a-release)).
- The token stops being able to publish in January 2027. The first publish and the switch to trusted publishing (ALP-39) happen before then.
- The token expires. A release after it expires fails at the publish step, with nothing published, and the fix is a new token in the secret ([docs/publishing.md](../publishing.md#if-the-publish-fails)).
- If the registry ever changes, this record is superseded by a new one, because a published name stays on npm.
