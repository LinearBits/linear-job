import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { AnswerStarter, GeneralAnswerStarterGroup } from './answers/answerStarterTypes';
import { technicalQuestionStarters } from './answers/technicalQuestionStarters';

export type { AnswerStarter, GeneralAnswerStarterGroup };

export type CoverStarterCategory =
  | 'opening'
  | 'experience'
  | 'transition'
  | 'situation'
  | 'specialized';

export const coverStarterCategories: { id: CoverStarterCategory; label: string }[] = [
  { id: 'opening', label: 'Core letters' },
  { id: 'experience', label: 'Experience' },
  { id: 'transition', label: 'Career moves' },
  { id: 'situation', label: 'Specific situations' },
  { id: 'specialized', label: 'Specialized roles' },
];

export interface CoverStarter {
  id: string;
  title: string;
  category: CoverStarterCategory;
  description: string;
  tone: string;
  body: string;
}

// Double brackets flag details that must come from the candidate. Samples are
// never saved or sent until the candidate replaces them and saves the draft.
export const coverStarters: CoverStarter[] = [
  {
    id: 'concise',
    title: 'Short and direct',
    category: 'opening',
    tone: 'concise',
    description: 'A focused introduction for a busy hiring team.',
    body: 'Dear hiring team,\n\nI am applying for the {{role}} position at {{company}}. My experience with [[relevant skill or project]] connects directly to [[requirement from the posting]]. I would welcome the chance to show how [[specific result you achieved]] could help your team.\n\nThank you for your consideration. I would be glad to discuss the role.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'value',
    title: 'Value first',
    category: 'opening',
    tone: 'professional',
    description: 'Lead with one measurable contribution.',
    body: 'Dear hiring team,\n\nThe {{role}} opportunity at {{company}} caught my attention because [[specific reason]]. In [[project or role]], I [[action you took]] and achieved [[measurable result]]. That work prepared me to contribute to [[priority named in the posting]].\n\nI would be pleased to discuss how I could bring that approach to your team.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'mission',
    title: 'Mission connection',
    category: 'opening',
    tone: 'enthusiastic',
    description: 'Connect your motivation to the employer’s work.',
    body: 'Dear hiring team,\n\nI am interested in the {{role}} role at {{company}} because [[specific product, mission, or challenge]]. My background in [[relevant experience]] has taught me [[lesson or skill]], and I applied it when [[concrete example]].\n\nI would welcome a conversation about how that experience fits your team’s current goals.\n\nBest,\n[[your name]]',
  },
  {
    id: 'technical',
    title: 'Technical specialist',
    category: 'experience',
    tone: 'professional',
    description: 'Show a technical decision and its effect.',
    body: 'Dear hiring team,\n\nI am applying for {{company}}’s {{role}} position. In [[system or product]], I chose [[technical approach]] to address [[constraint]]. The result was [[verified outcome]], and the work sharpened my judgment around [[skill relevant to this role]].\n\nI would enjoy bringing this practical approach to [[specific team challenge]].\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'senior',
    title: 'Senior individual contributor',
    category: 'experience',
    tone: 'professional',
    description: 'Balance depth, ownership, and collaboration.',
    body: 'Dear hiring team,\n\nThe {{role}} role at {{company}} calls for [[specific capability]]. I have used that capability while owning [[scope of work]], partnering with [[teams or stakeholders]], and delivering [[specific outcome]]. I can speak in detail about the tradeoffs behind [[relevant decision]].\n\nI would value the opportunity to learn more about the team’s priorities and share how I could contribute.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'leadership',
    title: 'Team leadership',
    category: 'experience',
    tone: 'formal',
    description: 'Present a leadership example without vague claims.',
    body: 'Dear hiring team,\n\nI am writing to apply for the {{role}} position at {{company}}. While leading [[team or initiative]], I aligned [[stakeholders]] around [[goal]] and helped deliver [[result]]. I learned to [[leadership practice relevant to the role]], which I would bring to your team.\n\nThank you for reviewing my application. I welcome the opportunity to discuss the role.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'first-role',
    title: 'First professional role',
    category: 'transition',
    tone: 'enthusiastic',
    description: 'Use coursework, projects, or community work as evidence.',
    body: 'Dear hiring team,\n\nI am excited to apply for the {{role}} role at {{company}}. Through [[course, project, or volunteer work]], I practiced [[relevant skill]] and built [[specific result]]. I am eager to keep learning while contributing to [[team goal from the posting]].\n\nI would appreciate the chance to discuss the work and how I could support your team.\n\nBest,\n[[your name]]',
  },
  {
    id: 'career-change',
    title: 'Career change',
    category: 'transition',
    tone: 'professional',
    description: 'Translate earlier work into the new role.',
    body: 'Dear hiring team,\n\nI am applying for the {{role}} position at {{company}} after working in [[previous field]]. The transition is deliberate: [[reason tied to this role]]. My earlier work on [[project]] required [[transferable skill]], and I have since strengthened [[new skill]] through [[specific evidence]].\n\nI would welcome the opportunity to bring both perspectives to your team.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'return',
    title: 'Return to work',
    category: 'transition',
    tone: 'professional',
    description: 'Keep the focus on current readiness.',
    body: 'Dear hiring team,\n\nI am interested in the {{role}} position at {{company}}. My experience in [[relevant work]] prepared me to [[contribution]]. More recently, I [[recent project, training, or practice]] to keep [[specific skill]] current.\n\nI am ready to contribute and would welcome a discussion about the team’s needs.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'remote',
    title: 'Remote collaboration',
    category: 'situation',
    tone: 'conversational',
    description: 'Describe an actual remote work habit.',
    body: 'Hello {{company}} team,\n\nI am applying for the {{role}} role. When working across [[teams or time zones]], I use [[specific communication habit]] to keep decisions clear. For example, [[concrete project and outcome]]. That practice seems relevant to [[collaboration need in the posting]].\n\nI would enjoy discussing how your team works and where I could help.\n\nBest,\n[[your name]]',
  },
  {
    id: 'relocation',
    title: 'Relocation context',
    category: 'situation',
    tone: 'professional',
    description: 'Address location directly and accurately.',
    body: 'Dear hiring team,\n\nI am applying for the {{role}} position at {{company}}. I am currently based in [[current location]] and [[your actual relocation plan or availability]]. My work on [[relevant example]] relates to [[requirement in the role]], and I would welcome the chance to contribute.\n\nThank you for considering my application.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'referral',
    title: 'Referral introduction',
    category: 'situation',
    tone: 'conversational',
    description: 'Mention a referral only when you have one.',
    body: 'Hello {{company}} team,\n\n[[referrer name]] encouraged me to look at the {{role}} opening. After learning about [[specific team or product]], I saw a strong link to my work on [[relevant project]], where I [[action and outcome]].\n\nI would welcome a conversation about the role and how I could contribute.\n\nBest,\n[[your name]]',
  },
  {
    id: 'product',
    title: 'Product and strategy',
    category: 'experience',
    tone: 'professional',
    description: 'Show how you found a customer need and chose a direction.',
    body: 'Dear {{company}} team,\n\nI am applying for the {{role}} role. In [[product or initiative]], I learned from [[customer evidence]], prioritized [[decision]], and worked with [[partners]] to deliver [[observed result]]. That experience relates to [[specific product challenge in the posting]].\n\nI would welcome a discussion about how your team makes product decisions and where I could contribute.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'data',
    title: 'Data and analytics',
    category: 'experience',
    tone: 'professional',
    description: 'Connect a real analysis to a decision or outcome.',
    body: 'Dear hiring team,\n\nThe {{role}} position at {{company}} interests me because [[specific analytical challenge]]. In [[project]], I worked with [[data or method]] to answer [[question]], checked [[quality or limitation]], and helped [[team]] decide [[action]]. The result was [[verified outcome]].\n\nI would be glad to share the analysis and discuss how I could support your team.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'customer',
    title: 'Customer-facing role',
    category: 'experience',
    tone: 'conversational',
    description: 'Lead with a specific customer problem you resolved.',
    body: 'Hello {{company}} team,\n\nI am interested in the {{role}} opening. While working with [[type of customer]], I noticed [[specific need]], coordinated [[action]], and helped achieve [[customer outcome]]. I enjoy combining careful listening with clear follow-through, especially when [[challenge named in the posting]].\n\nI would welcome a chance to learn more about your customers and team.\n\nBest,\n[[your name]]',
  },
  {
    id: 'design',
    title: 'Design and research',
    category: 'experience',
    tone: 'professional',
    description: 'Explain a design decision and the evidence behind it.',
    body: 'Dear hiring team,\n\nI am applying for {{company}}’s {{role}} position. In [[design project]], I studied [[user need or constraint]], explored [[options]], and chose [[design decision]] with [[team or stakeholders]]. We learned [[observed result or remaining question]]. That process fits [[specific responsibility in the posting]].\n\nI would enjoy discussing the work and how I could contribute to your team.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'operations',
    title: 'Operations improvement',
    category: 'experience',
    tone: 'professional',
    description: 'Describe a process improvement with a clear result.',
    body: 'Dear {{company}} team,\n\nThe {{role}} role calls for [[operational capability]]. In [[team or process]], I found [[bottleneck]], worked with [[partners]] to change [[specific step]], and measured [[result]]. I learned how to make improvements that people can keep using.\n\nI would welcome a conversation about your current priorities and where that experience could help.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'internship',
    title: 'Internship',
    category: 'transition',
    tone: 'enthusiastic',
    description: 'Turn a course or independent project into relevant evidence.',
    body: 'Dear hiring team,\n\nI am applying for the {{role}} internship at {{company}}. In [[course, club, or personal project]], I used [[relevant skill]] to build [[specific result]] and learned [[lesson from feedback or testing]]. I am interested in [[specific part of the team’s work]] and eager to contribute while learning from the team.\n\nThank you for considering my application.\n\nBest,\n[[your name]]',
  },
  {
    id: 'internal-move',
    title: 'Internal move',
    category: 'transition',
    tone: 'professional',
    description: 'Use an internal accomplishment and a reason for the move.',
    body: 'Dear hiring team,\n\nI am interested in the {{role}} opening at {{company}}. In my current [[team or role]], I have [[specific contribution]] and learned [[relevant internal context]]. Moving into this role would let me apply that knowledge to [[team priority]], while building [[skill or responsibility]].\n\nI would appreciate the opportunity to discuss how I could support the team.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'portfolio',
    title: 'Portfolio-led application',
    category: 'situation',
    tone: 'conversational',
    description: 'Point to a relevant work sample and your contribution.',
    body: 'Hello {{company}} team,\n\nI am applying for {{role}} and wanted to highlight [[specific work sample and link]]. I was responsible for [[your contribution]], made [[important decision]] because [[constraint]], and learned [[result or insight]]. It relates to [[requirement in this opening]].\n\nI would be glad to walk through the work and discuss your team’s goals.\n\nBest,\n[[your name]]',
  },
  {
    id: 'contract',
    title: 'Contract or project role',
    category: 'situation',
    tone: 'professional',
    description: 'Make scope, delivery, and availability concrete.',
    body: 'Dear {{company}} team,\n\nI am interested in the {{role}} project. On [[similar engagement]], I delivered [[specific output]] within [[real constraint]] and kept [[stakeholders]] informed through [[working practice]]. I can bring that approach to [[scope named in the posting]] and am available [[actual start date or schedule]].\n\nI would welcome a discussion of the deliverables and timeline.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'small-team',
    title: 'Small team',
    category: 'situation',
    tone: 'conversational',
    description: 'Show how you handled changing priorities on a lean team.',
    body: 'Hello {{company}} team,\n\nThe {{role}} role appeals to me because [[specific reason about the team’s work]]. At [[real team or project]], priorities changed when [[situation]]. I [[action you took]], coordinated with [[people involved]], and delivered [[outcome]]. I would bring that combination of flexibility and follow-through to your team.\n\nBest,\n[[your name]]',
  },
  {
    id: 'regulated',
    title: 'Regulated environment',
    category: 'situation',
    tone: 'formal',
    description: 'Show evidence of careful work under a real constraint.',
    body: 'Dear hiring team,\n\nI am applying for the {{role}} position at {{company}}. In [[relevant setting]], I worked within [[actual policy, standard, or review process]] while delivering [[project or service]]. I documented [[decision or control]], collaborated with [[reviewers]], and achieved [[verified result]]. That discipline fits [[requirement in the posting]].\n\nI welcome the opportunity to discuss the role.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'community',
    title: 'Community or nonprofit',
    category: 'situation',
    tone: 'professional',
    description: 'Connect mission interest to practical contribution.',
    body: 'Dear {{company}} team,\n\nI am drawn to the {{role}} opening because [[specific program or mission]]. In [[community, volunteer, or professional work]], I [[action]] with [[people served or partners]] and saw [[concrete outcome]]. I would bring [[relevant skill]] and a willingness to learn from the people your work affects.\n\nThank you for considering my application.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'security-privacy',
    title: 'Security and privacy',
    category: 'specialized',
    tone: 'professional',
    description: 'Connect a verified control or response to the role.',
    body: 'Dear {{company}} team,\n\nI am applying for the {{role}} position. In [[security or privacy project]], I identified [[real risk]], worked with [[partners]] to implement [[specific control]], and measured [[verified result]]. I would bring that evidence-led approach to [[security responsibility in the posting]].\n\nI welcome the chance to discuss the tradeoffs and lessons from that work.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'reliability',
    title: 'Infrastructure and reliability',
    category: 'specialized',
    tone: 'professional',
    description: 'Show an operational decision and its measured effect.',
    body: 'Dear hiring team,\n\nThe {{role}} role at {{company}} calls for [[specific reliability challenge]]. On [[system or service]], I investigated [[real failure or bottleneck]], changed [[technical practice]], and tracked [[verified service outcome]]. I also learned [[lesson about operational ownership]].\n\nI would be glad to discuss how I could support your team’s systems.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'applied-ai',
    title: 'Applied AI and ML',
    category: 'specialized',
    tone: 'professional',
    description: 'Explain the problem, evaluation, and limits of an AI project.',
    body: 'Dear {{company}} team,\n\nI am interested in the {{role}} opening because [[specific problem]]. In [[actual AI or ML project]], I used [[method or model]] to address [[task]], evaluated it with [[real metric or human review]], and found [[result and limitation]]. That experience would help me approach [[relevant team goal]] carefully.\n\nI would welcome a conversation about the work and its practical constraints.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'finance-risk',
    title: 'Finance and risk',
    category: 'specialized',
    tone: 'formal',
    description: 'Show careful decisions in a financial setting.',
    body: 'Dear hiring team,\n\nI am applying for {{company}}’s {{role}} position. In [[actual finance or risk setting]], I analyzed [[problem]], checked [[assumption or control]], and helped [[stakeholders]] make [[decision]]. The outcome was [[verified result]]. I would bring the same care to [[responsibility in the posting]].\n\nThank you for considering my application.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'health-technology',
    title: 'Health technology',
    category: 'specialized',
    tone: 'professional',
    description: 'Connect a product or service improvement to patient or staff needs.',
    body: 'Dear {{company}} team,\n\nThe {{role}} opening interests me because [[specific health technology challenge]]. In [[real project or service]], I listened to [[users or partners]], addressed [[actual workflow or safety constraint]], and observed [[verified outcome]]. I would use that experience to contribute to [[team priority]] while learning the requirements of your setting.\n\nI would welcome the chance to discuss the role.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'education-technology',
    title: 'Education technology',
    category: 'specialized',
    tone: 'conversational',
    description: 'Tie learning needs to a concrete product or program result.',
    body: 'Hello {{company}} team,\n\nI am applying for {{role}} because [[specific learning challenge your team addresses]]. In [[actual project]], I learned from [[learners, educators, or evidence]], changed [[product or practice]], and saw [[observed result]]. That work taught me [[lesson relevant to this role]].\n\nI would enjoy learning more about your users and sharing how I could contribute.\n\nBest,\n[[your name]]',
  },
  {
    id: 'sales-engineering',
    title: 'Sales engineering',
    category: 'specialized',
    tone: 'professional',
    description: 'Show how you translated a customer need into a technical solution.',
    body: 'Dear {{company}} team,\n\nI am interested in the {{role}} role. When [[real customer or partner]] needed [[specific outcome]], I clarified [[technical constraint]], demonstrated [[relevant approach]], and worked with [[team]] to achieve [[verified result]]. I would bring that combination of listening and technical detail to [[product or market in the posting]].\n\nI would welcome a discussion of your customers’ current challenges.\n\nSincerely,\n[[your name]]',
  },
  {
    id: 'growth-marketing',
    title: 'Growth and marketing',
    category: 'specialized',
    tone: 'professional',
    description: 'Lead with an experiment and the measure that mattered.',
    body: 'Dear hiring team,\n\nThe {{role}} opening at {{company}} connects to my work on [[actual campaign or growth project]]. I identified [[audience need]], tested [[specific change]], and measured [[verified outcome and timeframe]]. I learned [[insight]] and would apply that discipline to [[goal named in the posting]].\n\nI would be pleased to discuss the experiment and your team’s priorities.\n\nSincerely,\n[[your name]]',
  },
];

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
