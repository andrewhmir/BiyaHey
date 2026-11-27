---
name: Community route submission
about: Add or correct a jeepney / UV Express route (a maintainer verifies it; CC0 1.0)
title: 'Community route: '
---

A maintainer checks the evidence before any row is marked `verified`. Only
verified rows reach the app; unverified rows stay `pending` in the registry.
The full workflow is in `docs/COMMUNITY-ROUTES.md`.

The easiest way to fill this in is the app's **/contribute** screen: it builds
the YAML below from a form and opens this issue for you. If you are filing by
hand, paste one registry row in the block:

```yaml
submissions:
  - id: "sub-YYYYMMDD-something" # stable, unique; e.g. sub-20261127-t123-add
    kind: "route-add"             # route-add | route-correction
    status: "pending"
    contributor: "your-handle"
    submitted_at: "YYYY-MM-DD"
    evidence_url: "https://..."   # announcement / photo / operator post
    route:                        # use patch: {target, fields} for a correction
      code: "T123"
      name: "Endpoint A - Endpoint B via Road"
      mode: "jeepney"             # jeepney | uv-express
      endpoints: ["Endpoint A", "Endpoint B"]
      via_roads: ["Road"]
      stop_landmarks: ["Endpoint A", "Landmark", "Endpoint B"] # at least 2
      headway_peak_min: null
      headway_offpeak_min: null
      typical_length_km: null
      operator: null
    notes: "Optional; fare observations are reviewed, not applied directly."
```

Checklist:

- [ ] The evidence URL shows this route or correction.
- [ ] At least two named stop landmarks resolve to OSM stops.
- [ ] The data is offered under CC0 1.0 (public domain).
- [ ] I have not included personal information beyond my public handle.
