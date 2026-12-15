import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  migrateSchema(db);
  return db;
}

function migrateSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS space_objects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      designation TEXT,
      category TEXT NOT NULL,
      scale TEXT NOT NULL,
      epistemic_class TEXT NOT NULL,
      source TEXT NOT NULL,
      is_baseline INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_objects_scale ON space_objects(scale);
    CREATE INDEX IF NOT EXISTS idx_objects_category ON space_objects(category);
    CREATE INDEX IF NOT EXISTS idx_objects_name ON space_objects(name COLLATE NOCASE);

    CREATE TABLE IF NOT EXISTS trajectories (
      object_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dsn_snapshots (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS space_weather_events (
      id TEXT PRIMARY KEY,
      start_time_iso TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ingestion_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_name TEXT NOT NULL,
      status TEXT NOT NULL,
      records_upserted INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      started_at_iso TEXT NOT NULL,
      finished_at_iso TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_ingestion_job ON ingestion_runs(job_name, id DESC);

    CREATE TABLE IF NOT EXISTS api_cache (
      cache_key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS upstream_quota (
      provider TEXT PRIMARY KEY,
      window_start_ms INTEGER NOT NULL,
      calls_in_window INTEGER NOT NULL DEFAULT 0,
      upstream_remaining INTEGER,
      blocked_until_ms INTEGER,
      cache_hits_saved INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS observation_logs (
      id TEXT PRIMARY KEY,
      observed_at_iso TEXT NOT NULL,
      city_label TEXT NOT NULL,
      object_id TEXT,
      object_name TEXT NOT NULL,
      category TEXT NOT NULL,
      optics TEXT NOT NULL,
      seeing_rating INTEGER NOT NULL,
      notes TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_obs_logs_created ON observation_logs(created_at_iso DESC);
  `);

  const ftsMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'space_objects_fts'")
    .get() as { sql?: string } | undefined;

  const needsFtsRecreate = !ftsMeta?.sql || ftsMeta.sql.includes("content='space_objects'");
  if (needsFtsRecreate) {
    db.exec(`
      DROP TRIGGER IF EXISTS space_objects_ai;
      DROP TRIGGER IF EXISTS space_objects_au;
      DROP TRIGGER IF EXISTS space_objects_ad;
      DROP TABLE IF EXISTS space_objects_fts;

      CREATE VIRTUAL TABLE space_objects_fts USING fts5(
        id UNINDEXED,
        name,
        designation,
        category,
        summary
      );

      INSERT INTO space_objects_fts(rowid, id, name, designation, category, summary)
      SELECT
        rowid,
        id,
        name,
        COALESCE(designation, ''),
        category,
        COALESCE(json_extract(payload_json, '$.summary'), '')
      FROM space_objects;
    `);
  }

  db.exec(`
    DROP TRIGGER IF EXISTS space_objects_ai;
    CREATE TRIGGER space_objects_ai AFTER INSERT ON space_objects BEGIN
      INSERT INTO space_objects_fts(rowid, id, name, designation, category, summary)
      VALUES (
        new.rowid,
        new.id,
        new.name,
        COALESCE(new.designation, ''),
        new.category,
        COALESCE(json_extract(new.payload_json, '$.summary'), '')
      );
    END;

    DROP TRIGGER IF EXISTS space_objects_au;
    CREATE TRIGGER space_objects_au AFTER UPDATE ON space_objects BEGIN
      DELETE FROM space_objects_fts WHERE rowid = old.rowid;
      INSERT INTO space_objects_fts(rowid, id, name, designation, category, summary)
      VALUES (
        new.rowid,
        new.id,
        new.name,
        COALESCE(new.designation, ''),
        new.category,
        COALESCE(json_extract(new.payload_json, '$.summary'), '')
      );
    END;

    DROP TRIGGER IF EXISTS space_objects_ad;
    CREATE TRIGGER space_objects_ad AFTER DELETE ON space_objects BEGIN
      DELETE FROM space_objects_fts WHERE rowid = old.rowid;
    END;
  `);
}
