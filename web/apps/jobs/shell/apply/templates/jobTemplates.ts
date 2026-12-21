import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { IN_PROGRESS_TEMPLATES } from './inProgressTemplates';
import {
  answerStarterCategories,
  answerStarters,
  coverStarterCategories,
  coverStarters,
} from '../starterTemplates';

/**
 * Every reusable piece of writing in Jobs, as one searchable library: the
 * cover-letter and screening-answer samples plus the emails, interview notes,
 * offer replies, networking messages, résumé snippets, and hiring-team notes.
 *
 * `{{role}}`, `{{company}}`, `{{contact}}`, and `{{myName}}` come from the role
 * and profile being written for; `[[…]]` marks a fact only the writer knows.
 */
export type TemplateFamily =
  | 'cover_letter'
  | 'answer'
  | 'follow_up'
  | 'interview'
  | 'offer'
  | 'networking'
  | 'resume'
  | 'hiring';

export type TemplateKind = 'email' | 'message' | 'document' | 'answer' | 'snippet';

export interface JobTemplate {
  id: string;
  family: TemplateFamily;
  kind: TemplateKind;
  title: string;
  description: string;
  /** When to send or use it, in one short phrase. */
  when?: string;
  subject?: string;
  body: string;
  /** Tracker stages where this template is the natural next message. */
  stages?: readonly ApplicationStatus[];
  /** A hard length limit the destination enforces (LinkedIn notes, form fields). */
  limit?: number;
  /** The library sub-group shown as a small label. */
  group?: string;
  /** Saved into the answer library under this category. */
  answerCategory?: AnswerCategory;
  tone?: string;
}

export interface TemplateFamilyMeta {
  id: TemplateFamily;
  label: string;
  blurb: string;
}

export const TEMPLATE_FAMILIES: readonly TemplateFamilyMeta[] = [
  { id: 'follow_up', label: 'Follow-ups', blurb: 'Status checks, recruiter replies, withdrawals' },
  { id: 'interview', label: 'Interviews', blurb: 'Confirmations, thank-yous, questions to ask' },
  { id: 'offer', label: 'Offers', blurb: 'Questions, negotiation, accepting and declining' },
  { id: 'networking', label: 'Networking', blurb: 'Referrals, outreach, references' },
  { id: 'cover_letter', label: 'Cover letters', blurb: 'Letters for every situation' },
  { id: 'answer', label: 'Screening answers', blurb: 'Reusable application-form answers' },
  { id: 'resume', label: 'Résumé snippets', blurb: 'Summaries and bullet formulas' },
  { id: 'hiring', label: 'Hiring teams', blurb: 'Job posts and candidate emails' },
];

export const TEMPLATE_KIND_LABELS: Readonly<Record<TemplateKind, string>> = {
  email: 'Email',
  message: 'Message',
  document: 'Document',
  answer: 'Answer',
  snippet: 'Snippet',
};

const WRITTEN_TEMPLATES: readonly JobTemplate[] = [
  // ── Follow-ups ────────────────────────────────────────────────────────────
  {
    id: 'follow-up/one-week',
    family: 'follow_up',
    kind: 'email',
    title: 'Checking in after applying',
    description: 'A short nudge that restates your fit in one line.',
    when: '7–10 days after applying',
    stages: ['applied'],
    subject: 'Following up on my {{role}} application',
    body: 'Hi {{contact}},\n\nI applied for the {{role}} role at {{company}} on [[date you applied]] and wanted to confirm my application reached the team. My work on [[most relevant project]] lines up closely with [[requirement from the posting]], and I would welcome the chance to talk about it.\n\nIs there anything else I can share to help with your review?\n\nThank you,\n{{myName}}',
  },
  {
    id: 'follow-up/second',
    family: 'follow_up',
    kind: 'email',
    title: 'Second follow-up',
    description: 'A polite final check that adds one new detail.',
    when: '2 weeks after the first follow-up',
    stages: ['applied'],
    subject: 'Re: {{role}} application',
    body: 'Hi {{contact}},\n\nI wanted to check in once more about the {{role}} position. Since I applied, I [[new accomplishment, certification, or project]], which I think is relevant to [[team priority]].\n\nI remain very interested in {{company}}. If the role has been filled or the timeline has changed, I would appreciate knowing so I can plan accordingly.\n\nBest regards,\n{{myName}}',
  },
  {
    id: 'follow-up/after-interview',
    family: 'follow_up',
    kind: 'email',
    title: 'Checking in after the interview',
    description: 'Ask about next steps once the promised date has passed.',
    when: 'A day or two after the date they gave you',
    stages: ['interviewing'],
    subject: 'Next steps for the {{role}} role',
    body: 'Hi {{contact}},\n\nThank you again for the conversations on [[interview date]]. I enjoyed learning about [[specific topic from the interview]]. I wanted to check in on the timeline for next steps.\n\nI am still very excited about the {{role}} role and happy to provide anything else you need.\n\nBest,\n{{myName}}',
  },
  {
    id: 'follow-up/new-update',
    family: 'follow_up',
    kind: 'email',
    title: 'Sharing a relevant update',
    description: 'Give the team a reason to look again — a new result or a deadline.',
    when: 'When something material changes',
    stages: ['applied', 'interviewing'],
    subject: 'An update on my {{role}} application',
    body: 'Hi {{contact}},\n\nA quick update while my {{role}} application is under review: [[new result, offer deadline, or availability change]].\n\n{{company}} remains my first choice because [[specific reason]]. If it would help, I am happy to [[make time for a call / share a work sample]] this week.\n\nThank you,\n{{myName}}',
  },
  {
    id: 'follow-up/recruiter-interested',
    family: 'follow_up',
    kind: 'email',
    title: 'Reply to a recruiter — interested',
    description: 'Say yes and move straight to scheduling.',
    when: 'A recruiter reaches out about a role',
    stages: ['saved'],
    subject: 'Re: {{role}} at {{company}}',
    body: 'Hi {{contact}},\n\nThank you for reaching out — the {{role}} role sounds like a strong fit. I have spent [[years and focus]] working on [[relevant area]], most recently [[current role or project]].\n\nI am available [[two or three time windows with time zone]]. Could you also share the compensation range and the team this role sits in?\n\nBest,\n{{myName}}',
  },
  {
    id: 'follow-up/recruiter-not-now',
    family: 'follow_up',
    kind: 'email',
    title: 'Reply to a recruiter — not right now',
    description: 'Decline while keeping the relationship warm.',
    when: 'The timing or role is not right',
    subject: 'Re: {{role}} at {{company}}',
    body: 'Hi {{contact}},\n\nThank you for thinking of me for the {{role}} role. I am not looking to make a move right now, but I would be glad to stay in touch — roles focused on [[the kind of work you want next]] would interest me in the future.\n\nBest of luck with the search,\n{{myName}}',
  },
  {
    id: 'follow-up/withdraw',
    family: 'follow_up',
    kind: 'email',
    title: 'Withdrawing an application',
    description: 'Close the loop gracefully so the door stays open.',
    when: 'You accepted another offer or lost interest',
    stages: ['applied', 'interviewing'],
    subject: 'Withdrawing from the {{role}} process',
    body: 'Hi {{contact}},\n\nThank you for the time you and the team have spent with me. I have decided to withdraw from the {{role}} process because [[brief, honest reason — e.g. I accepted another offer]].\n\nI appreciated learning about {{company}} and hope our paths cross again.\n\nBest regards,\n{{myName}}',
  },
  ...IN_PROGRESS_TEMPLATES,
  {
    id: 'follow-up/feedback-request',
    family: 'follow_up',
    kind: 'email',
    title: 'Asking for feedback after a rejection',
    description: 'Thank them and ask one specific, easy question.',
    when: 'Within a week of hearing no',
    stages: ['rejected'],
    subject: 'Thank you — {{role}}',
    body: 'Hi {{contact}},\n\nThank you for letting me know, and for the time the team spent with me. I enjoyed learning about [[team or product]].\n\nIf you are able to share it, I would value one piece of feedback on where I could be stronger for roles like this one. And if a similar opening comes up, I would be glad to be considered.\n\nBest,\n{{myName}}',
  },

  // ── Interviews ────────────────────────────────────────────────────────────
  {
    id: 'interview/confirm',
    family: 'interview',
    kind: 'email',
    title: 'Confirming an interview',
    description: 'Lock in the time and ask what to prepare.',
    when: 'As soon as you get an invite',
    stages: ['interviewing'],
    subject: 'Confirming our {{role}} interview',
    body: 'Hi {{contact}},\n\nThank you for the invitation. I am confirming [[day, date, time, and time zone]] for the {{role}} interview.\n\nCould you let me know who I will be meeting and whether I should prepare anything specific (for example, a coding environment or a portfolio walkthrough)?\n\nLooking forward to it,\n{{myName}}',
  },
  {
    id: 'interview/reschedule',
    family: 'interview',
    kind: 'email',
    title: 'Rescheduling an interview',
    description: 'Apologize once, offer concrete alternatives.',
    when: 'At least 24 hours ahead when you can',
    stages: ['interviewing'],
    subject: 'Request to reschedule — {{role}} interview',
    body: 'Hi {{contact}},\n\nI am sorry for the change, but [[short reason]] means I can no longer make our [[original time]] interview. Would any of these work instead?\n\n• [[option 1 with time zone]]\n• [[option 2]]\n• [[option 3]]\n\nI remain very interested in the {{role}} role and appreciate your flexibility.\n\nThank you,\n{{myName}}',
  },
  {
    id: 'interview/thanks-screen',
    family: 'interview',
    kind: 'email',
    title: 'Thank-you after a recruiter screen',
    description: 'Short, warm, and repeats your key fit.',
    when: 'Same day as the call',
    stages: ['interviewing'],
    subject: 'Thank you — {{role}} conversation',
    body: 'Hi {{contact}},\n\nThank you for the conversation today. Hearing about [[detail they shared about the team or role]] made me even more excited about the {{role}} position.\n\nAs we discussed, my experience with [[relevant skill]] — especially [[one concrete result]] — maps well to what the team needs. I look forward to the next steps.\n\nBest,\n{{myName}}',
  },
  {
    id: 'interview/thanks-panel',
    family: 'interview',
    kind: 'email',
    title: 'Thank-you to each panel interviewer',
    description: 'One note per interviewer, each with a detail from your conversation.',
    when: 'Within 24 hours of an onsite or panel',
    stages: ['interviewing'],
    subject: 'Thank you for today',
    body: 'Hi {{contact}},\n\nThank you for taking the time to talk with me today. I especially enjoyed our discussion about [[specific question or problem you worked through]] — [[one thought you had afterwards]].\n\nIt was great to get a feel for how the team approaches [[topic]]. I would be excited to contribute to {{company}} as {{role}}.\n\nBest regards,\n{{myName}}',
  },
  {
    id: 'interview/thanks-manager',
    family: 'interview',
    kind: 'email',
    title: 'Thank-you to the hiring manager',
    description: 'Tie your strengths to the priorities they described.',
    when: 'Within 24 hours of the conversation',
    stages: ['interviewing'],
    subject: 'Thank you — {{role}}',
    body: 'Hi {{contact}},\n\nThank you for walking me through the team’s priorities for the next [[timeframe]]. The focus on [[priority they named]] is exactly the kind of work I want to do next.\n\nIn [[past role or project]], I [[action]] and [[result]], and I would bring the same approach to [[their priority]].\n\nI look forward to hearing about next steps.\n\nBest,\n{{myName}}',
  },
  {
    id: 'interview/questions-recruiter',
    family: 'interview',
    kind: 'snippet',
    group: 'Questions to ask',
    title: 'Questions for the recruiter',
    description: 'Logistics and process — get them early.',
    stages: ['interviewing'],
    body: '• What does the interview process look like from here, and how long does it usually take?\n• What is the compensation range for the {{role}} role, and how is it structured (base, bonus, equity)?\n• Is the role remote, hybrid, or on-site — and what does that mean day to day?\n• What made the last person in this role successful?\n• Is there anything in my background you would like me to clarify for the hiring manager?',
  },
  {
    id: 'interview/questions-manager',
    family: 'interview',
    kind: 'snippet',
    group: 'Questions to ask',
    title: 'Questions for the hiring manager',
    description: 'Priorities, success measures, and how the team works.',
    stages: ['interviewing'],
    body: '• What would you want the person in this role to have accomplished in their first 90 days?\n• What is the biggest challenge the team is facing right now?\n• How do you measure success for the {{role}} role?\n• How does the team decide what to build next, and who is involved?\n• How do you give feedback, and how often do you meet with your reports?\n• What has kept you at {{company}}?',
  },
  {
    id: 'interview/questions-team',
    family: 'interview',
    kind: 'snippet',
    group: 'Questions to ask',
    title: 'Questions for future teammates',
    description: 'How work actually gets done.',
    stages: ['interviewing'],
    body: '• What does a typical week look like for you?\n• How are code reviews (or design reviews) handled, and how long do they usually take?\n• What happens when a production incident or deadline slips?\n• What is one thing you would change about how the team works?\n• How are new teammates onboarded, and how long until they ship something meaningful?',
  },
  {
    id: 'interview/tell-me-about-yourself',
    family: 'interview',
    kind: 'snippet',
    title: '“Tell me about yourself” outline',
    description: 'Present, past, future — about 60–90 seconds spoken.',
    stages: ['interviewing'],
    body: 'Present: I am a [[current title]] at [[company or context]], where I focus on [[main area]]. Recently I [[one concrete, measurable result]].\n\nPast: Before that, I [[earlier experience]], which taught me [[skill relevant to this role]].\n\nFuture: I am looking for a {{role}} role where I can [[what you want to do next]], and {{company}} stands out because [[specific reason]].',
  },
  {
    id: 'interview/30-60-90',
    family: 'interview',
    kind: 'document',
    title: '30-60-90 day plan',
    description: 'A one-page plan for final rounds and manager conversations.',
    stages: ['interviewing', 'offer'],
    body: '{{role}} — 30-60-90 day plan\n\nFirst 30 days — learn\n• Meet [[key partners and stakeholders]] and understand their goals\n• Learn [[systems, codebase, or processes]] and ship [[a small first contribution]]\n• Identify [[the top two or three open problems]]\n\nDays 31–60 — contribute\n• Own [[first meaningful project]] end to end\n• Propose [[improvement grounded in what you learned]]\n• Agree on success measures with [[manager]]\n\nDays 61–90 — lead\n• Deliver [[measurable outcome]]\n• Share [[a write-up, review, or roadmap input]] with the team\n• Set goals for the next quarter',
  },
  {
    id: 'interview/salary-expectations',
    family: 'interview',
    kind: 'snippet',
    title: 'Answering “What are your salary expectations?”',
    description: 'Anchor on research and keep the total package open.',
    stages: ['interviewing'],
    body: 'Based on my research for {{role}} roles at this level in [[location or remote market]], and my experience with [[key strengths]], I am targeting a base salary in the range of [[researched range]]. I am flexible on how the overall package is structured and would like to learn more about the full compensation before settling on a number.',
  },

  // ── Offers ────────────────────────────────────────────────────────────────
  {
    id: 'offer/thanks-and-time',
    family: 'offer',
    kind: 'email',
    title: 'Thanks — asking for time to decide',
    description: 'Show enthusiasm and agree a decision date.',
    when: 'Right after receiving the offer',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    body: 'Hi {{contact}},\n\nThank you so much for the offer — I am thrilled to be considered for the {{role}} role at {{company}}.\n\nI would like to review the details carefully. Would it be all right if I came back to you by [[specific date]]? In the meantime, could you send the written offer with the full breakdown of base, bonus, equity, and benefits?\n\nThank you again,\n{{myName}}',
  },
  {
    id: 'offer/questions',
    family: 'offer',
    kind: 'email',
    title: 'Questions about the offer details',
    description: 'Clarify equity, benefits, and terms before negotiating.',
    stages: ['offer'],
    subject: 'A few questions about the {{role}} offer',
    body: 'Hi {{contact}},\n\nThank you for sending the offer. Before I decide, I have a few questions:\n\n• Equity: how many shares or units, the vesting schedule and cliff, and the most recent valuation or strike price?\n• Bonus: is the target bonus guaranteed, and how was it paid out last year?\n• Benefits: what does health coverage cost employees, and is there a retirement match?\n• Time off, remote policy, and any [[other term that matters to you]]?\n\nThank you for your help,\n{{myName}}',
  },
  {
    id: 'offer/negotiate-base',
    family: 'offer',
    kind: 'email',
    title: 'Negotiating the base salary',
    description: 'Grateful, specific, and backed by evidence.',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    body: 'Hi {{contact}},\n\nThank you again for the offer. I am excited about the {{role}} role and the chance to work on [[team priority]].\n\nBased on my research for similar roles in [[market]] and the experience I bring with [[specific strength]], I was hoping for a base salary closer to [[target number]]. If we can get there, I am ready to sign and would aim to start on [[date]].\n\nI appreciate you considering this,\n{{myName}}',
  },
  {
    id: 'offer/negotiate-competing',
    family: 'offer',
    kind: 'email',
    title: 'Negotiating with a competing offer',
    description: 'Be honest, specific, and clear that they are your first choice.',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    body: 'Hi {{contact}},\n\nThank you for the offer. I want to be transparent: I have received another offer at [[total compensation or base]], with a deadline of [[date]].\n\n{{company}} is my first choice because [[specific reason]]. Is there flexibility to bring the offer closer to [[target]]? If so, I would be glad to accept.\n\nThank you for working with me on this,\n{{myName}}',
  },
  {
    id: 'offer/negotiate-terms',
    family: 'offer',
    kind: 'email',
    title: 'Negotiating beyond salary',
    description: 'Start date, sign-on bonus, remote days, title, or equity.',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    body: 'Hi {{contact}},\n\nThank you for the offer. The base salary works for me. I wanted to ask about one other part of the package: [[sign-on bonus to offset an unvested bonus / a start date of … / additional equity / remote days]].\n\n[[One-sentence reason it matters]]. If we can make that work, I am ready to accept.\n\nBest,\n{{myName}}',
  },
  {
    id: 'offer/accept',
    family: 'offer',
    kind: 'email',
    title: 'Accepting an offer',
    description: 'Confirm the key terms in writing.',
    stages: ['offer', 'accepted'],
    subject: 'Accepting the {{role}} offer',
    body: 'Hi {{contact}},\n\nI am delighted to formally accept the offer for the {{role}} position at {{company}}. To confirm: a base salary of [[amount]], [[bonus and equity terms]], and a start date of [[date]].\n\nPlease let me know what paperwork or onboarding steps you need from me. Thank you for a great process — I am excited to get started.\n\nBest regards,\n{{myName}}',
  },
  {
    id: 'offer/decline',
    family: 'offer',
    kind: 'email',
    title: 'Declining an offer',
    description: 'Gracious and brief — no need to over-explain.',
    stages: ['offer'],
    subject: 'Re: {{role}} offer',
    body: 'Hi {{contact}},\n\nThank you very much for the offer and for the time the team invested in me. After careful thought, I have decided to [[accept another role / stay in my current position]], so I must respectfully decline.\n\nI was impressed by [[something specific about the team]], and I hope we can stay in touch.\n\nWith appreciation,\n{{myName}}',
  },

  // ── Networking ────────────────────────────────────────────────────────────
  {
    id: 'networking/referral-friend',
    family: 'networking',
    kind: 'message',
    title: 'Referral request — someone you know well',
    description: 'Make it easy: link, fit, and a ready-made blurb.',
    stages: ['saved'],
    subject: 'Referral for {{role}} at {{company}}?',
    body: 'Hi {{contact}},\n\nI hope you are doing well! I noticed {{company}} is hiring for a {{role}} ([[posting link]]) and I would love to apply. Would you be comfortable referring me?\n\nIn case it helps, here is a short blurb: “[[two sentences on your experience and why you fit]].” My résumé is attached.\n\nNo pressure at all if it is not a good fit — thank you either way!\n\n{{myName}}',
  },
  {
    id: 'networking/referral-acquaintance',
    family: 'networking',
    kind: 'message',
    title: 'Referral request — weaker connection',
    description: 'Ask for advice first; a referral may follow.',
    stages: ['saved'],
    subject: 'Quick question about {{company}}',
    body: 'Hi {{contact}},\n\nWe [[how you know each other — e.g. met at …, both studied at …]]. I am exploring the {{role}} opening at {{company}} and would really value 15 minutes of your perspective on the team and what they look for.\n\nIf after chatting you think I would be a good fit, I would be grateful for a referral — but I would appreciate your insight either way.\n\nThank you,\n{{myName}}',
  },
  {
    id: 'networking/hiring-manager',
    family: 'networking',
    kind: 'email',
    title: 'Cold email to a hiring manager',
    description: 'Lead with their problem, prove it with one result.',
    stages: ['saved', 'applied'],
    subject: '{{role}} — [[one-line hook about your relevant result]]',
    body: 'Hi {{contact}},\n\nI saw you are hiring a {{role}} at {{company}}. I noticed [[something specific — a launch, a blog post, a problem in the posting]].\n\nIn my current role I [[action]] which [[measurable result]] — closely related to [[their need]]. I have applied through the careers page and wanted to introduce myself directly.\n\nWould you be open to a 15-minute conversation?\n\nBest,\n{{myName}}',
  },
  {
    id: 'networking/informational',
    family: 'networking',
    kind: 'message',
    title: 'Informational interview request',
    description: 'Learn about a team or career path — no job ask.',
    subject: 'Learning about your work at {{company}}',
    body: 'Hi {{contact}},\n\nI came across your [[profile, talk, or post]] about [[topic]] and found it really useful. I am [[one line about you]] and exploring roles like {{role}}.\n\nWould you be open to a 20-minute call in the next couple of weeks? I would love to hear how you got into the field and what you wish you had known earlier.\n\nThank you,\n{{myName}}',
  },
  {
    id: 'networking/linkedin-note',
    family: 'networking',
    kind: 'message',
    title: 'LinkedIn connection note',
    description: 'Fits LinkedIn’s 300-character limit.',
    limit: 300,
    stages: ['saved', 'applied'],
    body: 'Hi {{contact}} — I am applying for the {{role}} role at {{company}} and really admire [[specific thing]]. I would love to connect and learn more about the team. Thanks!',
  },
  {
    id: 'networking/thank-referrer',
    family: 'networking',
    kind: 'message',
    title: 'Thanking a referrer',
    description: 'Close the loop — whatever the outcome.',
    stages: ['applied', 'interviewing', 'offer', 'rejected'],
    subject: 'Thank you for the referral',
    body: 'Hi {{contact}},\n\nThank you again for referring me for the {{role}} role at {{company}}. Quick update: [[where things stand — e.g. I have a second interview next week]].\n\nI really appreciate you vouching for me. Let me know if I can ever return the favor.\n\n{{myName}}',
  },
  {
    id: 'networking/reference-request',
    family: 'networking',
    kind: 'email',
    title: 'Asking someone to be a reference',
    description: 'Give them context so they can speak to the right things.',
    stages: ['interviewing', 'offer'],
    subject: 'Would you be a reference for me?',
    body: 'Hi {{contact}},\n\nI am in the final stages for a {{role}} role at {{company}}, and they have asked for references. Would you be willing to be one?\n\nIf so, it would help if you could speak to [[project you worked on together]] and my [[strength relevant to the role]]. The role focuses on [[key responsibility]]. They may reach out by [[email or phone]] in the next [[timeframe]].\n\nThank you so much,\n{{myName}}',
  },
  {
    id: 'networking/reconnect',
    family: 'networking',
    kind: 'message',
    title: 'Reconnecting with a former colleague',
    description: 'Warm up a dormant connection before you need it.',
    body: 'Hi {{contact}},\n\nIt has been a while since we worked together on [[project]] — I hope things are going well at [[their company]]! I have been [[what you have been up to]] and am starting to explore {{role}} roles.\n\nI would love to catch up and hear what you are working on. Coffee or a quick call sometime in the next few weeks?\n\n{{myName}}',
  },

  // ── Résumé snippets ───────────────────────────────────────────────────────
  {
    id: 'resume/summary-new-grad',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary — new graduate',
    description: 'Lead with what you built, not what you studied.',
    body: '[[Degree]] graduate in [[field]] with hands-on experience building [[type of project]] using [[two or three core skills]]. Built [[project]] that [[result or user count]]. Looking to grow as a {{role}} on a team that values [[something you care about]].',
  },
  {
    id: 'resume/summary-mid',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary — mid-level',
    description: 'Specialty, scope, and one quantified result.',
    body: '[[Title]] with [[N]] years of experience building [[domain or product type]] with [[core stack]]. Delivered [[measurable outcome]] by [[how]]. Strong in [[two strengths]]; looking to bring that focus to a {{role}} role.',
  },
  {
    id: 'resume/summary-senior',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary — senior / staff',
    description: 'Ownership, technical judgment, and influence.',
    body: 'Senior [[title]] with [[N]] years leading [[systems or products]] at [[scale]]. Owned [[area]] end to end, from [[design decision]] to [[measurable outcome]]. Known for [[strength — e.g. turning ambiguous problems into shipped roadmaps]] and mentoring [[number]] engineers.',
  },
  {
    id: 'resume/summary-manager',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary — engineering manager',
    description: 'Team outcomes, hiring, and delivery.',
    body: 'Engineering manager leading [[team size]] engineers across [[areas]]. Grew the team from [[N]] to [[M]], improved [[delivery metric]] by [[amount]], and shipped [[major initiative]]. Focused on clear goals, fast feedback, and [[your management value]].',
  },
  {
    id: 'resume/summary-career-change',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary — career change',
    description: 'Bridge the old field to the new role.',
    body: '[[New field]] professional with a background in [[previous field]]. Combines [[transferable strength]] with recent hands-on work in [[new skills]], including [[project]] that [[result]]. Bringing [[unique perspective]] to a {{role}} role.',
  },
  {
    id: 'resume/bullet-xyz',
    family: 'resume',
    kind: 'snippet',
    group: 'Bullet formulas',
    title: 'Bullet — accomplished X, measured by Y, by doing Z',
    description: 'The most reliable bullet structure.',
    body: 'Accomplished [[X — what changed]] as measured by [[Y — number, percent, or time]], by doing [[Z — what you did and with which tools]].',
  },
  {
    id: 'resume/bullet-impact',
    family: 'resume',
    kind: 'snippet',
    group: 'Bullet formulas',
    title: 'Bullet — action, scope, result',
    description: 'Strong verb, the size of the thing, the outcome.',
    body: '[[Led / Built / Redesigned]] [[what]] for [[scope — users, requests per second, team size]], [[result — cutting X by N% / growing Y to Z]].',
  },
  {
    id: 'resume/bullet-problem',
    family: 'resume',
    kind: 'snippet',
    group: 'Bullet formulas',
    title: 'Bullet — problem, fix, effect',
    description: 'Good for reliability, performance, and cleanup work.',
    body: 'Diagnosed [[problem]] causing [[cost or pain]]; [[fix you implemented]], reducing [[metric]] from [[before]] to [[after]].',
  },
  {
    id: 'resume/project-entry',
    family: 'resume',
    kind: 'snippet',
    group: 'Projects',
    title: 'Project entry',
    description: 'For portfolios, side projects, and coursework.',
    body: '[[Project name]] — [[one-line description]] ([[link]])\n• Built with [[stack]]; [[your role if a team project]]\n• [[Most impressive technical detail]]\n• [[Users, stars, performance, or other outcome]]',
  },

  // ── Hiring teams ──────────────────────────────────────────────────────────
  {
    id: 'hiring/job-description',
    family: 'hiring',
    kind: 'document',
    title: 'Job description outline',
    description: 'Clear, inclusive, and honest about the work.',
    body: '{{role}} at {{company}}\n\nAbout the team\n[[What the team owns and why it matters]]\n\nWhat you will do\n• [[Responsibility 1]]\n• [[Responsibility 2]]\n• [[Responsibility 3]]\n\nWhat you will bring\n• [[Must-have 1]]\n• [[Must-have 2]]\n\nNice to have\n• [[Optional skill]]\n\nCompensation and benefits\n[[Salary range]], [[equity and bonus]], [[key benefits]]\n\nLocation: [[remote / hybrid / on-site and where]]\n\nWe encourage you to apply even if you do not meet every requirement.',
  },
  {
    id: 'hiring/interview-invite',
    family: 'hiring',
    kind: 'email',
    title: 'Interview invitation',
    description: 'Everything a candidate needs to prepare.',
    subject: 'Interview for {{role}} at {{company}}',
    body: 'Hi {{contact}},\n\nThank you for applying for the {{role}} role. We would love to invite you to a [[length]] [[interview type]] with [[interviewer names and titles]].\n\nPlease pick a time that works for you here: [[scheduling link]]. The conversation will cover [[topics]]; [[what to prepare, if anything]].\n\nIf you need any accommodations, just let me know.\n\nBest,\n{{myName}}',
  },
  {
    id: 'hiring/reject-application',
    family: 'hiring',
    kind: 'email',
    title: 'Rejection after application',
    description: 'Kind, quick, and final.',
    subject: 'Your application for {{role}}',
    body: 'Hi {{contact}},\n\nThank you for your interest in the {{role}} role at {{company}} and for the time you put into your application. After careful review, we have decided not to move forward at this time.\n\nWe will keep your details on file and encourage you to apply for future openings that match your experience.\n\nBest wishes,\n{{myName}}',
  },
  {
    id: 'hiring/reject-interview',
    family: 'hiring',
    kind: 'email',
    title: 'Rejection after interviews',
    description: 'Acknowledge the effort; offer feedback if you can.',
    subject: 'Update on the {{role}} role',
    body: 'Hi {{contact}},\n\nThank you for the time you spent interviewing with us for the {{role}} role. The team enjoyed meeting you, especially [[something specific]].\n\nAfter a lot of discussion, we have decided to move forward with another candidate whose experience more closely matches [[specific need]]. [[Optional: one piece of constructive feedback.]]\n\nWe would be glad to stay in touch about future roles.\n\nBest,\n{{myName}}',
  },
  {
    id: 'hiring/offer-email',
    family: 'hiring',
    kind: 'email',
    title: 'Offer email to a candidate',
    description: 'The headline terms, the deadline, and who to call.',
    subject: 'Your offer to join {{company}}',
    body: 'Hi {{contact}},\n\nWe are thrilled to offer you the {{role}} position at {{company}}!\n\nHighlights:\n• Base salary: [[amount]]\n• Bonus and equity: [[terms]]\n• Start date: [[date]]\n• Benefits: [[summary]]\n\nThe full offer letter is attached. Please let us know by [[decision date]], and reach out with any questions — I am happy to set up time with [[hiring manager]].\n\nWelcome (we hope)!\n{{myName}}',
  },
  {
    id: 'hiring/take-home',
    family: 'hiring',
    kind: 'document',
    title: 'Take-home assignment brief',
    description: 'Time-boxed, realistic, and clearly scored.',
    body: '{{role}} — take-home exercise\n\nThe problem\n[[A realistic, scoped problem from your team’s work]]\n\nWhat we ask\n• [[Deliverable 1]]\n• [[Deliverable 2]]\n\nTime box: please spend no more than [[2–4]] hours. Incomplete is fine — tell us what you would do next.\n\nHow we evaluate\n• [[Criterion 1 — e.g. correctness]]\n• [[Criterion 2 — e.g. clarity and tradeoffs]]\n\nSubmit by [[date]] via [[method]]. Questions? Reply to this email.',
  },
  {
    id: 'hiring/reference-check',
    family: 'hiring',
    kind: 'snippet',
    title: 'Reference check questions',
    description: 'Structured questions that surface real signal.',
    body: '• How do you know {{contact}}, and for how long did you work together?\n• What was their biggest contribution to the team?\n• Describe a time they handled a difficult problem or disagreement.\n• Where did they grow the most while you worked together?\n• What kind of environment or manager brings out their best work?\n• On a scale of 1–10, how strongly would you want to work with them again — and why not higher?',
  },
];

function coverLetterTemplates(): JobTemplate[] {
  const groupLabel = new Map(coverStarterCategories.map((c) => [c.id, c.label]));
  return coverStarters.map((starter) => ({
    id: `cover/${starter.id}`,
    family: 'cover_letter',
    kind: 'document',
    title: starter.title,
    description: starter.description,
    group: groupLabel.get(starter.category) ?? 'Cover letters',
    tone: starter.tone,
    stages: ['saved', 'applied'],
    body: starter.body.replaceAll('[[your name]]', '{{myName}}'),
  }));
}

function answerTemplates(): JobTemplate[] {
  const groupLabel = new Map<string, string>(answerStarterCategories.map((c) => [c.id, c.label]));
  return answerStarters.map((starter): JobTemplate => {
    const group = groupLabel.get(starter.sampleGroup ?? starter.category);
    return {
      id: `answer/${starter.id}`,
      family: 'answer',
      kind: 'answer',
      title: starter.question,
      description: group ?? 'Screening answer',
      ...(group ? { group } : {}),
      answerCategory: starter.category,
      body: starter.answer,
    };
  });
}

let cached: readonly JobTemplate[] | null = null;

/** The whole library, written templates first, then the cover-letter and answer samples. */
export function allJobTemplates(): readonly JobTemplate[] {
  cached ??= [...WRITTEN_TEMPLATES, ...coverLetterTemplates(), ...answerTemplates()];
  return cached;
}

export interface TemplateContext {
  role?: string;
  company?: string;
  contact?: string;
  contactEmail?: string;
  myName?: string;
}

const TOKEN_FALLBACKS: Readonly<Record<keyof Omit<TemplateContext, 'contactEmail'>, string>> = {
  role: '[[job title]]',
  company: '[[company]]',
  contact: '[[first name]]',
  myName: '[[your name]]',
};

/** Swap `{{tokens}}` for the context; anything unknown becomes a `[[field]]` to finish. */
export function fillTemplateText(text: string, context: TemplateContext): string {
  return text.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    if (!(key in TOKEN_FALLBACKS)) return match;
    const value = context[key as keyof typeof TOKEN_FALLBACKS]?.trim();
    return value || TOKEN_FALLBACKS[key as keyof typeof TOKEN_FALLBACKS];
  });
}

const STAGE_FAMILY: Readonly<Record<ApplicationStatus, TemplateFamily>> = {
  tentative: 'networking',
  no_response: 'follow_up',
  saved: 'networking',
  in_progress: 'follow_up',
  applied: 'follow_up',
  interviewing: 'interview',
  offer: 'offer',
  accepted: 'offer',
  rejected: 'follow_up',
  withdrawn: 'follow_up',
};

/** Templates written for a tracker stage, the stage's own family first. */
export function templatesForStage(status: ApplicationStatus): JobTemplate[] {
  const lead = STAGE_FAMILY[status];
  const writingStage =
    status === 'tentative' ? 'saved' : status === 'no_response' ? 'applied' : status;
  const fits = allJobTemplates().filter(
    (template) =>
      template.family !== 'cover_letter' &&
      template.family !== 'answer' &&
      (template.stages?.includes(status) || template.stages?.includes(writingStage)),
  );
  return [
    ...fits.filter((template) => template.family === lead),
    ...fits.filter((template) => template.family !== lead),
  ];
}

export function searchJobTemplates(
  templates: readonly JobTemplate[],
  query: string,
): JobTemplate[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...templates];
  return templates.filter((template) =>
    [
      template.title,
      template.description,
      template.when,
      template.group,
      template.subject,
      template.body,
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase()
      .includes(needle),
  );
}

export function wordCount(text: string): number {
  const words = text.trim().match(/\S+/g);
  return words ? words.length : 0;
}

/** Encoded length mail clients reliably accept in a `mailto:` link (Outlook is the tightest). */
export const MAILTO_MAX_LENGTH = 2000;

export interface MailtoLink {
  href: string;
  /** True when the body had to be shortened to fit the link. */
  truncated: boolean;
}

function buildMailto(to: string, subject: string | undefined, body: string): string {
  const params = new URLSearchParams();
  if (subject) params.set('subject', subject);
  params.set('body', body);
  return `mailto:${to}?${params.toString().replace(/\+/g, '%20')}`;
}

/** A `mailto:` link whose encoded length fits {@link MAILTO_MAX_LENGTH}. */
export function mailtoLink(input: {
  to?: string | undefined;
  subject?: string | undefined;
  body: string;
}): MailtoLink {
  const to = (input.to ?? '').replace(/[\s?&#]/g, '');
  const full = buildMailto(to, input.subject, input.body);
  if (full.length <= MAILTO_MAX_LENGTH) return { href: full, truncated: false };
  let low = 0;
  let high = input.body.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (
      buildMailto(to, input.subject, `${input.body.slice(0, mid)}…`).length <= MAILTO_MAX_LENGTH
    ) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return { href: buildMailto(to, input.subject, `${input.body.slice(0, low)}…`), truncated: true };
}
