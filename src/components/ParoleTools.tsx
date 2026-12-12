import React, { useEffect, useState } from 'react';
import { useAuth } from '../AuthContext';
import { ParoleOfficer } from '../types';
import ParoleComplianceModule from './ParoleComplianceModule';

// Parole officers, check-in dates and the daily testing (UA) log, all private to the member.
export default function ParoleTools() {
  const { token } = useAuth();
  const [officers, setOfficers] = useState<ParoleOfficer[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const loadOfficers = () =>
    fetch('/api/parole-officers', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setOfficers(Array.isArray(d) ? d : []))
      .catch(() => {});

  useEffect(() => { loadOfficers(); }, [token]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  };

  return (
    <div className="space-y-6">
      <p className="text-sm opacity-70 max-w-3xl">
        Only you can see what you keep here. It is a personal record, not a report to your officer, and your officer's instructions always come first.
      </p>
      <ParoleComplianceModule officers={officers} onRefreshOfficers={loadOfficers} showToast={showToast} />
      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-[#141414] text-[#E4E3E0] px-5 py-3 text-sm shadow-lg">{toast}</div>
      )}
    </div>
  );
}
