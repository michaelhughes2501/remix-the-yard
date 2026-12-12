import React, { useEffect, useState } from 'react';
import { CalendarDays, MapPin, Users, Plus, Trash2, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../AuthContext';
import { YardMeetup } from '../types';
import SafetyActions from './SafetyActions';

// Public meetups members propose and join: coffee, workouts, sober socials, reentry
// circles, career mixers and first dates. Always somewhere public.

const CATEGORIES: { id: YardMeetup['category']; label: string }[] = [
  { id: 'coffee_fellowship', label: 'Coffee & fellowship' },
  { id: 'yard_workout', label: 'Workout' },
  { id: 'sober_social', label: 'Sober social' },
  { id: 'reentry_circle', label: 'Reentry circle' },
  { id: 'career_mixer', label: 'Career mixer' },
  { id: 'safe_date', label: 'First date (public place)' },
];
const label = (id: string) => CATEGORIES.find((c) => c.id === id)?.label || id;
const today = () => new Date().toISOString().slice(0, 10);

const SAFETY_TIPS = [
  'Meet somewhere public and busy, like a library, coffee shop or park in daylight.',
  'Tell someone you trust where you are going, or start a Safe Walk.',
  'Get yourself there and home. Keep your own ride or bus fare.',
  'Check your curfew and travel conditions before you RSVP.',
  'Report anyone who makes you feel unsafe, here or in person.',
];

export default function Meetups({ onOpenSafeWalk }: { onOpenSafeWalk?: () => void }) {
  const { token } = useAuth();
  const json = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const [meetups, setMeetups] = useState<YardMeetup[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ title: '', category: 'coffee_fellowship', description: '', location_name: '', address: '', city: '', state: '', meetup_date: today(), meetup_time: '10:00', max_attendees: 10 });

  const load = () =>
    fetch('/api/yard-meetups', { headers: json })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setMeetups(Array.isArray(d) ? d : []))
      .catch(() => {})
      .finally(() => setLoading(false));

  useEffect(() => { load(); }, [token]);

  const send = async (path: string, method: string, body?: unknown) => {
    const res = await fetch(path, { method, headers: json, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await send('/api/yard-meetups', 'POST', form);
      setShowForm(false);
      setMessage('Meetup posted. You are on the list as the host.');
      setForm({ ...form, title: '', description: '', location_name: '', address: '' });
      load();
    } catch (err: any) {
      setMessage(err.message);
    }
  };

  const rsvp = async (id: string) => {
    try {
      const d = await send(`/api/yard-meetups/${id}/rsvp`, 'POST');
      setMessage(d.status === 'rsvped' ? "You're on the list." : 'RSVP cancelled.');
      load();
    } catch (err: any) {
      setMessage(err.message);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Remove this meetup for everyone?')) return;
    try {
      await send(`/api/yard-meetups/${id}`, 'DELETE');
      load();
    } catch (err: any) {
      setMessage(err.message);
    }
  };

  const q = search.trim().toLowerCase();
  const shown = meetups.filter(
    (m) => (filter === 'all' || m.category === filter) && (!q || [m.title, m.city, m.state, m.location_name].some((v) => v?.toLowerCase().includes(q))),
  );

  const field = (key: keyof typeof form, text: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm">
      <span className="text-xs font-mono uppercase tracking-widest font-bold">{text}</span>
      <input {...props} value={form[key] as any} onChange={(e) => setForm({ ...form, [key]: props.type === 'number' ? Number(e.target.value) : e.target.value })} className="mt-1 w-full border border-[#141414] p-2.5" />
    </label>
  );

  return (
    <div className="space-y-8">
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-3">
          <h2 className="text-6xl font-serif italic tracking-tighter">Meetups</h2>
          <p className="text-xl opacity-60 max-w-2xl">Coffee, workouts, sober socials and first dates with people who get it. Always somewhere public.</p>
        </div>
        <button type="button" onClick={() => setShowForm((v) => !v)} className="px-6 py-3 bg-[#141414] text-[#E4E3E0] text-xs font-bold uppercase tracking-widest flex items-center gap-2 cursor-pointer">
          <Plus size={16} /> Propose a meetup
        </button>
      </header>

      <aside className="border-l-4 border-emerald-700 bg-emerald-50 p-4 space-y-2" aria-label="Meeting safely">
        <p className="text-xs font-mono uppercase tracking-widest font-bold flex items-center gap-2"><ShieldCheck size={14} /> Meeting safely</p>
        <ul className="text-sm list-disc pl-5 space-y-1">
          {SAFETY_TIPS.map((t) => <li key={t}>{t}</li>)}
        </ul>
        <p className="text-xs opacity-70">The Yard doesn't check venues or members. Members aren't background checked.</p>
        {onOpenSafeWalk && <button type="button" onClick={onOpenSafeWalk} className="text-xs font-bold uppercase tracking-widest underline cursor-pointer">Start a Safe Walk</button>}
      </aside>

      {message && (
        <div role="status" className="bg-[#141414] text-[#E4E3E0] px-4 py-3 text-sm flex justify-between gap-4">
          <span>{message}</span>
          <button type="button" onClick={() => setMessage(null)} aria-label="Dismiss" className="cursor-pointer"><X size={16} /></button>
        </div>
      )}

      {showForm && (
        <form onSubmit={create} className="bg-white border border-[#141414] p-6 space-y-4" aria-label="Propose a meetup">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {field('title', 'Title', { required: true, maxLength: 120, placeholder: 'Saturday coffee and a walk' })}
            <label className="block text-sm">
              <span className="text-xs font-mono uppercase tracking-widest font-bold">Kind of meetup</span>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="mt-1 w-full border border-[#141414] p-2.5 bg-white">
                {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            {field('location_name', 'Public place', { required: true, maxLength: 160, placeholder: 'Central Library, 2nd floor cafe' })}
            {field('address', 'Address (optional)', { maxLength: 200 })}
            {field('city', 'City', { required: true, maxLength: 80 })}
            {field('state', 'State', { required: true, maxLength: 40 })}
            {field('meetup_date', 'Date', { type: 'date', required: true, min: today() })}
            {field('meetup_time', 'Time', { type: 'time', required: true })}
            {field('max_attendees', 'Most people, you included', { type: 'number', min: 2, max: 100, required: true })}
          </div>
          <label className="block text-sm">
            <span className="text-xs font-mono uppercase tracking-widest font-bold">What's the plan? (optional)</span>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={2000} rows={3} className="mt-1 w-full border border-[#141414] p-2.5" />
          </label>
          <button type="submit" className="px-6 py-3 bg-[#141414] text-[#E4E3E0] text-xs font-bold uppercase tracking-widest cursor-pointer">Post meetup</button>
        </form>
      )}

      <div className="flex flex-col md:flex-row gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by city, place or title" aria-label="Search meetups" className="flex-1 border border-[#141414] p-2.5 bg-white" />
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Kind of meetup" className="border border-[#141414] p-2.5 bg-white">
          <option value="all">All kinds</option>
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </div>

      {loading ? (
        <p className="font-serif italic opacity-60">Loading meetups...</p>
      ) : shown.length === 0 ? (
        <div className="bg-white border border-[#141414] p-10 text-center font-serif italic opacity-70">No upcoming meetups here yet. Propose one.</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {shown.map((m) => {
            const full = !m.is_rsvped && m.attendee_count >= m.max_attendees;
            return (
              <article key={m.id} className="bg-white border border-[#141414] p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-[10px] font-mono uppercase tracking-widest font-bold bg-[#141414]/5 px-2 py-1">{label(m.category)}</span>
                    {!m.is_mine && <SafetyActions targetType="meetup" targetId={m.id} reportedUserId={m.creator_id} userName={m.creator_name} className="p-1.5" onBlocked={() => load()} />}
                  </div>
                  <h3 className="text-2xl font-serif italic">{m.title}</h3>
                  <p className="text-sm flex items-center gap-1.5"><CalendarDays size={14} /> {new Date(`${m.meetup_date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} at {m.meetup_time}</p>
                  <p className="text-sm flex items-center gap-1.5"><MapPin size={14} /> {m.location_name}, {m.city}, {m.state}</p>
                  {m.description && <p className="text-sm opacity-80">{m.description}</p>}
                  <p className="text-xs opacity-60 flex items-center gap-1.5"><Users size={12} /> {m.attendee_count} of {m.max_attendees} going · hosted by {m.creator_name}</p>
                </div>
                <div className="flex items-center gap-3">
                  <button type="button" disabled={full || m.is_mine} onClick={() => rsvp(m.id)} className={`px-4 py-2 text-xs font-bold uppercase tracking-widest cursor-pointer disabled:opacity-40 ${m.is_rsvped ? 'border border-[#141414]' : 'bg-[#141414] text-[#E4E3E0]'}`}>
                    {m.is_rsvped ? (m.is_mine ? "You're hosting" : 'Cancel RSVP') : full ? 'Full' : "I'm going"}
                  </button>
                  {m.is_mine && (
                    <button type="button" onClick={() => remove(m.id)} className="text-xs font-bold uppercase tracking-widest text-red-700 flex items-center gap-1 cursor-pointer">
                      <Trash2 size={14} /> Remove
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
