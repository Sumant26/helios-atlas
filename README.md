# Helios Atlas

**Helios Atlas** is a universal space tracker and cosmic observatory powered by real NASA/JPL catalogs, CelesTrak orbital elements, and a multi-scale **Deck.gl** visualization engine—built on an enterprise-style TypeScript monorepo.

It is **not a game**: it is an analytical Mission Control observatory and searchable encyclopedia for inspecting what is out in space right now, tracking object positions and trajectories across time, and verifying provenance for every dataset.

---

## Key Capabilities

1. **Multi-Scale Universe View (`Earth Orbit` → `Solar System` → `Interstellar` → `Extragalactic`)**
   - **`GlobeView`** for Earth-orbiting spacecraft & satellites (ISS, Hubble, NOAA, GPS, Starlink) propagated off-thread via `satellite.js` (SGP4).
   - **`OrbitView`** for 3D Solar System planets, moons, active NASA probes (`Voyager 1`, `JWST`, `Parker Solar Probe`, `Juno`, `Europa Clipper`, `Lucy`, `Psyche`), Near-Earth Asteroids, confirmed exoplanet systems, named stars, nebulae, and galaxies.
2. **Live Position & Path Tracking + Time Scrubber**
   - Lock onto any object to view its real-time coordinates, light-time delay, velocity, and past/future trajectory curves, and scrub time backward/forward.
3. **Universal Search (`Cmd+K` / `Ctrl+K`) & Object Dossier**
   - Instant indexed search across satellites, probes, planets, asteroids, exoplanets, and deep-sky objects with rich dossiers (physical/orbital specs, DSN dish connections, NASA Image Library media, and provenance badges).
4. **Enterprise-Grade Backend (`apps/api`)**
   - Built with **Node.js + Hono + `node:sqlite`** using a repository/cache abstraction, scheduled ETL ingestion workers, single-flight deduplication, circuit breakers, exponential backoff, Server-Sent Events (`/api/v1/stream`), Prometheus metrics (`/metrics`), sliding-window rate limiting, and structured JSON logging.

---

## Monorepo Structure

```text
helios-atlas/
├── packages/
│   └── astro-core/     # Pure astrodynamics math, Zod schemas, coordinate transforms & seed catalogs
├── apps/
│   ├── api/            # Hono BFF, SQLite store, scheduled ETL ingestion, circuit breakers, SSE, metrics
│   └── web/            # React + TypeScript + Vite + Deck.gl + TanStack Query + Zustand + Web Workers
├── scripts/            # Build/CI catalog integrity validators
├── tests/e2e/          # Playwright end-to-end tests across desktop & mobile viewports
└── docs/               # Architecture, Data Sources, and Testing guides
```

---

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

- **Web App:** `http://localhost:5173`
- **API Server:** `http://127.0.0.1:4000`
- **Health & Metrics:** `http://127.0.0.1:4000/health`, `http://127.0.0.1:4000/metrics`

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start both `@helios/api` and `@helios/web` concurrently |
| `npm run build` | Build `astro-core`, `api`, and `web` production bundles |
| `npm run typecheck` | Run strict TypeScript checking across all workspaces |
| `npm run lint` | Run ESLint across the monorepo |
| `npm run format:check` | Check Prettier formatting |
| `npm test` | Run Vitest unit, contract, integration, and component tests |
| `npm run test:coverage` | Run Vitest with V8 coverage |
| `npm run validate:catalogs` | Verify curated baseline catalog bounds, citations, and schemas |
| `npm run test:e2e` | Run Playwright end-to-end browser verification |

---

## Documentation Index

- [Architecture Guide](docs/ARCHITECTURE.md) — Monorepo boundaries, BFF ingestion pipeline, 3-tier state split, and multi-scale Deck.gl rendering
- [Data Sources & Provenance](docs/DATA_SOURCES.md) — Free NASA/JPL/CelesTrak APIs, TTL budgets, circuit breakers, and epistemic tagging
- [Testing Strategy](docs/TESTING.md) — Unit, JPL accuracy, API contract, React component, and Playwright E2E testing
- [Contributing Guide](CONTRIBUTING.md) — Code standards, dimensional typing conventions, and adding new adapters
