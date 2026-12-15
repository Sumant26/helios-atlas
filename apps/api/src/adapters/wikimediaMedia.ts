import { z } from 'zod';
import type { MediaItem, SpaceObject } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const CommonsQueryResponseSchema = z.object({
  query: z
    .object({
      pages: z.record(
        z.string(),
        z.object({
          title: z.string(),
          imageinfo: z
            .array(
              z.object({
                url: z.string().url().optional(),
                thumburl: z.string().url().optional(),
                mime: z.string().optional(),
                extmetadata: z
                  .object({
                    ImageDescription: z.object({ value: z.string() }).optional(),
                  })
                  .optional(),
              }),
            )
            .optional(),
        }),
      ),
    })
    .optional(),
});

const SATELLITE_MEDIA_HINTS: Record<string, string> = {
  'sat-iss': 'International Space Station',
  'sat-hst': 'Hubble Space Telescope',
  'sat-terra': 'Terra EOS AM-1 satellite NASA',
  'sat-noaa20': 'NOAA-20 JPSS-1 satellite',
  'sat-tiangong': 'Tiangong space station',
  'sat-sentinel2a': 'Sentinel-2 satellite ESA',
  'sat-alos2': 'ALOS-2 Daichi-2 satellite JAXA',
  'sat-xrism': 'XRISM X-ray observatory JAXA',
  'sat-radarsat2': 'RADARSAT-2 satellite',
  'sat-meteorm2': 'Meteor-M weather satellite',
  'sat-cartosat3': 'Cartosat ISRO satellite',
  'sat-astrosat': 'AstroSat ISRO telescope',
  'sat-eos06': 'Oceansat EOS-06 ISRO',
  'sat-eos04': 'RISAT EOS-04 ISRO',
  'sat-xposat': 'XPoSat ISRO',
  'sat-insat3ds': 'INSAT-3DS ISRO satellite',
  'sat-nvs01': 'IRNSS NavIC ISRO satellite',
  'sat-nisar': 'NISAR satellite NASA ISRO',
};

/**
 * Normalizes a catalog object or live CelesTrak NORAD designation into targeted
 * NASA / Wikimedia search terms so every satellite resolves real hardware photos.
 */
export function buildSatelliteMediaQuery(obj: SpaceObject): {
  nasaQuery: string;
  commonsQuery: string;
} {
  const hint = SATELLITE_MEDIA_HINTS[obj.id];
  if (hint) {
    return { nasaQuery: hint, commonsQuery: hint };
  }

  const clean = obj.name.replace(/\(.*?\)/g, '').trim();
  const upper = clean.toUpperCase();

  if (obj.category === 'satellite') {
    if (upper.startsWith('STARLINK')) {
      return {
        nasaQuery: 'SpaceX Starlink satellites',
        commonsQuery: 'Starlink satellites SpaceX',
      };
    }
    if (upper.startsWith('GPS ')) {
      return { nasaQuery: 'GPS Block III satellite', commonsQuery: 'GPS satellite navigation' };
    }
    if (upper.includes('GALILEO') || upper.startsWith('GSAT')) {
      return {
        nasaQuery: 'Galileo navigation satellite',
        commonsQuery: 'Galileo FOC satellite',
      };
    }
    if (upper.startsWith('NOAA')) {
      return { nasaQuery: `${clean} weather satellite`, commonsQuery: `${clean} satellite` };
    }
    if (upper.startsWith('ISS')) {
      return { nasaQuery: 'International Space Station', commonsQuery: 'International Space Station' };
    }
    return { nasaQuery: `${clean} satellite`, commonsQuery: `${clean} spacecraft satellite` };
  }

  return { nasaQuery: clean, commonsQuery: clean };
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Searches Wikimedia Commons File namespace (NS=6) for authentic hardware photos
 * across international agencies (ISRO, ESA, JAXA, CNSA, CSA, Roscosmos) and NASA.
 */
export async function fetchWikimediaMedia(
  query: string,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<MediaItem[]> {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=6&gsrsearch=${encodeURIComponent(query)}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=640&format=json&origin=*`;
  try {
    const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, maxRetries: 0, fetchImpl });
    if (!res.ok) return [];
    const parsed = CommonsQueryResponseSchema.safeParse(await res.json());
    if (!parsed.success || !parsed.data.query?.pages) return [];

    const items: MediaItem[] = [];
    for (const [pageId, page] of Object.entries(parsed.data.query.pages)) {
      const info = page.imageinfo?.[0];
      if (!info) continue;
      const mime = (info.mime ?? '').toLowerCase();
      if (mime && mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') {
        continue;
      }
      const thumbUrl = info.thumburl ?? info.url;
      if (!thumbUrl) continue;
      const cleanTitle = page.title.replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ');
      const rawDesc = info.extmetadata?.ImageDescription?.value;
      const desc = rawDesc ? stripHtmlTags(rawDesc).slice(0, 280) : cleanTitle;

      items.push({
        nasaId: `commons-${pageId}`,
        title: cleanTitle,
        description: desc || cleanTitle,
        thumbUrl,
        center: 'Wikimedia Commons',
      });
    }
    return items.slice(0, 6);
  } catch {
    return [];
  }
}
