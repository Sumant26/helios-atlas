import { z } from 'zod';
import type { SpaceWeatherEvent } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const DonkiCmeSchema = z.array(
  z.object({
    activityID: z.string(),
    startTime: z.string(),
    sourceLocation: z.string().nullable().optional(),
    note: z.string().nullable().optional(),
    cmeAnalyses: z
      .array(
        z.object({
          speed: z.number().nullable().optional(),
        }),
      )
      .nullable()
      .optional(),
  }),
);

const DonkiGstSchema = z.array(
  z.object({
    gstID: z.string(),
    startTime: z.string(),
    allKpIndex: z
      .array(
        z.object({
          kpIndex: z.number(),
        }),
      )
      .nullable()
      .optional(),
  }),
);

export async function fetchDonkiWeather(
  apiKey: string,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<SpaceWeatherEvent[]> {
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  const cmeUrl = `https://api.nasa.gov/DONKI/CME?startDate=${start}&endDate=${end}&api_key=${encodeURIComponent(apiKey)}`;
  const gstUrl = `https://api.nasa.gov/DONKI/GST?startDate=${start}&endDate=${end}&api_key=${encodeURIComponent(apiKey)}`;

  const res = await fetchWithTimeoutAndRetry(cmeUrl, { timeoutMs, fetchImpl });
  if (!res.ok) {
    throw new Error(`NASA DONKI HTTP ${res.status}`);
  }

  const parsed = DonkiCmeSchema.parse(await res.json());
  const cmeEvents: SpaceWeatherEvent[] = parsed
    .slice(-10)
    .reverse()
    .map((cme) => {
      const speed = cme.cmeAnalyses?.[0]?.speed ?? undefined;
      const severity: SpaceWeatherEvent['severity'] =
        speed && speed > 1500
          ? 'extreme'
          : speed && speed > 900
            ? 'strong'
            : speed && speed > 550
              ? 'moderate'
              : 'minor';

      return {
        id: `donki-${cme.activityID}`,
        eventType: 'CME',
        title: `Coronal Mass Ejection ${cme.activityID.split('-').slice(0, 3).join('-')}`,
        startTimeIso: cme.startTime,
        severity,
        speedKmS: speed ?? undefined,
        sourceLocation: cme.sourceLocation ?? undefined,
        summary: cme.note?.slice(0, 260) || 'Solar Coronal Mass Ejection recorded by NASA DONKI.',
        source: 'NASA DONKI',
      };
    });

  try {
    const gstRes = await fetchWithTimeoutAndRetry(gstUrl, { timeoutMs, fetchImpl });
    if (gstRes.ok) {
      const gsts = DonkiGstSchema.parse(await gstRes.json());
      const gstEvents: SpaceWeatherEvent[] = gsts
        .slice(-6)
        .reverse()
        .map((g) => {
          const maxKp = Math.max(3, ...(g.allKpIndex ?? []).map((k) => k.kpIndex));
          const severity: SpaceWeatherEvent['severity'] =
            maxKp >= 8
              ? 'extreme'
              : maxKp >= 6
                ? 'strong'
                : maxKp >= 5
                  ? 'moderate'
                  : 'minor';
          return {
            id: `donki-gst-${g.gstID}`,
            eventType: 'GST',
            title: `Geomagnetic Storm Kp ${maxKp.toFixed(1)}`,
            startTimeIso: g.startTime,
            severity,
            kpIndex: maxKp,
            summary: `Geomagnetic storm with peak planetary Kp index ${maxKp.toFixed(1)} driving high-latitude aurora.`,
            source: 'NASA DONKI GST',
          };
        });
      return [...gstEvents, ...cmeEvents];
    }
  } catch {
    // Non-fatal if GST feed is temporarily empty/unavailable
  }

  return cmeEvents;
}
