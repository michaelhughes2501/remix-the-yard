import React, { useEffect, useState } from 'react';
import { Ban, Trash2, ShieldCheck } from 'lucide-react';
import { useAuth } from '../AuthContext';
import { LegalLinks } from './LegalPages';

// Profile section: blocked members, the legal pages and self-service account deletion.
export default function SafetyAndAccount() {
  const { token, logout } = useAuth();
  const [blocked, setBlocked] = useState<{ id: string; name: string }[]>([]);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const auth = { Authorization: `Bearer ${token}` };

  const loadBlocked = () => {
    fetch('/api/blocks', { headers: auth })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setBlocked(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  };
  useEffect(loadBlocked, [token]);

  const unblock = async (id: string) => {
    await fetch(`/api/blocks/${encodeURIComponent(id)}`, { method: 'DELETE', headers: auth }).catch(() => {});
    loadBlocked();
  };

  const deleteAccount = async () => {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch('/api/account', {
        method: 'DELETE',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not delete your account. Please try again.');
      await logout();
    } catch (err: any) {
      setError(err.message);
      setDeleting(false);
    }
  };

  return (
    <section className="bg-white border border-[#141414] p-8 space-y-8" aria-labelledby="safety-account-title">
      <div className="flex items-center gap-3">
        <ShieldCheck size={22} aria-hidden="true" />
        <h3 id="safety-account-title" className="text-3xl font-serif italic">Safety and account</h3>
      </div>

      <div className="space-y-3">
        <h4 className="text-xs font-mono uppercase tracking-widest font-bold">Blocked members</h4>
        {blocked.length === 0 ? (
          <p className="text-sm opacity-60">You haven't blocked anyone. Use the flag on a member or conversation to report or block.</p>
        ) : (
          <ul className="divide-y divide-[#141414]/10 border border-[#141414]/10">
            {blocked.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="flex items-center gap-2 text-sm"><Ban size={14} className="opacity-50" aria-hidden="true" /> {b.name}</span>
                <button type="button" onClick={() => unblock(b.id)} className="text-xs uppercase tracking-widest font-bold hover:underline cursor-pointer">Unblock</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h4 className="text-xs font-mono uppercase tracking-widest font-bold">Policies</h4>
        <LegalLinks className="text-sm" />
      </div>

      <div className="space-y-3 border-t border-[#141414]/10 pt-6">
        <h4 className="text-xs font-mono uppercase tracking-widest font-bold text-red-700">Delete my account</h4>
        <p className="text-sm opacity-70 max-w-xl">
          This deletes your profile, kites, posts, stories, journal, case tracker, Vault files and connections right away. It can't be undone.
        </p>
        <label className="block text-sm max-w-sm">
          Type <strong>DELETE</strong> to confirm
          <input
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            className="mt-1 w-full border border-[#141414]/30 p-2.5 text-sm"
            autoComplete="off"
            aria-describedby={error ? 'delete-account-error' : undefined}
          />
        </label>
        {error && <p id="delete-account-error" className="text-sm text-red-700" role="alert">{error}</p>}
        <button
          type="button"
          onClick={deleteAccount}
          disabled={confirmText !== 'DELETE' || deleting}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-red-700 text-white text-xs font-bold uppercase tracking-widest disabled:opacity-40 cursor-pointer"
        >
          <Trash2 size={14} aria-hidden="true" /> {deleting ? 'Deleting...' : 'Delete my account'}
        </button>
      </div>
    </section>
  );
}
