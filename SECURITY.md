# Security policy

BiyaHey! is a pre-1.0, open-source project. This page says how to report a
security problem, what is in scope, and what the project does and does not
protect.

## Supported versions

The project has no tagged releases yet (the workspace packages are version
`0.0.0`). Security fixes target the `main` branch; there are no maintained
release branches. Always report against the current `main` commit and include
that commit hash.

## Reporting a vulnerability

**Do not open a public issue for a vulnerability.** Use GitHub's private
vulnerability reporting: open the repository's **Security** tab and choose
**Report a vulnerability**:

<https://github.com/andrewhmir/BiyaHey/security/advisories/new>

If private reporting is unavailable, open a regular issue that only asks for a
private channel — do not include exploit details, credentials or personal data.

Please include:

- the affected component (`apps/web`, `services/api`, `services/routing`,
  `packages/shared`, `pipelines/`, `data/`, or a deployment configuration);
- the commit hash or branch you tested;
- reproduction steps or a proof of concept, and the impact you believe it has;
- any suggested fix or mitigation you already know of.

We will acknowledge the report, reproduce it, and coordinate a fix and
disclosure timing with you. Good-faith research is welcome; please do not run
denial-of-service tests against instances you do not operate, do not access
other people's data, and do not publish details before a fix is available. The
project has no bug-bounty programme.

## What the project does and does not protect

**No accounts, no server-side user data.** The BFF has no authentication and
stores nothing about a rider. Saved trips and the plan cache live in the
browser's local/session storage, so their privacy depends on the device; clear
site data to remove them. See [docs/WEB-APP.md](docs/WEB-APP.md).

**No secrets in the repository.** Configuration is read from environment
variables (`CORS_ORIGINS`, `MOTIS_URL`, `BIYAHEY_DATA_DIR`, `PORT`,
`VITE_API_URL`) — see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) and
[docs/INTEGRATION.md](docs/INTEGRATION.md). Never commit a deployment's real
origins, tokens or credentials; the repository has no production credentials to
leak.

**The browser boundary is explicit.** The BFF allows only the browser origins
listed in `CORS_ORIGINS` (no wildcard, no credentials) for `GET`, `POST` and
`OPTIONS`, so an unrelated page cannot read API responses. A deployment must set
its real web origin; see [docs/API.md](docs/API.md).

**Third parties on the request path.** The app fetches map tiles, sprites and
glyphs from OpenFreeMap, and the BFF forwards searches and plans to the MOTIS
service. Their availability and security are outside this repository's control;
a self-hosting operator is responsible for the services they point the app at.

**Data integrity is treated as a security property.** The project ships only
datasets whose licences permit redistribution. The provenance registry, JSON
Schema validation and CI licence gate exist to stop an unlicensed or fabricated
dataset from reaching riders; a licensing or provenance problem is worth
reporting even though it is not a classic vulnerability. See
[data/provenance/PROVENANCE_NOTES.md](data/provenance/PROVENANCE_NOTES.md).

## What is out of scope

- vulnerabilities in third-party services (OpenFreeMap, Photon, MOTIS upstream,
  the browser, the CDN) — report them upstream;
- misconfiguration of an instance you did not deploy here, or an operator who
  exposes the BFF without the documented CORS/TLS setup;
- denial-of-service through self-hosted instances;
- issues that require a compromised browser, device or account;
- the absence of realtime data, accounts or server-side trip storage, which are
  deliberate product decisions, not vulnerabilities.
