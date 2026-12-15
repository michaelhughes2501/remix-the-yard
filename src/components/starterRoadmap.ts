// Starter road map shared by The Yard home screen and ProgressTracker.
// Both read and write the same localStorage key, so they must seed the same
// list. Every step starts incomplete until the member does it.

export interface StarterMilestone {
  id: string;
  title: string;
  category: 'legal' | 'health' | 'career' | 'housing' | 'social';
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  isCompleted: boolean;
  xpValue: number;
}

export const milestonesStorageKey = (userId: string | number | undefined) =>
  `yard_progress_milestones_${userId}`;

const STARTER_ROADMAP: readonly StarterMilestone[] = [
  { id: '1', title: 'Schedule official parole check-in', category: 'legal', difficulty: 'beginner', isCompleted: false, xpValue: 100 },
  { id: '2', title: 'Assemble legal identification (Gov ID/DL or SSN card)', category: 'legal', difficulty: 'beginner', isCompleted: false, xpValue: 150 },
  { id: '3', title: 'Log first daily mental checklist in Wellness journal', category: 'health', difficulty: 'beginner', isCompleted: false, xpValue: 100 },
  { id: '4', title: 'Formally request and secure a support/transition mentor', category: 'social', difficulty: 'intermediate', isCompleted: false, xpValue: 150 },
  { id: '5', title: 'Prepare a transitional employment resume', category: 'career', difficulty: 'beginner', isCompleted: false, xpValue: 120 },
  { id: '6', title: 'Research and apply to 3 certified housing resources', category: 'housing', difficulty: 'intermediate', isCompleted: false, xpValue: 200 },
  { id: '7', title: 'Commit to weekly group mentorship talks or class peer groups', category: 'social', difficulty: 'advanced', isCompleted: false, xpValue: 250 },
  { id: '8', title: 'Secure a full career/job internship connection', category: 'career', difficulty: 'advanced', isCompleted: false, xpValue: 300 },
];

/** A fresh copy of the starter road map, all steps incomplete. */
export function starterRoadmap(): StarterMilestone[] {
  return STARTER_ROADMAP.map(m => ({ ...m }));
}
