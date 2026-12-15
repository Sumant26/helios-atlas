# Data Sources & Provenance

Helios Atlas uses exclusively **free, public** scientific APIs and catalogs. Every object carries an explicit epistemic classification (`live_telemetry`, `propagated_orbit`, or `archive_catalog`) and source citation.

| Domain | Upstream Source | Auth / Cost | Ingestion / Cache Strategy | Fallback Strategy |
| :--- | :--- | :--- | :--- | :--- |
| **Active Spacecraft Paths** | NASA JPL Horizons API | Free, No Key | Background + on-demand sampled ephemeris cached in SQLite (6h TTL) | Analytical Keplerian / curated baseline trajectory |
| **Asteroids & Comets (NEOs)** | NASA NeoWs + JPL SBDB | Free (`NASA_API_KEY` / No key for SBDB) | Scheduled ingestion every 6h into `space_objects` | Curated baseline NEO catalog (`Bennu`, `Apophis`, `Ryugu`, `Halley`) |
| **Earth Satellites & ISS** | CelesTrak GP/TLE API | Free, No Key | Scheduled ingestion every 2h into `tle_sets` | Bundled baseline TLEs for ISS, Hubble, Terra, Aqua, NOAA-20 |
| **Deep Space Network (DSN)** | NASA DSN Now Feed | Free, No Key | Polled every 60s when clients active; pushed via SSE | Simulated/last-known DSN complex telemetry flagged as stale |
| **Exoplanets** | NASA Exoplanet Archive (TAP) | Free, No Key | Scheduled sync every 24h | Curated confirmed exoplanet baseline (`TRAPPIST-1e`, `Proxima Cen b`, etc.) |
| **Space Weather** | NASA DONKI / NOAA SWPC | Free (`NASA_API_KEY` / No key for SWPC) | Polled every 15m; broadcast via SSE | Last cached alert set |
| **Imagery & Media** | NASA Image and Video Library | Free, No Key | Lazy per-dossier fetch cached in `api_cache` (24h TTL) | Clean metadata-only dossier card |
| **Stars & Galaxies** | ESA Gaia / Hipparcos / Messier / NGC | Free Open Catalogs | Bundled validated baseline catalog | Always available offline |
