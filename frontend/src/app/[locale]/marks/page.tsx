'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api, downloadFile } from '@/lib/api';

export default function MarksPage() {
  const t = useTranslations('marks');
  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [students, setStudents] = useState<any[]>([]);
  const [averages, setAverages] = useState<any[]>([]);

  const [filters, setFilters] = useState({
    classroom_id: '',
    subject_id: '',
    type: 'quiz',
    term: 'Term 1',
    academic_year: '2025-2026',
  });

  const [marks, setMarks] = useState<Record<number, { score: string; max_score: string }>>({});
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    api('/academic/classrooms').then(setClassrooms);
    api('/academic/subjects').then(setSubjects);
  }, []);

  useEffect(() => {
    if (filters.classroom_id) {
      api(`/students?classroom_id=${filters.classroom_id}`).then((d) => {
        const items = d.items || [];
        setStudents(items);
        const init: Record<number, { score: string; max_score: string }> = {};
        items.forEach((s: any) => (init[s.id] = { score: '', max_score: '' }));
        setMarks(init);
      });
    }
  }, [filters.classroom_id]);

  const loadAverages = async () => {
    if (!filters.classroom_id || !filters.subject_id) return;
    const data = await api(
      `/marks/averages?classroom_id=${filters.classroom_id}&subject_id=${filters.subject_id}&term=${filters.term}&academic_year=${filters.academic_year}`
    );
    setAverages(data || []);
  };

  const saveMarks = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await Promise.all(
        students.map((s) => {
          const m = marks[s.id];
          if (!m.score || !m.max_score) return Promise.resolve(null);
          return api('/marks', {
            method: 'POST',
            body: JSON.stringify({
              student_id: s.id,
              classroom_id: parseInt(filters.classroom_id, 10),
              subject_id: parseInt(filters.subject_id, 10),
              type: filters.type,
              term: filters.term,
              academic_year: filters.academic_year,
              score: parseFloat(m.score),
              max_score: parseFloat(m.max_score),
            }),
          });
        })
      );
      setSuccess('Marks saved');
      loadAverages();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const exportExcel = () => {
    if (!filters.classroom_id) return;
    const qs = `classroom_id=${filters.classroom_id}&term=${filters.term}&academic_year=${filters.academic_year}`;
    downloadFile(`/reports/marks/excel?${qs}`, `marks_${filters.academic_year}_${filters.term}.xlsx`);
  };

  return (
    <DashboardLayout>
      <h1 className="text-2xl font-bold mb-6">{t('title')}</h1>

      <div className="card mb-6 space-y-4">
        <div className="grid md:grid-cols-5 gap-4">
          <select className="input" value={filters.classroom_id} onChange={(e) => setFilters({ ...filters, classroom_id: e.target.value })}>
            <option value="">Class</option>
            {classrooms.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
          <select className="input" value={filters.subject_id} onChange={(e) => setFilters({ ...filters, subject_id: e.target.value })}>
            <option value="">Subject</option>
            {subjects.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}
          </select>
          <select className="input" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
            <option value="quiz">Quiz</option>
            <option value="test">Test</option>
            <option value="exam">Exam</option>
          </select>
          <input className="input" value={filters.term} onChange={(e) => setFilters({ ...filters, term: e.target.value })} placeholder={t('term')} />
          <input className="input" value={filters.academic_year} onChange={(e) => setFilters({ ...filters, academic_year: e.target.value })} placeholder={t('year')} />
        </div>
        <div className="flex gap-2">
          <button onClick={saveMarks} className="btn-primary">{t('save')}</button>
          <button onClick={loadAverages} className="btn-secondary">{t('standing')}</button>
          <button onClick={exportExcel} className="btn-secondary">{t('export_excel')}</button>
        </div>
        {error && <p className="text-danger text-sm">{error}</p>}
        {success && <p className="text-success text-sm">{success}</p>}
      </div>

      {students.length > 0 && (
        <form onSubmit={saveMarks} className="card overflow-auto mb-6">
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left">
              <tr>
                <th className="p-2">{t('student')}</th>
                <th className="p-2">{t('score')}</th>
                <th className="p-2">{t('max_score')}</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.id} className="border-b">
                  <td className="p-2">{s.first_name} {s.last_name}</td>
                  <td className="p-2">
                    <input
                      type="number"
                      step="0.01"
                      className="input w-24"
                      value={marks[s.id]?.score || ''}
                      onChange={(e) => setMarks({ ...marks, [s.id]: { ...marks[s.id], score: e.target.value } })}
                    />
                  </td>
                  <td className="p-2">
                    <input
                      type="number"
                      step="0.01"
                      className="input w-24"
                      value={marks[s.id]?.max_score || ''}
                      onChange={(e) => setMarks({ ...marks, [s.id]: { ...marks[s.id], max_score: e.target.value } })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </form>
      )}

      {averages.length > 0 && (
        <div className="card">
          <h2 className="font-semibold mb-4">{t('standing')}</h2>
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left">
              <tr><th className="p-2">{t('student')}</th><th className="p-2">{t('subject')}</th><th className="p-2">%</th><th className="p-2">{t('standing')}</th></tr>
            </thead>
            <tbody>
              {averages.map((a, i) => (
                <tr key={i} className="border-b">
                  <td className="p-2">{a.student_name}</td>
                  <td className="p-2">{a.subject}</td>
                  <td className="p-2">{a.percentage}</td>
                  <td className="p-2 capitalize">{a.standing}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DashboardLayout>
  );
}
