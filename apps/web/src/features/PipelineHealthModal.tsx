import React, { useState } from 'react';
import { RefreshCw, Server, X } from 'lucide-react';
import { useIngestionHealth, useTriggerIngestionMutation } from '../state/apiHooks.js';
import { useUiStore } from '../state/uiStore.js';

const JOBS = [
  'celestrak',
  'neows',
  'exoplanets',
  'dsn',
  'donki',
  'launches',
  'close_approaches',
] as const;

export const PipelineHealthModal: React.FC = () => {
  const open = useUiStore((s) => s.pipelineModalOpen);
  const setOpen = useUiStore((s) => s.setPipelineModalOpen);
  const sseConnected = useUiStore((s) => s.sseConnected);

  const health = useIngestionHealth(open);
  const trigger = useTriggerIngestionMutation();
  const [adminToken, setAdminToken] = useState('');

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Backend Ingestion and Circuit Breakers"
      onClick={() => setOpen(false)}
    >
      <div
        className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-700/80 bg-slate-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-bold text-slate-100">
              Enterprise Ingestion & Circuit Breaker Telemetry
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close pipeline health modal"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[10px] text-slate-500 uppercase">SQLite Catalog</div>
            <div className="mt-1 text-lg font-bold text-slate-100 tabular-nums">
              {health.data?.catalogCount ?? '—'}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[10px] text-slate-500 uppercase">SSE Telemetry Stream</div>
            <div
              className={`mt-1 text-lg font-bold ${
                sseConnected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {sseConnected ? 'Connected' : 'Reconnecting'}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[10px] text-slate-500 uppercase">Active Subscribers</div>
            <div className="mt-1 text-lg font-bold text-slate-100 tabular-nums">
              {health.data?.sseSubscribers ?? 0}
            </div>
          </div>
        </div>

        {/* Manual Sync Triggers */}
        <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Trigger ETL Pipeline Job
            </span>
            {health.data?.requiresAdminToken && (
              <input
                type="password"
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                placeholder="Admin Bearer Token"
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 outline-none"
              />
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {JOBS.map((job) => (
              <button
                key={job}
                type="button"
                disabled={trigger.isPending}
                onClick={() => trigger.mutate({ job, adminToken })}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/60 hover:text-white disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 text-sky-400 ${trigger.isPending ? 'animate-spin' : ''}`}
                />
                {job}
              </button>
            ))}
          </div>
        </div>

        {/* Upstream Quota Budgets & Cache Savings */}
        {health.data?.quotaBudgets && health.data.quotaBudgets.length > 0 && (
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                API Quota Budgets & Cache Savings
              </span>
              <span className="text-[10px] text-slate-400">
                NASA Key:{' '}
                <strong
                  className={
                    health.data.hasPersonalNasaKey ? 'text-emerald-400' : 'text-amber-400'
                  }
                >
                  {health.data.hasPersonalNasaKey ? 'Personal Key' : 'DEMO_KEY (25/hr cap)'}
                </strong>
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {health.data.quotaBudgets.map((q) => (
                <div
                  key={q.provider}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-200">{q.provider}</span>
                    <span className="text-[10px] text-emerald-400 tabular-nums">
                      {q.cacheHitsSaved} saved
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                    {q.callsInWindow}/{q.maxCallsPerWindow} calls ({q.windowMinutes}m window)
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Circuit Breakers */}
        <div className="mt-5">
          <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Upstream Circuit Breakers
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(health.data?.circuitBreakers ?? []).map((cb) => (
              <div
                key={cb.name}
                className="rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-xs"
              >
                <div className="font-medium text-slate-200">{cb.name}</div>
                <div
                  className={`mt-0.5 text-[11px] font-semibold ${
                    cb.state === 'CLOSED'
                      ? 'text-emerald-400'
                      : cb.state === 'OPEN'
                        ? 'text-rose-400'
                        : 'text-amber-400'
                  }`}
                >
                  {cb.state} ({cb.failures} fails)
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Audit Log */}
        <div className="mt-5">
          <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Recent ETL Audit Runs
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-[10px] text-slate-400 uppercase">
                <tr>
                  <th className="px-3 py-2">Job</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Records</th>
                  <th className="px-3 py-2">Duration</th>
                  <th className="px-3 py-2">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(health.data?.runs ?? []).slice(0, 10).map((run) => (
                  <tr key={run.id} className="bg-slate-900/40">
                    <td className="px-3 py-1.5 font-medium text-slate-200">{run.jobName}</td>
                    <td
                      className={`px-3 py-1.5 font-semibold ${
                        run.status === 'success'
                          ? 'text-emerald-400'
                          : run.status === 'degraded'
                            ? 'text-amber-400'
                            : 'text-sky-400'
                      }`}
                    >
                      {run.status}
                    </td>
                    <td className="px-3 py-1.5 tabular-nums text-slate-300">
                      {run.recordsUpserted}
                    </td>
                    <td className="px-3 py-1.5 tabular-nums text-slate-400">
                      {run.durationMs} ms
                    </td>
                    <td className="max-w-xs truncate px-3 py-1.5 text-slate-500">
                      {run.errorMessage ?? 'OK'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PipelineHealthModal;
