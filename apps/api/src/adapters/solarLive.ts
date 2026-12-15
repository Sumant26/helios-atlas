import { z } from 'zod';
import type { SolarLiveTelemetry } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const SwpcSpeedSchema = z.object({
  WindSpeed: z.coerce.number().optional(),
  TimeStamp: z.string().optional(),
});

const SwpcMagSchema = z.object({
  Bz: z.coerce.number().optional(),
  Bt: z.coerce.number().optional(),
});

const SwpcXraySchema = z.array(
  z.object({
    flux: z.number().optional(),
  }),
);

function classifyXrayFlux(fluxWm2: number): string {
  if (fluxWm2 >= 1e-4) return `X${(fluxWm2 / 1e-4).toFixed(1)}`;
  if (fluxWm2 >= 1e-5) return `M${(fluxWm2 / 1e-5).toFixed(1)}`;
  if (fluxWm2 >= 1e-6) return `C${(fluxWm2 / 1e-6).toFixed(1)}`;
  if (fluxWm2 >= 1e-7) return `B${(fluxWm2 / 1e-7).toFixed(1)}`;
  return 'A1.0';
}

export async function fetchSolarLiveTelemetry(
  fallbackKp: number,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
  allowNetwork = true,
): Promise<SolarLiveTelemetry> {
  let windKmS = 435;
  let bzNt = -2.4;
  let btNt = 6.1;
  let xrayFlux = 1.8e-6;
  let source = 'NASA SDO / NOAA SWPC Baseline Telemetry';

  if (allowNetwork) {
    try {
      const [speedRes, magRes, xrayRes] = await Promise.allSettled([
        fetchWithTimeoutAndRetry('https://services.swpc.noaa.gov/products/summary/solar-wind-speed.json', {
          timeoutMs,
          maxRetries: 0,
          fetchImpl,
        }),
        fetchWithTimeoutAndRetry('https://services.swpc.noaa.gov/products/summary/solar-wind-mag-field.json', {
          timeoutMs,
          maxRetries: 0,
          fetchImpl,
        }),
        fetchWithTimeoutAndRetry('https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json', {
          timeoutMs,
          maxRetries: 0,
          fetchImpl,
        }),
      ]);

      let gotLive = false;
      if (speedRes.status === 'fulfilled' && speedRes.value.ok) {
        const s = SwpcSpeedSchema.parse(await speedRes.value.json());
        if (s.WindSpeed !== undefined) {
          windKmS = s.WindSpeed;
          gotLive = true;
        }
      }
      if (magRes.status === 'fulfilled' && magRes.value.ok) {
        const m = SwpcMagSchema.parse(await magRes.value.json());
        if (m.Bz !== undefined) bzNt = m.Bz;
        if (m.Bt !== undefined) btNt = m.Bt;
        gotLive = true;
      }
      if (xrayRes.status === 'fulfilled' && xrayRes.value.ok) {
        const xArr = SwpcXraySchema.parse(await xrayRes.value.json());
        const latest = xArr[xArr.length - 1];
        if (latest?.flux !== undefined) {
          xrayFlux = latest.flux;
          gotLive = true;
        }
      }
      if (gotLive) {
        source = 'NOAA SWPC GOES-16 + DSCOVR Live Telemetry';
      }
    } catch {
      // Fallback safely to deterministic baseline
    }
  }

  const auroraAlertLabel =
    bzNt <= -6 || fallbackKp >= 6
      ? `STRONG SOUTHWARD IMF Bz (${bzNt.toFixed(1)} nT) — Substorm / Aurora Watch Active`
      : bzNt <= -3
        ? `Moderate Southward Bz (${bzNt.toFixed(1)} nT) — High-Latitude Aurora Enhanced`
        : `Stable Interplanetary Field (Bz ${bzNt.toFixed(1)} nT)`;

  return {
    xrayClass: classifyXrayFlux(xrayFlux),
    xrayFluxWm2: xrayFlux,
    solarWindSpeedKmS: Math.round(windKmS),
    imfBzNt: Number(bzNt.toFixed(1)),
    imfBtNt: Number(btNt.toFixed(1)),
    kpIndex: Number(fallbackKp.toFixed(1)),
    auroraAlertLabel,
    sdoEuvImages: [
      {
        wavelength: '171 Å',
        label: 'Quiet Corona & Coronal Loops (SDO AIA)',
        imageUrl: 'https://sdo.gsfc.nasa.gov/assets/img/latest/latest_256_0171.jpg',
      },
      {
        wavelength: '304 Å',
        label: 'Chromosphere & Solar Filaments (SDO AIA)',
        imageUrl: 'https://sdo.gsfc.nasa.gov/assets/img/latest/latest_256_0304.jpg',
      },
    ],
    source,
    updatedAtIso: new Date().toISOString(),
  };
}
