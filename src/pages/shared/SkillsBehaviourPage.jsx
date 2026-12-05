import { useState, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as academicApi from '../../api/academic';
import * as sessionsApi from '../../api/sessions';
import * as myAssignmentsApi from '../../api/myAssignments';
import * as traitsApi from '../../api/reportTraits';
import { useAuth } from '../../context/AuthContext';
import PageHeader from '../../components/PageHeader';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import QueryBoundary from '../../components/ui/QueryBoundary';
import { Field, Select } from '../../components/ui/FormFields';

/**
 * Skills & Behaviour ratings (class teacher, Proprietor, Principal, Exam Officer).
 *
 * One row per student, one column per item (Punctuality, Neatness, Handwriting…).
 * Each cell is a 1–5 rating. The ratings print on the report card in whichever
 * style the school uses. A class teacher can edit until the class's results are
 * published; school management can always correct them.
 */
export default function SkillsBehaviourPage() {
  const queryClient = useQueryClient();
  const { hasRole } = useAuth();
  const isManagement = hasRole(['proprietor', 'principal', 'exam_officer']);

  // Management picks any class; a class teacher only sees the class they teach.
  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: academicApi.getClasses, enabled: isManagement });
  const assignmentsQuery = useQuery({
    queryKey: ['my-assignments'],
    queryFn: myAssignmentsApi.getMyAssignments,
    enabled: !isManagement,
  });
  const termQuery = useQuery({ queryKey: ['current-term'], queryFn: sessionsApi.getCurrentTerm });
  const termId = termQuery.data?.id;

  const classOptions = useMemo(() => {
    if (isManagement) {
      return (classesQuery.data ?? []).map((c) => ({ id: String(c.id), label: `${c.name} ${c.arm ?? ''}`.trim() }));
    }
    return (assignmentsQuery.data ?? [])
      .filter((a) => a.is_class_teacher)
      .map((a) => ({ id: String(a.school_class_id), label: `${a.school_class?.name ?? ''} ${a.school_class?.arm ?? ''}`.trim() }));
  }, [isManagement, classesQuery.data, assignmentsQuery.data]);

  const [classChoice, setClassChoice] = useState('');
  const classId = classChoice || classOptions[0]?.id || '';

  const listKey = ['trait-ratings', classId, termId];
  const ratingsQuery = useQuery({
    queryKey: listKey,
    queryFn: () => traitsApi.getTraitRatings({ school_class_id: classId, term_id: termId }),
    enabled: !!classId && !!termId,
  });
  const data = ratingsQuery.data;
  const traits = useMemo(() => data?.traits ?? [], [data]);
  const students = useMemo(() => data?.students ?? [], [data]);
  const scale = useMemo(() => data?.scale ?? [], [data]);
  const canEdit = !!data?.can_edit;

  // Cells the user has changed since the last save: { 'studentId:traitId': '' | 1..5 }
  const [edits, setEdits] = useState({});
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState(null);

  // Switching class starts with a clean slate.
  function changeClass(value) {
    setClassChoice(value);
    setEdits({});
    setBanner(null);
  }

  const keyOf = (studentId, traitId) => `${studentId}:${traitId}`;
  const valueOf = (student, traitId) => {
    const k = keyOf(student.student_id, traitId);
    if (k in edits) return edits[k];
    const saved = student.ratings?.[traitId];
    return saved ?? '';
  };

  function setCell(student, traitId, value) {
    const saved = student.ratings?.[traitId] ?? '';
    const next = value === '' ? '' : Number(value);
    setEdits((prev) => {
      const copy = { ...prev };
      const k = keyOf(student.student_id, traitId);
      if (next === saved) delete copy[k];
      else copy[k] = next;
      return copy;
    });
  }

  function fillColumn(traitId, value) {
    if (value === '') return;
    students.forEach((s) => setCell(s, traitId, value));
  }

  const changedCount = Object.keys(edits).length;

  // Don't let a refresh silently throw away unsaved ratings.
  useEffect(() => {
    if (changedCount === 0) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changedCount]);

  async function save() {
    const ratings = Object.entries(edits).map(([k, v]) => {
      const [studentId, traitId] = k.split(':').map(Number);
      return { student_id: studentId, trait_id: traitId, rating: v === '' ? null : v };
    });
    if (ratings.length === 0) return;

    setSaving(true);
    setBanner(null);
    try {
      // Large classes are sent in pieces so one request never gets too big.
      for (let i = 0; i < ratings.length; i += 400) {
        await traitsApi.saveTraitRatings({
          school_class_id: Number(classId),
          term_id: termId,
          ratings: ratings.slice(i, i + 400),
        });
      }
      setEdits({});
      await queryClient.invalidateQueries({ queryKey: ['trait-ratings'] });
      setBanner({ tone: 'success', text: `Saved ${ratings.length} rating${ratings.length === 1 ? '' : 's'}.` });
    } catch (error) {
      const errors = error.response?.data?.errors;
      setBanner({
        tone: 'error',
        text: (errors && Object.values(errors).flat()[0]) ?? error.response?.data?.message ?? 'Could not save. Please try again.',
      });
    } finally {
      setSaving(false);
    }
  }

  const groups = useMemo(() => {
    const byCategory = {};
    traits.forEach((t) => {
      (byCategory[t.category] ??= []).push(t);
    });
    return byCategory;
  }, [traits]);
  const orderedTraits = [...(groups.affective ?? []), ...(groups.psychomotor ?? [])];

  const noClass = !classesQuery.isLoading && !assignmentsQuery.isLoading && classOptions.length === 0;

  return (
    <>
      <PageHeader
        title="Skills & Behaviour"
        description="Rate each student from 1 (Poor) to 5 (Excellent). The ratings print on the report card."
      />
      <div className="p-4 md:p-8">
        <Card>
          {noClass ? (
            <p className="text-sm text-muted">
              {isManagement ? 'There are no classes yet.' : 'You are not assigned as a class teacher, so there is nothing to rate here.'}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Class">
                  <Select value={classId} onChange={(e) => changeClass(e.target.value)}>
                    {classOptions.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </Select>
                </Field>
                <Field label="Term">
                  <Select value={termId ?? ''} disabled>
                    <option value={termId ?? ''}>{termQuery.data?.name ?? 'Current term'}</option>
                  </Select>
                </Field>
              </div>

              <QueryBoundary query={ratingsQuery} loadingLabel="Loading the class…" errorTitle="Could not load this class">
                {data && !canEdit && (
                  <p className="text-xs text-warning bg-warning-soft rounded-lg px-3 py-2 mb-3">
                    This class's results are already published, so ratings can no longer be changed here. Ask the Principal if a rating needs correcting.
                  </p>
                )}
                {banner && (
                  <p className={`text-sm rounded-lg px-3 py-2 mb-3 ${banner.tone === 'success' ? 'text-success bg-success-soft' : 'text-danger bg-danger-soft'}`}>
                    {banner.text}
                  </p>
                )}

                {data && traits.length === 0 && (
                  <p className="text-sm text-muted">No skills or behaviour items are set up yet. The Principal can add them under “Report Card Style”.</p>
                )}
                {data && traits.length > 0 && students.length === 0 && (
                  <p className="text-sm text-muted">This class has no students yet.</p>
                )}

                {data && traits.length > 0 && students.length > 0 && (
                  <>
                    <div className="overflow-x-auto -mx-5 px-5">
                      <table className="min-w-full text-sm border-collapse">
                        <thead>
                          <tr className="text-left">
                            <th className="sticky left-0 bg-surface z-10 py-2 pr-3 font-medium text-muted min-w-[10rem]">Student</th>
                            {orderedTraits.map((t) => (
                              <th key={t.id} className="py-2 px-1 font-medium text-muted align-bottom min-w-[7.5rem]">
                                <div className="text-xs leading-tight mb-1">{t.name}</div>
                                {canEdit && (
                                  <select
                                    aria-label={`Set ${t.name} for the whole class`}
                                    className="w-full border border-border rounded-md text-xs py-1 bg-surface text-muted"
                                    value=""
                                    onChange={(e) => fillColumn(t.id, e.target.value)}
                                  >
                                    <option value="">Fill all…</option>
                                    {scale.map((s) => <option key={s.value} value={s.value}>{s.value} — {s.label}</option>)}
                                  </select>
                                )}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {students.map((student) => (
                            <tr key={student.student_id} className="border-t border-border">
                              <td className="sticky left-0 bg-surface z-10 py-2 pr-3 text-ink">
                                {student.name}
                                <span className="block text-xs text-muted">{student.admission_number}</span>
                              </td>
                              {orderedTraits.map((t) => {
                                const k = keyOf(student.student_id, t.id);
                                const value = valueOf(student, t.id);
                                return (
                                  <td key={t.id} className="py-1.5 px-1">
                                    <select
                                      disabled={!canEdit}
                                      value={value}
                                      onChange={(e) => setCell(student, t.id, e.target.value)}
                                      className={`w-full border rounded-md text-sm py-1.5 bg-surface disabled:opacity-70 ${
                                        k in edits ? 'border-primary ring-1 ring-primary/30' : 'border-border'
                                      }`}
                                    >
                                      <option value="">—</option>
                                      {scale.map((s) => <option key={s.value} value={s.value}>{s.value} — {s.label}</option>)}
                                    </select>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-3 mt-4">
                        <Button onClick={save} disabled={saving || changedCount === 0}>
                          {saving ? 'Saving…' : 'Save ratings'}
                        </Button>
                        <span className="text-xs text-muted">
                          {changedCount === 0 ? 'No unsaved changes.' : `${changedCount} unsaved change${changedCount === 1 ? '' : 's'}.`}
                        </span>
                      </div>
                    )}
                  </>
                )}
              </QueryBoundary>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
