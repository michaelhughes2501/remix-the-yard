import React, { useState } from 'react';
import { Flag, Ban, X } from 'lucide-react';
import { useAuth } from '../AuthContext';

// Report and block, for members, kites, posts, calls and AI replies (Google Play requires both).
export type ReportTarget = 'member' | 'kite' | 'thread' | 'reply' | 'video_call' | 'story' | 'meetup' | 'ai_reply';

const REASONS: { id: string; label: string }[] = [
  { id: 'harassment', label: 'Harassment or bullying' },
  { id: 'threats', label: 'Threats or violence' },
  { id: 'hate', label: 'Hate speech' },
  { id: 'sexual_content', label: 'Sexual content' },
  { id: 'scam', label: 'Scam or asking for money' },
  { id: 'spam', label: 'Spam' },
  { id: 'underage', label: 'May be under 18' },
  { id: 'impersonation', label: 'Pretending to be someone else' },
  { id: 'self_harm', label: 'Self-harm or suicide' },
  { id: 'other', label: 'Something else' },
];

const AI_REASONS = [
  { id: 'harmful_ai_reply', label: 'Harmful, unsafe or wrong advice' },
  { id: 'hate', label: 'Offensive or hateful' },
  { id: 'sexual_content', label: 'Sexual content' },
  { id: 'other', label: 'Something else' },
];

interface Props {
  targetType: ReportTarget;
  targetId?: string;
  reportedUserId?: string;
  userName?: string;
  /** For AI replies: the reply being reported. */
  quotedText?: string;
  /** Called after the member blocks someone, so the screen can drop them. */
  onBlocked?: (userId: string) => void;
  variant?: 'icon' | 'link';
  className?: string;
}

export default function SafetyActions({ targetType, targetId, reportedUserId, userName, quotedText, onBlocked, variant = 'icon', className = '' }: Props) {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isAi = targetType === 'ai_reply';
  const canBlock = !isAi && !!reportedUserId;
  const who = userName || 'this member';

  const close = () => {
    setOpen(false);
    setReason('');
    setDetails('');
    setAlsoBlock(false);
    setDone(null);
    setError(null);
  };

  const send = async (path: string, body: unknown) => {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  };

  const submitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) return setError('Please pick a reason.');
    setBusy(true);
    setError(null);
    try {
      const text = isAi ? `${details ? details + '\n\n' : ''}AI reply: ${quotedText || ''}` : details || undefined;
      await send('/api/reports', { targetType, targetId, reportedUserId, reason, details: text, block: canBlock && alsoBlock });
      if (canBlock && alsoBlock && reportedUserId) onBlocked?.(reportedUserId);
      setDone(canBlock && alsoBlock ? `Thanks. We got your report and blocked ${who}.` : 'Thanks. Our moderators will review your report.');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const blockOnly = async () => {
    if (!reportedUserId) return;
    setBusy(true);
    setError(null);
    try {
      await send('/api/blocks', { userId: reportedUserId });
      onBlocked?.(reportedUserId);
      setDone(`${who} is blocked. You won't see each other or be able to message or call. You can unblock in your profile.`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const reasons = isAi ? AI_REASONS : REASONS;
  const label = isAi ? 'Report this reply' : canBlock ? `Report or block ${who}` : 'Report';

  return (
    <>
      {variant === 'link' ? (
        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(true); }} className={`inline-flex items-center gap-1 text-[11px] text-[#74695E] hover:text-[#984B27] underline-offset-2 hover:underline cursor-pointer ${className}`}>
          <Flag size={11} aria-hidden="true" /> {label}
        </button>
      ) : (
        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(true); }} title={label} aria-label={label} className={`p-2 rounded-full border border-current/30 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer ${className}`}>
          <Flag size={16} aria-hidden="true" />
        </button>
      )}

      {open && (
        <div className="fixed inset-0 z-[200] bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="safety-title" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) close(); }}>
          <div className="w-full max-w-md bg-[#F6F2EB] text-[#261F1A] rounded-2xl border border-[#D6CCC0] shadow-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <h2 id="safety-title" className="font-serif text-2xl">{label}</h2>
              <button type="button" onClick={close} aria-label="Close" className="p-1 rounded-full hover:bg-[#261F1A]/10 cursor-pointer"><X size={18} /></button>
            </div>

            {done ? (
              <div className="space-y-4">
                <p className="text-sm leading-relaxed">{done}</p>
                <p className="text-xs text-[#74695E]">If someone is in danger right now, call 911. For a mental health crisis, call or text 988.</p>
                <button type="button" onClick={close} className="w-full py-2.5 rounded-xl bg-[#261F1A] text-[#F6F2EB] text-sm font-semibold cursor-pointer">Done</button>
              </div>
            ) : (
              <form onSubmit={submitReport} className="space-y-4">
                {isAi && quotedText && (
                  <blockquote className="text-xs text-[#3D342C] bg-white/70 border-l-2 border-[#984B27] p-3 max-h-28 overflow-auto whitespace-pre-wrap">{quotedText.slice(0, 600)}</blockquote>
                )}
                <fieldset className="space-y-1.5">
                  <legend className="text-sm font-semibold mb-1">What's wrong?</legend>
                  {reasons.map((r) => (
                    <label key={r.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input type="radio" name="reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} className="accent-[#261F1A]" />
                      {r.label}
                    </label>
                  ))}
                </fieldset>
                <label className="block text-sm">
                  <span className="font-semibold">Anything else we should know?</span> <span className="text-[#74695E]">(optional)</span>
                  <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1500} rows={3} className="mt-1 w-full rounded-xl border border-[#D6CCC0] bg-white p-2.5 text-sm" />
                </label>
                {canBlock && (
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} className="accent-[#261F1A]" />
                    Also block {who}
                  </label>
                )}
                {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
                <div className="flex flex-col sm:flex-row gap-2">
                  <button type="submit" disabled={busy} className="flex-1 py-2.5 rounded-xl bg-[#261F1A] text-[#F6F2EB] text-sm font-semibold disabled:opacity-50 cursor-pointer">Send report</button>
                  {canBlock && (
                    <button type="button" onClick={blockOnly} disabled={busy} className="flex-1 py-2.5 rounded-xl border border-red-700 text-red-700 text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer">
                      <Ban size={15} aria-hidden="true" /> Block only
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
