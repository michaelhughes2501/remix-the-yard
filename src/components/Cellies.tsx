import React, { useEffect, useState } from 'react';
import { useAuth } from '../AuthContext';
import { Users } from 'lucide-react';

// Cellies: members who connected with you and whom you connected with back.
// Folded in from felonapp, where respect given and received were counted too.

type Cellie = { id: string; name: string; avatar_url: string | null; bio: string | null; location: string | null; is_mentor: boolean };
type CelliesResponse = { cellies: Cellie[]; respectGiven: number; respectReceived: number };

export default function Cellies() {
  const { token } = useAuth();
  const [data, setData] = useState<CelliesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch('/api/cellies', { headers: { Authorization: `Bearer ${token}` } })
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not load your cellies.');
        return res.json();
      })
      .then((json) => { if (!cancelled) setData(json); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [token]);

  return (
    <section className="border border-[#141414] p-6 space-y-4" aria-labelledby="cellies-heading">
      <div className="flex items-center gap-2">
        <Users size={18} aria-hidden="true" />
        <h3 id="cellies-heading" className="text-xl font-serif italic">My Cellies</h3>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="text-sm opacity-60">Loading…</p>}
      {data && (
        <>
          <p className="text-xs uppercase tracking-widest opacity-60">
            Respect given: {data.respectGiven} · Respect received: {data.respectReceived}
          </p>
          {data.cellies.length === 0 ? (
            <p className="text-sm opacity-70">No cellies yet. When you and another member both connect, you show up here for each other.</p>
          ) : (
            <ul className="divide-y divide-[#141414]/10">
              {data.cellies.map((c) => (
                <li key={c.id} className="py-3 flex items-center gap-3">
                  {c.avatar_url ? (
                    <img src={c.avatar_url} alt="" className="w-10 h-10 object-cover rounded-full" />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-[#141414]/10" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <p className="font-bold truncate">{c.name}{c.is_mentor ? ' · Mentor' : ''}</p>
                    {c.location && <p className="text-xs opacity-60 truncate">{c.location}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
