import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as traitsApi from '../../api/reportTraits';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import Badge from '../../components/ui/Badge';
import QueryBoundary from '../../components/ui/QueryBoundary';
import { Input } from '../../components/ui/FormFields';

/**
 * Report Card Style (Proprietor / Principal / Exam Officer).
 *
 * Two things live here: which report-card layout the whole school prints
 * (Classic, Tick-style or Comment style), and the school's own list of skills &
 * behaviour items that class teachers rate each term.
 */

// A tiny picture of each layout, so the choice is visible without printing a card.
function StylePreview({ kind }) {
  const bar = 'h-1.5 rounded bg-black/15';
  if (kind === 'comment') {
    return (
      <div className="space-y-1.5">
        <div className="h-2 w-2/3 rounded bg-orange-300" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-1.5">
            <div className={`${bar} w-1/4`} />
            <div className="h-1.5 w-3 rounded bg-orange-300" />
            <div className={`${bar} flex-1`} />
          </div>
        ))}
        <div className="h-4 rounded bg-orange-50 border border-orange-200" />
      </div>
    );
  }
  if (kind === 'tick') {
    return (
      <div className="space-y-1.5">
        <div className="h-2 w-2/3 rounded bg-indigo-300" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-1">
            <div className={`${bar} w-1/4`} />
            {[0, 1, 2, 3].map((j) => <div key={j} className={`${bar} flex-1`} />)}
          </div>
        ))}
        <div className="grid grid-cols-6 gap-0.5 pt-0.5">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className={`h-2 rounded-sm ${i % 6 === 2 ? 'bg-indigo-300' : 'bg-black/10'}`} />
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="h-2 w-2/3 rounded bg-emerald-400" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex gap-1">
          <div className={`${bar} w-1/5`} />
          {[0, 1, 2, 3, 4].map((j) => <div key={j} className={`${bar} flex-1`} />)}
        </div>
      ))}
      <div className="h-4 rounded bg-emerald-50 border border-emerald-200" />
    </div>
  );
}

function StyleCard({ settings }) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(null);
  const [message, setMessage] = useState(null);

  async function choose(key) {
    if (key === settings.template) return;
    setSaving(key);
    setMessage(null);
    try {
      await traitsApi.updateReportCardTemplate(key);
      await queryClient.invalidateQueries({ queryKey: ['report-card-settings'] });
      setMessage({ tone: 'success', text: 'Saved — every report card the school prints from now on uses this style.' });
    } catch (error) {
      setMessage({ tone: 'error', text: error.response?.data?.message ?? 'Could not save the style. Please try again.' });
    } finally {
      setSaving(null);
    }
  }

  return (
    <Card title="Report card style">
      <p className="text-sm text-muted mb-4">
        Pick the layout your school prints. It applies to every class — single downloads and the class ZIP.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {settings.templates.map((t) => {
          const active = t.key === settings.template;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => choose(t.key)}
              disabled={saving !== null}
              className={`text-left rounded-xl border p-4 transition-colors disabled:opacity-60 ${
                active ? 'border-primary bg-primary-soft/40 ring-2 ring-primary/30' : 'border-border hover:border-primary/50'
              }`}
            >
              <div className="rounded-lg border border-border bg-white p-3 mb-3 h-28 overflow-hidden">
                <StylePreview kind={t.key} />
              </div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="font-semibold text-sm text-ink">{t.label}</span>
                {active && <Badge tone="success">In use</Badge>}
                {saving === t.key && <span className="text-xs text-muted">Saving…</span>}
              </div>
              <p className="text-xs text-muted leading-relaxed">{t.description}</p>
            </button>
          );
        })}
      </div>
      {message && (
        <p className={`text-sm rounded-lg px-3 py-2 mt-4 ${message.tone === 'success' ? 'text-success bg-success-soft' : 'text-danger bg-danger-soft'}`}>
          {message.text}
        </p>
      )}
    </Card>
  );
}

let tempId = 0;
const newKey = () => `new-${++tempId}`;

function TraitsCard({ settings }) {
  const queryClient = useQueryClient();
  const toRows = () => settings.traits.map((t) => ({ key: `t-${t.id}`, id: t.id, name: t.name, category: t.category }));
  const [rows, setRows] = useState(toRows);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  const dirty = JSON.stringify(rows.map(({ id, name, category }) => ({ id, name, category })))
    !== JSON.stringify(toRows().map(({ id, name, category }) => ({ id, name, category })));

  const update = (key, patch) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key) => setRows((prev) => prev.filter((r) => r.key !== key));
  const add = (category) => setRows((prev) => [...prev, { key: newKey(), id: null, name: '', category }]);
  const move = (key, dir) => setRows((prev) => {
    const index = prev.findIndex((r) => r.key === key);
    // Only swap with a neighbour in the same category.
    let j = index + dir;
    while (j >= 0 && j < prev.length && prev[j].category !== prev[index].category) j += dir;
    if (j < 0 || j >= prev.length) return prev;
    const next = [...prev];
    [next[index], next[j]] = [next[j], next[index]];
    return next;
  });

  async function save() {
    const cleaned = rows.map((r) => ({ ...r, name: r.name.trim() })).filter((r) => r.name !== '');
    setSaving(true);
    setMessage(null);
    try {
      await traitsApi.saveReportTraits(cleaned.map(({ id, name, category }) => ({ id, name, category })));
      await queryClient.invalidateQueries({ queryKey: ['report-card-settings'] });
      await queryClient.invalidateQueries({ queryKey: ['trait-ratings'] });
      setMessage({ tone: 'success', text: 'Saved. Class teachers will see this list when they rate their students.' });
    } catch (error) {
      const errors = error.response?.data?.errors;
      setMessage({
        tone: 'error',
        text: (errors && Object.values(errors).flat()[0]) ?? error.response?.data?.message ?? 'Could not save the list. Please try again.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="Skills & behaviour items">
      <p className="text-sm text-muted mb-4">
        These are the items class teachers rate from 1 (Poor) to 5 (Excellent) each term. They print on the report card.
        Removing an item hides it from new ratings but keeps the ratings already given.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {settings.categories.map((category) => {
          const items = rows.filter((r) => r.category === category.key);
          return (
            <div key={category.key}>
              <h3 className="text-sm font-semibold text-ink mb-2">{category.label}</h3>
              <div className="space-y-2">
                {items.length === 0 && <p className="text-xs text-muted">No items yet.</p>}
                {items.map((row) => (
                  <div key={row.key} className="flex items-center gap-1.5">
                    <Input
                      value={row.name}
                      maxLength={60}
                      placeholder="e.g. Punctuality"
                      onChange={(e) => update(row.key, { name: e.target.value })}
                    />
                    <button type="button" aria-label="Move up" className="px-2 py-1 text-muted hover:text-ink" onClick={() => move(row.key, -1)}>↑</button>
                    <button type="button" aria-label="Move down" className="px-2 py-1 text-muted hover:text-ink" onClick={() => move(row.key, 1)}>↓</button>
                    <button type="button" aria-label="Remove" className="px-2 py-1 text-danger" onClick={() => remove(row.key)}>✕</button>
                  </div>
                ))}
              </div>
              <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => add(category.key)}>
                + Add item
              </Button>
            </div>
          );
        })}
      </div>

      {message && (
        <p className={`text-sm rounded-lg px-3 py-2 mt-4 ${message.tone === 'success' ? 'text-success bg-success-soft' : 'text-danger bg-danger-soft'}`}>
          {message.text}
        </p>
      )}
      <Button className="mt-4" onClick={save} disabled={saving || !dirty}>
        {saving ? 'Saving…' : 'Save list'}
      </Button>
    </Card>
  );
}

export default function ReportCardSettingsPage() {
  const settingsQuery = useQuery({ queryKey: ['report-card-settings'], queryFn: traitsApi.getReportCardSettings });

  return (
    <>
      <PageHeader
        title="Report Card Style"
        description="Choose how your school's report cards look, and set the skills & behaviour items teachers rate."
      />
      <div className="p-4 md:p-8 space-y-6">
        <QueryBoundary query={settingsQuery} loadingLabel="Loading settings…" errorTitle="Could not load the report card settings">
          {settingsQuery.data && (
            <>
              <StyleCard settings={settingsQuery.data} />
              <TraitsCard key={JSON.stringify(settingsQuery.data.traits)} settings={settingsQuery.data} />
            </>
          )}
        </QueryBoundary>
      </div>
    </>
  );
}
