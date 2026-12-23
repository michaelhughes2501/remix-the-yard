// Public pages that Google Play and the app link to: privacy policy, terms and
// community rules, child safety standards and how to delete an account. They
// open without signing in, at /privacy, /terms, /child-safety and /delete-account.
import React, { type ReactNode } from 'react';

export const SUPPORT_EMAIL = 'michaelhughes2501@gmail.com';
const APP_NAME = 'The Yard';
const UPDATED = 'December 22, 2026';

export const LEGAL_PATHS = ['/privacy', '/terms', '/child-safety', '/delete-account'] as const;

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="min-h-screen wayfare-grid-bg text-[#3D342C] px-5 py-12">
      <article className="max-w-2xl mx-auto leading-relaxed bg-[#F6F2EB]/90 border border-[#D6CCC0] rounded-2xl p-6 md:p-10">
        <p className="text-[#984B27] text-xs font-semibold uppercase tracking-widest">{APP_NAME} · Second Chance Network</p>
        <h1 className="mt-2 font-serif text-4xl text-[#261F1A]">{title}</h1>
        <p className="mt-2 text-sm text-[#74695E]">Last updated {UPDATED}</p>
        <div className="mt-8 space-y-5 text-[15px]">{children}</div>
        <nav className="mt-12 pt-6 border-t border-[#D6CCC0] flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <a href="/" className="text-[#984B27] hover:underline">Back to {APP_NAME}</a>
          <LegalLinks />
        </nav>
      </article>
    </main>
  );
}

const H2 = ({ children }: { children: ReactNode }) => <h2 className="font-serif text-2xl text-[#261F1A] pt-3">{children}</h2>;
const List = ({ children }: { children: ReactNode }) => <ul className="list-disc pl-6 space-y-2">{children}</ul>;

export function Email({ subject }: { subject?: string }) {
  const href = `mailto:${SUPPORT_EMAIL}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
  return <a className="text-[#984B27] underline-offset-2 hover:underline" href={href}>{SUPPORT_EMAIL}</a>;
}

/** The four public pages as a row of links (footer, profile, page footers). */
export function LegalLinks({ className = '' }: { className?: string }) {
  const link = 'text-[#74695E] hover:text-[#261F1A]';
  return (
    <span className={`inline-flex flex-wrap gap-x-5 gap-y-2 ${className}`}>
      <a href="/terms" className={link}>Terms</a>
      <a href="/privacy" className={link}>Privacy</a>
      <a href="/child-safety" className={link}>Child safety</a>
      <a href="/delete-account" className={link}>Delete account</a>
    </span>
  );
}

function PrivacyPolicy() {
  return (
    <Shell title="Privacy policy">
      <p>
        {APP_NAME} is a community for adults rebuilding life after incarceration. This policy says what we collect, why, who
        we share it with and how you can delete it. Questions: <Email subject="Privacy question" />.
      </p>
      <H2>What we collect</H2>
      <List>
        <li><strong>Account:</strong> your email address and username. Sign-in is handled by Neon Auth; we never see your password in plain text.</li>
        <li><strong>Profile:</strong> what you choose to add, such as facility history, location, bio, age, gender, pronouns, relationship status, what you are looking for and a photo. You can hide your location and history from other members.</li>
        <li><strong>What you post and send:</strong> kites (private messages), forum posts and replies, success stories, comments, mentorship requests, reviews and reports.</li>
        <li><strong>Your private tools:</strong> wellness journal entries, daily mood check-ins, case tracker entries, parole officer contacts, parole check-in dates, drug test (UA) call-in logs, saved resources and files you upload to The Vault. Only you can see these.</li>
        <li><strong>Meetups:</strong> meetups you post or join, including the place and time. Other members see the meetup, who is hosting and who is going.</li>
        <li><strong>Video calls:</strong> calls run directly between the two members&apos; devices. We store who called whom and when, not the audio or video.</li>
        <li><strong>Location:</strong> the service map can use your device&apos;s location to show nearby services, only when you allow it, and we don&apos;t store that. During a Safe Walk, if you turn on location sharing, we store your location every 30 seconds until the walk ends, and show it to the member or moderators you picked to watch over you.</li>
        <li><strong>AI Guide:</strong> what you type to the AI Guide and other AI tools is sent to Google&apos;s Gemini service to write the answer.</li>
        <li><strong>Technical data:</strong> basic server logs (such as IP address and errors) to keep the service running and secure. In the Android app, Firebase Crashlytics collects crash logs and device and app information when the app crashes, and Google Analytics collects app usage and interaction data, so we can find and fix problems. We do not use crash or usage data for advertising.</li>
        <li><strong>Ads and notifications:</strong> the Android app may show ads through Google AdMob on some screens (never on crisis, support, safety or messaging screens). When ads are on, Google may collect your advertising ID and device and app information to serve and measure ads, and may ask your consent first where the law requires it. If you turn on push notifications, we store a device token from Firebase Cloud Messaging so we can tell you about new kites; the notification itself never contains your message text.</li>
      </List>
      <H2>How we use it</H2>
      <p>To run your account, show your profile to other members, deliver messages and calls, answer AI questions, keep the community safe (including reviewing reports), and fix problems. We do not sell your data. Ads, when enabled in the Android app, are served by Google AdMob as described above; we never use your messages, journal, health, legal or parole information to target ads.</p>
      <H2>Who we share it with</H2>
      <List>
        <li><strong>Other members</strong> see your profile (minus anything you hide), your posts and the messages you send them.</li>
        <li><strong>Service providers</strong> that run the app for us: Neon (database, sign-in and file storage), Render (hosting) and Google (Gemini AI, Google Maps for the service map, and Firebase Crashlytics and Google Analytics for crash reporting and app usage data, Firebase Cloud Messaging for push notifications, and Google AdMob for ads when they are enabled, in the Android app).</li>
        <li><strong>The law:</strong> we share information when the law requires it, or to protect someone from serious harm.</li>
      </List>
      <H2>How long we keep it</H2>
      <p>We keep your data while your account is open. When you delete your account, we delete your profile, messages, posts, files and other data right away. Reports you filed stay for moderators with your name removed.</p>
      <H2>Security</H2>
      <p>Data is encrypted in transit (HTTPS) and stored with our providers, who encrypt it at rest. No system is perfectly secure, so please don&apos;t upload anything you can&apos;t afford to lose.</p>
      <H2>Your choices</H2>
      <List>
        <li>Edit or hide profile details at any time in your profile.</li>
        <li>Block or report any member from their profile or a conversation.</li>
        <li>Delete your account in the app (Profile, then Delete my account), or see <a href="/delete-account" className="text-[#984B27] hover:underline">how to delete your account</a>.</li>
        <li>Ask for a copy of your data or ask any privacy question at <Email subject="My data" />.</li>
      </List>
      <H2>Children</H2>
      <p>{APP_NAME} is only for people 18 and older. We remove any account we learn belongs to someone under 18. See our <a href="/child-safety" className="text-[#984B27] hover:underline">child safety standards</a>.</p>
      <H2>Changes</H2>
      <p>If we change this policy, we will update the date above and tell members in the app when the change matters.</p>
    </Shell>
  );
}

function Terms() {
  return (
    <Shell title="Terms and community rules">
      <p>By using {APP_NAME} you agree to these terms. If you don&apos;t agree, please don&apos;t use the app.</p>
      <H2>Who can use The Yard</H2>
      <p>You must be 18 or older. One account per person, in your own name. You are responsible for what happens on your account.</p>
      <H2>Community rules</H2>
      <List>
        <li>Treat people with respect. No harassment, threats, bullying, hate speech or slurs.</li>
        <li>No sexual content involving minors, ever. No sexual content sent to someone who didn&apos;t ask for it.</li>
        <li>No scams, asking members for money, or selling anything illegal.</li>
        <li>Don&apos;t post anyone&apos;s private information, including addresses, phone numbers, case documents or parole officer details.</li>
        <li>Don&apos;t pretend to be someone else, including staff, officers or another member.</li>
        <li>No spam or advertising.</li>
        <li>Don&apos;t use The Yard to break the law or the conditions of your release.</li>
      </List>
      <H2>Reporting and moderation</H2>
      <p>You can report or block any member, message, post or call, and report any AI reply, from the flag button. Moderators review reports and may remove content, suspend or delete accounts, and contact the authorities when someone may be in danger.</p>
      <H2>Meeting people</H2>
      <p>Members are not background checked. Be careful when you share personal details or meet someone in person: meet in a public place and tell someone you trust where you&apos;ll be.</p>
      <H2>AI tools</H2>
      <p>The AI Guide and other AI tools can be wrong. They are not legal, medical or financial advice. Check anything important with a lawyer, your parole or probation officer, or a professional.</p>
      <H2>Your content</H2>
      <p>You own what you post. You give us permission to store it and show it to the members you share it with, so the app can work. You can delete it, or your whole account, at any time.</p>
      <H2>No guarantees</H2>
      <p>We provide {APP_NAME} as it is, without guarantees that it will always be available or free of errors. We are not responsible for how members behave, on or off the app.</p>
      <H2>Ending your account</H2>
      <p>You can delete your account at any time. We may suspend or delete accounts that break these rules.</p>
      <H2>Contact</H2>
      <p><Email subject="Question about the terms" /></p>
    </Shell>
  );
}

function ChildSafety() {
  return (
    <Shell title="Child safety standards">
      <p>{APP_NAME} has zero tolerance for child sexual abuse and exploitation (CSAE), including child sexual abuse material (CSAM).</p>
      <H2>Our standards</H2>
      <List>
        <li>{APP_NAME} is only for adults. Every member confirms they are 18 or older before they can use the app.</li>
        <li>Any content that sexualizes, grooms or exploits a minor is banned. So is trying to contact or meet a minor through the app.</li>
        <li>We remove such content as soon as we learn of it and permanently ban the accounts involved.</li>
        <li>We report CSAM to the National Center for Missing &amp; Exploited Children (NCMEC) and cooperate with law enforcement, as required by law.</li>
        <li>We remove any account we learn belongs to someone under 18.</li>
      </List>
      <H2>How to report</H2>
      <List>
        <li>In the app: tap the flag on the member, message or post, and pick &quot;May be under 18&quot; or the closest reason.</li>
        <li>By email: <Email subject="Child safety report" />. We review child safety reports first.</li>
        <li>If a child is in immediate danger, call 911. You can also report to NCMEC at report.cybertip.org or 1-800-843-5678.</li>
      </List>
      <H2>Contact for child safety</H2>
      <p>Our child safety contact can be reached at <Email subject="Child safety" />.</p>
    </Shell>
  );
}

function DeleteAccount() {
  return (
    <Shell title="Delete your account">
      <p>You can delete your {APP_NAME} account and its data at any time.</p>
      <H2>In the app</H2>
      <List>
        <li>Open your Profile.</li>
        <li>Scroll to Safety and account, and choose Delete my account.</li>
        <li>Type DELETE to confirm. Your account is deleted right away.</li>
      </List>
      <H2>By email</H2>
      <p>If you can&apos;t sign in, email <Email subject="Delete my account" /> from the address on your account and say you want it deleted. We reply within 7 days.</p>
      <H2>What gets deleted</H2>
      <p>Your sign-in, profile, photo, kites, forum posts and replies, stories, comments, journal entries, daily check-ins, case tracker entries, parole officer contacts and check-ins, test logs, meetups you posted, Safe Walks, Vault files, connections, mentorships and call history. Reports you filed are kept for moderators with your name removed. Server logs are kept for up to 30 days.</p>
    </Shell>
  );
}

/** The page for a public path, or null when the path isn't one of them. */
export function legalPageFor(pathname: string): React.ReactElement | null {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/privacy') return <PrivacyPolicy />;
  if (p === '/terms') return <Terms />;
  if (p === '/child-safety') return <ChildSafety />;
  if (p === '/delete-account') return <DeleteAccount />;
  return null;
}
