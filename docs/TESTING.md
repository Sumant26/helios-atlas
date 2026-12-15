# Testing Strategy

Helios Atlas enforces a multi-layered testing pyramid to verify astrodynamics accuracy, backend resilience, UI responsiveness, and browser WebGL stability.

---

## 1. Unit & Astrodynamics Accuracy Tests (`packages/astro-core/tests`)
- **Keplerian Solver & Orbital Propagation:** Validates eccentric anomaly convergence (`< 1e-11 rad`), 3D heliocentric state vectors, and orbital period calculations against reference J2000 planetary parameters.
- **SGP4 Satellite Propagation:** Validates `satellite.js` geodetic conversion and orbital track generation from TLE strings.
- **Horizons Parser & Trajectory Interpolation:** Tests parsing JPL Horizons ephemeris output and linear/cubic time interpolation.

## 2. Backend Integration & Resilience Tests (`apps/api/tests`)
- **HTTP API Contracts:** Tests `/health`, `/ready`, `/metrics`, `/api/v1/objects`, `/api/v1/objects/:id/trajectory`, `/api/v1/dsn`, `/api/v1/weather`, and `/api/v1/admin/ingestion`.
- **Circuit Breaker & Single-Flight Deduplication:** Verifies concurrent cold requests trigger only one upstream call, tripped circuit breakers fail fast and serve fallback data, and rate limiting returns `429` with `Retry-After`.
- **SQLite Persistence:** Runs against `:memory:` SQLite to verify migrations, search indexing, and `ingestion_runs` auditing.

## 3. Frontend Component Tests (`apps/web/tests`)
- **React Testing Library + Vitest:** Tests `Cmd+K` search modal filtering, Object Dossier tabs and provenance badges, Time Scrubber controls, and responsive mobile bottom-sheet behavior.

## 4. End-to-End Browser Verification (`tests/e2e`)
- **Playwright:** Boots the API and Web app, confirms Deck.gl mounts without console/page errors, switches scale modes (`Earth Orbit`, `Solar System`, `Interstellar`, `Extragalactic`), searches and locks onto an object, verifies its trajectory and dossier render, and tests both desktop (`1440x900`) and mobile (`390x844`) viewports.

## 5. Catalog Integrity Validation (`scripts/validate-catalogs.ts`)
- Verifies all curated datasets pass Zod schemas, have finite coordinates, valid eccentricity (`0 <= e < 1` for bound orbits), unique IDs, and non-empty citations.
