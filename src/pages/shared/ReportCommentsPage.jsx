import { useState, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as academicApi from '../../api/academic';
import * as sessionsApi from '../../api/sessions';
import * as commentsApi from '../../api/reportComments';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import Badge from '../../components/ui/Badge';
import QueryBoundary from '../../components/ui/QueryBoundary';
import { Field, Input, Select } from '../../components/ui/FormFields';

/**
 * Report Remarks (Principal / Proprietor).
 *
 * See every student's class position, get a draft principal's remark written from
 * their results (AI, with a built-in fallback), edit it, and APPLY it — only applied
 * remarks are printed on the report card. The two dates shown on every card
 * ("School closes" / "Next term begins") are set here too.
 */
const BATCH_SIZE = 8;

function ordinal(n) {
  if (n == null) return '—';
  const v = n % 100;
  const suffix = v >= 11 && v <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

function TermDatesCard({ term }) {
  const queryClient = useQueryClient();
  const [closing, setClosing] = useState(term.closing_date ?? '');
  const [nextBegins, setNextBegins] = useState(term.next_term_begins ?? '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await commentsApi.updateTermDates({
        term_id: term.id,
        closing_date: closing || null,
        next_term_begins: nextBegins || null,
      });
      await queryClient.invalidateQueries({ queryKey: ['report-comments'] });
      setMessage({ tone: 'success', text: 'Saved — these dates now show on every report card.' });
    } catch (error) {
      setMessage({
        tone: 'error',
        text:
          error.response?.data?.errors?.next_term_begins?.[0] ??
          error.response?.data?.errors?.closing_date?.[0] ??
          error.response?.data?.message ??
          'Could not save the dates. Please try again.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="Dates on the report card">
      <form onSubmit={save}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="School closes on" hint={term.end_date ? `If left empty, the term end date (${term.end_date}) is shown.` : undefined}>
            <Input type="date" value={closing} onChange={(e) => setClosing(e.target.value)} />
          </Field>
          <Field label="Next term begins on" hint="Shown as “To be announced” until you set it.">
            <Input type="date" value={nextBegins} onChange={(e) => setNextBegins(e.target.value)} />
          </Field>
        </div>
        {message && (
          <p className={`text-sm rounded-lg px-3 py-2 mb-3 ${message.tone === 'success' ? 'text-success bg-success-soft' : 'text-danger bg-danger-soft'}`}>
            {message.text}
          </p>
        )}
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? 'Saving…' : 'Save dates'}
        </Button>
      </form>
    </Card>
  );
}

export default function ReportCommentsPage() {
  const queryClient = useQueryClient();

  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: academicApi.getClasses });
  const termQuery = useQuery({ queryKey: ['current-term'], queryFn: sessionsApi.getCurrentTerm });
  const termId = termQuery.data?.id;

  const [classChoice, setClassChoice] = useState('');
  const classId = classChoice || (classesQuery.data?.[0] ? String(classesQuery.data[0].id) : '');

  const listKey = ['report-comments', classId, termId];
  const commentsQuery = useQuery({
    queryKey: listKey,
    queryFn: () => commentsApi.getReportComments({ school_class_id: classId, term_id: termId }),
    enabled: !!classId && !!termId,
  });
  const rows = commentsQuery.data?.students ?? [];

  // What the principal has typed since the last save: { studentId: text }
  const [drafts, setDrafts] = useState({});
  const [banner, setBanner] = useState(null);
  const [working, setWorking] = useState(null); // null | { label, done, total }

  const textOf = (row) => drafts[row.student_id] ?? row.comment ?? '';
  const isEdited = (row) => drafts[row.student_id] !== undefined && drafts[row.student_id] !== (row.comment ?? '');

  const counts = useMemo(() => {
    let withText = 0;
    let applyable = 0;
    rows.forEach((row) => {
      const text = (drafts[row.student_id] ?? row.comment ?? '').trim();
      const edited = drafts[row.student_id] !== undefined && drafts[row.student_id] !== (row.comment ?? '');
      if (text) {
        withText += 1;
        if (!row.is_applied || edited) applyable += 1;
      }
    });
    const missing = rows.filter((r) => r.has_scores && !r.comment && !(drafts[r.student_id] ?? '').trim()).length;
    const editedCount = rows.filter((r) => drafts[r.student_id] !== undefined && drafts[r.student_id] !== (r.comment ?? '')).length;
    return { withText, applyable, missing, editedCount };
  }, [rows, drafts]);

  // Don't let a refresh silently throw away typed edits.
  useEffect(() => {
    if (counts.editedCount === 0) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [counts.editedCount]);

  function changeClass(next) {
    if (counts.editedCount > 0 && !window.confirm('You have edits that are not saved. Discard them and switch class?')) return;
    setDrafts({});
    setBanner(null);
    setClassChoice(next);
  }

  function mergeSaved(savedComments) {
    queryClient.setQueryData(listKey, (old) => {
      if (!old) return old;
      const byId = Object.fromEntries(savedComments.map((c) => [c.student_id, c]));
      return {
        ...old,
        students: old.students.map((s) =>
          byId[s.student_id]
            ? { ...s, comment: byId[s.student_id].comment, source: byId[s.student_id].source, is_applied: byId[s.student_id].is_applied, applied_at: byId[s.student_id].applied_at }
            : s
        ),
      };
    });
  }

  async function generate(mode) {
    const targets = rows
      .filter((r) => r.has_scores && !r.is_applied)
      .filter((r) => (mode === 'all' ? true : !r.comment && !(drafts[r.student_id] ?? '').trim()))
      .map((r) => r.student_id);

    if (targets.length === 0) {
      setBanner({ tone: 'info', text: 'Nothing to generate — every student with scores already has a remark.' });
      return;
    }

    setBanner(null);
    let done = 0;
    let failedBatches = 0;
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      const batch = targets.slice(i, i + BATCH_SIZE);
      setWorking({ label: 'Writing remarks…', done, total: targets.length });
      try {
        const result = await commentsApi.generateReportComments({
          school_class_id: classId,
          term_id: termId,
          student_ids: batch,
          mode,
        });
        mergeSaved(result.comments);
        setDrafts((prev) => {
          const next = { ...prev };
          result.comments.forEach((c) => delete next[c.student_id]);
          return next;
        });
      } catch {
        failedBatches += 1;
      }
      done += batch.length;
    }
    setWorking(null);
    await queryClient.invalidateQueries({ queryKey: ['report-comments'] });
    setBanner(
      failedBatches
        ? { tone: 'error', text: 'Some remarks could not be written (connection problem). Press Generate again to finish the rest.' }
        : { tone: 'success', text: 'Remarks drafted. Read each one, edit if you like, then Apply.' }
    );
  }

  async function saveItems(ids, apply, doneText) {
    setBanner(null);
    setWorking({ label: apply ? 'Applying…' : 'Saving…', done: 0, total: ids.length });
    try {
      const result = await commentsApi.saveReportComments({
        school_class_id: classId,
        term_id: termId,
        items: ids.map((id) => {
          const row = rows.find((r) => r.student_id === id);
          return { student_id: id, comment: textOf(row), apply };
        }),
      });
      await queryClient.invalidateQueries({ queryKey: ['report-comments'] });
      setDrafts((prev) => {
        const next = { ...prev };
        ids.forEach((id) => delete next[id]);
        return next;
      });
      setBanner({ tone: 'success', text: doneText(result) });
    } catch (error) {
      setBanner({ tone: 'error', text: error.response?.data?.message ?? 'Could not save. Please try again.' });
    } finally {
      setWorking(null);
    }
  }

  function applyAll() {
    const ids = rows
      .filter((r) => {
        const text = textOf(r).trim();
        return text && (!r.is_applied || isEdited(r));
      })
      .map((r) => r.student_id);
    if (ids.length === 0) return;
    if (!window.confirm(`Apply ${ids.length} remark${ids.length === 1 ? '' : 's'} to the report cards?`)) return;
    saveItems(ids, true, (r) => `Applied ${r.applied} remark${r.applied === 1 ? '' : 's'} — they now appear on the report cards. ✓`);
  }

  const busy = !!working;
  const data = commentsQuery.data;

  return (
    <>
      <PageHeader
        title="Report Remarks"
        description="See each student's position, review the principal's remark, edit it, and apply it so it shows on the report card."
        action={
          (classesQuery.data?.length ?? 0) > 0 && (
            <Select className="w-56" value={classId} onChange={(e) => changeClass(e.target.value)} disabled={busy}>
              {classesQuery.data.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.arm}
                </option>
              ))}
            </Select>
          )
        }
      />

      <div className="p-4 md:p-8 space-y-6">
        {termQuery.isError && (
          <p className="text-sm rounded-lg px-3 py-2 text-danger bg-danger-soft">
            No current term has been set. Set the current term under Sessions &amp; Terms first.
          </p>
        )}

        {data?.term && (
          <TermDatesCard key={`${data.term.id}-${data.term.closing_date}-${data.term.next_term_begins}`} term={data.term} />
        )}

        <Card title={data ? `${data.class.name} — ${data.term.name}${data.term.session ? ` (${data.term.session})` : ''}` : 'Students'}>
          <QueryBoundary query={commentsQuery} loadingLabel="Loading the class…" errorTitle="Could not load this class">
            {data && !data.results_approved && (
              <p className="text-xs text-warning bg-warning-soft rounded-lg px-3 py-2 mb-3">
                This class's results have not been approved yet. You can prepare the remarks now; report cards can only
                be downloaded once the results are approved.
              </p>
            )}
            <p className="text-xs text-muted mb-3">
              {data?.ai_configured
                ? 'Remarks are drafted by AI from each student’s results — they are suggestions. Read and edit them before applying.'
                : 'The AI service is not set up, so built-in suggestions are used. Read and edit them before applying.'}{' '}
              Only <strong>applied</strong> remarks appear on the report card.
            </p>

            {banner && (
              <p
                role="status"
                className={`text-sm rounded-lg px-3 py-2 mb-3 ${
                  banner.tone === 'success' ? 'text-success bg-success-soft' : banner.tone === 'info' ? 'text-warning bg-warning-soft' : 'text-danger bg-danger-soft'
                }`}
              >
                {banner.text}
              </p>
            )}

            <div className="flex flex-wrap gap-2 mb-4">
              <Button size="sm" onClick={() => generate('missing')} disabled={busy || counts.missing === 0}>
                {working?.label === 'Writing remarks…' ? `Writing… ${working.done} of ${working.total}` : `Generate remarks${counts.missing ? ` (${counts.missing})` : ''}`}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || rows.every((r) => !r.has_scores || r.is_applied)}
                onClick={() => {
                  if (window.confirm('Replace all drafts (not the applied ones) with new suggestions?')) generate('all');
                }}
              >
                Regenerate drafts
              </Button>
              <Button size="sm" variant="secondary" onClick={() => saveItems(rows.filter(isEdited).map((r) => r.student_id), false, () => 'Edits saved as drafts (not on the report card yet).')} disabled={busy || counts.editedCount === 0}>
                Save edits{counts.editedCount ? ` (${counts.editedCount})` : ''}
              </Button>
              <Button size="sm" onClick={applyAll} disabled={busy || counts.applyable === 0}>
                {working?.label === 'Applying…' ? 'Applying…' : `Apply all${counts.applyable ? ` (${counts.applyable})` : ''}`}
              </Button>
            </div>

            <div className="overflow-x-auto -mx-5">
              <table className="w-full min-w-[46rem] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs font-medium text-muted uppercase tracking-wide">
                    <th className="px-5 py-2 w-16">Pos.</th>
                    <th className="px-3 py-2">Student</th>
                    <th className="px-3 py-2 w-28">Total / Avg</th>
                    <th className="px-3 py-2">Principal's remark</th>
                    <th className="px-3 py-2 w-32">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const edited = isEdited(row);
                    const text = textOf(row);
                    return (
                      <tr key={row.student_id} className="border-b border-border last:border-0 align-top">
                        <td className="px-5 py-3 font-semibold text-ink">{ordinal(row.position)}</td>
                        <td className="px-3 py-3">
                          <p className="font-medium text-ink">{row.name}</p>
                          <p className="text-xs text-muted">{row.admission_number}</p>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          {row.has_scores ? (
                            <>
                              <span className="font-medium text-ink">{row.grand_total}</span>
                              <span className="block text-xs text-muted">avg {row.average ?? '—'}</span>
                            </>
                          ) : (
                            <span className="text-xs text-muted">No scores</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <textarea
                            rows={3}
                            maxLength={600}
                            disabled={busy}
                            className="w-full min-w-[16rem] rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-primary/30"
                            placeholder={row.has_scores ? 'No remark yet — press Generate, or type one.' : 'Scores have not been entered for this student.'}
                            value={text}
                            onChange={(e) => setDrafts((prev) => ({ ...prev, [row.student_id]: e.target.value }))}
                          />
                          {row.source && !edited && row.comment && (
                            <p className="text-[11px] text-muted mt-1">{row.source === 'ai' ? 'Written by AI' : row.source === 'auto' ? 'Built-in suggestion' : 'Written by you'}</p>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          {edited ? (
                            <Badge tone="warning">Edited</Badge>
                          ) : row.is_applied ? (
                            <Badge tone="success">On report card</Badge>
                          ) : row.comment ? (
                            <Badge tone="warning">Draft</Badge>
                          ) : (
                            <span className="text-xs text-muted">No remark</span>
                          )}
                          <div className="mt-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy || !text.trim() || (row.is_applied && !edited)}
                              onClick={() => saveItems([row.student_id], true, () => `Applied for ${row.name}. ✓`)}
                            >
                              Apply
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-muted">
                        No students in this class yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </QueryBoundary>
        </Card>
      </div>
    </>
  );
}
