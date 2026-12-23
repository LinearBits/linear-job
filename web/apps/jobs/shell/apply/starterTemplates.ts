import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { AnswerStarter, GeneralAnswerStarterGroup } from './answers/answerStarterTypes';
import { technicalQuestionStarters } from './answers/technicalQuestionStarters';
import {
  coverStarterCategories,
  coverStarters,
  type CoverStarter,
  type CoverStarterCategory,
} from './coverStarterData';

export type { AnswerStarter, GeneralAnswerStarterGroup, CoverStarter, CoverStarterCategory };
export { coverStarterCategories, coverStarters };

export const answerStarterCategories: {
  id: GeneralAnswerStarterGroup | Exclude<AnswerCategory, 'general'>;
  label: string;
}[] = [
  { id: 'work_examples', label: 'Work examples' },
  { id: 'qualifications', label: 'Qualifications' },
  { id: 'practical_details', label: 'Practical details' },
  { id: 'motivation', label: 'Motivation' },
  { id: 'work_auth', label: 'Work authorization' },
  { id: 'compensation', label: 'Compensation' },
  { id: 'relocation', label: 'Location & schedule' },
  { id: 'eeo', label: 'EEO' },
];

export const answerStarters: AnswerStarter[] = [
  {
    id: 'start-date',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'When could you start?',
    answer: 'I could start on [[date or notice period]].',
  },
  {
    id: 'work-style',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'How do you organize your work?',
    answer:
      'I clarify the goal and deadline, break the work into visible milestones, and share progress with the people who depend on it. For example, [[one real example]].',
  },
  {
    id: 'strength',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'What is one of your strengths?',
    answer:
      'One strength I bring is [[specific strength]]. In [[real situation]], I used it to [[action and result]].',
  },
  {
    id: 'growth',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'What skill are you developing?',
    answer:
      'I am developing [[skill]] through [[course, project, or practice]]. Recently I [[specific progress]], and I am applying that learning to [[next step]].',
  },
  {
    id: 'challenge',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Tell us about a challenge you solved.',
    answer:
      'The challenge was [[situation]]. I was responsible for [[task]], took [[action]], and the result was [[measurable or observed outcome]].',
  },
  {
    id: 'feedback',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'How do you handle feedback?',
    answer:
      'I ask for a concrete example, confirm what should change, and follow up after applying it. In [[real situation]], that helped me [[result]].',
  },
  {
    id: 'authorization',
    choices: ['Yes', 'No'],
    category: 'work_auth',
    question: 'Are you legally authorized to work in the location of this role?',
    answer:
      '[[Answer yes or no based on your current legal status. Add context only if requested.]]',
  },
  {
    id: 'sponsorship',
    choices: ['Yes', 'No'],
    category: 'work_auth',
    question: 'Will you now or in the future require employment visa sponsorship?',
    answer: '[[Answer yes or no based on your actual needs, including future needs.]]',
  },
  {
    id: 'work-country',
    category: 'work_auth',
    question: 'Which countries are you authorized to work in?',
    answer: '[[List only countries where you currently have work authorization.]]',
  },
  {
    id: 'salary',
    category: 'compensation',
    question: 'What compensation range are you seeking?',
    answer:
      'I am targeting [[currency and range]] based on the scope of the role and total compensation. I am open to discussing the full package.',
  },
  {
    id: 'hourly',
    category: 'compensation',
    question: 'What is your hourly rate expectation?',
    answer:
      'My target is [[currency and hourly range]], depending on the scope and contract terms.',
  },
  {
    id: 'comp-flex',
    category: 'compensation',
    question: 'Is your compensation expectation flexible?',
    answer:
      'I would like to understand the role’s scope and total package. My current target is [[currency and range]], and I am open to a conversation.',
  },
  {
    id: 'relocate',
    choices: ['Yes', 'No'],
    category: 'relocation',
    question: 'Are you willing to relocate?',
    answer: '[[Answer yes or no. If yes, name the locations and timing you can actually support.]]',
  },
  {
    id: 'onsite',
    category: 'relocation',
    question: 'Can you work on site or in a hybrid schedule?',
    answer: '[[State your actual on-site availability, location, and any limits.]]',
  },
  {
    id: 'travel',
    category: 'relocation',
    question: 'Are you willing to travel for work?',
    answer: '[[State the amount of travel you can actually support.]]',
  },
  {
    id: 'why-role',
    category: 'motivation',
    question: 'Why are you interested in this role?',
    answer:
      'I am interested in the opportunity to work on [[specific responsibility]] and use my experience with [[relevant example]]. The role’s focus on [[posting detail]] is especially compelling to me.',
  },
  {
    id: 'why-company',
    category: 'motivation',
    question: 'Why do you want to work for our company?',
    answer:
      'I am drawn to [[specific product, mission, or approach]] because [[genuine reason]]. I would be excited to contribute [[relevant skill or experience]] to that work.',
  },
  {
    id: 'fit',
    category: 'motivation',
    question: 'What makes you a good fit?',
    answer:
      'The role asks for [[specific requirement]]. I have used that skill in [[real project or role]], where I [[action and result]].',
  },
  {
    id: 'impact',
    category: 'motivation',
    question: 'What would you hope to accomplish in this role?',
    answer:
      'I would first learn how the team measures success, then focus on [[priority from the posting]]. My experience with [[relevant example]] would help me contribute.',
  },
  {
    id: 'career-goals',
    category: 'motivation',
    question: 'How does this role fit your career goals?',
    answer:
      'I want to deepen my work in [[area]] while contributing to [[type of impact]]. This role offers that combination through [[specific responsibility]].',
  },
  {
    id: 'gender',
    category: 'eeo',
    choices: ['Male', 'Female', 'I prefer not to specify'],
    question: 'How do you describe your gender?',
    answer:
      '[[Choose the option that matches your gender, or Prefer not to answer when available.]]',
  },
  {
    id: 'veteran',
    category: 'eeo',
    choices: [
      'I identify as one or more of the classifications of protected veteran listed above',
      'I am not a protected veteran',
      'I prefer not to specify',
    ],
    question: 'What is your veteran status?',
    answer:
      '[[Choose the veteran status that applies to you, or Prefer not to answer when available.]]',
  },
  {
    id: 'disability',
    category: 'eeo',
    question: 'What is your disability status?',
    answer:
      '[[Choose the disability status that applies to you, or Prefer not to answer when available.]]',
  },
  {
    id: 'ethnicity',
    category: 'eeo',
    choices: [
      'Hispanic or Latino',
      'American Indian or Alaska Native (Not Hispanic or Latino)',
      'Asian (Not Hispanic or Latino)',
      'Black or African American (Not Hispanic or Latino)',
      'Native Hawaiian or Other Pacific Islander (Not Hispanic or Latino)',
      'Two or More Races (Not Hispanic or Latino)',
      'White (Not Hispanic or Latino)',
      'I prefer not to specify',
    ],
    question: 'How do you describe your race or ethnicity?',
    answer:
      '[[Choose the race or ethnicity option(s) that match how you identify, or Prefer not to answer when available.]]',
  },
  {
    id: 'notice-period',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'What is your notice period?',
    answer: 'My notice period is [[actual number of weeks or date]].',
  },
  {
    id: 'recent-project',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Tell us about a recent project you are proud of.',
    answer:
      'I worked on [[project and goal]]. My contribution was [[specific action]], and we observed [[result]]. I am proud of [[why this mattered]].',
  },
  {
    id: 'priorities',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'How do you manage competing priorities?',
    answer:
      'I confirm the impact and deadline of each request, surface tradeoffs to [[stakeholders]], and agree on the order of work. In [[real example]], that led to [[result]].',
  },
  {
    id: 'disagreement',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Tell us about a disagreement at work.',
    answer:
      'In [[situation]], we disagreed about [[decision]]. I asked about [[constraint or evidence]], shared [[my reasoning]], and we agreed to [[action]]. The outcome was [[result or lesson]].',
  },
  {
    id: 'mistake',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Tell us about a mistake and what you learned.',
    answer:
      'I [[specific mistake]] in [[context]]. I corrected it by [[action]], told [[people affected]], and changed [[process or habit]]. Since then, [[observed result]].',
  },
  {
    id: 'collaboration',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'How do you collaborate across teams?',
    answer:
      'On [[project]], I aligned [[teams]] around [[shared goal]], clarified [[ownership or decision]], and kept progress visible through [[practice]]. We achieved [[outcome]].',
  },
  {
    id: 'remote-time-zone',
    category: 'relocation',
    question: 'Which time zones can you work with?',
    answer:
      'I am based in [[time zone]] and can reliably overlap with [[specific hours and time zones]].',
  },
  {
    id: 'relocation-date',
    category: 'relocation',
    question: 'When could you relocate?',
    answer:
      'I could relocate to [[location]] by [[actual date]], subject to [[real condition, if any]].',
  },
  {
    id: 'hybrid-days',
    category: 'relocation',
    question: 'How many days can you work on site?',
    answer: 'I can work on site [[number of days]] per week in [[location]], starting [[date]].',
  },
  {
    id: 'contract-rate',
    category: 'compensation',
    question: 'What is your contract rate?',
    answer:
      'My target rate is [[currency and amount per hour or day]] for [[scope and duration]]. I would confirm the terms before committing.',
  },
  {
    id: 'pay-minimum',
    category: 'compensation',
    question: 'What is the minimum compensation you would consider?',
    answer:
      'My current minimum is [[currency and amount]] for [[salary period]], depending on the full role and benefits.',
  },
  {
    id: 'why-change',
    category: 'motivation',
    question: 'Why are you looking for a new role?',
    answer:
      'I am looking for [[specific work or growth opportunity]]. In my current or recent role, I [[relevant contribution]], and I would like to apply that experience to [[responsibility in this posting]].',
  },
  {
    id: 'first-months',
    category: 'motivation',
    question: 'What would you focus on in your first months?',
    answer:
      'I would learn [[team process or customer need]], align on [[success measure]], and then contribute to [[specific priority from the posting]]. I would validate the plan with the team first.',
  },
  {
    id: 'mission-value',
    category: 'motivation',
    question: 'Which part of our mission matters to you?',
    answer:
      '[[Specific part of the mission]] matters to me because [[genuine connection]]. My experience with [[real example]] could help me contribute to [[related work]].',
  },
  {
    id: 'portfolio-link',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'Where can we see examples of your work?',
    answer:
      'You can view [[portfolio or project URL]]. The most relevant example is [[project name]] because it shows [[specific skill or contribution]].',
  },
  {
    id: 'references',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'Can you provide references?',
    answer:
      '[[State whether you can provide references and at what stage, based on your actual situation.]]',
  },
  {
    id: 'tools-used',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'Which tools or technologies have you used for this work?',
    answer:
      'I have used [[tools you have actually used]] in [[real project or role]]. I used them to [[specific task]] and can describe [[result or lesson]].',
  },
  {
    id: 'years-with-skill',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'How many years of experience do you have with this skill?',
    answer:
      'I have [[verified number of years]] of experience with [[named skill]], including [[relevant real work]].',
  },
  {
    id: 'employment-gap',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'Would you like to explain a gap in your work history?',
    answer:
      'During [[dates you choose to share]], I [[accurate, comfortable explanation]]. Since then, I have [[relevant preparation or work]].',
  },
  {
    id: 'leadership-example',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Describe a time you led an initiative.',
    answer:
      'I led [[actual initiative]] by aligning [[people involved]] around [[goal]], making [[decision]], and tracking [[verified result]].',
  },
  {
    id: 'stakeholder-example',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'How do you work with stakeholders from different teams?',
    answer:
      'In [[real project]], I clarified [[different needs]], agreed on [[shared decision or process]], and kept [[stakeholders]] informed through [[specific practice]]. The result was [[observed outcome]].',
  },
  {
    id: 'learn-new-tool',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'How do you learn a new tool or system?',
    answer:
      'When I needed to learn [[actual tool]], I started with [[documentation, practice, or colleague guidance]], built [[small real example]], and checked my work through [[feedback or test]].',
  },
  {
    id: 'deadline-example',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Tell us about a time you worked under a tight deadline.',
    answer:
      'For [[real project]], the deadline was [[actual constraint]]. I prioritized [[essential work]], communicated [[tradeoff]], and delivered [[verified outcome]].',
  },
  {
    id: 'interview-availability',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'When are you available to interview?',
    answer:
      'I am available [[actual dates and times with time zone]]. Please let me know which slot works for the team.',
  },
  {
    id: 'languages',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'Which languages do you speak or write professionally?',
    answer:
      'I use [[languages you can actually work in]] at [[accurate proficiency level]]. I have used them for [[relevant real setting, if applicable]].',
  },
  {
    id: 'certifications',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'Do you hold any certifications relevant to this role?',
    answer:
      'I hold [[current, verifiable certification and issuer]], earned [[date if relevant]]. It relates to [[role responsibility]].',
  },
  {
    id: 'work-hours',
    category: 'relocation',
    question: 'What hours or shifts can you work?',
    answer:
      'I can work [[actual hours or shifts]] in [[time zone or location]]. Any constraints I need the team to consider are [[accurate availability details]].',
  },
  {
    id: 'preferred-arrangement',
    choices: ['Remote', 'Hybrid', 'On-site'],
    category: 'relocation',
    question: 'What work arrangement are you looking for?',
    answer:
      'I am looking for [[remote, hybrid, or on-site preference]] in [[actual location or time zone]]. I can discuss [[specific flexibility, if any]].',
  },
  ...technicalQuestionStarters,
];

export function hasTemplateFields(value: string): boolean {
  return /\[\[|\]\]|\{\{|\}\}/.test(value);
}

export function templateFields(value: string): string[] {
  return [...new Set(value.match(/\[\[[^\[\]\n]+\]\]|\{\{[^{}\n]+\}\}/g) ?? [])];
}

export function fillTemplateField(value: string, field: string, detail: string): string {
  return value.split(field).join(detail.trim());
}

export interface CoverStarterCandidateContext {
  fullName?: string;
  location?: string;
  currentTitle?: string;
  topSkills?: readonly string[];
}

export function fillCoverStarter(
  starter: CoverStarter,
  job?: { title: string; companyName: string },
  candidate?: CoverStarterCandidateContext,
): string {
  let body = starter.body
    .replaceAll('{{role}}', job?.title || '[[job title]]')
    .replaceAll('{{company}}', job?.companyName || '[[company]]');
  const fullName = candidate?.fullName?.trim();
  if (fullName) {
    body = body.replaceAll('[[your name]]', fullName);
  }
  const location = candidate?.location?.trim();
  if (location) {
    body = body.replaceAll('[[current location]]', location);
  }
  const skills = (candidate?.topSkills ?? []).map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) {
    body = body.replaceAll('[[relevant skill]]', skills.slice(0, 3).join(', '));
  }
  const title = candidate?.currentTitle?.trim();
  if (title) {
    body = body.replaceAll('[[relevant experience]]', title);
  }
  return body;
}
