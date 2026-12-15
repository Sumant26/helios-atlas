import { z } from 'zod';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

export interface GeocodedCity {
  name: string;
  country: string;
  admin1?: string;
  latDeg: number;
  lonDeg: number;
  source: string;
}

const OpenMeteoGeocodeSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        country: z.string().optional(),
        admin1: z.string().optional(),
        latitude: z.number(),
        longitude: z.number(),
      }),
    )
    .optional(),
});

const OFFLINE_CITIES: GeocodedCity[] = [
  { name: 'Bengaluru', country: 'India', admin1: 'Karnataka', latDeg: 12.9716, lonDeg: 77.5946, source: 'Built-in Gazetteer' },
  { name: 'Mumbai', country: 'India', admin1: 'Maharashtra', latDeg: 19.076, lonDeg: 72.8777, source: 'Built-in Gazetteer' },
  { name: 'New Delhi', country: 'India', admin1: 'Delhi', latDeg: 28.6139, lonDeg: 77.209, source: 'Built-in Gazetteer' },
  { name: 'Hyderabad', country: 'India', admin1: 'Telangana', latDeg: 17.385, lonDeg: 78.4867, source: 'Built-in Gazetteer' },
  { name: 'Chennai', country: 'India', admin1: 'Tamil Nadu', latDeg: 13.0827, lonDeg: 80.2707, source: 'Built-in Gazetteer' },
  { name: 'Pune', country: 'India', admin1: 'Maharashtra', latDeg: 18.5204, lonDeg: 73.8567, source: 'Built-in Gazetteer' },
  { name: 'New York', country: 'United States', admin1: 'New York', latDeg: 40.7128, lonDeg: -74.006, source: 'Built-in Gazetteer' },
  { name: 'Houston', country: 'United States', admin1: 'Texas', latDeg: 29.7604, lonDeg: -95.3698, source: 'Built-in Gazetteer' },
  { name: 'Los Angeles', country: 'United States', admin1: 'California', latDeg: 34.0522, lonDeg: -118.2437, source: 'Built-in Gazetteer' },
  { name: 'San Francisco', country: 'United States', admin1: 'California', latDeg: 37.7749, lonDeg: -122.4194, source: 'Built-in Gazetteer' },
  { name: 'London', country: 'United Kingdom', latDeg: 51.5074, lonDeg: -0.1278, source: 'Built-in Gazetteer' },
  { name: 'Paris', country: 'France', latDeg: 48.8566, lonDeg: 2.3522, source: 'Built-in Gazetteer' },
  { name: 'Berlin', country: 'Germany', latDeg: 52.52, lonDeg: 13.405, source: 'Built-in Gazetteer' },
  { name: 'Tokyo', country: 'Japan', latDeg: 35.6762, lonDeg: 139.6503, source: 'Built-in Gazetteer' },
  { name: 'Singapore', country: 'Singapore', latDeg: 1.3521, lonDeg: 103.8198, source: 'Built-in Gazetteer' },
  { name: 'Sydney', country: 'Australia', latDeg: -33.8688, lonDeg: 151.2093, source: 'Built-in Gazetteer' },
  { name: 'Toronto', country: 'Canada', latDeg: 43.6532, lonDeg: -79.3832, source: 'Built-in Gazetteer' },
  { name: 'Dubai', country: 'UAE', latDeg: 25.2048, lonDeg: 55.2708, source: 'Built-in Gazetteer' },
  { name: 'Beijing', country: 'China', latDeg: 39.9042, lonDeg: 116.4074, source: 'Built-in Gazetteer' },
  { name: 'Sao Paulo', country: 'Brazil', latDeg: -23.5505, lonDeg: -46.6333, source: 'Built-in Gazetteer' },
  { name: 'Cairo', country: 'Egypt', latDeg: 30.0444, lonDeg: 31.2357, source: 'Built-in Gazetteer' },
];

export async function lookupCities(
  query: string,
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<GeocodedCity[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const lower = trimmed.toLowerCase();
  const offlineMatches = OFFLINE_CITIES.filter(
    (c) => c.name.toLowerCase().includes(lower) || c.country.toLowerCase().includes(lower),
  );

  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=6&language=en&format=json`;
    const res = await fetchWithTimeoutAndRetry(url, { timeoutMs, maxRetries: 1, fetchImpl });
    if (!res.ok) return offlineMatches;

    const parsed = OpenMeteoGeocodeSchema.parse(await res.json());
    if (!parsed.results || parsed.results.length === 0) return offlineMatches;

    return parsed.results.map((r) => ({
      name: r.name,
      country: r.country ?? '',
      admin1: r.admin1,
      latDeg: Number(r.latitude.toFixed(4)),
      lonDeg: Number(r.longitude.toFixed(4)),
      source: 'Open-Meteo Geocoding',
    }));
  } catch {
    return offlineMatches;
  }
}
