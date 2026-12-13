import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../AuthContext';
import { CalendarClock, Plus, Trash2, Edit2, Save, X, MapPin, Clock } from 'lucide-react';
import { isGoogleConnected, addGoogleCalendarEvent } from '../services/googleWorkspace.ts';

// Every court appearance a member has coming up, folded in from felonapp's
// Court Dates screen. Lives inside the Case Tracker; a date can be tied to one
// of the member's cases there.

export interface CourtDate {
  id: string;
  legal_case_id: string | null;
  title: string;
  date: string;
  time: string | null;
  court_name: string;
  case_number: string | null;
  courtroom: string | null;
  notes: string | null;
  status: 'scheduled' | 'attended' | 'continued' | 'cancelled' | 'missed';
}

type CaseOption = { id: string; case_number: string; court: string };

const STATUS_LABELS: Record<CourtDate['status'], string> = {
  scheduled: 'Scheduled',
  attended: 'Attended',
  continued: 'Continued / Rescheduled',
  cancelled: 'Cancelled',
  missed: 'Missed',
};

const emptyForm = {
  title: '',
  date: '',
  time: '',
  court_name: '',
  legal_case_id: '',
  case_number: '',
  courtroom: '',
  notes: '',
  status: 'scheduled' as CourtDate['status'],
};

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function countdownLabel(date: string, today: string): string {
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `In ${days} days`;
  if (days === -1) return 'Yesterday';
  return `${-days} days ago`;
}

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

const formatTime = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

export default function CourtDates({ cases }: { cases: CaseOption[] }) {
  const { token } = useAuth();
  const [dates, setDates] = useState<CourtDate[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [syncCalendar, setSyncCalendar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/court-dates', { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) setDates(await res.json());
    } catch (err) {
      console.error('Could not load court dates:', err);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const openNew = () => {
    setForm(emptyForm);
    setEditingId(null);
    setShowForm(true);
    setMessage(null);
  };

  const openEdit = (d: CourtDate) => {
    setForm({
      title: d.title,
      date: d.date,
      time: d.time || '',
      court_name: d.court_name,
      legal_case_id: d.legal_case_id || '',
      case_number: d.case_number || '',
      courtroom: d.courtroom || '',
      notes: d.notes || '',
      status: d.status,
    });
    setEditingId(d.id);
    setShowForm(true);
    setMessage(null);
  };

  // Picking one of the member's cases fills in its number and court when those are empty.
  const pickCase = (id: string) => {
    const c = cases.find((x) => x.id === id);
    setForm((f) => ({
      ...f,
      legal_case_id: id,
      case_number: c && !f.case_number ? c.case_number : f.case_number,
      court_name: c && !f.court_name ? c.court : f.court_name,
    }));
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(editingId ? `/api/court-dates/${editingId}` : '/api/court-dates', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'error', text: data.error || 'Could not save the court date.' });
        return;
      }
      setShowForm(false);
      setEditingId(null);
      await load();

      if (syncCalendar && form.status === 'scheduled') {
        if (!isGoogleConnected()) {
          setMessage({ type: 'info', text: 'Saved. Connect Google in the Workspace hub to add court dates to Google Calendar.' });
        } else {
          try {
            const when = form.time ? ` at ${formatTime(form.time)}` : '';
            await addGoogleCalendarEvent(
              `Court: ${form.title}`,
              [form.court_name, form.courtroom].filter(Boolean).join(', '),
              `${form.case_number ? `Case #${form.case_number}. ` : ''}Court date${when}.\n\n${form.notes || ''}\n\nAdded from The Yard.`,
              form.date,
            );
            setMessage({ type: 'info', text: 'Saved and added to Google Calendar.' });
          } catch (err: any) {
            setMessage({ type: 'error', text: `Saved, but Google Calendar sync failed: ${err?.message || err}` });
          }
        }
      }
    } catch (err) {
      console.error(err);
      setMessage({ type: 'error', text: 'Could not save the court date.' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this court date?')) return;
    const res = await fetch(`/api/court-dates/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) setDates((list) => list.filter((d) => d.id !== id));
  };

  const today = localToday();
  const upcoming = dates.filter((d) => d.date >= today && (d.status === 'scheduled' || d.status === 'continued'));
  const past = dates.filter((d) => !upcoming.includes(d)).reverse();
  const caseLabel = (id: string | null) => {
    const c = id ? cases.find((x) => x.id === id) : null;
    return c ? `${c.case_number} · ${c.court}` : null;
  };

  const renderDate = (d: CourtDate, isUpcoming: boolean) => (
    <div key={d.id} className={`bg-white border border-[#141414] p-6 flex flex-col md:flex-row gap-6 ${isUpcoming ? '' : 'opacity-70'}`}>
      <div className="flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h4 className="text-2xl font-serif italic">{d.title}</h4>
          <span className={`text-[10px] uppercase tracking-widest font-bold px-2 py-1 border ${isUpcoming ? 'border-[#141414] bg-[#141414] text-[#E4E3E0]' : 'border-[#141414]/30'}`}>
            {isUpcoming ? countdownLabel(d.date, today) : STATUS_LABELS[d.status]}
          </span>
        </div>
        <div className="font-bold">{formatDay(d.date)}</div>
        <div className="flex flex-wrap gap-4 text-sm opacity-80">
          {d.time && <span className="flex items-center gap-1"><Clock size={14} /> {formatTime(d.time)}</span>}
          <span className="flex items-center gap-1"><MapPin size={14} /> {d.court_name}{d.courtroom ? `, ${d.courtroom}` : ''}</span>
          {d.case_number && <span className="font-mono">Case #{d.case_number}</span>}
        </div>
        {caseLabel(d.legal_case_id) && (
          <div className="text-xs uppercase tracking-widest opacity-60">Linked case: {caseLabel(d.legal_case_id)}</div>
        )}
        {d.notes && <p className="text-sm whitespace-pre-wrap pt-2 border-t border-[#141414]/10">{d.notes}</p>}
      </div>
      <div className="flex md:flex-col gap-2 justify-end">
        <button onClick={() => openEdit(d)} className="p-3 border border-[#141414] hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors flex items-center justify-center gap-2 text-xs uppercase tracking-widest font-bold">
          <Edit2 size={14} /> Edit
        </button>
        <button onClick={() => remove(d.id)} className="p-3 border border-red-200 text-red-600 hover:bg-red-50 transition-colors flex items-center justify-center gap-2 text-xs uppercase tracking-widest font-bold">
          <Trash2 size={14} /> Delete
        </button>
      </div>
    </div>
  );

  const input = 'w-full border border-[#141414] p-3 focus:outline-none focus:ring-2 focus:ring-[#141414]/10 bg-white';
  const label = 'block text-xs uppercase tracking-widest font-bold mb-2';

  return (
    <section className="space-y-6" aria-labelledby="court-dates-heading">
      <div className="flex flex-wrap justify-between items-end gap-4 border-t border-[#141414]/20 pt-12">
        <div>
          <h3 id="court-dates-heading" className="text-4xl font-serif italic flex items-center gap-3">
            <CalendarClock size={32} /> Court Dates
          </h3>
          <p className="opacity-60 mt-2 max-w-2xl">
            Every appearance you have coming up, with a countdown. Missing court can mean a warrant, so double-check each date with the court or your attorney.
          </p>
        </div>
        {!showForm && (
          <button onClick={openNew} className="bg-[#141414] text-[#E4E3E0] p-4 text-xs uppercase tracking-widest font-bold hover:opacity-90 transition-opacity flex items-center gap-2">
            <Plus size={16} /> Add Court Date
          </button>
        )}
      </div>

      {message && (
        <div role={message.type === 'error' ? 'alert' : 'status'} className={`border p-4 text-sm ${message.type === 'error' ? 'border-red-600 text-red-700 bg-red-50' : 'border-[#141414]/30 bg-[#141414]/5'}`}>
          {message.text}
        </div>
      )}

      {showForm && (
        <div className="bg-white border border-[#141414] p-8 space-y-6">
          <div className="flex justify-between items-center border-b border-[#141414]/10 pb-4">
            <h4 className="font-serif italic text-2xl">{editingId ? 'Edit Court Date' : 'Add Court Date'}</h4>
            <button onClick={() => setShowForm(false)} className="opacity-60 hover:opacity-100" aria-label="Close court date form"><X size={24} /></button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label htmlFor="cd-title" className={label}>What is it?</label>
              <input id="cd-title" className={input} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Arraignment, Status hearing" maxLength={200} />
            </div>
            <div>
              <label htmlFor="cd-case" className={label}>Linked case (optional)</label>
              <select id="cd-case" className={input} value={form.legal_case_id} onChange={(e) => pickCase(e.target.value)}>
                <option value="">Not linked</option>
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>{c.case_number} · {c.court}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="cd-date" className={label}>Date</label>
              <input id="cd-date" type="date" className={input} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div>
              <label htmlFor="cd-time" className={label}>Time (optional)</label>
              <input id="cd-time" type="time" className={input} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </div>
            <div>
              <label htmlFor="cd-court" className={label}>Court</label>
              <input id="cd-court" className={input} value={form.court_name} onChange={(e) => setForm({ ...form, court_name: e.target.value })} placeholder="e.g. Denver County Court" maxLength={200} />
            </div>
            <div>
              <label htmlFor="cd-room" className={label}>Courtroom (optional)</label>
              <input id="cd-room" className={input} value={form.courtroom} onChange={(e) => setForm({ ...form, courtroom: e.target.value })} placeholder="e.g. Room 3F" maxLength={100} />
            </div>
            <div>
              <label htmlFor="cd-number" className={label}>Case number (optional)</label>
              <input id="cd-number" className={input} value={form.case_number} onChange={(e) => setForm({ ...form, case_number: e.target.value })} maxLength={100} />
            </div>
            <div>
              <label htmlFor="cd-status" className={label}>Status</label>
              <select id="cd-status" className={input} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as CourtDate['status'] })}>
                {(Object.keys(STATUS_LABELS) as CourtDate['status'][]).map((s) => (
                  <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                ))}
              </select>
            </div>
            <div className="col-span-full">
              <label htmlFor="cd-notes" className={label}>Notes</label>
              <textarea id="cd-notes" className={`${input} min-h-[90px]`} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="What to bring, who's driving, attorney's number..." maxLength={2000} />
            </div>
            <div className="col-span-full flex items-start gap-2">
              <input id="cd-sync" type="checkbox" checked={syncCalendar} onChange={(e) => setSyncCalendar(e.target.checked)} className="mt-1 h-4 w-4 accent-[#141414]" />
              <label htmlFor="cd-sync" className="text-xs uppercase tracking-wider font-semibold text-gray-700">Also add it to my Google Calendar</label>
            </div>
          </div>
          <div className="flex justify-end pt-6 border-t border-[#141414]/10">
            <button
              onClick={save}
              disabled={saving || !form.title.trim() || !form.date || !form.court_name.trim()}
              className="bg-[#141414] text-[#E4E3E0] px-8 py-4 text-xs uppercase tracking-widest font-bold hover:opacity-90 transition-opacity flex items-center gap-2 disabled:opacity-50"
            >
              <Save size={16} /> {saving ? 'Saving...' : 'Save Court Date'}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="opacity-60 font-mono text-sm">Loading court dates...</p>
      ) : dates.length === 0 ? (
        <div className="p-10 text-center border border-[#141414]/20 opacity-60 italic font-serif text-lg">No court dates logged yet.</div>
      ) : (
        <div className="space-y-8">
          {upcoming.length > 0 && <div className="space-y-4">{upcoming.map((d) => renderDate(d, true))}</div>}
          {past.length > 0 && (
            <div className="space-y-4">
              <h4 className="text-xs uppercase tracking-widest font-bold opacity-60">Past and closed</h4>
              {past.map((d) => renderDate(d, false))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
