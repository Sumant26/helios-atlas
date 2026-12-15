# Contributing to Helios Atlas

## Engineering Standards
1. **Dimensional Naming:** Always include units in types and variable names (`distanceKm`, `semiMajorAxisAu`, `inclinationRad`, `epochMs`).
2. **Pure Core First:** Orbital math and Zod schemas belong in `@helios/astro-core` with zero React, DOM, or HTTP framework imports.
3. **Never Bypass Schema Validation:** Every external NASA/JPL/CelesTrak response must pass a Zod schema in `apps/api/src/adapters/` before entering SQLite.
4. **Preserve Provenance:** Every ingested or baseline object must record its `source` and `epistemicClass`.

## Before Opening a PR
```bash
npm run typecheck
npm run lint
npm run validate:catalogs
npm test
npm run build
```
