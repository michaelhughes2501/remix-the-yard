import React, { useState, useEffect } from 'react';
import { 
  Award, 
  Shield, 
  Compass, 
  MessageSquare, 
  Sparkles, 
  Users, 
  Flame, 
  Briefcase, 
  Home, 
  HeartHandshake, 
  Navigation, 
  ShieldCheck, 
  Archive, 
  Scale, 
  Lock, 
  CheckCircle2, 
  ChevronRight, 
  RefreshCw, 
  ExternalLink,
  Info,
  Star,
  Check,
  Share2
} from 'lucide-react';
import { AchievementBadge, AchievementStats, UserAchievements } from '../types';
import { useAuth } from '../AuthContext';

interface AchievementsProps {
  userId?: string;
  isOwnProfile?: boolean;
  onNavigateToTab?: (tab: string) => void;
}

export default function Achievements({ userId, isOwnProfile = true, onNavigateToTab }: AchievementsProps) {
  const { token, user } = useAuth();
  const [data, setData] = useState<UserAchievements | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | 'mentor' | 'forum' | 'resource' | 'safety'>('all');
  const [selectedBadge, setSelectedBadge] = useState<AchievementBadge | null>(null);
  const [copiedNotification, setCopiedNotification] = useState(false);

  const fetchAchievements = async () => {
    if (!token) return;
    setIsLoading(true);
    setError('');
    try {
      const url = userId ? `/api/users/achievements?userId=${userId}` : '/api/users/achievements';
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        throw new Error('Failed to load achievements');
      }
      const json = await res.json();
      setData(json);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Unable to load achievements');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchAchievements();
  }, [token, userId]);

  // Icon mapper helper
  const renderBadgeIcon = (iconName: string, size = 24, className = "") => {
    switch (iconName) {
      case 'Shield': return <Shield size={size} className={className} />;
      case 'Compass': return <Compass size={size} className={className} />;
      case 'Award': return <Award size={size} className={className} />;
      case 'MessageSquare': return <MessageSquare size={size} className={className} />;
      case 'Sparkles': return <Sparkles size={size} className={className} />;
      case 'Users': return <Users size={size} className={className} />;
      case 'Flame': return <Flame size={size} className={className} />;
      case 'Briefcase': return <Briefcase size={size} className={className} />;
      case 'Home': return <Home size={size} className={className} />;
      case 'HeartHandshake': return <HeartHandshake size={size} className={className} />;
      case 'Navigation': return <Navigation size={size} className={className} />;
      case 'ShieldCheck': return <ShieldCheck size={size} className={className} />;
      case 'Archive': return <Archive size={size} className={className} />;
      case 'Scale': return <Scale size={size} className={className} />;
      default: return <Award size={size} className={className} />;
    }
  };

  // Tier styling helper
  const getTierStyles = (tier: string, unlocked: boolean) => {
    if (!unlocked) {
      return {
        cardBorder: 'border-[#141414]/20 bg-[#141414]/5 opacity-65',
        iconBg: 'bg-[#141414]/10 text-[#141414]/40',
        badgePill: 'bg-[#141414]/10 text-[#141414]/50 border-[#141414]/10',
        label: 'LOCKED',
      };
    }

    switch (tier) {
      case 'platinum':
        return {
          cardBorder: 'border-slate-800 bg-gradient-to-br from-slate-900 via-slate-800 to-zinc-900 text-[#E4E3E0] shadow-[4px_4px_0px_0px_rgba(20,20,20,1)]',
          iconBg: 'bg-white/10 text-cyan-300 ring-2 ring-cyan-400/40',
          badgePill: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/30',
          label: 'PLATINUM TIER',
        };
      case 'gold':
        return {
          cardBorder: 'border-[#141414] bg-amber-50 text-[#141414] shadow-[4px_4px_0px_0px_rgba(20,20,20,1)]',
          iconBg: 'bg-amber-400 text-amber-950 ring-2 ring-amber-500/30',
          badgePill: 'bg-amber-100 text-amber-900 border-amber-300',
          label: 'GOLD TIER',
        };
      case 'silver':
        return {
          cardBorder: 'border-[#141414] bg-slate-50 text-[#141414] shadow-[4px_4px_0px_0px_rgba(20,20,20,1)]',
          iconBg: 'bg-slate-200 text-slate-800 ring-2 ring-slate-300',
          badgePill: 'bg-slate-100 text-slate-700 border-slate-300',
          label: 'SILVER TIER',
        };
      case 'bronze':
      default:
        return {
          cardBorder: 'border-[#141414] bg-orange-50/50 text-[#141414] shadow-[4px_4px_0px_0px_rgba(20,20,20,1)]',
          iconBg: 'bg-orange-200 text-orange-900 ring-2 ring-orange-300',
          badgePill: 'bg-orange-100 text-orange-800 border-orange-200',
          label: 'BRONZE TIER',
        };
    }
  };

  const handleShareAchievements = () => {
    if (!data) return;
    const summary = `🏆 The Yard Community Badges: ${data.stats.total_badges_unlocked} of ${data.stats.total_badges_available} milestones unlocked!\n- Mentorship: ${data.stats.active_mentorships} active mentees\n- Forum: ${data.stats.threads_created} threads, ${data.stats.replies_posted} replies\n- Resources: ${data.stats.resources_found} opportunities posted`;
    navigator.clipboard.writeText(summary);
    setCopiedNotification(true);
    setTimeout(() => setCopiedNotification(false), 3000);
  };

  if (isLoading) {
    return (
      <div className="bg-white border border-[#141414] p-8 text-center space-y-3 font-mono text-sm opacity-60">
        <RefreshCw className="animate-spin mx-auto text-[#141414]" size={24} />
        <p>Loading community achievements...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-white border border-[#141414] p-6 text-center space-y-3">
        <p className="text-red-700 text-xs font-mono">{error || 'Could not load badges'}</p>
        <button
          onClick={fetchAchievements}
          className="px-4 py-2 border border-[#141414] text-xs font-mono uppercase font-bold hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  const { stats, badges } = data;
  const filteredBadges = selectedCategory === 'all' 
    ? badges 
    : badges.filter(b => b.category === selectedCategory);

  const completionPercent = Math.round((stats.total_badges_unlocked / stats.total_badges_available) * 100) || 0;

  return (
    <div className="space-y-6">
      {/* Overview & Statistics Banner */}
      <div className="bg-[#141414] text-[#E4E3E0] border border-[#141414] p-6 shadow-[4px_4px_0px_0px_rgba(20,20,20,1)] relative overflow-hidden">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 relative z-10">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-white/10 text-yellow-300 text-xs font-mono uppercase tracking-widest rounded-sm">
              <Award size={14} /> Community Recognition & Badges
            </div>
            <h3 className="text-3xl font-serif italic tracking-tight">Reentry Achievements</h3>
            <p className="text-xs md:text-sm opacity-80 leading-relaxed">
              Earn community badges through active leadership: mentoring peers, contributing to community forums,
              sharing second-chance jobs and housing, and keeping fellow travelers safe.
            </p>
          </div>

          <div className="w-full md:w-auto bg-white/5 border border-white/10 p-4 text-center md:text-right space-y-2 min-w-[200px]">
            <span className="text-[10px] font-mono uppercase tracking-widest opacity-60 block">Badges Unlocked</span>
            <div className="text-3xl font-mono font-bold text-yellow-400">
              {stats.total_badges_unlocked} <span className="text-lg opacity-50 text-white">/ {stats.total_badges_available}</span>
            </div>
            <div className="w-full bg-white/20 h-2 rounded-full overflow-hidden mt-2">
              <div 
                className="bg-yellow-400 h-full transition-all duration-500" 
                style={{ width: `${completionPercent}%` }}
              />
            </div>
            <span className="text-[10px] font-mono opacity-60 block mt-1">{completionPercent}% Total Completion</span>
          </div>
        </div>

        {/* 4 Pillars Impact Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-6 pt-6 border-t border-white/10 text-xs font-mono">
          <div className="p-3 bg-white/5 border border-white/10">
            <span className="opacity-50 text-[10px] block uppercase">Mentorship</span>
            <div className="font-bold text-sm text-emerald-400 mt-0.5">
              {stats.is_mentor ? 'Mentor' : 'Member'}
            </div>
            <span className="text-[10px] opacity-75">
              {stats.active_mentorships} active • {stats.completed_mentorships} completed
            </span>
          </div>

          <div className="p-3 bg-white/5 border border-white/10">
            <span className="opacity-50 text-[10px] block uppercase">Forum Contributor</span>
            <div className="font-bold text-sm text-blue-400 mt-0.5">
              {stats.threads_created + stats.replies_posted} Posts
            </div>
            <span className="text-[10px] opacity-75">
              {stats.threads_created} threads • {stats.replies_posted} replies
            </span>
          </div>

          <div className="p-3 bg-white/5 border border-white/10">
            <span className="opacity-50 text-[10px] block uppercase">Resource Finder</span>
            <div className="font-bold text-sm text-amber-400 mt-0.5">
              {stats.resources_found} Listings
            </div>
            <span className="text-[10px] opacity-75">
              {stats.jobs_posted} jobs • {stats.housing_posted} housing
            </span>
          </div>

          <div className="p-3 bg-white/5 border border-white/10">
            <span className="opacity-50 text-[10px] block uppercase">Safe Walk & Care</span>
            <div className="font-bold text-sm text-purple-400 mt-0.5">
              {stats.safe_walks_completed + stats.safe_walks_monitored} Journeys
            </div>
            <span className="text-[10px] opacity-75">
              {stats.safe_walks_completed} walked • {stats.safe_walks_monitored} watched
            </span>
          </div>
        </div>
      </div>

      {/* Category Tabs & Share Action */}
      <div className="flex flex-wrap justify-between items-center gap-4 bg-white border border-[#141414] p-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: 'All Badges' },
            { id: 'mentor', label: 'Mentors' },
            { id: 'forum', label: 'Forum Contributors' },
            { id: 'resource', label: 'Resource Finders' },
            { id: 'safety', label: 'Safe Walk & Reentry' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setSelectedCategory(tab.id as any)}
              className={`px-3 py-1.5 text-xs font-mono font-bold uppercase transition-all ${
                selectedCategory === tab.id 
                  ? 'bg-[#141414] text-[#E4E3E0] shadow-sm' 
                  : 'text-[#141414] hover:bg-[#141414]/5'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          onClick={handleShareAchievements}
          className="flex items-center gap-1.5 px-3 py-1.5 border border-[#141414] text-xs font-mono font-bold uppercase hover:bg-[#141414]/5 transition-colors"
          title="Copy achievement highlights"
        >
          {copiedNotification ? (
            <>
              <Check size={14} className="text-emerald-600" /> Copied!
            </>
          ) : (
            <>
              <Share2 size={14} /> Share Badges
            </>
          )}
        </button>
      </div>

      {/* Badges Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filteredBadges.map((badge) => {
          const styles = getTierStyles(badge.tier, badge.unlocked);
          const percent = Math.min(100, Math.round((badge.progress / badge.target) * 100));

          return (
            <div
              key={badge.id}
              onClick={() => setSelectedBadge(badge)}
              className={`border-2 p-5 flex flex-col justify-between cursor-pointer transition-all hover:-translate-y-0.5 ${styles.cardBorder}`}
            >
              <div className="space-y-4">
                {/* Badge Top Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className={`w-12 h-12 rounded-sm flex items-center justify-center shrink-0 ${styles.iconBg}`}>
                    {renderBadgeIcon(badge.icon, 24)}
                  </div>

                  <div className="text-right space-y-1">
                    <span className={`text-[10px] font-mono uppercase px-2 py-0.5 border font-bold rounded-sm inline-block ${styles.badgePill}`}>
                      {badge.unlocked ? styles.label : 'LOCKED'}
                    </span>
                    <div className="text-[10px] font-mono opacity-60">
                      {badge.categoryLabel}
                    </div>
                  </div>
                </div>

                {/* Badge Title & Description */}
                <div>
                  <h4 className="text-lg font-serif italic font-bold flex items-center gap-1.5">
                    {badge.name}
                    {badge.unlocked && <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />}
                  </h4>
                  <p className="text-xs opacity-75 mt-1 leading-relaxed">
                    {badge.description}
                  </p>
                </div>
              </div>

              {/* Progress Bar / Unlocked Status Footer */}
              <div className="pt-4 mt-4 border-t border-current/10">
                {badge.unlocked ? (
                  <div className="flex justify-between items-center text-[11px] font-mono text-emerald-600">
                    <span className="flex items-center gap-1 font-bold">
                      <Check size={14} /> Unlocked
                    </span>
                    <span className="opacity-70 text-[10px]">Active Badge</span>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex justify-between items-center text-[10px] font-mono opacity-70">
                      <span>Progress</span>
                      <span>{badge.progress} / {badge.target} ({percent}%)</span>
                    </div>
                    <div className="w-full bg-black/10 h-1.5 rounded-full overflow-hidden">
                      <div 
                        className="bg-[#141414] h-full transition-all duration-300"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Badge Detail Modal / Info Drawer */}
      {selectedBadge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white border-2 border-[#141414] max-w-md w-full p-6 space-y-6 shadow-[6px_6px_0px_0px_rgba(20,20,20,1)] relative animate-fade-in">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className={`w-14 h-14 rounded-sm flex items-center justify-center ${
                  selectedBadge.unlocked ? 'bg-yellow-400 text-yellow-950' : 'bg-gray-100 text-gray-500'
                }`}>
                  {renderBadgeIcon(selectedBadge.icon, 28)}
                </div>
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-widest opacity-60">
                    {selectedBadge.categoryLabel}
                  </span>
                  <h3 className="text-2xl font-serif italic font-bold">{selectedBadge.name}</h3>
                </div>
              </div>
              <button
                onClick={() => setSelectedBadge(null)}
                className="text-xs font-mono uppercase font-bold p-1 hover:bg-[#141414]/10"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div className="p-3 bg-[#141414]/5 border border-[#141414]/15 rounded-sm">
                <span className="text-[10px] font-mono uppercase opacity-60 block">Badge Requirement:</span>
                <p className="mt-1 font-medium">{selectedBadge.description}</p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs font-mono">
                <div className="p-3 border border-[#141414]/10">
                  <span className="opacity-50 text-[10px] block">STATUS</span>
                  <span className={`font-bold ${selectedBadge.unlocked ? 'text-emerald-700' : 'text-amber-800'}`}>
                    {selectedBadge.unlocked ? 'UNLOCKED' : 'IN PROGRESS'}
                  </span>
                </div>
                <div className="p-3 border border-[#141414]/10">
                  <span className="opacity-50 text-[10px] block">TIER LEVEL</span>
                  <span className="font-bold uppercase">{selectedBadge.tier} TIER</span>
                </div>
              </div>
            </div>

            {/* Action CTA if locked and navigation available */}
            {!selectedBadge.unlocked && onNavigateToTab && (
              <div className="pt-2 border-t border-[#141414]/10">
                {selectedBadge.category === 'mentor' && (
                  <button
                    onClick={() => {
                      setSelectedBadge(null);
                      onNavigateToTab('mentorship');
                    }}
                    className="w-full py-3 bg-[#141414] text-[#E4E3E0] text-xs font-mono font-bold uppercase tracking-wider hover:opacity-90 transition-opacity flex items-center justify-center gap-1.5"
                  >
                    Go to Mentorship Hub <ChevronRight size={14} />
                  </button>
                )}
                {selectedBadge.category === 'forum' && (
                  <button
                    onClick={() => {
                      setSelectedBadge(null);
                      onNavigateToTab('forum');
                    }}
                    className="w-full py-3 bg-[#141414] text-[#E4E3E0] text-xs font-mono font-bold uppercase tracking-wider hover:opacity-90 transition-opacity flex items-center justify-center gap-1.5"
                  >
                    Visit Community Forum <ChevronRight size={14} />
                  </button>
                )}
                {selectedBadge.category === 'resource' && (
                  <button
                    onClick={() => {
                      setSelectedBadge(null);
                      onNavigateToTab('opportunities');
                    }}
                    className="w-full py-3 bg-[#141414] text-[#E4E3E0] text-xs font-mono font-bold uppercase tracking-wider hover:opacity-90 transition-opacity flex items-center justify-center gap-1.5"
                  >
                    Post an Opportunity <ChevronRight size={14} />
                  </button>
                )}
                {selectedBadge.category === 'safety' && (
                  <button
                    onClick={() => {
                      setSelectedBadge(null);
                      onNavigateToTab('safe-walk');
                    }}
                    className="w-full py-3 bg-[#141414] text-[#E4E3E0] text-xs font-mono font-bold uppercase tracking-wider hover:opacity-90 transition-opacity flex items-center justify-center gap-1.5"
                  >
                    Open Safe Walk <ChevronRight size={14} />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
