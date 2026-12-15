# Architecture Guide

Helios Atlas separates pure astrodynamics math, enterprise backend ingestion/caching, and GPU-accelerated browser visualization across three workspaces.

---

## 1. System Topology

```mermaid
flowchart LR
    Upstream["NASA/JPL, CelesTrak, DSN, Exoplanet Archive"] -->|"Scheduled ETL + Circuit Breakers"| API["@helios/api (Hono + node:sqlite)"]
    API -->|"REST /api/v1/*"| Web["@helios/web (React + Deck.gl)"]
    API -->|"SSE /api/v1/stream"| Web
    Core["@helios/astro-core"] -->|"Shared Schemas & Math"| API
    Core -->|"Kepler / SGP4 / Transforms"| Web
    Web -->|"Batch Propagation"| Worker["Web Worker"]
```

---

## 2. Backend Architecture (`apps/api`)

Designed around production Backend-for-Frontend (BFF) and ingestion patterns:

1. **SQLite Operational Store (`node:sqlite`):**
   - `space_objects`: Unified indexed catalog (planets, moons, satellites, probes, NEOs, exoplanets, deep-sky).
   - `trajectories`: Cached sampled state vectors / ephemeris paths with TTL expiry.
   - `tle_sets`: Active Earth satellite Two-Line Element sets.
   - `dsn_snapshots`: Latest NASA Deep Space Network station/spacecraft link states.
   - `space_weather_events`: Normalized DONKI solar flares, CMEs, and geomagnetic storms.
   - `ingestion_runs`: Full audit log (`source`, `status`, `records_upserted`, `duration_ms`, `error_message`).
   - `api_cache`: Stale-while-revalidate response cache for media and ad-hoc lookups.
2. **Resilient Ingestion Engine (`IngestionScheduler`):**
   - Scheduled background jobs refresh catalogs without blocking user requests.
   - **Single-Flight Deduplication:** Concurrent requests for the same cold upstream resource share one in-flight promise.
   - **Per-Provider Circuit Breakers:** Trips open after consecutive upstream failures and serves cached/baseline data until half-open recovery succeeds.
   - **Exponential Backoff + Jitter:** Prevents thundering herds against NASA/JPL/CelesTrak endpoints.
3. **Real-Time Event Bus + SSE (`/api/v1/stream`):**
   - Broadcasts DSN link updates, ingestion completions, and space weather alerts over Server-Sent Events.
4. **Observability & Hardening:**
   - Correlation IDs (`X-Request-Id`), structured JSON logs, sliding-window IP rate limiting, `/health`, `/ready`, and Prometheus-format `/metrics`.

---

## 3. Frontend 3-Tier State Split (`apps/web`)

1. **Server Cache (`TanStack Query`):** Owns `/api/v1/*` payloads, retries, and stale-while-revalidate lifetimes.
2. **Application UI State (`Zustand`):** Owns `activeScale`, `selectedObjectId`, `trackedObjectId`, `categoryFilters`, `searchOpen`, and `dossierTab`.
3. **High-Frequency Simulation Clock (`ClockStore`):** Lives outside React (`requestAnimationFrame` subscribers + throttled HUD readout hooks) so scrubbing or playing orbits at 60 fps never triggers full React component tree re-renders.

---

## 4. Multi-Scale Coordinate Frames

* **`earth_orbit` (`GlobeView`):** WGS84 geodetic `(lon, lat, altitudeMeters)` from SGP4 (`satellite.js`) with continuous ground-track and 3D orbital paths.
* **`solar_system` (`OrbitView`):** Heliocentric ecliptic `(x, y, z)` in AU, with planets, moons (offset around host planet), active probes (JPL Horizons sampled paths), and NEOs.
* **`interstellar` (`OrbitView`):** Galactic/ICRS parsecs centered on Sol (`0, 0, 0`), showing nearby stars, pulsars, and confirmed exoplanet host systems.
* **`extragalactic` (`OrbitView`):** Megaparsec-scale coordinates placing nearby galaxies and deep-sky structures in 3D space.
