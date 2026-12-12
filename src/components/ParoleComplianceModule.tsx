import React, { useState, useEffect } from 'react';
import {
  Shield, Badge, PhoneCall, Calendar, Clock, TestTube, Plus, Trash2,
  CheckCircle2, AlertTriangle, FileText, MapPin, X, ExternalLink, Info
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { ParoleOfficer, ParoleCheckIn, UATestLog } from '../types';
import ConfirmationDialog from './ConfirmationDialog';

interface ParoleComplianceModuleProps {
  officers: ParoleOfficer[];
  onRefreshOfficers: () => void;
  showToast: (msg: string) => void;
}

// General tips only. Testing programs differ by state and agency, and the member's
// officer and testing site set the actual rules.
const RMOMS_PROCEDURES = [
  {
    title: '1. Call in every day',
    content:
      'Most testing programs ask you to call a hotline or check a portal every day, weekends and holidays included, to hear whether your color or group is up. Log each call below so you have your own dated record.'
  },
  {
    title: '2. Go the same day, with ID',
    content:
      'When your color is called, programs usually expect you at a collection site before it closes that day. Bring the ID your program asks for, and any fee or voucher it uses.'
  },
  {
    title: "3. If you can't give a sample right away",
    content:
      "Tell the collector and ask what their rules are. Many sites treat leaving before you give a sample as a refusal, so don't walk out without checking with them."
  },
  {
    title: '4. Prescriptions and over-the-counter products',
    content:
      'Tell your officer and the testing site about every prescription before you test, and ask them which products to avoid. Some foods and cold medicines can affect screening tests.'
  },
  {
    title: '5. If you think a result is wrong',
    content:
      "Quick screens can be confirmed by a lab test. If you didn't use anything, ask in writing for a confirmation test and tell your officer the same day."
  }
];

export default function ParoleComplianceModule({
  officers,
  onRefreshOfficers,
  showToast
}: ParoleComplianceModuleProps) {
  const { token } = useAuth();

  // Sub-section tab
  const [subTab, setSubTab] = useState<'overview' | 'checkins' | 'ua_rmoms'>('overview');

  // Add Officer Form State
  const [showAddPO, setShowAddPO] = useState(false);
  const [poName, setPoName] = useState('');
  const [poAgency, setPoAgency] = useState('');
  const [poPhone, setPoPhone] = useState('');
  const [poDistrict, setPoDistrict] = useState('');
  const [poEmail, setPoEmail] = useState('');
  const [poParoleNumber, setPoParoleNumber] = useState('');
  const [poSupervisionLevel, setPoSupervisionLevel] = useState('Standard');
  const [poCurfewTime, setPoCurfewTime] = useState('22:00');
  const [poTravelRestrictions, setPoTravelRestrictions] = useState('County / Judicial District only without written travel pass');
  const [officerToDelete, setOfficerToDelete] = useState<ParoleOfficer | null>(null);

  // Scheduled Check-ins State
  const [checkins, setCheckins] = useState<ParoleCheckIn[]>([]);
  const [showAddCheckin, setShowAddCheckin] = useState(false);
  const [checkinDate, setCheckinDate] = useState('');
  const [checkinTime, setCheckinTime] = useState('09:00');
  const [checkinOfficerName, setCheckinOfficerName] = useState('');
  const [checkinLocation, setCheckinLocation] = useState('');
  const [checkinType, setCheckinType] = useState<ParoleCheckIn['checkin_type']>('in_person');
  const [checkinNotes, setCheckinNotes] = useState('');

  // UA / RMOMS Logs State
  const [uaLogs, setUaLogs] = useState<UATestLog[]>([]);
  const [showAddUa, setShowAddUa] = useState(false);
  const [uaCallDate, setUaCallDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [uaColor, setUaColor] = useState('Blue');
  const [uaWasCalled, setUaWasCalled] = useState(false);
  const [uaLocation, setUaLocation] = useState('');
  const [uaWindow, setUaWindow] = useState('7:00 AM - 6:00 PM');
  const [uaStatus, setUaStatus] = useState<UATestLog['status']>('no_test_required');
  const [uaNotes, setUaNotes] = useState('');

  useEffect(() => {
    if (token) {
      fetchCheckins();
      fetchUaLogs();
    }
  }, [token]);

  const fetchCheckins = async () => {
    try {
      const res = await fetch('/api/parole-checkins', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setCheckins(data);
      }
    } catch (err) {
      console.error('Error fetching parole check-ins:', err);
    }
  };

  const fetchUaLogs = async () => {
    try {
      const res = await fetch('/api/ua-logs', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setUaLogs(data);
      }
    } catch (err) {
      console.error('Error fetching UA logs:', err);
    }
  };

  const handleCreateOfficer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/parole-officers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          name: poName,
          agency: poAgency,
          phone: poPhone,
          district: poDistrict,
          email: poEmail,
          parole_number: poParoleNumber,
          supervision_level: poSupervisionLevel,
          curfew_time: poCurfewTime,
          travel_restrictions: poTravelRestrictions
        })
      });
      if (res.ok) {
        showToast('Parole officer & DOC supervision number saved!');
        setShowAddPO(false);
        setPoName('');
        setPoAgency('');
        setPoPhone('');
        setPoDistrict('');
        setPoEmail('');
        setPoParoleNumber('');
        onRefreshOfficers();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleConfirmDeleteOfficer = async () => {
    if (!officerToDelete) return;
    try {
      const res = await fetch(`/api/parole-officers/${officerToDelete.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('Parole officer removed.');
        onRefreshOfficers();
      }
    } catch (err) {
      console.error(err);
    } finally {
      setOfficerToDelete(null);
    }
  };

  const handleCreateCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/parole-checkins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          officer_name: checkinOfficerName || officers[0]?.name || 'Assigned Parole Officer',
          checkin_date: checkinDate,
          checkin_time: checkinTime,
          location: checkinLocation,
          checkin_type: checkinType,
          status: 'scheduled',
          notes: checkinNotes
        })
      });
      if (res.ok) {
        showToast('Parole check-in scheduled!');
        setShowAddCheckin(false);
        setCheckinDate('');
        setCheckinLocation('');
        setCheckinNotes('');
        fetchCheckins();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleCheckinStatus = async (checkin: ParoleCheckIn) => {
    const nextStatus = checkin.status === 'completed' ? 'scheduled' : 'completed';
    try {
      const res = await fetch(`/api/parole-checkins/${checkin.id}/status`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: nextStatus })
      });
      if (res.ok) {
        showToast(nextStatus === 'completed' ? 'Check-in marked completed!' : 'Check-in reopened.');
        fetchCheckins();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteCheckin = async (id: string) => {
    try {
      const res = await fetch(`/api/parole-checkins/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('Check-in entry deleted.');
        fetchCheckins();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreateUaLog = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/ua-logs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          call_date: uaCallDate,
          color_assigned: uaColor,
          was_called: uaWasCalled,
          test_location: uaLocation,
          testing_window: uaWindow,
          status: uaWasCalled ? (uaStatus === 'no_test_required' ? 'completed_clean' : uaStatus) : 'no_test_required',
          notes: uaNotes
        })
      });
      if (res.ok) {
        showToast('UA / RMOMS daily check-in logged!');
        setShowAddUa(false);
        setUaNotes('');
        fetchUaLogs();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteUaLog = async (id: string) => {
    try {
      const res = await fetch(`/api/ua-logs/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('UA log deleted.');
        fetchUaLogs();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const buildGoogleCalendarUrl = (checkin: ParoleCheckIn) => {
    const dateClean = checkin.checkin_date.replace(/-/g, '');
    const timeClean = (checkin.checkin_time || '09:00').replace(':', '') + '00';
    const title = encodeURIComponent(`Parole Check-In (${checkin.officer_name || 'Supervision'})`);
    const details = encodeURIComponent(`Type: ${checkin.checkin_type.toUpperCase()}\nNotes: ${checkin.notes || 'Bring Parole ID & paystubs'}`);
    const location = encodeURIComponent(checkin.location);
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${dateClean}T${timeClean}/${dateClean}T${timeClean}&details=${details}&location=${location}`;
  };

  return (
    <div className="space-y-8">
      {/* Banner & Module Navigation */}
      <div className="bg-[#141414] text-[#E4E3E0] p-8 border border-[#141414] shadow-[6px_6px_0px_0px_rgba(20,20,20,1)]">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-amber-400/20 text-amber-300 border border-amber-400/30 text-xs font-mono uppercase tracking-widest">
              <Shield size={14} /> Parole & Supervision Compliance Center
            </div>
            <h3 className="text-3xl font-serif italic">Parole Officers, DOC Numbers, Check-Ins & RMOMS UA Guide</h3>
            <p className="text-sm opacity-80 leading-relaxed">
              Keep your Parole Officer contacts, DOC / SID numbers, scheduled reporting dates, and daily RMOMS urine analysis logs organized in one place so you never miss a condition.
            </p>
          </div>

          <div className="flex flex-wrap border border-white/30 bg-white/5">
            <button
              onClick={() => setSubTab('overview')}
              className={`px-4 py-2.5 text-xs font-mono uppercase tracking-wider font-bold flex items-center gap-1.5 ${
                subTab === 'overview' ? 'bg-[#E4E3E0] text-[#141414]' : 'text-[#E4E3E0] hover:bg-white/10'
              }`}
            >
              <Badge size={14} /> Officers & Parole # ({officers.length})
            </button>
            <button
              onClick={() => setSubTab('checkins')}
              className={`px-4 py-2.5 text-xs font-mono uppercase tracking-wider font-bold flex items-center gap-1.5 border-l border-white/30 ${
                subTab === 'checkins' ? 'bg-[#E4E3E0] text-[#141414]' : 'text-[#E4E3E0] hover:bg-white/10'
              }`}
            >
              <Calendar size={14} /> Scheduled Check-Ins ({checkins.length})
            </button>
            <button
              onClick={() => setSubTab('ua_rmoms')}
              className={`px-4 py-2.5 text-xs font-mono uppercase tracking-wider font-bold flex items-center gap-1.5 border-l border-white/30 ${
                subTab === 'ua_rmoms' ? 'bg-[#E4E3E0] text-[#141414]' : 'text-[#E4E3E0] hover:bg-white/10'
              }`}
            >
              <TestTube size={14} /> UA / RMOMS Procedures & Log ({uaLogs.length})
            </button>
          </div>
        </div>
      </div>

      {/* =================================================================== */}
      {/* SUB-TAB 1: PAROLE OFFICERS, PAROLE NUMBERS & SUPERVISION PROFILE */}
      {/* =================================================================== */}
      {subTab === 'overview' && (
        <section className="bg-white border border-[#141414] p-8 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-[#141414]/10 pb-4">
            <div>
              <h4 className="text-2xl font-serif italic">Parole Officer Contacts & DOC / Parole Numbers</h4>
              <p className="text-xs font-mono opacity-60">
                Store your assigned officer, parole/DOC ID number, curfew time, and travel conditions
              </p>
            </div>
            <button
              onClick={() => setShowAddPO(!showAddPO)}
              className="px-4 py-2.5 bg-[#141414] text-white text-xs font-mono uppercase tracking-widest font-bold flex items-center gap-1.5 shadow-[2px_2px_0px_0px_rgba(20,20,20,1)]"
            >
              <Plus size={14} /> Add Officer / Parole ID
            </button>
          </div>

          {showAddPO && (
            <form onSubmit={handleCreateOfficer} className="bg-[#141414]/5 border border-[#141414] p-6 space-y-4">
              <div className="flex justify-between items-center">
                <h5 className="text-xs font-mono uppercase tracking-widest font-bold">New Supervision Officer & Parole Record</h5>
                <button type="button" onClick={() => setShowAddPO(false)}>
                  <X size={18} />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Officer Name *</label>
                  <input
                    required
                    type="text"
                    value={poName}
                    onChange={e => setPoName(e.target.value)}
                    placeholder="Officer J. Martinez"
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">My Parole / DOC Number *</label>
                  <input
                    required
                    type="text"
                    value={poParoleNumber}
                    onChange={e => setPoParoleNumber(e.target.value)}
                    placeholder="e.g., DOC #184920 / SID #99201"
                    className="w-full bg-white border border-[#141414] p-2.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Agency / Division *</label>
                  <input
                    required
                    type="text"
                    value={poAgency}
                    onChange={e => setPoAgency(e.target.value)}
                    placeholder="CDOC Adult Parole / CDCR"
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Direct Phone *</label>
                  <input
                    required
                    type="text"
                    value={poPhone}
                    onChange={e => setPoPhone(e.target.value)}
                    placeholder="(303) 555-0199"
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">District / Reporting Office *</label>
                  <input
                    required
                    type="text"
                    value={poDistrict}
                    onChange={e => setPoDistrict(e.target.value)}
                    placeholder="Denver District 2 — Lincoln St"
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Officer Email</label>
                  <input
                    type="email"
                    value={poEmail}
                    onChange={e => setPoEmail(e.target.value)}
                    placeholder="officer.martinez@state.gov"
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Supervision Level</label>
                  <select
                    value={poSupervisionLevel}
                    onChange={e => setPoSupervisionLevel(e.target.value)}
                    className="w-full bg-white border border-[#141414] p-2.5"
                  >
                    <option value="Standard">Standard Supervision</option>
                    <option value="Intensive (ISP)">Intensive Supervision (ISP)</option>
                    <option value="Electronic Monitoring">Electronic / GPS Monitoring</option>
                    <option value="Minimum / Administrative">Minimum / Administrative</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Curfew Time</label>
                  <input
                    type="time"
                    value={poCurfewTime}
                    onChange={e => setPoCurfewTime(e.target.value)}
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Travel Restrictions</label>
                  <input
                    type="text"
                    value={poTravelRestrictions}
                    onChange={e => setPoTravelRestrictions(e.target.value)}
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="px-6 py-2.5 bg-[#141414] text-[#E4E3E0] text-xs font-mono uppercase tracking-widest font-bold"
              >
                Save Supervision Record
              </button>
            </form>
          )}

          {officers.length === 0 ? (
            <div className="p-8 border border-dashed border-[#141414]/30 text-center text-sm opacity-70">
              No Parole Officers or DOC numbers saved yet. Click "Add Officer / Parole ID" above to store your supervision details.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {officers.map(officer => (
                <div
                  key={officer.id}
                  className="border border-[#141414] p-6 bg-white shadow-[3px_3px_0px_0px_rgba(20,20,20,1)] flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 bg-[#141414] text-[#E4E3E0] text-[10px] font-mono uppercase tracking-widest font-bold">
                          {officer.supervision_level || 'Standard Supervision'}
                        </span>
                        {officer.parole_number && (
                          <span className="px-2.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 text-xs font-mono font-bold">
                            Parole / DOC #: {officer.parole_number}
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => setOfficerToDelete(officer)}
                        className="text-red-600 hover:bg-red-50 p-1 rounded"
                        title="Delete Officer"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>

                    <div>
                      <h5 className="text-xl font-bold">{officer.name}</h5>
                      <p className="text-xs font-mono opacity-80">
                        {officer.agency} • {officer.district}
                      </p>
                    </div>

                    <div className="bg-neutral-50 border border-neutral-200 p-3 text-xs font-mono space-y-1">
                      {officer.curfew_time && (
                        <div>
                          <strong>Curfew:</strong> {officer.curfew_time}
                        </div>
                      )}
                      {officer.travel_restrictions && (
                        <div>
                          <strong>Travel Zone:</strong> {officer.travel_restrictions}
                        </div>
                      )}
                      {officer.email && (
                        <div>
                          <strong>Email:</strong> {officer.email}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#141414]/10 flex items-center justify-between">
                    <a
                      href={`tel:${officer.phone}`}
                      className="inline-flex items-center gap-2 text-xs font-mono font-bold hover:text-blue-700"
                    >
                      <PhoneCall size={14} />
                      <span>{officer.phone}</span>
                    </a>
                    <button
                      onClick={() => {
                        setSubTab('checkins');
                        setShowAddCheckin(true);
                        setCheckinOfficerName(officer.name);
                        setCheckinLocation(officer.district);
                      }}
                      className="text-xs font-mono uppercase tracking-wider font-bold underline"
                    >
                      + Schedule Check-In
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* =================================================================== */}
      {/* SUB-TAB 2: SCHEDULED PAROLE CHECK-INS TRACKER */}
      {/* =================================================================== */}
      {subTab === 'checkins' && (
        <section className="bg-white border border-[#141414] p-8 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-[#141414]/10 pb-4">
            <div>
              <h4 className="text-2xl font-serif italic">Scheduled Parole Check-Ins & Reporting Log</h4>
              <p className="text-xs font-mono opacity-60">
                Track upcoming office visits, home visits, phone check-ins, and sync directly to Google Calendar
              </p>
            </div>
            <button
              onClick={() => setShowAddCheckin(!showAddCheckin)}
              className="px-4 py-2.5 bg-[#141414] text-white text-xs font-mono uppercase tracking-widest font-bold flex items-center gap-1.5 shadow-[2px_2px_0px_0px_rgba(20,20,20,1)]"
            >
              <Plus size={14} /> Log Scheduled Check-In
            </button>
          </div>

          {showAddCheckin && (
            <form onSubmit={handleCreateCheckin} className="bg-[#141414]/5 border border-[#141414] p-6 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Check-In Date *</label>
                  <input
                    required
                    type="date"
                    value={checkinDate}
                    onChange={e => setCheckinDate(e.target.value)}
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Check-In Time *</label>
                  <input
                    required
                    type="time"
                    value={checkinTime}
                    onChange={e => setCheckinTime(e.target.value)}
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Reporting Type *</label>
                  <select
                    value={checkinType}
                    onChange={e => setCheckinType(e.target.value as ParoleCheckIn['checkin_type'])}
                    className="w-full bg-white border border-[#141414] p-2.5"
                  >
                    <option value="in_person">In-Person Office Visit</option>
                    <option value="phone">Phone / Video Check-In</option>
                    <option value="home_visit">Scheduled Home Visit</option>
                    <option value="kiosk">Automated Kiosk Report</option>
                    <option value="court">Parole Board / Compliance Review</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Parole Officer</label>
                  <input
                    type="text"
                    value={checkinOfficerName}
                    onChange={e => setCheckinOfficerName(e.target.value)}
                    placeholder={officers[0]?.name || 'Officer Name'}
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Location / Office Address *</label>
                  <input
                    required
                    type="text"
                    value={checkinLocation}
                    onChange={e => setCheckinLocation(e.target.value)}
                    placeholder="District 2 Parole Office — 940 Broadway"
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono uppercase font-bold mb-1">Required Documents / Notes</label>
                <input
                  type="text"
                  value={checkinNotes}
                  onChange={e => setCheckinNotes(e.target.value)}
                  placeholder="Bring last 2 paystubs, sober living sign-in sheet, and treatment verification"
                  className="w-full bg-white border border-[#141414] p-2.5"
                />
              </div>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddCheckin(false)}
                  className="px-4 py-2 border border-[#141414] text-xs font-mono uppercase font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#141414] text-[#E4E3E0] text-xs font-mono uppercase font-bold"
                >
                  Save Check-In
                </button>
              </div>
            </form>
          )}

          {checkins.length === 0 ? (
            <div className="p-8 border border-dashed border-[#141414]/30 text-center text-sm opacity-70">
              No scheduled parole check-ins logged yet. Click "Log Scheduled Check-In" to track your next reporting date.
            </div>
          ) : (
            <div className="space-y-4">
              {checkins.map(chk => (
                <div
                  key={chk.id}
                  className={`border border-[#141414] p-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 ${
                    chk.status === 'completed' ? 'bg-emerald-50/40' : 'bg-white'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 bg-[#141414] text-[#E4E3E0] text-[10px] font-mono uppercase font-bold">
                        {chk.checkin_type.replace('_', ' ')}
                      </span>
                      <span className="font-mono text-sm font-bold">
                        {chk.checkin_date} at {chk.checkin_time}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-mono uppercase font-bold border ${
                          chk.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-900 border-emerald-400'
                            : 'bg-amber-100 text-amber-900 border-amber-400'
                        }`}
                      >
                        {chk.status}
                      </span>
                    </div>
                    <p className="text-sm font-bold">
                      {chk.officer_name} — <span className="font-normal opacity-80">{chk.location}</span>
                    </p>
                    {chk.notes && <p className="text-xs font-mono opacity-75">Checklist: {chk.notes}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={buildGoogleCalendarUrl(chk)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 border border-[#141414] text-xs font-mono uppercase font-bold hover:bg-neutral-100 flex items-center gap-1"
                    >
                      <Calendar size={12} /> Google Calendar
                    </a>
                    <button
                      onClick={() => handleToggleCheckinStatus(chk)}
                      className={`px-3 py-1.5 text-xs font-mono uppercase font-bold flex items-center gap-1 ${
                        chk.status === 'completed'
                          ? 'border border-[#141414] bg-white text-[#141414]'
                          : 'bg-emerald-700 text-white hover:bg-emerald-800'
                      }`}
                    >
                      <CheckCircle2 size={13} />
                      {chk.status === 'completed' ? 'Completed' : 'Mark Complete'}
                    </button>
                    <button
                      onClick={() => handleDeleteCheckin(chk.id)}
                      className="p-1.5 text-red-600 hover:bg-red-50"
                      title="Delete check-in"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* =================================================================== */}
      {/* SUB-TAB 3: URINE ANALYSIS (UA / RMOMS) PROCEDURES & DAILY LOG */}
      {/* =================================================================== */}
      {subTab === 'ua_rmoms' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left: general testing tips */}
          <div className="lg:col-span-5 bg-white border border-[#141414] p-6 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] space-y-5">
            <div className="flex items-center gap-2.5 border-b border-[#141414]/10 pb-4">
              <TestTube size={22} className="text-[#141414]" />
              <div>
                <h4 className="text-xl font-serif italic font-bold">Drug testing (UA) tips</h4>
                <p className="text-[11px] font-mono opacity-60">General tips. Your officer and testing site set the rules.</p>
              </div>
            </div>

            <div className="space-y-4">
              {RMOMS_PROCEDURES.map((proc, i) => (
                <div key={i} className="p-3.5 bg-neutral-50 border-l-2 border-[#141414] space-y-1">
                  <h5 className="text-xs font-mono uppercase tracking-wider font-bold">{proc.title}</h5>
                  <p className="text-xs text-neutral-700 leading-relaxed">{proc.content}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Right: Daily UA Color Call-In & Test Log */}
          <div className="lg:col-span-7 bg-white border border-[#141414] p-6 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-[#141414]/10 pb-4">
              <div>
                <h4 className="text-2xl font-serif italic">Daily UA Color & Call-In Log</h4>
                <p className="text-xs font-mono opacity-60">
                  Document every daily call-in and test result for your personal compliance record
                </p>
              </div>
              <button
                onClick={() => setShowAddUa(!showAddUa)}
                className="px-4 py-2 bg-[#141414] text-white text-xs font-mono uppercase tracking-widest font-bold flex items-center gap-1.5"
              >
                <Plus size={14} /> Log Daily UA Call
              </button>
            </div>

            {showAddUa && (
              <form onSubmit={handleCreateUaLog} className="bg-[#141414]/5 border border-[#141414] p-5 space-y-4 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-mono uppercase font-bold mb-1">Call Date *</label>
                    <input
                      required
                      type="date"
                      value={uaCallDate}
                      onChange={e => setUaCallDate(e.target.value)}
                      className="w-full bg-white border border-[#141414] p-2.5"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-mono uppercase font-bold mb-1">Assigned UA Color *</label>
                    <select
                      value={uaColor}
                      onChange={e => setUaColor(e.target.value)}
                      className="w-full bg-white border border-[#141414] p-2.5"
                    >
                      <option value="Blue">Blue</option>
                      <option value="Gold">Gold</option>
                      <option value="Green">Green</option>
                      <option value="Red">Red</option>
                      <option value="Orange">Orange</option>
                      <option value="Purple">Purple</option>
                      <option value="Brown">Brown</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-mono uppercase font-bold mb-1">Was Your Color Called?</label>
                    <select
                      value={uaWasCalled ? 'yes' : 'no'}
                      onChange={e => {
                        const called = e.target.value === 'yes';
                        setUaWasCalled(called);
                        setUaStatus(called ? 'completed_clean' : 'no_test_required');
                      }}
                      className="w-full bg-white border border-[#141414] p-2.5"
                    >
                      <option value="no">No — Color Not Called Today</option>
                      <option value="yes">Yes — Required to Test Today</option>
                    </select>
                  </div>
                </div>

                {uaWasCalled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-mono uppercase font-bold mb-1">RMOMS / Collection Site</label>
                      <input
                        type="text"
                        value={uaLocation}
                        onChange={e => setUaLocation(e.target.value)}
                        className="w-full bg-white border border-[#141414] p-2.5"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-mono uppercase font-bold mb-1">Test Outcome / Status</label>
                      <select
                        value={uaStatus}
                        onChange={e => setUaStatus(e.target.value as UATestLog['status'])}
                        className="w-full bg-white border border-[#141414] p-2.5"
                      >
                        <option value="scheduled">Scheduled for Today</option>
                        <option value="completed_clean">Completed — Negative / Clean Receipt</option>
                        <option value="prescription_verified">Completed — Rx Medication Verified</option>
                        <option value="contested">Contested — Requested GC/MS Lab Confirmation</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-mono uppercase font-bold mb-1">Confirmation # / Collector Notes</label>
                  <input
                    type="text"
                    value={uaNotes}
                    onChange={e => setUaNotes(e.target.value)}
                    placeholder="e.g., Hotline Confirmation #48192 — Tested at 11:15 AM, Receipt #902"
                    className="w-full bg-white border border-[#141414] p-2.5"
                  />
                </div>

                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowAddUa(false)}
                    className="px-4 py-2 border border-[#141414] text-xs font-mono uppercase font-bold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-[#141414] text-[#E4E3E0] text-xs font-mono uppercase font-bold"
                  >
                    Save UA Entry
                  </button>
                </div>
              </form>
            )}

            {uaLogs.length === 0 ? (
              <div className="p-8 border border-dashed border-[#141414]/30 text-center text-sm opacity-70">
                No daily UA / RMOMS call-ins logged yet. Click "Log Daily UA Call" each morning after calling the hotline.
              </div>
            ) : (
              <div className="space-y-3">
                {uaLogs.map(log => (
                  <div
                    key={log.id}
                    className="border border-[#141414] p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold">{log.call_date}</span>
                        <span className="px-2 py-0.5 bg-neutral-100 border border-neutral-300 text-[11px] font-mono font-bold">
                          Color: {log.color_assigned}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-mono uppercase font-bold ${
                            log.was_called
                              ? 'bg-amber-100 text-amber-900 border border-amber-300'
                              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          {log.was_called ? 'Called to Test' : 'No Test Required'}
                        </span>
                        <span className="text-[11px] font-mono uppercase opacity-75">
                          ({log.status.replace(/_/g, ' ')})
                        </span>
                      </div>
                      {log.was_called === 1 && log.test_location && (
                        <p className="text-xs font-mono opacity-80">Site: {log.test_location}</p>
                      )}
                      {log.notes && <p className="text-xs opacity-75">{log.notes}</p>}
                    </div>

                    <button
                      onClick={() => handleDeleteUaLog(log.id)}
                      className="text-red-600 hover:bg-red-50 p-1.5"
                      title="Delete UA log"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmationDialog
        isOpen={!!officerToDelete}
        title="Remove Parole Officer"
        message={`Are you sure you want to remove ${officerToDelete?.name} from your supervision contacts?`}
        confirmText="Remove"
        cancelText="Cancel"
        type="danger"
        onConfirm={handleConfirmDeleteOfficer}
        onCancel={() => setOfficerToDelete(null)}
      />
    </div>
  );
}
