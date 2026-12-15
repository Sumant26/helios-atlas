import {
  BASELINE_DSN_SNAPSHOT,
  BASELINE_SPACE_OBJECTS,
  BASELINE_SPACE_WEATHER,
  DsnSnapshotSchema,
  SpaceObjectSchema,
  SpaceWeatherEventSchema,
  propagateTleAt,
} from '../packages/astro-core/src/index.js';

const seenIds = new Set<string>();

for (const raw of BASELINE_SPACE_OBJECTS) {
  const parsed = SpaceObjectSchema.parse(raw);
  if (seenIds.has(parsed.id)) {
    throw new Error(`Duplicate space object id: ${parsed.id}`);
  }
  seenIds.add(parsed.id);

  if (parsed.tle) {
    const sat = propagateTleAt(parsed.tle, Date.now());
    if (!sat) {
      throw new Error(`Invalid TLE propagation for ${parsed.id}`);
    }
  }
}

DsnSnapshotSchema.parse(BASELINE_DSN_SNAPSHOT);
for (const ev of BASELINE_SPACE_WEATHER) {
  SpaceWeatherEventSchema.parse(ev);
}

console.log(
  `Catalog validation passed: ${BASELINE_SPACE_OBJECTS.length} objects, ${BASELINE_DSN_SNAPSHOT.links.length} DSN links, ${BASELINE_SPACE_WEATHER.length} weather events.`,
);
