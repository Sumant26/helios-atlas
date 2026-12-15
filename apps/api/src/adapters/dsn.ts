import type { DsnLink, DsnSnapshot } from '@helios/astro-core';
import { fetchWithTimeoutAndRetry } from '../resilience/circuitBreaker.js';

const DSN_XML_URL = 'https://eyes.nasa.gov/dsn/data/dsn.xml';

const COMPLEX_MAP: Record<string, { code: DsnLink['complex']; name: string }> = {
  gdscc: { code: 'GDSCC', name: 'Goldstone, California' },
  mdscc: { code: 'MDSCC', name: 'Madrid, Spain' },
  cdscc: { code: 'CDSCC', name: 'Canberra, Australia' },
};

function attr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`${name}="([^"]*)"`, 'i'));
  return m?.[1] ?? '';
}

export function parseDsnXml(xml: string): DsnSnapshot {
  const links: DsnLink[] = [];
  let currentComplex: { code: DsnLink['complex']; name: string } = {
    code: 'GDSCC',
    name: 'Goldstone, California',
  };
  let currentDish = 'DSS';

  const tokens = xml.match(/<[^>]+>/g) ?? [];
  for (const tag of tokens) {
    if (tag.startsWith('<station ')) {
      const name = attr(tag, 'name').toLowerCase();
      currentComplex = COMPLEX_MAP[name] ?? {
        code: 'GDSCC',
        name: attr(tag, 'friendlyName') || 'DSN Station',
      };
    } else if (tag.startsWith('<dish ')) {
      currentDish = attr(tag, 'name') || 'DSS';
    } else if (tag.startsWith('<downSignal ') || tag.startsWith('<upSignal ')) {
      const signalType = attr(tag, 'signalType');
      const target = attr(tag, 'spacecraft');
      if (!target || signalType === 'none') continue;
      const band = attr(tag, 'band') || 'X-Band';
      const dataRate = Number.parseFloat(attr(tag, 'dataRate'));
      const power = Number.parseFloat(attr(tag, 'power'));

      links.push({
        complex: currentComplex.code,
        complexName: currentComplex.name,
        dishName: currentDish,
        targetCode: target.toUpperCase(),
        targetName: target.toUpperCase(),
        direction: tag.startsWith('<upSignal ') ? 'up' : 'down',
        frequencyBand: band,
        dataRateBps: Number.isFinite(dataRate) ? dataRate : undefined,
        powerKw: Number.isFinite(power) ? power : undefined,
        isSimulated: false,
      });
    }
  }

  return {
    capturedAtIso: new Date().toISOString(),
    source: 'NASA Deep Space Network Now',
    epistemicClass: 'live_telemetry',
    links: links.slice(0, 24),
  };
}

export async function fetchDsnSnapshot(
  timeoutMs: number,
  fetchImpl?: typeof fetch,
): Promise<DsnSnapshot> {
  const res = await fetchWithTimeoutAndRetry(DSN_XML_URL, { timeoutMs, fetchImpl });
  if (!res.ok) {
    throw new Error(`NASA DSN HTTP ${res.status}`);
  }
  const xml = await res.text();
  const parsed = parseDsnXml(xml);
  if (parsed.links.length === 0) {
    throw new Error('NASA DSN XML contained zero active links');
  }
  return parsed;
}
