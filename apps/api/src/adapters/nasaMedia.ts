import { z } from 'zod';
import type { MediaItem } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const NasaImageResponseSchema = z.object({
  collection: z.object({
    items: z.array(
      z.object({
        data: z.array(
          z.object({
            nasa_id: z.string(),
            title: z.string(),
            description: z.string().optional(),
            date_created: z.string().optional(),
            center: z.string().optional(),
          }),
        ),
        links: z
          .array(
            z.object({
              href: z.string().url(),
              rel: z.string().optional(),
            }),
          )
          .optional(),
      }),
    ),
  }),
});

export async function fetchNasaMedia(
  query: string,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<MediaItem[]> {
  const url = `https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image`;
  const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, fetchImpl });
  if (!res.ok) {
    throw new Error(`NASA Image Library HTTP ${res.status}`);
  }

  const parsed = NasaImageResponseSchema.parse(await res.json());
  const items: MediaItem[] = [];

  for (const entry of parsed.collection.items.slice(0, 8)) {
    const meta = entry.data[0];
    const thumb = entry.links?.find((l) => l.rel === 'preview')?.href ?? entry.links?.[0]?.href;
    if (!meta || !thumb) continue;

    items.push({
      nasaId: meta.nasa_id,
      title: meta.title,
      description: (meta.description ?? meta.title).slice(0, 280),
      thumbUrl: thumb,
      dateCreated: meta.date_created,
      center: meta.center,
    });
  }

  return items;
}
