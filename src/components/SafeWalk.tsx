import React, { useEffect, useRef, useState } from 'react';
import { Footprints, MapPin, Clock, ShieldAlert, CheckCircle2, Plus, Eye, Phone, X } from 'lucide-react';
import { useAuth } from '../AuthContext';
import { SafeWalkSession } from '../types';

// Safe Walk: share a trip with one trusted connection (or the moderators) until you
// arrive. Your location is shared only while a walk is running and only if you allow it.

const LOCATION_EVERY_MS = 30_000;

function mapsLink(lat?: number | null, lng?: number | null) {
  return lat != null && lng != null ? `https://www.google.com/maps?q=${lat},${lng}` : null;
}

function minutesLeft(s: SafeWalkSession) {
  const due = Date.parse(s.started_at) + s.eta_minutes * 60_000;
  return Math.round((due - Date.now()) / 60_000);
}

function getPosition(): Promise<{ lat: number; lng: number } | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 },
    ),
  );
}

export default function SafeWalk() {
  const { token } = useAuth();
  const auth = { Authorization: `Bearer ${token}` };
  const json = { ...auth, 'Content-Type': 'application/json' };

  const [current, setCurrent] = useState<SafeWalkSession | null>(null);
  const [watching, setWatching] = useState<SafeWalkSession[]>([]);
  const [history, setHistory] = useState<SafeWalkSession[]>([]);
  const [contacts, setContacts] = useState<{ id: string; name: string }[]>([]);
  const [destination, setDestination] = useState('');
  const [eta, setEta] = useState(20);
  const [contactId, setContactId] = useState('');
  const [shareLocation, setShareLocation] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const timer = useRef<number | null>(null);

  const load = async () => {
    const [c, w, h, k] = await Promise.all([
      fetch('/api/safe-walk/current', { headers: auth }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/safe-walk/monitoring', { headers: auth }).then((r) => (r.ok ? r.json() : [])),
      fetch('/api/safe-walk/history', { headers: auth }).then((r) => (r.ok ? r.json() : [])),
      fetch('/api/safe-walk/contacts', { headers: auth }).then((r) => (r.ok ? r.json() : [])),
    ]).catch(() => [null, [], [], []]);
    setCurrent(c);
    setWatching(Array.isArray(w) ? w : []);
    setHistory(Array.isArray(h) ? h : []);
    setContacts(Array.isArray(k) ? k : []);
  };

  useEffect(() => {
    load();
    const refresh = window.setInterval(load, 60_000);
    const clock = window.setInterval(() => setTick((t) => t + 1), 30_000);
    return () => {
      window.clearInterval(refresh);
      window.clearInterval(clock);
    };
  }, [token]);

  // While a walk runs and sharing is on, send the location every 30 seconds.
  useEffect(() => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    if (!current || !shareLocation || !['active', 'alert'].includes(current.status)) return;
    const send = async () => {
      const pos = await getPosition();
      if (pos) await fetch(`/api/safe-walk/${current.id}/location`, { method: 'PUT', headers: json, body: JSON.stringify(pos) }).catch(() => {});
    };
    timer.current = window.setInterval(send, LOCATION_EVERY_MS);
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
  }, [current?.id, current?.status, shareLocation]);

  const act = async (path: string, method: string, body?: unknown, done?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(path, { method, headers: json, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
      if (done) setMessage(done);
      await load();
    } catch (err: any) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    const pos = shareLocation ? await getPosition() : null;
    await act('/api/safe-walk/start', 'POST', { destination, eta_minutes: eta, contact_id: contactId || undefined, ...(pos || {}) }, 'Safe Walk started. Your contact has been told.');
    setDestination('');
  };

  const alertNow = async () => {
    if (!current) return;
    const pos = await getPosition();
    await act(`/api/safe-walk/${current.id}/alert`, 'POST', { ...(pos || {}) }, 'Help request sent to your contact and the moderators. If you are in danger, call 911 now.');
  };

  const left = current ? minutesLeft(current) : 0;

  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <h2 className="text-6xl font-serif italic tracking-tighter flex items-center gap-3"><Footprints size={44} aria-hidden="true" /> Safe Walk</h2>
        <p className="text-xl opacity-60 max-w-2xl">
          Heading somewhere and want someone to know? Pick a trusted connection or the moderators. They see where you're going and when you should arrive, until you mark yourself safe.
        </p>
        <p className="text-sm font-bold text-red-800 flex items-center gap-2">
          <Phone size={14} aria-hidden="true" /> Safe Walk is not an emergency service. If you're in danger, call <a href="tel:911" className="underline">911</a>.
        </p>
      </header>

      {message && (
        <div role="status" className="bg-[#141414] text-[#E4E3E0] px-4 py-3 text-sm flex justify-between gap-4">
          <span>{message}</span>
          <button type="button" onClick={() => setMessage(null)} aria-label="Dismiss" className="cursor-pointer"><X size={16} /></button>
        </div>
      )}

      {current ? (
        <section className={`border-2 p-6 space-y-5 ${current.status === 'alert' ? 'border-red-700 bg-red-50' : 'border-[#141414] bg-white'}`} aria-label="Your Safe Walk">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-mono uppercase tracking-widest opacity-60">{current.status === 'alert' ? 'Help requested' : 'Walk in progress'}</p>
              <h3 className="text-3xl font-serif italic">To {current.destination}</h3>
              <p className="text-sm opacity-70">Watched by {current.contact_name}</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-mono uppercase tracking-widest opacity-60 flex items-center gap-1 justify-end"><Clock size={12} /> Expected</p>
              <p className={`text-2xl font-mono font-bold ${left < 0 ? 'text-red-700' : ''}`}>{left >= 0 ? `${left} min left` : `${-left} min late`}</p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={shareLocation} onChange={(e) => setShareLocation(e.target.checked)} className="accent-[#141414]" />
            Share my location with {current.contact_name} every 30 seconds while this walk runs
          </label>
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={busy} onClick={() => act(`/api/safe-walk/${current.id}/arrive`, 'PUT', undefined, "Marked safe. We've told your contact.")} className="px-5 py-3 bg-emerald-700 text-white text-xs font-bold uppercase tracking-widest flex items-center gap-2 cursor-pointer disabled:opacity-50">
              <CheckCircle2 size={16} /> I'm here safe
            </button>
            <button type="button" disabled={busy} onClick={() => act(`/api/safe-walk/${current.id}/extend`, 'PUT', { minutes: 15 }, 'Added 15 minutes.')} className="px-5 py-3 border border-[#141414] text-xs font-bold uppercase tracking-widest flex items-center gap-2 cursor-pointer disabled:opacity-50">
              <Plus size={16} /> 15 more minutes
            </button>
            <button type="button" disabled={busy} onClick={alertNow} className="px-5 py-3 bg-red-700 text-white text-xs font-bold uppercase tracking-widest flex items-center gap-2 cursor-pointer disabled:opacity-50">
              <ShieldAlert size={16} /> I need help
            </button>
            <button type="button" disabled={busy} onClick={() => act(`/api/safe-walk/${current.id}/cancel`, 'PUT', undefined, 'Walk ended.')} className="px-5 py-3 text-xs font-bold uppercase tracking-widest opacity-60 hover:opacity-100 cursor-pointer">
              End without arriving
            </button>
          </div>
        </section>
      ) : (
        <form onSubmit={start} className="bg-white border border-[#141414] p-6 space-y-4" aria-label="Start a Safe Walk">
          <h3 className="text-2xl font-serif italic">Start a walk</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block text-sm md:col-span-2">
              <span className="text-xs font-mono uppercase tracking-widest font-bold">Where are you going?</span>
              <input required value={destination} onChange={(e) => setDestination(e.target.value)} maxLength={200} placeholder="Home, work, the bus stop on 16th..." className="mt-1 w-full border border-[#141414] p-2.5" />
            </label>
            <label className="block text-sm">
              <span className="text-xs font-mono uppercase tracking-widest font-bold">Minutes to get there</span>
              <input type="number" min={1} max={720} required value={eta} onChange={(e) => setEta(Number(e.target.value))} className="mt-1 w-full border border-[#141414] p-2.5" />
            </label>
          </div>
          <label className="block text-sm">
            <span className="text-xs font-mono uppercase tracking-widest font-bold">Who should watch over you?</span>
            <select value={contactId} onChange={(e) => setContactId(e.target.value)} className="mt-1 w-full border border-[#141414] p-2.5 bg-white">
              <option value="">The Yard moderators</option>
              {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {contacts.length === 0 && <span className="text-xs opacity-60">Connect with members in The Yard to pick one of them here.</span>}
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={shareLocation} onChange={(e) => setShareLocation(e.target.checked)} className="accent-[#141414]" />
            Share my location while the walk runs (your phone will ask first)
          </label>
          <button type="submit" disabled={busy} className="px-6 py-3 bg-[#141414] text-[#E4E3E0] text-xs font-bold uppercase tracking-widest flex items-center gap-2 cursor-pointer disabled:opacity-50">
            <Footprints size={16} /> Start Safe Walk
          </button>
        </form>
      )}

      <section className="space-y-3" aria-label="Walks you're watching">
        <h3 className="text-2xl font-serif italic flex items-center gap-2"><Eye size={20} /> Walks you're watching</h3>
        {watching.length === 0 ? (
          <p className="text-sm opacity-60">No one has asked you to watch a walk right now.</p>
        ) : (
          watching.map((w) => {
            const link = mapsLink(w.current_lat, w.current_lng);
            const late = minutesLeft(w) < 0;
            return (
              <div key={w.id} className={`border p-4 flex flex-wrap justify-between gap-3 ${w.status === 'alert' ? 'border-red-700 bg-red-50' : 'border-[#141414] bg-white'}`}>
                <div>
                  <p className="font-bold">{w.user_name} → {w.destination}</p>
                  <p className="text-xs opacity-70">
                    {w.status === 'alert' ? `Asked for help${w.alert_notes ? `: ${w.alert_notes}` : ''}` : late ? `${-minutesLeft(w)} min past their expected time` : `Expected in ${minutesLeft(w)} min`}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs font-bold uppercase tracking-widest">
                  {link && <a href={link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 underline"><MapPin size={14} /> Last location</a>}
                  {w.status === 'alert' && <a href="tel:911" className="text-red-700 underline">Call 911</a>}
                </div>
              </div>
            );
          })
        )}
      </section>

      {history.length > 0 && (
        <section className="space-y-2" aria-label="Past walks">
          <h3 className="text-xs font-mono uppercase tracking-widest font-bold opacity-70">Past walks</h3>
          <ul className="text-sm divide-y divide-[#141414]/10 border border-[#141414]/10 bg-white">
            {history.map((h) => (
              <li key={h.id} className="px-4 py-2 flex justify-between gap-3">
                <span>{h.destination} · {h.contact_name}</span>
                <span className="opacity-60">{h.status === 'arrived' ? 'Arrived' : 'Ended'} · {new Date(h.started_at).toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
