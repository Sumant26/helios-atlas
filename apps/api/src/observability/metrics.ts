export class MetricsRegistry {
  private readonly counters = new Map<string, number>();
  private readonly histograms = new Map<string, { count: number; sum: number }>();

  inc(name: string, labels: Record<string, string> = {}, delta = 1): void {
    const key = formatMetricKey(name, labels);
    this.counters.set(key, (this.counters.get(key) ?? 0) + delta);
  }

  observe(name: string, value: number, labels: Record<string, string> = {}): void {
    const key = formatMetricKey(name, labels);
    const prev = this.histograms.get(key) ?? { count: 0, sum: 0 };
    this.histograms.set(key, { count: prev.count + 1, sum: prev.sum + value });
  }

  snapshotJson(): {
    counters: Record<string, number>;
    averagesMs: Record<string, number>;
  } {
    const counters: Record<string, number> = {};
    for (const [k, v] of this.counters) {
      counters[k] = v;
    }
    const averagesMs: Record<string, number> = {};
    for (const [k, v] of this.histograms) {
      averagesMs[k] = v.count > 0 ? Number((v.sum / v.count).toFixed(2)) : 0;
    }
    return { counters, averagesMs };
  }

  toPrometheusText(): string {
    const lines: string[] = [];
    for (const [key, val] of this.counters) {
      lines.push(`${key} ${val}`);
    }
    for (const [key, val] of this.histograms) {
      const base = key.split('{')[0] ?? key;
      const labelPart = key.includes('{') ? key.slice(key.indexOf('{')) : '';
      lines.push(`${base}_count${labelPart} ${val.count}`);
      lines.push(`${base}_sum${labelPart} ${val.sum.toFixed(2)}`);
    }
    return lines.join('\n') + '\n';
  }
}

function formatMetricKey(name: string, labels: Record<string, string>): string {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return name;
  const formatted = entries.map(([k, v]) => `${k}="${v.replace(/"/g, '\\"')}"`).join(',');
  return `${name}{${formatted}}`;
}
