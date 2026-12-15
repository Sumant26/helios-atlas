import { z } from 'zod';

export const UniverseScaleSchema = z.enum([
  'earth_orbit',
  'solar_system',
  'interstellar',
  'extragalactic',
]);
export type UniverseScale = z.infer<typeof UniverseScaleSchema>;

export const ObjectCategorySchema = z.enum([
  'satellite',
  'spacecraft',
  'planet',
  'dwarf_planet',
  'moon',
  'asteroid',
  'comet',
  'exoplanet',
  'star',
  'constellation',
  'deep_sky',
  'galaxy',
]);
export type ObjectCategory = z.infer<typeof ObjectCategorySchema>;

export const EpistemicClassSchema = z.enum([
  'live_telemetry',
  'propagated_orbit',
  'archive_catalog',
]);
export type EpistemicClass = z.infer<typeof EpistemicClassSchema>;

export const KeplerianElementsSchema = z.object({
  semiMajorAxisAu: z.number().positive(),
  eccentricity: z.number().min(0).max(0.9999),
  inclinationDeg: z.number().min(-180).max(180),
  ascendingNodeDeg: z.number(),
  argPeriapsisDeg: z.number(),
  meanAnomalyDeg: z.number(),
  epochJd: z.number(),
  orbitalPeriodDays: z.number().positive(),
  meanMotionDegPerDay: z.number().positive().optional(),
});
export type KeplerianElements = z.infer<typeof KeplerianElementsSchema>;

export const TleDataSchema = z.object({
  noradId: z.number().int().positive(),
  line1: z.string().min(60),
  line2: z.string().min(60),
  epochIso: z.string(),
});
export type TleData = z.infer<typeof TleDataSchema>;

export const CoordinateUnitSchema = z.enum(['km', 'au', 'pc', 'mpc']);
export type CoordinateUnit = z.infer<typeof CoordinateUnitSchema>;

export const CartesianPositionSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite(),
  unit: CoordinateUnitSchema,
});
export type CartesianPosition = z.infer<typeof CartesianPositionSchema>;

export const TrajectoryPointSchema = z.object({
  timestampMs: z.number().finite(),
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite(),
  vx: z.number().finite().optional(),
  vy: z.number().finite().optional(),
  vz: z.number().finite().optional(),
  lonDeg: z.number().finite().optional(),
  latDeg: z.number().finite().optional(),
  altKm: z.number().finite().optional(),
});
export type TrajectoryPoint = z.infer<typeof TrajectoryPointSchema>;

export const SpaceObjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  designation: z.string().optional(),
  category: ObjectCategorySchema,
  scale: UniverseScaleSchema,
  epistemicClass: EpistemicClassSchema,
  source: z.string().min(1),
  agency: z.string().optional(),
  sourceUrl: z.string().url().optional(),
  imageUrl: z.string().url().optional(),
  captureQuery: z.string().optional(),
  summary: z.string().min(1),
  parentId: z.string().optional(),
  horizonsId: z.string().optional(),
  noradId: z.number().int().positive().optional(),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  radiusKm: z.number().positive().optional(),
  massKg: z.number().positive().optional(),
  hazardous: z.boolean().optional(),
  missDistanceLd: z.number().positive().optional(),
  closeApproachIso: z.string().optional(),
  launchDateIso: z.string().optional(),
  missionStatus: z.string().optional(),
  distancePc: z.number().nonnegative().optional(),
  raDeg: z.number().min(0).max(360).optional(),
  decDeg: z.number().min(-90).max(90).optional(),
  magnitude: z.number().optional(),
  spectralType: z.string().optional(),
  kepler: KeplerianElementsSchema.optional(),
  tle: TleDataSchema.optional(),
  position: CartesianPositionSchema.optional(),
  metrics: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  updatedAtIso: z.string(),
});
export type SpaceObject = z.infer<typeof SpaceObjectSchema>;

export const DsnLinkSchema = z.object({
  complex: z.enum(['GDSCC', 'MDSCC', 'CDSCC']),
  complexName: z.string(),
  dishName: z.string(),
  targetCode: z.string(),
  targetName: z.string(),
  direction: z.enum(['up', 'down', 'both']),
  frequencyBand: z.string(),
  dataRateBps: z.number().nonnegative().optional(),
  powerKw: z.number().nonnegative().optional(),
  rtltSeconds: z.number().nonnegative().optional(),
  isSimulated: z.boolean().default(false),
});
export type DsnLink = z.infer<typeof DsnLinkSchema>;

export const DsnSnapshotSchema = z.object({
  capturedAtIso: z.string(),
  source: z.string(),
  epistemicClass: EpistemicClassSchema,
  links: z.array(DsnLinkSchema),
});
export type DsnSnapshot = z.infer<typeof DsnSnapshotSchema>;

export const SpaceWeatherEventSchema = z.object({
  id: z.string(),
  eventType: z.enum(['CME', 'FLR', 'GST', 'SEP', 'HSS']),
  title: z.string(),
  startTimeIso: z.string(),
  severity: z.enum(['minor', 'moderate', 'strong', 'extreme']),
  speedKmS: z.number().optional(),
  kpIndex: z.number().optional(),
  sourceLocation: z.string().optional(),
  summary: z.string(),
  source: z.string(),
});
export type SpaceWeatherEvent = z.infer<typeof SpaceWeatherEventSchema>;

export const MediaItemSchema = z.object({
  nasaId: z.string(),
  title: z.string(),
  description: z.string(),
  thumbUrl: z.string().url(),
  dateCreated: z.string().optional(),
  center: z.string().optional(),
});
export type MediaItem = z.infer<typeof MediaItemSchema>;

export const TrajectoryResponseSchema = z.object({
  objectId: z.string(),
  unit: CoordinateUnitSchema,
  frame: z.string(),
  source: z.string(),
  epistemicClass: EpistemicClassSchema,
  generatedAtIso: z.string(),
  points: z.array(TrajectoryPointSchema),
});
export type TrajectoryResponse = z.infer<typeof TrajectoryResponseSchema>;

export const IngestionRunSchema = z.object({
  id: z.number().int(),
  jobName: z.string(),
  status: z.enum(['running', 'success', 'degraded', 'failed']),
  recordsUpserted: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  errorMessage: z.string().nullable(),
  startedAtIso: z.string(),
  finishedAtIso: z.string().nullable(),
});
export type IngestionRun = z.infer<typeof IngestionRunSchema>;

export const LaunchEventSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  rocket: z.string(),
  missionName: z.string(),
  missionDescription: z.string(),
  padName: z.string(),
  locationName: z.string(),
  netIso: z.string(),
  statusName: z.string(),
  imageUrl: z.string().url().optional(),
  source: z.string(),
});
export type LaunchEvent = z.infer<typeof LaunchEventSchema>;

export const AstronautInSpaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  agency: z.string(),
  agencyFullName: z.string().optional(),
  nationality: z.string(),
  craft: z.string(),
  role: z.string().optional(),
  inSpace: z.boolean().optional(),
  statusLabel: z.string().optional(),
  launchedIso: z.string().optional(),
  firstFlightIso: z.string().optional(),
  dateOfBirth: z.string().optional(),
  flightsCount: z.number().int().nonnegative().optional(),
  spacewalksCount: z.number().int().nonnegative().optional(),
  timeInSpace: z.string().optional(),
  bio: z.string().optional(),
  wikiUrl: z.string().url().optional(),
  twitterUrl: z.string().url().optional(),
  instagramUrl: z.string().url().optional(),
  twitterHandle: z.string().optional(),
  instagramHandle: z.string().optional(),
  agencyChannels: z
    .array(
      z.object({
        label: z.string(),
        handle: z.string(),
        url: z.string().url(),
      }),
    )
    .optional(),
  profileImageUrl: z.string().url().optional(),
  source: z.string(),
});
export type AstronautInSpace = z.infer<typeof AstronautInSpaceSchema>;

export const CloseApproachEventSchema = z.object({
  id: z.string(),
  objectId: z.string(),
  designation: z.string(),
  name: z.string(),
  approachIso: z.string(),
  missDistanceLd: z.number().nonnegative(),
  missDistanceKm: z.number().nonnegative(),
  relativeVelocityKmS: z.number().nonnegative(),
  estimatedDiameterKm: z.number().nonnegative().optional(),
  hazardous: z.boolean(),
  source: z.string(),
});
export type CloseApproachEvent = z.infer<typeof CloseApproachEventSchema>;

export const SatellitePassWindowSchema = z.object({
  satelliteId: z.string(),
  satelliteName: z.string(),
  noradId: z.number().int(),
  aosIso: z.string(),
  maxElIso: z.string(),
  losIso: z.string(),
  maxElevationDeg: z.number(),
  aosAzimuthDeg: z.number(),
  losAzimuthDeg: z.number(),
  aosCompass: z.string().optional(),
  maxElCompass: z.string().optional(),
  losCompass: z.string().optional(),
  minRangeKm: z.number().optional(),
  visibilityCondition: z
    .enum(['visible_dark_sky', 'daylight_pass', 'eclipsed_shadow'])
    .optional(),
  visibilityLabel: z.string().optional(),
  durationSec: z.number().int().nonnegative(),
});
export type SatellitePassWindow = z.infer<typeof SatellitePassWindowSchema>;

export const CityAlmanacSchema = z.object({
  sunriseIso: z.string().nullable(),
  sunsetIso: z.string().nullable(),
  astronomicalDuskIso: z.string().nullable(),
  astronomicalDawnIso: z.string().nullable(),
  moonIlluminationPct: z.number(),
  moonPhaseName: z.string(),
});
export type CityAlmanac = z.infer<typeof CityAlmanacSchema>;

export const AstronomicalEventSchema = z.object({
  id: z.string(),
  type: z.enum([
    'twilight',
    'moon_phase',
    'eclipse',
    'planetary',
    'conjunction',
    'meteor_shower',
    'iss_pass',
  ]),
  title: z.string(),
  dateIso: z.string(),
  visibilityFromCity: z.string(),
  isVisibleFromCity: z.boolean(),
  details: z.string(),
  source: z.string(),
});
export type AstronomicalEvent = z.infer<typeof AstronomicalEventSchema>;

export const CapturedPhotoSchema = z.object({
  id: z.string(),
  objectId: z.string(),
  spacecraftName: z.string(),
  agency: z.string(),
  target: z.string(),
  instrument: z.string(),
  title: z.string(),
  description: z.string(),
  imageUrl: z.string().url(),
  capturedAtIso: z.string().optional(),
  source: z.string(),
});
export type CapturedPhoto = z.infer<typeof CapturedPhotoSchema>;

export const ConstellationSkyStatusSchema = z.object({
  id: z.string(),
  name: z.string(),
  latinTitle: z.string(),
  abbreviation: z.string(),
  altitudeDeg: z.number(),
  azimuthDeg: z.number(),
  compassDir: z.string(),
  isAboveHorizon: z.boolean(),
  canSeeNakedEye: z.boolean(),
  visibilityRating: z.enum([
    'Optimal Overhead',
    'Clearly Visible',
    'Low on Horizon',
    'Below Horizon',
  ]),
  isCircumpolar: z.boolean(),
  neverRises: z.boolean(),
  riseSetSummary: z.string(),
  distancePc: z.number(),
  areaSqDeg: z.number(),
  brightestStar: z.string(),
  brightestStarMag: z.number(),
  bestMonth: z.string(),
  hemisphere: z.string(),
  deepSkyHighlights: z.string(),
  mythology: z.string(),
  imageUrl: z.string().url(),
  colorHex: z.string(),
});
export type ConstellationSkyStatus = z.infer<typeof ConstellationSkyStatusSchema>;

export const PlanetSkyStatusSchema = z.object({
  id: z.string(),
  name: z.string(),
  altitudeDeg: z.number(),
  azimuthDeg: z.number(),
  compassDir: z.string(),
  isAboveHorizon: z.boolean(),
  magnitude: z.number().optional(),
  nextRiseIso: z.string().nullable(),
  nextSetIso: z.string().nullable(),
});
export type PlanetSkyStatus = z.infer<typeof PlanetSkyStatusSchema>;

export const PolarConstellationStarSchema = z.object({
  name: z.string(),
  mag: z.number(),
  altitudeDeg: z.number(),
  azimuthDeg: z.number(),
});

export const PolarConstellationProjectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  abbreviation: z.string(),
  colorHex: z.string(),
  stars: z.array(PolarConstellationStarSchema),
  edges: z.array(z.tuple([z.number().int(), z.number().int()])),
});
export type PolarConstellationProjection = z.infer<typeof PolarConstellationProjectionSchema>;

export const DeepSkyDomeTargetSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.enum(['deep_sky', 'galaxy', 'star']),
  scale: UniverseScaleSchema,
  altitudeDeg: z.number(),
  azimuthDeg: z.number(),
  compassDir: z.string(),
  magnitude: z.number().optional(),
  colorHex: z.string(),
  isAboveHorizon: z.boolean(),
});
export type DeepSkyDomeTarget = z.infer<typeof DeepSkyDomeTargetSchema>;

export const ObservingConditionsSchema = z.object({
  cloudCoverPct: z.number().min(0).max(100),
  humidityPct: z.number().min(0).max(100),
  windSpeedKmH: z.number().nonnegative(),
  transparencyLabel: z.enum(['Crystal Clear', 'Mostly Clear', 'Thin Cloud', 'Overcast']),
  seeingArcsec: z.number().positive(),
  seeingLabel: z.enum(['Sub-arcsecond Crisp', 'Steady', 'Fair', 'Turbulent']),
  observingScore: z.number().min(0).max(100),
  source: z.string(),
});
export type ObservingConditions = z.infer<typeof ObservingConditionsSchema>;

export const TelescopePointingSchema = z.object({
  telescopeId: z.string(),
  telescopeName: z.string(),
  instrument: z.string(),
  targetName: z.string(),
  targetCategory: z.string(),
  targetObjectId: z.string().optional(),
  constellation: z.string(),
  raDeg: z.number().min(0).max(360),
  decDeg: z.number().min(-90).max(90),
  distanceLabel: z.string(),
  programTitle: z.string(),
  startedAtIso: z.string(),
  scale: UniverseScaleSchema,
  source: z.string(),
});
export type TelescopePointing = z.infer<typeof TelescopePointingSchema>;

export const ObservationLogEntrySchema = z.object({
  id: z.string().min(1).max(80),
  observedAtIso: z.string().max(40),
  cityLabel: z.string().min(1).max(120),
  objectId: z.string().max(80).optional(),
  objectName: z.string().min(1).max(160),
  category: z.string().min(1).max(60),
  optics: z.string().min(1).max(120),
  seeingRating: z.number().int().min(1).max(5),
  notes: z.string().max(1000),
  createdAtIso: z.string().max(40),
});
export type ObservationLogEntry = z.infer<typeof ObservationLogEntrySchema>;

export const SolarLiveTelemetrySchema = z.object({
  xrayClass: z.string(),
  xrayFluxWm2: z.number().nonnegative(),
  solarWindSpeedKmS: z.number().nonnegative(),
  imfBzNt: z.number(),
  imfBtNt: z.number().nonnegative(),
  kpIndex: z.number().min(0).max(9),
  auroraAlertLabel: z.string(),
  sdoEuvImages: z.array(
    z.object({
      wavelength: z.string(),
      label: z.string(),
      imageUrl: z.string().url(),
    }),
  ),
  source: z.string(),
  updatedAtIso: z.string(),
});
export type SolarLiveTelemetry = z.infer<typeof SolarLiveTelemetrySchema>;
