---
name: Feature request
about: Propose a capability or an improvement
title: '[Feature]: '
---

## Problem

<!-- What rider or contributor problem does this solve? Be concrete. -->

## Proposed solution

<!-- What you would like to happen. Sketch the UI, API or data shape if useful. -->

## Alternatives considered

<!-- Other approaches, including doing nothing. -->

## Scope

- [ ] PWA (`apps/web`)
- [ ] BFF (`services/api`)
- [ ] Routing (`services/routing`)
- [ ] Data pipeline (`pipelines/`) or data (`data/`)
- [ ] Documentation, tooling or CI

## Constraints to keep in mind

- No realtime data is available anywhere in the project; do not assume live
  vehicle positions or ETAs.
- No invented data: a fare, coordinate, effectivity date or licence needs a
  traceable source (see [CONTRIBUTING-DATA](https://github.com/andrewhmir/BiyaHey/blob/main/docs/CONTRIBUTING-DATA.md)).
- Rider-facing copy must be translated (Taglish default, English fallback), and
  the UI targets WCAG 2.2 AA.
- Avoid new dependencies without a measured reason.
