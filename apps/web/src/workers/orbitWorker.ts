import {
  propagateKeplerianAu,
  propagateTleAt,
  type KeplerianElements,
  type TleData,
  type UniverseScale,
} from '@helios/astro-core';

export interface WorkerInitMessage {
  type: 'init';
  satellites: Array<{ id: string; tle: TleData }>;
  keplerBodies: Array<{ id: string; kepler: KeplerianElements }>;
}

export interface WorkerTickMessage {
  type: 'propagate';
  requestId: number;
  timestampMs: number;
  activeScale: UniverseScale;
}

export interface WorkerPropagateRequest {
  requestId: number;
  timestampMs: number;
  satellites: Array<{ id: string; tle: TleData }>;
  keplerBodies: Array<{ id: string; kepler: KeplerianElements }>;
}

export type WorkerInboundMessage =
  | WorkerInitMessage
  | WorkerTickMessage
  | WorkerPropagateRequest;

export interface PropagatedBodyOutput {
  id: string;
  x: number;
  y: number;
  z: number;
  lonDeg?: number;
  latDeg?: number;
  altKm?: number;
  speedKmS: number;
}

export interface WorkerPropagateResponse {
  requestId: number;
  satellites: PropagatedBodyOutput[];
  keplerBodies: PropagatedBodyOutput[];
}

let cachedSatellites: Array<{ id: string; tle: TleData }> = [];
let cachedKeplerBodies: Array<{ id: string; kepler: KeplerianElements }> = [];

export function propagateBatchSync(req: WorkerPropagateRequest): WorkerPropagateResponse {
  const satellites: PropagatedBodyOutput[] = [];
  for (const sat of req.satellites) {
    const state = propagateTleAt(sat.tle, req.timestampMs);
    if (state) {
      satellites.push({
        id: sat.id,
        x: state.xKm,
        y: state.yKm,
        z: state.zKm,
        lonDeg: state.lonDeg,
        latDeg: state.latDeg,
        altKm: state.altKm,
        speedKmS: state.speedKmS,
      });
    }
  }

  const keplerBodies: PropagatedBodyOutput[] = [];
  for (const body of req.keplerBodies) {
    const state = propagateKeplerianAu(body.kepler, req.timestampMs);
    keplerBodies.push({
      id: body.id,
      x: state.xAu,
      y: state.yAu,
      z: state.zAu,
      speedKmS: state.speedKmS,
    });
  }

  return {
    requestId: req.requestId,
    satellites,
    keplerBodies,
  };
}

if (typeof self !== 'undefined' && 'onmessage' in self) {
  self.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
    const msg = event.data;
    if ('type' in msg && msg.type === 'init') {
      cachedSatellites = msg.satellites;
      cachedKeplerBodies = msg.keplerBodies;
      return;
    }

    if ('type' in msg && msg.type === 'propagate') {
      const result = propagateBatchSync({
        requestId: msg.requestId,
        timestampMs: msg.timestampMs,
        satellites: msg.activeScale === 'earth_orbit' ? cachedSatellites : [],
        keplerBodies: msg.activeScale === 'solar_system' ? cachedKeplerBodies : [],
      });
      self.postMessage(result);
      return;
    }

    const result = propagateBatchSync(msg as WorkerPropagateRequest);
    self.postMessage(result);
  };
}
