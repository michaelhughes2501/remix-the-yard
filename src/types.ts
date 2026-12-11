// ── V3 API Response + Role types ─────────────────────────────────────────────
export type UserRole = 'user' | 'moderator' | 'admin' | 'super_admin';
export const ROLE_RANK: Record<UserRole, number> = { user:0, moderator:1, admin:2, super_admin:3 };
export const hasRole = (r: UserRole, req: UserRole) => ROLE_RANK[r] >= ROLE_RANK[req];

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  timestamp: string;
}
export const apiOk = <T>(data: T, msg?: string): ApiResponse<T> =>
  ({ success: true, data, message: msg, timestamp: new Date().toISOString() });
export const apiErr = (error: string): ApiResponse<never> =>
  ({ success: false, error, timestamp: new Date().toISOString() });

// ── Entities ─────────────────────────────────────────────────────────────────
export interface User {
  id: string;
  name: string;
  email?: string;
  history?: string; // Facility History
  location?: string;
  bio?: string;
  avatar?: string;
  avatar_url?: string;
  is_mentor?: number;
  hide_location?: number;
  hide_history?: number;
  is_admin?: number;
  public_status?: string;
  interests?: string;
  looking_to_meet?: boolean; // Signal availability to meet ("Yard" status)
  wellness_reminders?: boolean;
  wellness_reminder_time?: string;
  age?: number | null;
  gender?: string;
  pronouns?: string;
  looking_for?: string; // Relationship goals / connection intent
  relationship_status?: string;
  incarceration_details?: string; // Release date, conviction context, sentence served, etc.
}

export interface Job {
  id: string;
  title: string;
  company: string;
  location: string;
  description: string;
  is_felony_friendly: number;
  posted_by: string;
  created_at: string;
}

export interface Housing {
  id: string;
  name: string;
  type: string;
  location: string;
  contact_info: string;
  description: string;
  posted_by: string;
  created_at: string;
}

export interface Kite {
  id: string;
  sender_id: string;
  from: string;
  content: string;
  time: string;
}

export interface Conversation {
  other_user_id: string;
  other_user_name: string;
  last_message: string;
  last_message_time: string;
  sender_id: string;
  unread_count: number;
}

export interface ThreadMessage {
  id: string;
  sender_id: string;
  receiver_id: string;
  content: string;
  timestamp: string;
  sender_name: string;
  is_read: number;
  read_at: string | null;
}

export interface AppNotification {
  id: string;
  user_id: string;
  type: string;
  content: string;
  link: string;
  is_read: number;
  timestamp: string;
}

export interface Resource {
  id: string;
  title: string;
  category: "mental_health" | "parole" | "ua" | "self_help";
  description: string;
  phone?: string;
  url?: string;
}

export interface ParoleOfficer {
  id: string;
  user_id: string;
  name: string;
  agency: string;
  phone: string;
  district: string;
  email?: string;
  parole_number?: string;
  supervision_level?: string;
  curfew_time?: string;
  travel_restrictions?: string;
  notes?: string;
}

export interface Thread {
  id: string;
  author_id: string;
  author_name: string;
  title: string;
  content: string;
  category: string;
  timestamp: string;
  reply_count: number;
}

export interface Reply {
  id: string;
  thread_id: string;
  author_id: string;
  author_name: string;
  content: string;
  timestamp: string;
}

export interface MentorshipMilestone {
  id: string;
  title: string;
  category: 'reentry' | 'career' | 'legal' | 'wellness';
  completed: boolean;
  completed_by?: string;
  completed_at?: string | null;
  due_week?: number;
}

export interface Mentorship {
  id: string;
  mentor_id: string;
  mentee_id: string;
  mentor_name: string;
  mentee_name: string;
  status: 'pending' | 'active' | 'completed' | 'declined';
  created_at: string;
  updated_at: string;
  is_anonymous?: number | boolean;
  milestones?: MentorshipMilestone[];
}

export interface AppDocument {
  id: string;
  title: string;
  category: string;
  file_name: string;
  file_type: string;
  created_at: string;
  file_size?: number;
}

export interface TestimonialComment {
  id: string;
  testimonial_id: string;
  user_id: string | null;
  author_name: string;
  content: string;
  avatar_url?: string;
  created_at?: string;
}

export interface Testimonial {
  id: string;
  user_id: string | null;
  author_name: string;
  title?: string;
  content: string;
  category?: 'career' | 'entrepreneurship' | 'housing' | 'education' | 'off_paper' | 'family' | 'mindset' | 'general' | string;
  advice?: string;
  time_served?: string;
  years_free?: string;
  tags?: string;
  role?: string;
  avatar_url?: string;
  likes_count?: number;
  liked_by_me?: boolean;
  comments?: TestimonialComment[];
  created_at?: string;
}

export interface MentorshipSurvey {
  id?: string;
  user_id?: string;
  role_preference: 'mentor' | 'mentee' | 'both';
  interests: string[];
  life_goals: string[];
  cadence: 'weekly' | 'biweekly' | 'monthly' | 'flexible';
  communication_style: 'text_kites' | 'video_calls' | 'voice_calls' | 'all';
  experience_level: 'early_reentry' | 'established' | 'veteran_alumni';
  personal_statement?: string;
  availability_status: 'actively_seeking' | 'open_to_matching' | 'paused';
  updated_at?: string;
}

export interface MentorshipMatch {
  user: User;
  survey?: MentorshipSurvey | null;
  matchScore: number;
  matchRole: 'mentor' | 'mentee' | 'peer';
  sharedInterests: string[];
  sharedLifeGoals: string[];
  matchReasons: string[];
  facilityMatch: boolean;
  locationMatch: boolean;
}

export interface ResourceRatingReview {
  id: string;
  resource_id: string;
  user_name: string;
  rating: number;
  verified_reliable: boolean;
  review_note?: string;
  updated_at: string;
  is_mine?: boolean;
}

export interface ResourceRatingSummary {
  resource_id: string;
  average_rating: number;
  total_ratings: number;
  verified_count: number;
  user_rating: number | null;
  user_verified: boolean;
  user_note: string;
  reviews: ResourceRatingReview[];
}

export interface ResourceBookmark {
  id: string;
  resource_id: string;
  resource_type: string;
  resource_title: string;
  created_at: string;
}

export interface MentorReview {
  id: string;
  mentor_id: string;
  /** Null when the review is anonymous and not your own. */
  reviewer_id: string | null;
  reviewer_name: string;
  rating: number;
  communication_rating: number;
  reentry_helpfulness: number;
  would_recommend: boolean;
  highlights: string[];
  review_text: string;
  is_anonymous: boolean;
  is_mine?: boolean;
  updated_at: string;
}

export interface MentorReviewSummary {
  mentor_id: string;
  average_rating: number;
  total_reviews: number;
  recommend_percent: number;
  avg_communication: number;
  avg_reentry_helpfulness: number;
  user_review: MentorReview | null;
  reviews: MentorReview[];
}



// ── Tools carried over from Google AI Connect ──
export interface ParoleCheckIn {
  id: string;
  user_id: string;
  officer_id?: string;
  officer_name?: string;
  checkin_date: string;
  checkin_time: string;
  location: string;
  checkin_type: 'in_person' | 'phone' | 'home_visit' | 'kiosk' | 'court';
  status: 'scheduled' | 'completed' | 'rescheduled' | 'missed';
  notes?: string;
  created_at: string;
}

export interface UATestLog {
  id: string;
  user_id: string;
  call_date: string;
  color_assigned: string;
  was_called: number; // 0 or 1
  test_location?: string;
  testing_window?: string;
  status: 'no_test_required' | 'scheduled' | 'completed_clean' | 'prescription_verified' | 'contested';
  notes?: string;
  created_at: string;
}

export interface YardMeetup {
  id: string;
  creator_id: string;
  creator_name: string;
  creator_facility?: string;
  title: string;
  category: 'coffee_fellowship' | 'yard_workout' | 'sober_social' | 'reentry_circle' | 'career_mixer' | 'safe_date';
  description: string;
  location_name: string;
  address: string;
  city: string;
  state: string;
  meetup_date: string;
  meetup_time: string;
  max_attendees: number;
  safety_notes?: string;
  attendee_count: number;
  is_rsvped: boolean;
  is_mine?: boolean;
  attendees?: { user_id: string; username: string }[];
  created_at: string;
}

export interface SafeWalkSession {
  id: string;
  user_id: string;
  user_name?: string;
  contact_id?: string;
  contact_name: string;
  contact_type: 'member' | 'moderator';
  destination: string;
  eta_minutes: number;
  status: 'active' | 'arrived' | 'alert' | 'completed';
  start_lat?: number;
  start_lng?: number;
  current_lat?: number;
  current_lng?: number;
  breadcrumbs?: { lat: number; lng: number; time: string }[];
  alert_notes?: string;
  started_at: string;
  updated_at: string;
  completed_at?: string;
}

export interface AchievementBadge {
  id: string;
  category: 'mentor' | 'forum' | 'resource' | 'safety';
  categoryLabel: string;
  name: string;
  description: string;
  icon: string;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  unlocked: boolean;
  progress: number;
  target: number;
  unlocked_at?: string | null;
}

export interface AchievementStats {
  is_mentor: boolean;
  active_mentorships: number;
  completed_mentorships: number;
  threads_created: number;
  replies_posted: number;
  resources_found: number;
  jobs_posted: number;
  housing_posted: number;
  safe_walks_completed: number;
  safe_walks_monitored: number;
  documents_vaulted: number;
  cases_tracked: number;
  checkins?: number;
  total_badges_unlocked: number;
  total_badges_available: number;
}

export interface UserAchievements {
  stats: AchievementStats;
  badges: AchievementBadge[];
}

export interface CheckInGoalItem {
  id: string;
  text: string;
  completed: boolean;
}

export interface DailyCheckIn {
  id: string;
  user_id: string;
  date: string; // YYYY-MM-DD
  mood_score: number; // 1 to 5
  mood_label: string;
  emotions: string[];
  goal_progress: number; // 0 to 100
  goals_data?: CheckInGoalItem[];
  daily_challenges?: string;
  daily_wins?: string;
  gratitude?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

export interface CheckInStats {
  currentStreak: number;
  longestStreak: number;
  totalCheckins: number;
  averageMood: number;
  checkedInToday: boolean;
  moodDistribution: Record<number, number>;
  topEmotions: { emotion: string; count: number }[];
  averageGoalProgress: number;
}
