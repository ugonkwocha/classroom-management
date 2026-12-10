'use client';

import { FormEvent, useState } from 'react';
import { FiEdit2, FiPlus, FiSave, FiX } from 'react-icons/fi';
import { useSeasons } from '@/lib/hooks/useSeasons';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import type { SeasonOption } from '@/types';

export function SeasonManager() {
  const { seasons, error, isLoading, mutate } = useSeasons();
  const [editing, setEditing] = useState<SeasonOption | null>(null);
  const [label, setLabel] = useState('');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  function reset() { setEditing(null); setLabel(''); setActive(true); }
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage('');
    try {
      const response = await fetchWithAuth('/api/seasons', {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify({ code: editing?.code, label, isActive: active }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to save season');
      await mutate(); reset(); setMessage('Season saved.');
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'Failed to save season');
    } finally { setBusy(false); }
  }

  return <div className="space-y-4">
    {(message || error) && <p role="status" className="text-sm text-slate-700">{message || error.message}</p>}
    <form onSubmit={save} className="space-y-3 border-b border-slate-200 pb-4">
      <label className="block text-sm font-semibold text-slate-700">
        Season name
        <input required maxLength={80} value={label} onChange={(event) => setLabel(event.target.value)} disabled={busy} className="mt-2 w-full rounded-lg border border-slate-200 p-3" />
      </label>
      {editing && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} disabled={busy} onChange={(event) => setActive(event.target.checked)} />Active</label>}
      <div className="flex gap-2">
        <button disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{editing ? <FiSave /> : <FiPlus />}{busy ? 'Saving...' : editing ? 'Save changes' : 'Add season'}</button>
        {editing && <button type="button" disabled={busy} onClick={reset} className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm"><FiX />Cancel</button>}
      </div>
    </form>
    {isLoading ? <p role="status">Loading seasons...</p> : <ul className="divide-y divide-slate-100">
      {seasons.map((season) => <li key={season.code} className="flex items-center justify-between gap-3 py-3">
        <div className="min-w-0"><p className="break-words font-semibold text-slate-900">{season.label}</p><p className="text-xs text-slate-500">{season.isActive ? 'Active' : 'Inactive'}</p></div>
        <button type="button" disabled={busy} title={`Edit ${season.label}`} aria-label={`Edit ${season.label}`} onClick={() => { setEditing(season); setLabel(season.label); setActive(season.isActive); setMessage(''); }} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600"><FiEdit2 /></button>
      </li>)}
    </ul>}
  </div>;
}
