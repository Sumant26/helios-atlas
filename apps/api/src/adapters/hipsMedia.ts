import type { MediaItem, SpaceObject } from '@helios/astro-core';

const DEEP_SKY_CATEGORIES = new Set(['galaxy', 'deep_sky', 'star', 'constellation']);

/**
 * Generates direct CDS Aladin HiPS2FITS sky-survey image cutouts (DSS2 Color) centered on
 * an object's J2000 (RA, Dec) coordinates for real telescope imagery across galaxies,
 * nebulae, star clusters, and live SIMBAD catalog objects.
 */
export function buildHipsSkyCutoutMedia(obj: SpaceObject): MediaItem[] {
  if (!DEEP_SKY_CATEGORIES.has(obj.category)) return [];
  if (typeof obj.raDeg !== 'number' || typeof obj.decDeg !== 'number') return [];
  if (!Number.isFinite(obj.raDeg) || !Number.isFinite(obj.decDeg)) return [];

  const fovDeg =
    obj.category === 'constellation'
      ? 12.0
      : obj.category === 'galaxy'
        ? obj.distancePc && obj.distancePc < 2_000_000
          ? 0.85
          : 0.22
        : obj.category === 'deep_sky'
          ? 0.45
          : 0.18;

  const dssUrl = `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FDSS2%2Fcolor&ra=${obj.raDeg.toFixed(5)}&dec=${obj.decDeg.toFixed(5)}&fov=${fovDeg}&width=640&height=360&format=jpg`;

  return [
    {
      nasaId: `hips-dss2-${obj.id}`,
      title: `${obj.name} — DSS2 Optical Sky Survey`,
      description: `Digitized Sky Survey (DSS2 Color) telescope cutout centered on J2000 RA ${obj.raDeg.toFixed(3)}°, Dec ${obj.decDeg.toFixed(3)}° (${fovDeg}° field of view).`,
      thumbUrl: dssUrl,
      center: 'CDS HiPS2FITS / DSS2',
    },
  ];
}
