import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../AuthContext';

// Every member confirms they are 18 or older and accepts the terms before using The Yard.
export default function AgreementsGate() {
  const { user, token, updateUser, logout } = useAuth();
  const [adult, setAdult] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The older password sign-in returns the member without this flag, so ask once.
  useEffect(() => {
    if (!user || !token || user.agreements_needed !== undefined) return;
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => d.user && updateUser({ agreements_needed: d.user.agreements_needed }))
      .catch(() => {});
  }, [user, token]);

  if (!user || user.agreements_needed !== true) return null;

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/me/agreements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ adult: true, terms: true }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Please try again.');
      updateUser({ agreements_needed: false });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[300] bg-[#261F1A]/80 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="agreements-title">
      <div className="w-full max-w-md bg-[#F6F2EB] text-[#261F1A] rounded-2xl border border-[#D6CCC0] shadow-xl p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#261F1A] text-[#F6F2EB] flex items-center justify-center"><ShieldCheck size={20} /></div>
          <h2 id="agreements-title" className="font-serif text-2xl">Before you join The Yard</h2>
        </div>
        <p className="text-sm leading-relaxed text-[#3D342C]">
          The Yard is a community for adults. Members message, meet and video call each other, so we ask everyone to confirm two things.
        </p>
        <label className="flex items-start gap-3 text-sm cursor-pointer">
          <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} className="mt-0.5 accent-[#261F1A]" />
          <span>I am 18 or older.</span>
        </label>
        <label className="flex items-start gap-3 text-sm cursor-pointer">
          <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 accent-[#261F1A]" />
          <span>
            I accept the <a href="/terms" target="_blank" rel="noopener" className="underline">Terms and community rules</a> and the{' '}
            <a href="/privacy" target="_blank" rel="noopener" className="underline">Privacy Policy</a>.
          </span>
        </label>
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        <div className="flex flex-col gap-2">
          <button type="button" onClick={accept} disabled={!adult || !terms || busy} className="w-full py-3 rounded-xl bg-[#261F1A] text-[#F6F2EB] text-sm font-semibold disabled:opacity-40 cursor-pointer">
            Continue
          </button>
          <button type="button" onClick={logout} className="w-full py-2 text-sm text-[#74695E] hover:text-[#261F1A] cursor-pointer">Sign out</button>
        </div>
      </div>
    </div>
  );
}
