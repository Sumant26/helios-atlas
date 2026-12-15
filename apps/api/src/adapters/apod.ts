import { z } from 'zod';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const ApodResponseSchema = z.object({
  date: z.string(),
  title: z.string(),
  explanation: z.string(),
  url: z.string().url(),
  hdurl: z.string().url().optional(),
  media_type: z.string(),
  copyright: z.string().optional(),
});

export interface ApodItem {
  date: string;
  title: string;
  explanation: string;
  imageUrl: string;
  hdUrl?: string;
  mediaType: string;
  copyright?: string;
  source: string;
}

export const BASELINE_APOD_FALLBACK: ApodItem = {
  date: new Date().toISOString().slice(0, 10),
  title: 'The Carina Nebula Cosmic Cliffs (JWST NIRCam)',
  explanation:
    'Sculpted by intense ultraviolet radiation and stellar winds from massive newborn stars inside NGC 3324, the glowing mountain-like ridge spans roughly 7 light-years along the edge of a giant gaseous cavity in the Carina Nebula.',
  imageUrl: 'https://images-assets.nasa.gov/image/weic2205a/weic2205a~thumb.jpg',
  mediaType: 'image',
  source: 'NASA APOD (Baseline Fallback)',
};

export async function fetchNasaApod(
  apiKey: string,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
  allowUpstream = true,
): Promise<ApodItem> {
  if (!allowUpstream && !fetchImpl) {
    return BASELINE_APOD_FALLBACK;
  }
  const url = `https://api.nasa.gov/planetary/apod?api_key=${encodeURIComponent(apiKey)}&thumbs=true`;
  try {
    const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, maxRetries: 0, fetchImpl });
    if (!res.ok) return BASELINE_APOD_FALLBACK;
    const parsed = ApodResponseSchema.safeParse(await res.json());
    if (!parsed.success) return BASELINE_APOD_FALLBACK;
    return {
      date: parsed.data.date,
      title: parsed.data.title,
      explanation: parsed.data.explanation,
      imageUrl: parsed.data.url,
      hdUrl: parsed.data.hdurl,
      mediaType: parsed.data.media_type,
      copyright: parsed.data.copyright,
      source: 'NASA Astronomy Picture of the Day (APOD)',
    };
  } catch {
    return BASELINE_APOD_FALLBACK;
  }
}
