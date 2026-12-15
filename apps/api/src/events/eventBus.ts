import type { DsnSnapshot, SpaceWeatherEvent } from '@helios/astro-core';

export type StreamEvent =
  | { type: 'dsn_update'; data: DsnSnapshot }
  | { type: 'weather_update'; data: SpaceWeatherEvent[] }
  | {
      type: 'ingestion_complete';
      data: { jobName: string; status: string; recordsUpserted: number; timestampIso: string };
    }
  | { type: 'heartbeat'; data: { timestampIso: string } };

type Listener = (event: StreamEvent) => void;

export class EventBus {
  private readonly listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(event: StreamEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  subscriberCount(): number {
    return this.listeners.size;
  }
}
