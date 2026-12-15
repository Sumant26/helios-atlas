import type { DatabaseSync } from 'node:sqlite';
import type {
  DsnSnapshot,
  IngestionRun,
  ObjectCategory,
  ObservationLogEntry,
  SpaceObject,
  SpaceWeatherEvent,
  TrajectoryResponse,
  UniverseScale,
} from '@helios/astro-core';
import {
  BASELINE_DSN_SNAPSHOT,
  BASELINE_SPACE_OBJECTS,
  BASELINE_SPACE_WEATHER,
  DsnSnapshotSchema,
  SpaceObjectSchema,
  SpaceWeatherEventSchema,
  TrajectoryResponseSchema,
} from '@helios/astro-core';
import { EXTENDED_COSMIC_CATALOG } from './extendedCatalog.js';

export interface ObjectQueryParams {
  q?: string;
  scale?: UniverseScale;
  category?: ObjectCategory;
  limit?: number;
  offset?: number;
}

export class CatalogRepository {
  private allObjectsCache: SpaceObject[] | null = null;
  private objectsByIdCache = new Map<string, SpaceObject>();

  constructor(private readonly db: DatabaseSync) {}

  private invalidateObjectCache(): void {
    this.allObjectsCache = null;
    this.objectsByIdCache.clear();
  }

  private ensureObjectsCache(): SpaceObject[] {
    if (this.allObjectsCache) return this.allObjectsCache;
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM space_objects ORDER BY is_baseline DESC, name ASC`,
      )
      .all() as Array<{ payload_json: string }>;
    const items: SpaceObject[] = [];
    this.objectsByIdCache.clear();
    for (const row of rows) {
      try {
        const obj = JSON.parse(row.payload_json) as SpaceObject;
        if (obj && typeof obj.id === 'string' && typeof obj.name === 'string') {
          items.push(obj);
          this.objectsByIdCache.set(obj.id, obj);
        }
      } catch {
        // Ignore malformed legacy row
      }
    }
    this.allObjectsCache = items;
    return items;
  }

  seedBaselineIfEmpty(): number {
    const now = Date.now();
    const allBaseline = [...BASELINE_SPACE_OBJECTS, ...EXTENDED_COSMIC_CATALOG];
    const insert = this.db.prepare(`
      INSERT INTO space_objects (
        id, name, designation, category, scale, epistemic_class, source, is_baseline, payload_json, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        designation = excluded.designation,
        category = excluded.category,
        scale = excluded.scale,
        epistemic_class = excluded.epistemic_class,
        source = excluded.source,
        payload_json = excluded.payload_json,
        updated_at_ms = excluded.updated_at_ms
      WHERE space_objects.is_baseline = 1
    `);

    this.db.exec('BEGIN');
    try {
      for (const obj of allBaseline) {
        insert.run(
          obj.id,
          obj.name,
          obj.designation ?? null,
          obj.category,
          obj.scale,
          obj.epistemicClass,
          obj.source,
          JSON.stringify(obj),
          now,
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const existingDsn = this.db.prepare('SELECT id FROM dsn_snapshots WHERE id = 1').get();
    if (!existingDsn) {
      this.saveDsnSnapshot(BASELINE_DSN_SNAPSHOT);
    }

    const weatherCountRow = this.db
      .prepare('SELECT COUNT(*) as cnt FROM space_weather_events')
      .get() as { cnt: number };
    if (weatherCountRow.cnt === 0) {
      this.upsertSpaceWeatherEvents(BASELINE_SPACE_WEATHER);
    }

    this.invalidateObjectCache();
    return allBaseline.length;
  }

  upsertSpaceObjects(objects: SpaceObject[], isBaseline = false): number {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO space_objects (
        id, name, designation, category, scale, epistemic_class, source, is_baseline, payload_json, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        designation = excluded.designation,
        category = excluded.category,
        scale = excluded.scale,
        epistemic_class = excluded.epistemic_class,
        source = excluded.source,
        payload_json = excluded.payload_json,
        updated_at_ms = excluded.updated_at_ms
    `);

    this.db.exec('BEGIN');
    try {
      for (const obj of objects) {
        const valid = SpaceObjectSchema.parse(obj);
        stmt.run(
          valid.id,
          valid.name,
          valid.designation ?? null,
          valid.category,
          valid.scale,
          valid.epistemicClass,
          valid.source,
          isBaseline ? 1 : 0,
          JSON.stringify(valid),
          now,
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.invalidateObjectCache();
    return objects.length;
  }

  queryObjects(params: ObjectQueryParams): { items: SpaceObject[]; total: number } {
    const limit = Math.min(Math.max(params.limit ?? 200, 1), 2500);
    const offset = Math.max(params.offset ?? 0, 0);

    // Fast path: serve pre-validated in-memory catalog for structured filter queries
    if (!params.q || params.q.trim().length === 0) {
      let filtered = this.ensureObjectsCache();
      if (params.scale) {
        filtered = filtered.filter((o) => o.scale === params.scale);
      }
      if (params.category) {
        filtered = filtered.filter((o) => o.category === params.category);
      }
      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
      };
    }

    const conditions: string[] = [];
    const args: Array<string | number> = [];
    let fromClause = 'FROM space_objects';

    if (params.scale) {
      conditions.push('space_objects.scale = ?');
      args.push(params.scale);
    }
    if (params.category) {
      conditions.push('space_objects.category = ?');
      args.push(params.category);
    }
    if (params.q && params.q.trim().length > 0) {
      const tokens = params.q
        .trim()
        .replace(/[^\w\s-]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length > 0)
        .map((t) => `"${t}"*`);

      if (tokens.length > 0) {
        fromClause =
          'FROM space_objects INNER JOIN space_objects_fts ON space_objects.rowid = space_objects_fts.rowid';
        conditions.push('space_objects_fts MATCH ?');
        args.push(tokens.join(' '));
      } else {
        const term = `%${params.q.trim()}%`;
        conditions.push(
          "(space_objects.name LIKE ? OR COALESCE(space_objects.designation, '') LIKE ?)",
        );
        args.push(term, term);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = this.db
      .prepare(`SELECT COUNT(*) as cnt ${fromClause} ${whereClause}`)
      .get(...args) as { cnt: number };

    const rows = this.db
      .prepare(
        `SELECT space_objects.id ${fromClause} ${whereClause} ORDER BY space_objects.is_baseline DESC, space_objects.name ASC LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, offset) as Array<{ id: string }>;

    this.ensureObjectsCache();
    const items: SpaceObject[] = [];
    for (const row of rows) {
      const hit = this.objectsByIdCache.get(row.id);
      if (hit) items.push(hit);
    }
    return { items, total: countRow.cnt };
  }

  getObjectById(id: string): SpaceObject | null {
    this.ensureObjectsCache();
    return this.objectsByIdCache.get(id) ?? null;
  }

  countObjects(): number {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM space_objects').get() as {
      cnt: number;
    };
    return row.cnt;
  }

  getCachedTrajectory(
    objectId: string,
    allowStale = false,
  ): { data: TrajectoryResponse; isStale: boolean } | null {
    const row = this.db
      .prepare('SELECT payload_json, expires_at_ms FROM trajectories WHERE object_id = ?')
      .get(objectId) as { payload_json: string; expires_at_ms: number } | undefined;
    if (!row) return null;

    const isStale = Date.now() > row.expires_at_ms;
    if (isStale && !allowStale) return null;

    const parsed = TrajectoryResponseSchema.safeParse(JSON.parse(row.payload_json));
    if (!parsed.success) return null;
    return { data: parsed.data, isStale };
  }

  saveTrajectory(trajectory: TrajectoryResponse, ttlMs: number): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO trajectories (object_id, payload_json, expires_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(object_id) DO UPDATE SET
           payload_json = excluded.payload_json,
           expires_at_ms = excluded.expires_at_ms,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(trajectory.objectId, JSON.stringify(trajectory), now + ttlMs, now);
  }

  saveDsnSnapshot(snapshot: DsnSnapshot): void {
    this.db
      .prepare(
        `INSERT INTO dsn_snapshots (id, payload_json, updated_at_ms)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(JSON.stringify(snapshot), Date.now());
  }

  getLatestDsnSnapshot(): DsnSnapshot {
    const row = this.db.prepare('SELECT payload_json FROM dsn_snapshots WHERE id = 1').get() as
      | { payload_json: string }
      | undefined;
    if (!row) return BASELINE_DSN_SNAPSHOT;
    const parsed = DsnSnapshotSchema.safeParse(JSON.parse(row.payload_json));
    return parsed.success ? parsed.data : BASELINE_DSN_SNAPSHOT;
  }

  upsertSpaceWeatherEvents(events: SpaceWeatherEvent[]): void {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO space_weather_events (id, start_time_iso, payload_json, updated_at_ms)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        start_time_iso = excluded.start_time_iso,
        payload_json = excluded.payload_json,
        updated_at_ms = excluded.updated_at_ms
    `);
    for (const ev of events) {
      stmt.run(ev.id, ev.startTimeIso, JSON.stringify(ev), now);
    }
  }

  listSpaceWeatherEvents(limit = 20): SpaceWeatherEvent[] {
    const rows = this.db
      .prepare('SELECT payload_json FROM space_weather_events ORDER BY start_time_iso DESC LIMIT ?')
      .all(limit) as Array<{ payload_json: string }>;
    const items: SpaceWeatherEvent[] = [];
    for (const r of rows) {
      const parsed = SpaceWeatherEventSchema.safeParse(JSON.parse(r.payload_json));
      if (parsed.success) items.push(parsed.data);
    }
    return items;
  }

  getApiCache<T>(key: string, allowStale = false): { data: T; isStale: boolean } | null {
    const row = this.db
      .prepare('SELECT payload_json, expires_at_ms FROM api_cache WHERE cache_key = ?')
      .get(key) as { payload_json: string; expires_at_ms: number } | undefined;
    if (!row) return null;
    const isStale = Date.now() > row.expires_at_ms;
    if (isStale && !allowStale) return null;
    return { data: JSON.parse(row.payload_json) as T, isStale };
  }

  setApiCache(key: string, payload: unknown, ttlMs: number): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO api_cache (cache_key, payload_json, expires_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           expires_at_ms = excluded.expires_at_ms,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(key, JSON.stringify(payload), now + ttlMs, now);
  }

  startIngestionRun(jobName: string): number {
    const res = this.db
      .prepare(
        `INSERT INTO ingestion_runs (job_name, status, started_at_iso) VALUES (?, 'running', ?)`,
      )
      .run(jobName, new Date().toISOString());
    return Number(res.lastInsertRowid);
  }

  finishIngestionRun(
    id: number,
    status: 'success' | 'degraded' | 'failed',
    recordsUpserted: number,
    durationMs: number,
    errorMessage: string | null = null,
  ): void {
    this.db
      .prepare(
        `UPDATE ingestion_runs
         SET status = ?, records_upserted = ?, duration_ms = ?, error_message = ?, finished_at_iso = ?
         WHERE id = ?`,
      )
      .run(status, recordsUpserted, durationMs, errorMessage, new Date().toISOString(), id);
  }

  listIngestionRuns(limit = 30): IngestionRun[] {
    const rows = this.db
      .prepare(
        `SELECT id, job_name, status, records_upserted, duration_ms, error_message, started_at_iso, finished_at_iso
         FROM ingestion_runs ORDER BY id DESC LIMIT ?`,
      )
      .all(limit) as Array<{
      id: number;
      job_name: string;
      status: 'running' | 'success' | 'degraded' | 'failed';
      records_upserted: number;
      duration_ms: number;
      error_message: string | null;
      started_at_iso: string;
      finished_at_iso: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      jobName: r.job_name,
      status: r.status,
      recordsUpserted: r.records_upserted,
      durationMs: r.duration_ms,
      errorMessage: r.error_message,
      startedAtIso: r.started_at_iso,
      finishedAtIso: r.finished_at_iso,
    }));
  }

  listObservationLogs(limit = 100): ObservationLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, observed_at_iso, city_label, object_id, object_name, category, optics, seeing_rating, notes, created_at_iso
         FROM observation_logs ORDER BY created_at_iso DESC LIMIT ?`,
      )
      .all(limit) as Array<{
      id: string;
      observed_at_iso: string;
      city_label: string;
      object_id: string | null;
      object_name: string;
      category: string;
      optics: string;
      seeing_rating: number;
      notes: string;
      created_at_iso: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      observedAtIso: r.observed_at_iso,
      cityLabel: r.city_label,
      objectId: r.object_id ?? undefined,
      objectName: r.object_name,
      category: r.category,
      optics: r.optics,
      seeingRating: r.seeing_rating,
      notes: r.notes,
      createdAtIso: r.created_at_iso,
    }));
  }

  createObservationLog(entry: ObservationLogEntry): ObservationLogEntry {
    this.db
      .prepare(
        `INSERT INTO observation_logs (id, observed_at_iso, city_label, object_id, object_name, category, optics, seeing_rating, notes, created_at_iso)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.observedAtIso,
        entry.cityLabel,
        entry.objectId ?? null,
        entry.objectName,
        entry.category,
        entry.optics,
        entry.seeingRating,
        entry.notes,
        entry.createdAtIso,
      );
    return entry;
  }

  deleteObservationLog(id: string): boolean {
    const res = this.db.prepare('DELETE FROM observation_logs WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  pruneExpiredCaches(): number {
    const now = Date.now();
    const r1 = this.db.prepare('DELETE FROM api_cache WHERE expires_at_ms < ?').run(now);
    const r2 = this.db.prepare('DELETE FROM trajectories WHERE expires_at_ms < ?').run(now);
    try {
      this.db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {
      // Ignore in-memory DB checkpoint no-op
    }
    return Number(r1.changes) + Number(r2.changes);
  }
}
