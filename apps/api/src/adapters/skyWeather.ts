import { z } from 'zod';
import { estimateBortleLimitingMag, type ObservingConditions } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const OpenMeteoHourlySchema = z.object({
  hourly: z
    .object({
      time: z.array(z.string()).optional(),
      cloud_cover: z.array(z.number().nullable()).optional(),
      relative_humidity_2m: z.array(z.number().nullable()).optional(),
      wind_speed_10m: z.array(z.number().nullable()).optional(),
    })
    .optional(),
});

export function computeObservingScore(params: {
  cloudCoverPct: number;
  humidityPct: number;
  windSpeedKmH: number;
  bortleClass: number;
  moonIlluminationPct: number;
}): ObservingConditions {
  const cloud = Math.max(0, Math.min(100, params.cloudCoverPct));
  const humidity = Math.max(0, Math.min(100, params.humidityPct));
  const wind = Math.max(0, params.windSpeedKmH);

  // Score out of 100: sky clarity (60), dark-sky + lunar contrast (25), seeing stability (15)
  const cloudPts = (1 - cloud / 100) * 60;
  const limitingMag = estimateBortleLimitingMag(params.bortleClass, params.moonIlluminationPct);
  const darkPts = Math.min(25, Math.max(0, ((limitingMag - 2.0) / 5.4) * 25));
  const seeingPenalty = Math.min(15, wind * 0.3 + Math.max(0, humidity - 70) * 0.25);
  const seeingPts = Math.max(0, 15 - seeingPenalty);

  const observingScore = Math.round(Math.max(0, Math.min(100, cloudPts + darkPts + seeingPts)));
  const transparencyLabel: ObservingConditions['transparencyLabel'] =
    cloud < 15
      ? 'Crystal Clear'
      : cloud < 40
        ? 'Mostly Clear'
        : cloud < 75
          ? 'Thin Cloud'
          : 'Overcast';

  const seeingArcsec = Number((0.9 + wind * 0.045 + (humidity > 85 ? 0.5 : 0)).toFixed(2));
  const seeingLabel: ObservingConditions['seeingLabel'] =
    seeingArcsec < 1.3
      ? 'Sub-arcsecond Crisp'
      : seeingArcsec < 2.0
        ? 'Steady'
        : seeingArcsec < 2.8
          ? 'Fair'
          : 'Turbulent';

  return {
    cloudCoverPct: Math.round(cloud),
    humidityPct: Math.round(humidity),
    windSpeedKmH: Number(wind.toFixed(1)),
    transparencyLabel,
    seeingArcsec,
    seeingLabel,
    observingScore,
    source: 'Open-Meteo Hourly Atmospheric Model',
  };
}

export async function fetchObservingConditions(
  latDeg: number,
  lonDeg: number,
  bortleClass: number,
  moonIlluminationPct: number,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
  allowNetwork = true,
): Promise<ObservingConditions> {
  if (allowNetwork) {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${latDeg.toFixed(3)}&longitude=${lonDeg.toFixed(3)}&hourly=cloud_cover,relative_humidity_2m,wind_speed_10m&forecast_days=1`;
      const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, maxRetries: 0, fetchImpl });
      if (res.ok) {
        const parsed = OpenMeteoHourlySchema.parse(await res.json());
        const cloud = parsed.hourly?.cloud_cover?.[0] ?? 18;
        const humidity = parsed.hourly?.relative_humidity_2m?.[0] ?? 52;
        const wind = parsed.hourly?.wind_speed_10m?.[0] ?? 11;
        return computeObservingScore({
          cloudCoverPct: cloud,
          humidityPct: humidity,
          windSpeedKmH: wind,
          bortleClass,
          moonIlluminationPct,
        });
      }
    } catch {
      // Fall through to deterministic heuristic when offline
    }
  }

  // Deterministic clear-sky fallback weighted by latitude humidity band
  const approxHumidity = Math.round(45 + Math.max(0, 25 - Math.abs(latDeg)) * 0.7);
  const fallback = computeObservingScore({
    cloudCoverPct: 16,
    humidityPct: approxHumidity,
    windSpeedKmH: 10.5,
    bortleClass,
    moonIlluminationPct,
  });
  return {
    ...fallback,
    source: 'Atmospheric Baseline Estimate (Offline)',
  };
}
