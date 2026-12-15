import React, { useState, useEffect, useMemo } from 'react';
import {
  HeartHandshake,
  Sun,
  CloudRain,
  Wind,
  Anchor,
  Sparkles,
  Flame,
  Calendar,
  CalendarCheck,
  CheckSquare,
  Square,
  Plus,
  Trash2,
  Edit3,
  Search,
  Lock,
  ShieldCheck,
  Award,
  TrendingUp,
  BarChart3,
  Check,
  AlertCircle,
  BookOpen,
  ArrowRight,
  ChevronRight,
  Smile,
  RefreshCw,
  X
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../AuthContext';
import { DailyCheckIn as DailyCheckInType, CheckInGoalItem, CheckInStats } from '../types';
import ConfirmationDialog from './ConfirmationDialog';

interface DailyCheckInProps {
  onNavigate?: (tab: string) => void;
}

const PRESET_GOALS: string[] = [
  'Stay in 100% compliance with parole/probation terms & curfew',
  'Check in with mentor, sponsor, or supportive family member',
  'Take 1 concrete step toward steady employment, school, or trade',
  'Maintain 30 min of physical exercise or healthy routine',
  'Avoid negative environments, high-risk people, or past triggers',
  'Practice 5 minutes of deep breathing or mindful grounding'
];

const EMOTIONS_LIST = [
  { id: 'hopeful', label: 'Hopeful', type: 'positive' },
  { id: 'grateful', label: 'Grateful', type: 'positive' },
  { id: 'determined', label: 'Determined', type: 'positive' },
  { id: 'proud', label: 'Proud', type: 'positive' },
  { id: 'connected', label: 'Connected', type: 'positive' },
  { id: 'peaceful', label: 'Peaceful', type: 'positive' },
  { id: 'motivated', label: 'Motivated', type: 'positive' },
  { id: 'relieved', label: 'Relieved', type: 'positive' },
  { id: 'steady', label: 'Steady', type: 'neutral' },
  { id: 'patient', label: 'Patient', type: 'neutral' },
  { id: 'focused', label: 'Focused', type: 'neutral' },
  { id: 'cautious', label: 'Cautious', type: 'neutral' },
  { id: 'anxious', label: 'Anxious', type: 'challenging' },
  { id: 'overwhelmed', label: 'Overwhelmed', type: 'challenging' },
  { id: 'frustrated', label: 'Frustrated', type: 'challenging' },
  { id: 'lonely', label: 'Lonely', type: 'challenging' },
  { id: 'exhausted', label: 'Exhausted', type: 'challenging' },
  { id: 'restless', label: 'Restless', type: 'challenging' },
  { id: 'triggered', label: 'Triggered', type: 'challenging' },
];

const MOOD_OPTIONS = [
  {
    score: 1,
    label: 'Struggling',
    sub: 'Heavy / Low energy',
    icon: CloudRain,
    color: 'bg-red-500/10 border-red-500 text-red-700',
    selectedBg: 'bg-red-600 text-white'
  },
  {
    score: 2,
    label: 'Uneasy',
    sub: 'Restless / On edge',
    icon: Wind,
    color: 'bg-amber-500/10 border-amber-500 text-amber-700',
    selectedBg: 'bg-amber-600 text-white'
  },
  {
    score: 3,
    label: 'Steady',
    sub: 'Balanced / Grounded',
    icon: Anchor,
    color: 'bg-blue-500/10 border-blue-500 text-blue-700',
    selectedBg: 'bg-blue-600 text-white'
  },
  {
    score: 4,
    label: 'Hopeful',
    sub: 'Optimistic / Progressing',
    icon: Smile,
    color: 'bg-emerald-500/10 border-emerald-500 text-emerald-700',
    selectedBg: 'bg-emerald-600 text-white'
  },
  {
    score: 5,
    label: 'Thriving',
    sub: 'Empowered / Focused',
    icon: Sun,
    color: 'bg-yellow-500/10 border-yellow-500 text-yellow-800',
    selectedBg: 'bg-amber-500 text-black'
  },
];

export default function DailyCheckIn({ onNavigate }: DailyCheckInProps) {
  const { token, user } = useAuth();
  const [activeSubTab, setActiveSubTab] = useState<'form' | 'analytics' | 'history' | 'prompts'>('form');

  // Check-ins list & Stats
  const [checkins, setCheckins] = useState<DailyCheckInType[]>([]);
  const [stats, setStats] = useState<CheckInStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [prompts, setPrompts] = useState<{ id: string; category: string; question: string }[]>([]);

  // Form State
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [moodScore, setMoodScore] = useState<number>(3);
  const [selectedEmotions, setSelectedEmotions] = useState<string[]>(['steady']);
  const [customEmotionInput, setCustomEmotionInput] = useState('');
  
  // Goals checklist state
  const [goals, setGoals] = useState<CheckInGoalItem[]>(() => 
    PRESET_GOALS.map((text, idx) => ({ id: `preset-${idx}`, text, completed: false }))
  );
  const [newGoalText, setNewGoalText] = useState('');
  const [goalProgressSlider, setGoalProgressSlider] = useState<number>(0);
  const [useAutoGoalPercent, setUseAutoGoalPercent] = useState<boolean>(true);

  // Journal Reflections
  const [dailyChallenges, setDailyChallenges] = useState('');
  const [dailyWins, setDailyWins] = useState('');
  const [gratitude, setGratitude] = useState('');
  const [notes, setNotes] = useState('');

  // UI status
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState('');
  const [activeCheckinId, setActiveCheckinId] = useState<string | null>(null);

  // Search & Filter in History
  const [historySearch, setHistorySearch] = useState('');
  const [historyMoodFilter, setHistoryMoodFilter] = useState<number | 'all'>('all');
  const [viewingCheckin, setViewingCheckin] = useState<DailyCheckInType | null>(null);

  // Confirmation Dialog
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {}
  });

  // Fetch check-ins and prompts
  const fetchData = async () => {
    if (!token) return;
    setIsLoading(true);
    try {
      const [resCheckins, resPrompts] = await Promise.all([
        fetch(`/api/checkins?today=${todayStr}`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch('/api/checkins/reflection-prompts', {
          headers: { Authorization: `Bearer ${token}` }
        })
      ]);

      if (resCheckins.ok) {
        const data = await resCheckins.json();
        setCheckins(data.checkins || []);
        setStats(data.stats || null);

        // Check if there is an existing entry for selected date
        const todayEntry = (data.checkins || []).find((c: DailyCheckInType) => c.date === selectedDate);
        if (todayEntry) {
          loadEntryIntoForm(todayEntry);
        }
      }

      if (resPrompts.ok) {
        const pData = await resPrompts.json();
        setPrompts(pData.prompts || []);
      }
    } catch (err) {
      console.error('Failed to load checkins data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [token, todayStr]);

  // Load entry into form
  const loadEntryIntoForm = (entry: DailyCheckInType) => {
    setActiveCheckinId(entry.id);
    setSelectedDate(entry.date);
    setMoodScore(entry.mood_score);
    setSelectedEmotions(entry.emotions || []);
    setDailyChallenges(entry.daily_challenges || '');
    setDailyWins(entry.daily_wins || '');
    setGratitude(entry.gratitude || '');
    setNotes(entry.notes || '');
    
    if (entry.goals_data && entry.goals_data.length > 0) {
      setGoals(entry.goals_data);
      const completedCount = entry.goals_data.filter(g => g.completed).length;
      const pct = Math.round((completedCount / entry.goals_data.length) * 100);
      setGoalProgressSlider(entry.goal_progress !== undefined ? entry.goal_progress : pct);
    } else {
      setGoalProgressSlider(entry.goal_progress || 0);
    }
  };

  // Reset form to blank for new check-in
  const handleStartFreshCheckin = (targetDate: string = todayStr) => {
    setActiveCheckinId(null);
    setSelectedDate(targetDate);
    setMoodScore(3);
    setSelectedEmotions(['steady']);
    setGoals(PRESET_GOALS.map((text, idx) => ({ id: `preset-${idx}`, text, completed: false })));
    setGoalProgressSlider(0);
    setUseAutoGoalPercent(true);
    setDailyChallenges('');
    setDailyWins('');
    setGratitude('');
    setNotes('');
    setSaveSuccessMsg('');
    setActiveSubTab('form');
  };

  // Handle changing date in form
  const handleDateChange = (newDate: string) => {
    setSelectedDate(newDate);
    const existing = checkins.find(c => c.date === newDate);
    if (existing) {
      loadEntryIntoForm(existing);
    } else {
      setActiveCheckinId(null);
      setDailyChallenges('');
      setDailyWins('');
      setGratitude('');
      setNotes('');
      setGoals(PRESET_GOALS.map((text, idx) => ({ id: `preset-${idx}`, text, completed: false })));
      setGoalProgressSlider(0);
    }
  };

  // Toggle emotion tag
  const toggleEmotion = (emotionId: string) => {
    if (selectedEmotions.includes(emotionId)) {
      setSelectedEmotions(prev => prev.filter(e => e !== emotionId));
    } else {
      setSelectedEmotions(prev => [...prev, emotionId]);
    }
  };

  const handleAddCustomEmotion = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customEmotionInput.trim().toLowerCase();
    if (!trimmed) return;
    if (!selectedEmotions.includes(trimmed)) {
      setSelectedEmotions(prev => [...prev, trimmed]);
    }
    setCustomEmotionInput('');
  };

  // Toggle goal completion
  const toggleGoal = (id: string) => {
    const updated = goals.map(g => g.id === id ? { ...g, completed: !g.completed } : g);
    setGoals(updated);
    if (useAutoGoalPercent && updated.length > 0) {
      const completedCount = updated.filter(g => g.completed).length;
      setGoalProgressSlider(Math.round((completedCount / updated.length) * 100));
    }
  };

  const handleAddGoal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGoalText.trim()) return;
    const newGoal: CheckInGoalItem = {
      id: `custom-${Date.now()}`,
      text: newGoalText.trim(),
      completed: false
    };
    const updated = [...goals, newGoal];
    setGoals(updated);
    setNewGoalText('');
    if (useAutoGoalPercent && updated.length > 0) {
      const completedCount = updated.filter(g => g.completed).length;
      setGoalProgressSlider(Math.round((completedCount / updated.length) * 100));
    }
  };

  const handleRemoveGoal = (id: string) => {
    const updated = goals.filter(g => g.id !== id);
    setGoals(updated);
    if (useAutoGoalPercent && updated.length > 0) {
      const completedCount = updated.filter(g => g.completed).length;
      setGoalProgressSlider(Math.round((completedCount / updated.length) * 100));
    }
  };

  // Save / Update check-in
  const handleSubmitCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setIsSubmitting(true);
    setSaveSuccessMsg('');

    const moodObj = MOOD_OPTIONS.find(m => m.score === moodScore);
    const body = {
      date: selectedDate,
      mood_score: moodScore,
      mood_label: moodObj?.label || 'Steady',
      emotions: selectedEmotions,
      goal_progress: goalProgressSlider,
      goals_data: goals,
      daily_challenges: dailyChallenges.trim(),
      daily_wins: dailyWins.trim(),
      gratitude: gratitude.trim(),
      notes: notes.trim()
    };

    try {
      const res = await fetch('/api/checkins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to save check-in');
      }

      const data = await res.json();
      setActiveCheckinId(data.checkin.id);
      setSaveSuccessMsg(data.isNew ? 'Check-in saved privately to your vault!' : 'Daily reflection updated successfully!');
      
      // Refresh check-ins and stats
      fetchData();

      // Scroll top or show feedback banner
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      console.error(err);
      alert(err.message || 'Error saving check-in');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete check-in
  const handleDeleteCheckin = (id: string, dateLabel: string) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Delete Reflection Entry?',
      message: `Are you sure you want to permanently delete your check-in from ${dateLabel}? This action cannot be undone.`,
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/checkins/${id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` }
          });
          if (res.ok) {
            setCheckins(prev => prev.filter(c => c.id !== id));
            if (activeCheckinId === id) {
              handleStartFreshCheckin();
            }
            if (viewingCheckin?.id === id) {
              setViewingCheckin(null);
            }
            fetchData();
          }
        } catch (err) {
          console.error('Failed to delete check-in:', err);
        } finally {
          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
        }
      }
    });
  };

  // Filtered checkins for History
  const filteredHistory = useMemo(() => {
    return checkins.filter(c => {
      const matchesMood = historyMoodFilter === 'all' || c.mood_score === historyMoodFilter;
      const q = historySearch.toLowerCase().trim();
      const matchesSearch = !q || (
        c.date.includes(q) ||
        c.mood_label.toLowerCase().includes(q) ||
        (c.emotions && c.emotions.some(e => e.toLowerCase().includes(q))) ||
        (c.daily_challenges && c.daily_challenges.toLowerCase().includes(q)) ||
        (c.daily_wins && c.daily_wins.toLowerCase().includes(q)) ||
        (c.gratitude && c.gratitude.toLowerCase().includes(q)) ||
        (c.notes && c.notes.toLowerCase().includes(q))
      );
      return matchesMood && matchesSearch;
    });
  }, [checkins, historyMoodFilter, historySearch]);

  const currentMoodObj = MOOD_OPTIONS.find(m => m.score === moodScore) || MOOD_OPTIONS[2];

  return (
    <div className="max-w-5xl mx-auto space-y-10 pb-16">
      {/* Header */}
      <header className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#141414] text-[#E4E3E0] text-xs font-mono uppercase tracking-widest rounded-sm mb-3">
              <HeartHandshake size={14} className="text-amber-400" />
              Emotional Well-Being & Resilience
            </div>
            <h2 className="text-5xl md:text-6xl font-serif italic tracking-tighter">Daily Check-in</h2>
            <p className="text-lg md:text-xl opacity-60 mt-1 max-w-2xl">
              Track emotional well-being, celebrate daily victories, and navigate the journey of reentry with honesty and privacy.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => handleStartFreshCheckin(todayStr)}
              className="px-5 py-3 bg-[#141414] text-[#E4E3E0] font-bold text-xs uppercase tracking-widest hover:opacity-90 flex items-center gap-2 transition-transform active:scale-95"
            >
              <CalendarCheck size={16} />
              {checkins.some(c => c.date === todayStr) ? "View Today's Entry" : 'Check In Today'}
            </button>
          </div>
        </div>

        {/* Privacy Assurance Banner */}
        <div className="p-4 bg-emerald-950/10 border-2 border-emerald-800/30 flex items-center gap-4 text-emerald-900 rounded-sm">
          <div className="p-2 bg-emerald-800 text-white rounded-sm shrink-0">
            <Lock size={20} />
          </div>
          <div className="text-xs md:text-sm">
            <span className="font-bold tracking-wider uppercase block text-emerald-950 font-mono">
              100% Private Self-Reflection Vault
            </span>
            <span>
              Your entries, emotional ratings, and reflections are strictly confidential. They are never shared with mentors, potential employers, probation/parole, or published to community yard threads.
            </span>
          </div>
        </div>
      </header>

      {/* Summary KPI Strip */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white border border-[#141414] p-5 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] flex items-center gap-4">
          <div className="p-3 bg-amber-500/10 text-amber-600 rounded-sm">
            <Flame size={28} />
          </div>
          <div>
            <div className="text-xs uppercase tracking-widest font-mono opacity-60">Current Streak</div>
            <div className="text-3xl font-serif font-bold tracking-tight">
              {stats?.currentStreak || 0} <span className="text-sm font-sans font-normal opacity-60">days</span>
            </div>
            <div className="text-[11px] opacity-60 mt-0.5">
              Best streak: {stats?.longestStreak || 0} days
            </div>
          </div>
        </div>

        <div className="bg-white border border-[#141414] p-5 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] flex items-center gap-4">
          <div className="p-3 bg-blue-500/10 text-blue-600 rounded-sm">
            <Calendar size={28} />
          </div>
          <div>
            <div className="text-xs uppercase tracking-widest font-mono opacity-60">Total Check-ins</div>
            <div className="text-3xl font-serif font-bold tracking-tight">
              {stats?.totalCheckins || 0}
            </div>
            <div className="text-[11px] opacity-60 mt-0.5">
              {stats?.checkedInToday ? '✓ Done today' : '• Pending today'}
            </div>
          </div>
        </div>

        <div className="bg-white border border-[#141414] p-5 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] flex items-center gap-4">
          <div className="p-3 bg-emerald-500/10 text-emerald-600 rounded-sm">
            <Smile size={28} />
          </div>
          <div>
            <div className="text-xs uppercase tracking-widest font-mono opacity-60">Average Mood</div>
            <div className="text-3xl font-serif font-bold tracking-tight">
              {stats?.averageMood ? `${stats.averageMood}` : '—'} <span className="text-sm font-sans font-normal opacity-60">/ 5.0</span>
            </div>
            <div className="text-[11px] opacity-60 mt-0.5">
              {stats?.averageMood && stats.averageMood >= 3.5 ? 'Grounded & Hopeful' : 'Building Balance'}
            </div>
          </div>
        </div>

        <div className="bg-white border border-[#141414] p-5 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] flex items-center gap-4">
          <div className="p-3 bg-purple-500/10 text-purple-600 rounded-sm">
            <Award size={28} />
          </div>
          <div>
            <div className="text-xs uppercase tracking-widest font-mono opacity-60">Goal Progress</div>
            <div className="text-3xl font-serif font-bold tracking-tight">
              {stats?.averageGoalProgress !== undefined ? `${stats.averageGoalProgress}%` : '0%'}
            </div>
            <div className="text-[11px] opacity-60 mt-0.5">
              Habits & commitments
            </div>
          </div>
        </div>
      </section>

      {/* Sub-Navigation Tabs */}
      <nav className="flex border-b-2 border-[#141414] overflow-x-auto gap-1">
        <button
          onClick={() => setActiveSubTab('form')}
          className={`px-6 py-4 font-serif text-lg font-bold tracking-tight border-b-4 -mb-[2px] transition-all flex items-center gap-2 whitespace-nowrap ${
            activeSubTab === 'form'
              ? 'border-[#141414] bg-white text-[#141414] shadow-sm'
              : 'border-transparent opacity-60 hover:opacity-100 hover:bg-white/50'
          }`}
        >
          <Edit3 size={18} />
          {activeCheckinId ? "Today's Reflection (Edit)" : 'Record Daily Check-in'}
        </button>

        <button
          onClick={() => setActiveSubTab('analytics')}
          className={`px-6 py-4 font-serif text-lg font-bold tracking-tight border-b-4 -mb-[2px] transition-all flex items-center gap-2 whitespace-nowrap ${
            activeSubTab === 'analytics'
              ? 'border-[#141414] bg-white text-[#141414] shadow-sm'
              : 'border-transparent opacity-60 hover:opacity-100 hover:bg-white/50'
          }`}
        >
          <TrendingUp size={18} />
          Growth Journey & Trends
        </button>

        <button
          onClick={() => setActiveSubTab('history')}
          className={`px-6 py-4 font-serif text-lg font-bold tracking-tight border-b-4 -mb-[2px] transition-all flex items-center gap-2 whitespace-nowrap ${
            activeSubTab === 'history'
              ? 'border-[#141414] bg-white text-[#141414] shadow-sm'
              : 'border-transparent opacity-60 hover:opacity-100 hover:bg-white/50'
          }`}
        >
          <Calendar size={18} />
          Past Reflections Vault ({checkins.length})
        </button>

        <button
          onClick={() => setActiveSubTab('prompts')}
          className={`px-6 py-4 font-serif text-lg font-bold tracking-tight border-b-4 -mb-[2px] transition-all flex items-center gap-2 whitespace-nowrap ${
            activeSubTab === 'prompts'
              ? 'border-[#141414] bg-white text-[#141414] shadow-sm'
              : 'border-transparent opacity-60 hover:opacity-100 hover:bg-white/50'
          }`}
        >
          <BookOpen size={18} />
          Growth & Grounding Prompts
        </button>
      </nav>

      {/* Success Notification Alert */}
      <AnimatePresence>
        {saveSuccessMsg && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="p-4 bg-emerald-100 border-2 border-emerald-600 text-emerald-950 flex items-center justify-between shadow-[4px_4px_0px_0px_rgba(5,150,105,0.3)]"
          >
            <div className="flex items-center gap-3">
              <ShieldCheck size={20} className="text-emerald-700 shrink-0" />
              <span className="font-bold text-sm">{saveSuccessMsg}</span>
            </div>
            <button
              onClick={() => setSaveSuccessMsg('')}
              className="text-emerald-800 hover:text-emerald-950 text-xs font-mono font-bold uppercase tracking-widest"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================
          SUB-TAB 1: CHECK-IN FORM
          ======================================================== */}
      {activeSubTab === 'form' && (
        <form onSubmit={handleSubmitCheckin} className="space-y-10">
          {/* Top Form Controls: Date Picker & State Header */}
          <div className="bg-white border-2 border-[#141414] p-6 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div className="space-y-1">
              <span className="text-xs uppercase tracking-widest font-mono opacity-60">Reflection Date</span>
              <div className="flex items-center gap-3">
                <input
                  type="date"
                  value={selectedDate}
                  max={todayStr}
                  onChange={e => handleDateChange(e.target.value)}
                  className="border-2 border-[#141414] px-4 py-2 font-mono font-bold text-base focus:outline-none focus:bg-amber-50"
                />
                {selectedDate === todayStr && (
                  <span className="px-2.5 py-1 bg-amber-100 text-amber-900 border border-amber-300 text-xs font-mono uppercase font-bold rounded-sm">
                    Today
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {activeCheckinId ? (
                <span className="text-xs font-mono px-3 py-1.5 bg-emerald-100 text-emerald-800 border border-emerald-400 font-bold uppercase rounded-sm flex items-center gap-1.5">
                  <Check size={14} /> Entry Saved on file
                </span>
              ) : (
                <span className="text-xs font-mono px-3 py-1.5 bg-gray-100 text-gray-700 border border-gray-300 font-bold uppercase rounded-sm">
                  New Reflection
                </span>
              )}
            </div>
          </div>

          {/* SECTION 1: MOOD & EMOTIONAL WELL-BEING */}
          <section className="bg-white border-2 border-[#141414] p-6 md:p-8 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] space-y-6">
            <div className="space-y-1 border-b border-[#141414]/20 pb-4">
              <div className="flex items-center justify-between">
                <h3 className="text-2xl md:text-3xl font-serif italic tracking-tight">1. Emotional State & Energy</h3>
                <span className="text-xs font-mono font-bold uppercase px-3 py-1 bg-[#141414] text-[#E4E3E0]">
                  Rating: {moodScore} / 5 ({currentMoodObj.label})
                </span>
              </div>
              <p className="text-sm opacity-60">
                Honor where your spirit is today without judgment. Reentry brings high tides and heavy waves.
              </p>
            </div>

            {/* 5-Score Mood Selector */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {MOOD_OPTIONS.map(opt => {
                const IconComponent = opt.icon;
                const isSelected = moodScore === opt.score;
                return (
                  <button
                    key={opt.score}
                    type="button"
                    onClick={() => setMoodScore(opt.score)}
                    className={`p-4 border-2 transition-all flex flex-col items-center text-center gap-2 cursor-pointer ${
                      isSelected
                        ? `border-[#141414] ${opt.selectedBg} shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] scale-[1.02]`
                        : 'border-[#141414]/30 hover:border-[#141414] bg-white opacity-80 hover:opacity-100'
                    }`}
                  >
                    <IconComponent size={28} className={isSelected ? 'text-inherit' : 'opacity-80'} />
                    <span className="font-serif font-bold text-lg">{opt.label}</span>
                    <span className={`text-[11px] leading-tight ${isSelected ? 'opacity-90' : 'opacity-60'}`}>
                      {opt.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            {moodScore === 1 && (
              <div role="note" className="border-2 border-red-700 bg-red-50 text-red-900 p-4 text-sm leading-relaxed">
                <strong>If today feels like too much, you don't have to carry it alone.</strong>{' '}
                Call or text <a href="tel:988" className="underline font-bold">988</a> to reach the Suicide &amp; Crisis Lifeline any time.
                If you're in danger right now, call <a href="tel:911" className="underline font-bold">911</a>.
              </div>
            )}

            {/* Emotion Feeling Tags */}
            <div className="space-y-3 pt-4 border-t border-[#141414]/10">
              <label className="block text-xs font-mono uppercase tracking-widest font-bold">
                Specific Feelings Today (Select all that fit):
              </label>
              <div className="flex flex-wrap gap-2">
                {EMOTIONS_LIST.map(e => {
                  const isChecked = selectedEmotions.includes(e.id);
                  return (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => toggleEmotion(e.id)}
                      className={`px-3 py-1.5 text-xs font-mono rounded-sm border transition-all ${
                        isChecked
                          ? 'bg-[#141414] text-[#E4E3E0] border-[#141414] font-bold shadow-sm'
                          : 'bg-[#E4E3E0]/40 border-[#141414]/20 hover:border-[#141414] text-[#141414]'
                      }`}
                    >
                      {isChecked ? '✓ ' : '+ '}
                      {e.label}
                    </button>
                  );
                })}

                {/* Show any custom added emotion tags */}
                {selectedEmotions
                  .filter(e => !EMOTIONS_LIST.some(item => item.id === e))
                  .map(customTag => (
                    <span
                      key={customTag}
                      className="px-3 py-1.5 text-xs font-mono bg-[#141414] text-[#E4E3E0] border border-[#141414] font-bold rounded-sm inline-flex items-center gap-1.5"
                    >
                      ✓ {customTag}
                      <button
                        type="button"
                        onClick={() => toggleEmotion(customTag)}
                        className="hover:text-red-400"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
              </div>

              {/* Add custom feeling */}
              <div className="pt-2 flex items-center gap-2 max-w-sm">
                <input
                  type="text"
                  placeholder="Add custom feeling tag..."
                  value={customEmotionInput}
                  onChange={e => setCustomEmotionInput(e.target.value)}
                  className="text-xs px-3 py-1.5 border border-[#141414] bg-white w-full focus:outline-none focus:ring-1 focus:ring-[#141414]"
                />
                <button
                  type="button"
                  onClick={handleAddCustomEmotion}
                  className="px-3 py-1.5 bg-[#141414] text-[#E4E3E0] text-xs font-mono font-bold uppercase tracking-wider shrink-0"
                >
                  Add
                </button>
              </div>
            </div>
          </section>

          {/* SECTION 2: GOALS & HABITS PROGRESS */}
          <section className="bg-white border-2 border-[#141414] p-6 md:p-8 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] space-y-6">
            <div className="space-y-1 border-b border-[#141414]/20 pb-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                <h3 className="text-2xl md:text-3xl font-serif italic tracking-tight">2. Daily Goals & Accountability</h3>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono font-bold uppercase opacity-60">Completion Rate:</span>
                  <span className="px-3 py-1 bg-[#141414] text-amber-300 font-mono font-bold text-sm">
                    {goalProgressSlider}%
                  </span>
                </div>
              </div>
              <p className="text-sm opacity-60">
                Track compliance, job search tasks, and health habits. Check off items completed today or adjust your overall effort.
              </p>
            </div>

            {/* Checklist items */}
            <div className="space-y-2.5">
              {goals.map((g) => (
                <div
                  key={g.id}
                  onClick={() => toggleGoal(g.id)}
                  className={`p-3.5 border border-[#141414] flex items-center justify-between gap-3 cursor-pointer transition-all ${
                    g.completed
                      ? 'bg-emerald-50 border-emerald-800/40 text-emerald-950 font-medium'
                      : 'bg-white hover:bg-gray-50 text-[#141414]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="text-emerald-700 shrink-0">
                      {g.completed ? <CheckSquare size={20} /> : <Square size={20} className="opacity-40" />}
                    </div>
                    <span className={`text-sm ${g.completed ? 'line-through opacity-80' : ''}`}>
                      {g.text}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveGoal(g.id);
                    }}
                    className="opacity-30 hover:opacity-100 hover:text-red-600 p-1"
                    title="Remove goal"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>

            {/* Add Goal Input */}
            <div className="flex items-center gap-2 pt-2">
              <input
                type="text"
                placeholder="Add custom goal or step (e.g. Schedule doctor appointment, practice mock interview)..."
                value={newGoalText}
                onChange={e => setNewGoalText(e.target.value)}
                className="w-full text-sm border-2 border-[#141414] p-3 bg-white focus:outline-none focus:bg-amber-50"
              />
              <button
                type="button"
                onClick={handleAddGoal}
                className="px-5 py-3 bg-[#141414] text-[#E4E3E0] text-xs font-mono font-bold uppercase tracking-widest shrink-0 hover:opacity-90 flex items-center gap-1.5"
              >
                <Plus size={16} /> Add Goal
              </button>
            </div>

            {/* Goal Progress Slider */}
            <div className="pt-4 border-t border-[#141414]/10 space-y-2">
              <div className="flex justify-between items-center text-xs font-mono font-bold uppercase">
                <span>Goal Effort & Completion Level:</span>
                <span>{goalProgressSlider}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={goalProgressSlider}
                onChange={e => {
                  setGoalProgressSlider(Number(e.target.value));
                  setUseAutoGoalPercent(false);
                }}
                className="w-full accent-[#141414] cursor-pointer"
              />
              <div className="flex justify-between text-[11px] font-mono opacity-50">
                <span>0% Starting</span>
                <span>50% Solid Effort</span>
                <span>100% Crushed It</span>
              </div>
            </div>
          </section>

          {/* SECTION 3: DAILY CHALLENGES & WINS */}
          <section className="bg-white border-2 border-[#141414] p-6 md:p-8 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] space-y-6">
            <div className="space-y-1 border-b border-[#141414]/20 pb-4">
              <h3 className="text-2xl md:text-3xl font-serif italic tracking-tight">3. Challenges, Wins & Gratitude</h3>
              <p className="text-sm opacity-60">
                Acknowledge the friction you faced, how you overcame it, and celebrate every inch forward.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Daily Challenges */}
              <div className="space-y-2">
                <label className="block text-xs font-mono font-bold uppercase tracking-wider">
                  What was challenging today? (Obstacles, triggers, heavy thoughts):
                </label>
                <textarea
                  rows={4}
                  value={dailyChallenges}
                  onChange={e => setDailyChallenges(e.target.value)}
                  placeholder="e.g., Felt frustrated dealing with transit delays; felt judged at an interview; navigated an urge to reconnect with old associates but chose to stay home..."
                  className="w-full border-2 border-[#141414] p-3 text-sm focus:outline-none focus:bg-amber-50 leading-relaxed"
                />
              </div>

              {/* Daily Wins */}
              <div className="space-y-2">
                <label className="block text-xs font-mono font-bold uppercase tracking-wider text-emerald-900">
                  Daily Wins & Victories (Big or small, you made it happen):
                </label>
                <textarea
                  rows={4}
                  value={dailyWins}
                  onChange={e => setDailyWins(e.target.value)}
                  placeholder="e.g., Kept my temper cool when spoken to disrespectfully; submitted two job applications; cooked a healthy meal; stayed in curfew compliance..."
                  className="w-full border-2 border-[#141414] p-3 text-sm focus:outline-none focus:bg-emerald-50/50 leading-relaxed"
                />
              </div>
            </div>

            {/* Gratitude & Private Journal */}
            <div className="space-y-4 pt-4 border-t border-[#141414]/10">
              <div className="space-y-2">
                <label className="block text-xs font-mono font-bold uppercase tracking-wider">
                  One thing you are genuinely grateful for today:
                </label>
                <input
                  type="text"
                  value={gratitude}
                  onChange={e => setGratitude(e.target.value)}
                  placeholder="e.g., Waking up with freedom; a supportive word from my brother; clean air; another chance to rebuild..."
                  className="w-full border-2 border-[#141414] p-3 text-sm focus:outline-none focus:bg-amber-50"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-mono font-bold uppercase tracking-wider">
                  Private Growth Journal & Notes (Visible only to you):
                </label>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="Write freely. Let whatever needs to leave your head land here safely..."
                  className="w-full border-2 border-[#141414] p-3 text-sm focus:outline-none focus:bg-amber-50 leading-relaxed"
                />
              </div>
            </div>
          </section>

          {/* Form Submit Bar */}
          <div className="sticky bottom-4 z-40 bg-[#141414] text-[#E4E3E0] p-4 md:p-6 shadow-[8px_8px_0px_0px_rgba(20,20,20,0.5)] flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-white/10 rounded-sm">
                <Lock size={20} className="text-amber-400" />
              </div>
              <div className="text-xs">
                <span className="font-bold uppercase tracking-widest block text-amber-300 font-mono">
                  Private & Confidential Save
                </span>
                <span className="opacity-80">
                  Saved to your private records. Only you can see them.
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 w-full md:w-auto justify-end">
              {activeCheckinId && (
                <button
                  type="button"
                  onClick={() => handleStartFreshCheckin()}
                  className="px-4 py-3 bg-white/10 hover:bg-white/20 text-[#E4E3E0] text-xs font-mono font-bold uppercase tracking-widest transition-colors"
                >
                  Clear / New
                </button>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full md:w-auto px-8 py-4 bg-[#E4E3E0] text-[#141414] hover:bg-white font-serif font-bold text-lg italic tracking-tight uppercase shadow-lg transition-transform active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw size={18} className="animate-spin" /> Saving...
                  </>
                ) : activeCheckinId ? (
                  <>
                    <Check size={20} /> Update Today's Reflection
                  </>
                ) : (
                  <>
                    <ShieldCheck size={20} /> Record Daily Check-in
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ========================================================
          SUB-TAB 2: GROWTH JOURNEY & ANALYTICS
          ======================================================== */}
      {activeSubTab === 'analytics' && (
        <div className="space-y-10">
          {/* Mood Trend Visualization */}
          <section className="bg-white border-2 border-[#141414] p-6 md:p-8 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 border-b border-[#141414]/20 pb-4">
              <div>
                <h3 className="text-2xl md:text-3xl font-serif italic tracking-tight">Emotional Trajectory Over Time</h3>
                <p className="text-sm opacity-60">
                  Visualizing how your mood and inner stability develop day by day.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="inline-block w-3 h-3 bg-emerald-500 rounded-sm"></span> 4-5 High/Thriving
                <span className="inline-block w-3 h-3 bg-blue-500 rounded-sm ml-2"></span> 3 Steady
                <span className="inline-block w-3 h-3 bg-amber-500 rounded-sm ml-2"></span> 1-2 Heavy
              </div>
            </div>

            {checkins.length === 0 ? (
              <div className="p-12 text-center border-2 border-dashed border-[#141414]/30 space-y-3">
                <Smile size={36} className="mx-auto opacity-30" />
                <p className="font-serif italic text-lg opacity-70">
                  No check-ins recorded yet. Complete your first check-in to start mapping your trajectory.
                </p>
                <button
                  onClick={() => setActiveSubTab('form')}
                  className="px-5 py-2.5 bg-[#141414] text-[#E4E3E0] text-xs font-bold uppercase tracking-widest"
                >
                  Record First Check-in
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Visual Bar Chart for recent entries (up to 14 days) */}
                <div className="overflow-x-auto pb-2">
                  <div className="min-w-[500px] flex items-end gap-3 h-48 pt-6 px-2 border-b-2 border-[#141414]">
                    {checkins
                      .slice(0, 14)
                      .reverse()
                      .map((c) => {
                        const heightPct = (c.mood_score / 5) * 100;
                        const barColor =
                          c.mood_score >= 4
                            ? 'bg-emerald-600 hover:bg-emerald-500'
                            : c.mood_score === 3
                            ? 'bg-blue-600 hover:bg-blue-500'
                            : 'bg-amber-600 hover:bg-amber-500';

                        return (
                          <div
                            key={c.id}
                            onClick={() => {
                              loadEntryIntoForm(c);
                              setActiveSubTab('form');
                            }}
                            className="flex-1 flex flex-col items-center gap-2 group cursor-pointer"
                            title={`${c.date}: ${c.mood_label} (${c.mood_score}/5)`}
                          >
                            <span className="text-[11px] font-mono font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                              {c.mood_score}
                            </span>
                            <div className="w-full bg-[#E4E3E0]/40 rounded-t-sm flex items-end h-32 relative">
                              <motion.div
                                initial={{ height: 0 }}
                                animate={{ height: `${heightPct}%` }}
                                transition={{ duration: 0.5 }}
                                className={`w-full ${barColor} rounded-t-sm transition-all`}
                              />
                            </div>
                            <span className="text-[10px] font-mono whitespace-nowrap opacity-60 group-hover:opacity-100">
                              {c.date.slice(5)}
                            </span>
                          </div>
                        );
                      })}
                  </div>
                </div>

                {/* Mood Distribution */}
                <div className="grid grid-cols-1 md:grid-cols-5 gap-3 pt-4">
                  {MOOD_OPTIONS.map(opt => {
                    const count = stats?.moodDistribution?.[opt.score] || 0;
                    const total = stats?.totalCheckins || 1;
                    const pct = Math.round((count / total) * 100);

                    return (
                      <div key={opt.score} className="p-3 bg-[#E4E3E0]/30 border border-[#141414]/20 rounded-sm">
                        <div className="flex justify-between items-center text-xs font-mono mb-1">
                          <span className="font-bold">{opt.label}</span>
                          <span className="opacity-60">{count}x ({pct}%)</span>
                        </div>
                        <div className="w-full bg-black/10 h-2 rounded-full overflow-hidden">
                          <div
                            className={`h-full ${
                              opt.score >= 4 ? 'bg-emerald-600' : opt.score === 3 ? 'bg-blue-600' : 'bg-amber-600'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Top Emotions & Habit Milestones */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* Frequent Feelings */}
            <section className="bg-white border-2 border-[#141414] p-6 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] space-y-4">
              <div className="border-b border-[#141414]/20 pb-3">
                <h4 className="text-xl font-serif italic tracking-tight">Most Frequent Emotions</h4>
                <p className="text-xs opacity-60">Feelings recorded across your check-in history.</p>
              </div>

              {stats?.topEmotions && stats.topEmotions.length > 0 ? (
                <div className="space-y-2">
                  {stats.topEmotions.map((item, idx) => {
                    const total = stats.totalCheckins || 1;
                    const pct = Math.round((item.count / total) * 100);
                    return (
                      <div key={item.emotion} className="flex items-center justify-between p-2.5 bg-gray-50 border border-[#141414]/10 text-xs font-mono">
                        <div className="flex items-center gap-2">
                          <span className="font-bold opacity-40">#{idx + 1}</span>
                          <span className="capitalize font-bold text-sm font-sans">{item.emotion}</span>
                        </div>
                        <span className="px-2 py-0.5 bg-[#141414] text-[#E4E3E0] font-bold rounded-sm">
                          {item.count} days ({pct}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs opacity-60 italic py-4">No emotion data accumulated yet.</p>
              )}
            </section>

            {/* Growth Journey Milestones */}
            <section className="bg-white border-2 border-[#141414] p-6 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] space-y-4">
              <div className="border-b border-[#141414]/20 pb-3">
                <h4 className="text-xl font-serif italic tracking-tight">Reentry Resilience Milestones</h4>
                <p className="text-xs opacity-60">Consistency benchmarks in self-awareness and stability.</p>
              </div>

              <div className="space-y-3">
                {[
                  {
                    title: 'First Step Taken',
                    desc: 'Log your first daily check-in.',
                    target: 1,
                    current: stats?.totalCheckins || 0,
                    icon: Check
                  },
                  {
                    title: '3-Day Foundation',
                    desc: 'Maintain a 3-day consecutive reflection streak.',
                    target: 3,
                    current: stats?.longestStreak || 0,
                    icon: Flame
                  },
                  {
                    title: 'One Week Strong',
                    desc: 'Hit a 7-day reflection streak.',
                    target: 7,
                    current: stats?.longestStreak || 0,
                    icon: Sparkles
                  },
                  {
                    title: 'Monthly Grounding',
                    desc: 'Record 30 total daily check-ins.',
                    target: 30,
                    current: stats?.totalCheckins || 0,
                    icon: Award
                  }
                ].map(m => {
                  const isDone = m.current >= m.target;
                  const Icon = m.icon;
                  return (
                    <div
                      key={m.title}
                      className={`p-3 border flex items-center justify-between gap-3 ${
                        isDone ? 'bg-emerald-50 border-emerald-600' : 'bg-white border-[#141414]/20 opacity-70'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`p-2 rounded-sm ${isDone ? 'bg-emerald-600 text-white' : 'bg-gray-100 text-gray-500'}`}>
                          <Icon size={16} />
                        </div>
                        <div>
                          <div className="text-xs font-bold uppercase tracking-wider">{m.title}</div>
                          <div className="text-[11px] opacity-70">{m.desc}</div>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="text-xs font-mono font-bold">
                          {Math.min(m.current, m.target)} / {m.target}
                        </span>
                        {isDone && <span className="text-emerald-700 block text-[10px] font-bold">UNLOCKED</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ========================================================
          SUB-TAB 3: PAST REFLECTIONS VAULT (HISTORY)
          ======================================================== */}
      {activeSubTab === 'history' && (
        <div className="space-y-6">
          {/* History Search & Filter Controls */}
          <div className="bg-white border-2 border-[#141414] p-4 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] flex flex-col md:flex-row gap-4 items-center justify-between">
            <div className="relative w-full md:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 opacity-40" size={16} />
              <input
                type="text"
                placeholder="Search reflections, notes, wins..."
                value={historySearch}
                onChange={e => setHistorySearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 border border-[#141414] text-xs focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto">
              <span className="text-xs font-mono uppercase font-bold opacity-60">Mood:</span>
              <select
                value={historyMoodFilter}
                onChange={e => setHistoryMoodFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                className="border border-[#141414] px-3 py-2 text-xs font-mono bg-white focus:outline-none"
              >
                <option value="all">All Moods</option>
                {MOOD_OPTIONS.map(opt => (
                  <option key={opt.score} value={opt.score}>
                    {opt.score} - {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Entries List */}
          {filteredHistory.length === 0 ? (
            <div className="p-12 text-center bg-white border-2 border-dashed border-[#141414]/30 space-y-3">
              <CalendarCheck size={40} className="mx-auto opacity-30" />
              <p className="font-serif italic text-xl opacity-70">
                {checkins.length === 0 ? 'No check-ins logged yet.' : 'No entries matching your filter criteria.'}
              </p>
              {checkins.length === 0 && (
                <button
                  onClick={() => setActiveSubTab('form')}
                  className="px-5 py-2.5 bg-[#141414] text-[#E4E3E0] text-xs font-bold uppercase tracking-widest"
                >
                  Create First Check-in
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {filteredHistory.map(entry => {
                const opt = MOOD_OPTIONS.find(m => m.score === entry.mood_score) || MOOD_OPTIONS[2];
                const IconComponent = opt.icon;

                return (
                  <div
                    key={entry.id}
                    className="bg-white border-2 border-[#141414] p-6 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] hover:shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] transition-all space-y-4"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[#141414]/10 pb-3">
                      <div className="flex items-center gap-3">
                        <div className={`p-2.5 border border-[#141414] ${opt.color}`}>
                          <IconComponent size={22} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-serif font-bold text-xl">{entry.date}</span>
                            {entry.date === todayStr && (
                              <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-mono uppercase font-bold rounded-sm">
                                Today
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-mono opacity-60">
                            Mood: <strong className="text-[#141414]">{entry.mood_label}</strong> ({entry.mood_score}/5)
                            {' • '}
                            Goal Effort: <strong className="text-[#141414]">{entry.goal_progress || 0}%</strong>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => {
                            loadEntryIntoForm(entry);
                            setActiveSubTab('form');
                          }}
                          className="px-3 py-1.5 border border-[#141414] hover:bg-[#141414] hover:text-[#E4E3E0] text-xs font-mono font-bold uppercase transition-colors flex items-center gap-1.5"
                        >
                          <Edit3 size={12} /> Edit
                        </button>

                        <button
                          onClick={() => handleDeleteCheckin(entry.id, entry.date)}
                          className="px-3 py-1.5 border border-red-300 text-red-600 hover:bg-red-600 hover:text-white text-xs font-mono font-bold uppercase transition-colors flex items-center gap-1"
                          title="Delete entry"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {/* Emotions Pills */}
                    {entry.emotions && entry.emotions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {entry.emotions.map(emo => (
                          <span
                            key={emo}
                            className="px-2 py-0.5 bg-[#E4E3E0] text-[#141414] border border-[#141414]/30 text-[11px] font-mono capitalize rounded-sm"
                          >
                            {emo}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Highlights: Challenges & Wins */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      {entry.daily_challenges && (
                        <div className="p-3 bg-red-50/60 border-l-2 border-red-500 space-y-1">
                          <span className="font-mono font-bold uppercase tracking-wider text-red-900 block text-[10px]">
                            Challenge Navigated:
                          </span>
                          <p className="opacity-90 leading-relaxed">{entry.daily_challenges}</p>
                        </div>
                      )}

                      {entry.daily_wins && (
                        <div className="p-3 bg-emerald-50/60 border-l-2 border-emerald-600 space-y-1">
                          <span className="font-mono font-bold uppercase tracking-wider text-emerald-900 block text-[10px]">
                            Daily Victory:
                          </span>
                          <p className="opacity-90 leading-relaxed">{entry.daily_wins}</p>
                        </div>
                      )}
                    </div>

                    {entry.gratitude && (
                      <div className="text-xs p-2.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-sm">
                        <span className="font-mono font-bold uppercase text-[10px] mr-2">Grateful For:</span>
                        {entry.gratitude}
                      </div>
                    )}

                    {entry.notes && (
                      <div className="text-xs p-3 bg-gray-50 border border-gray-200 text-gray-800 space-y-1">
                        <span className="font-mono font-bold uppercase text-[10px] opacity-60 block">Journal Reflection:</span>
                        <p className="leading-relaxed italic">{entry.notes}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ========================================================
          SUB-TAB 4: GROWTH & GROUNDING PROMPTS
          ======================================================== */}
      {activeSubTab === 'prompts' && (
        <div className="space-y-6">
          <div className="bg-white border-2 border-[#141414] p-6 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)]">
            <h3 className="text-2xl font-serif italic tracking-tight mb-2">Restorative Reflection Prompts</h3>
            <p className="text-sm opacity-60">
              Specially curated for brothers and sisters walking through reentry. Use these when you want to look deeper at your responses, decisions, and freedom.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {prompts.map((p, idx) => (
              <div
                key={p.id}
                className="bg-white border-2 border-[#141414] p-6 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-widest font-bold px-2 py-0.5 bg-[#141414] text-[#E4E3E0]">
                      {p.category}
                    </span>
                    <span className="text-xs font-mono opacity-40">#{idx + 1}</span>
                  </div>
                  <h4 className="font-serif italic text-lg leading-snug">
                    "{p.question}"
                  </h4>
                </div>

                <button
                  onClick={() => {
                    setNotes(prev => (prev ? `${prev}\n\n[Prompt: ${p.question}]\n` : `[Prompt: ${p.question}]\n`));
                    setActiveSubTab('form');
                  }}
                  className="w-full py-2.5 border border-[#141414] hover:bg-[#141414] hover:text-[#E4E3E0] text-xs font-mono font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5"
                >
                  Journal On This Prompt <ArrowRight size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      <ConfirmationDialog
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText="Yes, Delete Entry"
        type="danger"
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}
