import type { AnswerStarter } from './answerStarterTypes';

const yesNo = ['Yes', 'No'];

export const technicalQuestionStartersPart3: AnswerStarter[] = [
  {
    id: 'llm-framework-experience',
    category: 'general',
    sampleGroup: 'qualifications',
    question:
      'How many years of experience do you have with LangGraph, LangChain, MCP, LLMs (RAG, fine-tuning, scaled deployments)?',
    answer:
      '[[Verified years with the requested technologies; do not add overlapping experience together or infer experience with every listed tool.]]',
  },
  {
    id: 'professional-development-years',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'How many years of professional software development experience do you have?',
    answer: '[[Verified number of years, without double-counting overlapping roles.]]',
  },
  ...[
    {
      id: 'completed-bachelors',
      question: "Have you completed the following level of education: Bachelor's Degree?",
    },
    {
      id: 'engineering-degree',
      question: 'Do you hold a computer science degree or equivalent formal engineering degree?',
    },
    {
      id: 'typescript-production',
      question: 'Have you shipped production code in TypeScript as a full stack engineer?',
    },
    {
      id: 'fintech-startup-experience',
      question:
        'Have you worked at a fintech, payments company, quant finance firm or early stage startup?',
    },
  ].map(({ id, question }): AnswerStarter => ({
    id,
    question,
    category: 'general',
    sampleGroup: 'qualifications',
    answer: '[[Answer from your completed qualifications or actual work history.]]',
    choices: yesNo,
  })),
  {
    id: 'chicago-four-office-days',
    category: 'relocation',
    question:
      'Are you based in Chicago, or willing to relocate, and able to work from the office 4 days a week?',
    answer: '[[Confirm both the location requirement and four office days before choosing.]]',
    choices: yesNo,
  },
  {
    id: 'onsite-setting',
    category: 'relocation',
    question: 'Are you comfortable working in an onsite setting?',
    answer: '[[Your actual availability for this employer’s location and schedule.]]',
    choices: yesNo,
  },
  {
    id: 'hybrid-setting',
    category: 'relocation',
    question: 'Are you comfortable working in a hybrid setting?',
    answer: '[[Your actual availability for the required office days and location.]]',
    choices: yesNo,
  },
  {
    id: 'background-check-willingness',
    category: 'general',
    sampleGroup: 'practical_details',
    question:
      'Are you willing to undergo a background check, in accordance with local law/regulations?',
    answer:
      '[[Your own decision after reviewing this employer’s screening requirements; this answer does not sign a separate authorization.]]',
    choices: yesNo,
  },
  {
    id: 'commute',
    category: 'relocation',
    question: "Are you comfortable commuting to this job's location?",
    answer: '[[Review the actual work location and commute before choosing.]]',
    choices: yesNo,
  },
  {
    id: 'job-source',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'How did you hear about this opportunity?',
    answer: '[[Choose the actual source of this opportunity.]]',
    choices: [
      'LinkedIn',
      'Company careers website',
      'Employee referral',
      'Recruiter',
      'Indeed',
      'Built In',
      'Event',
    ],
  },
  {
    id: 'employee-referral',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'Were you referred by an employee?',
    answer: '[[Answer from your actual referral history for this employer.]]',
    choices: yesNo,
  },
  {
    id: 'referrer-name',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'Who referred you to this opportunity?',
    answer: '[[Referrer name, or N/A only if you were not referred and the form permits it.]]',
  },
  {
    id: 'previous-employment',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'Have you previously worked for this company?',
    answer: '[[Answer for this employer, including contract work if requested.]]',
    choices: yesNo,
  },
  {
    id: 'previous-application',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'Have you applied to this company before?',
    answer: '[[Check your history with this employer and the time period requested.]]',
    choices: yesNo,
  },
  {
    id: 'employment-type',
    category: 'general',
    sampleGroup: 'practical_details',
    question: 'What employment type are you seeking?',
    answer: '[[Your actual employment preference.]]',
    choices: ['Full-time', 'Part-time', 'Contract', 'Temporary', 'Internship'],
  },
  {
    id: 'linkedin-profile',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'What is your LinkedIn profile URL?',
    answer: '[[Your public LinkedIn profile URL.]]',
  },
  {
    id: 'github-profile',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'What is your GitHub profile URL?',
    answer: '[[Your public GitHub profile URL.]]',
  },
  {
    id: 'highest-degree',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'What is your highest completed level of education?',
    answer: '[[Your highest completed qualification; do not count a degree in progress.]]',
    choices: [
      'High school diploma or equivalent',
      'Associate degree',
      'Bachelor’s degree',
      'Master’s degree',
      'Doctorate',
    ],
  },
  {
    id: 'degree-subject',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'What was your major or field of study?',
    answer: '[[Your actual field of study.]]',
  },
  {
    id: 'graduation-date',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'What is your actual or expected graduation date?',
    answer: '[[Month and year; identify an expected date as expected.]]',
  },
  {
    id: 'student-status',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'Are you currently enrolled in a degree program?',
    answer: '[[Your current enrollment status.]]',
    choices: yesNo,
  },
  {
    id: 'professional-experience',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'How many years of professional software engineering experience do you have?',
    answer:
      '[[Verified years, without double-counting overlapping roles. Follow the form’s rules for internships.]]',
  },
  {
    id: 'management-experience',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'How many years have you directly managed engineers?',
    answer: '[[Verified years of direct people management, separate from technical leadership.]]',
  },
  {
    id: 'production-llm',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Describe an LLM application or agent you shipped to real users.',
    answer:
      'For [[users and problem]], I built [[my contribution]]. I evaluated [[quality measures]], monitored [[production signals]], and controlled cost through [[method]]. When [[failure]] occurred, I changed [[specific behavior]] and measured [[result]].',
  },
  {
    id: 'lakehouse-pipeline',
    category: 'general',
    sampleGroup: 'work_examples',
    question:
      'Describe a reliable data pipeline you built in Databricks or a comparable lakehouse.',
    answer:
      'I moved [[source data]] into [[destination]] using [[tools]]. I checked [[data quality]], handled [[failure or late data]], and monitored [[reliability metric]]. My responsibility was [[scope]], and the verified result was [[outcome]].',
  },
  {
    id: 'business-automation',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'How did you turn a non-technical team’s workflow into a production automation?',
    answer:
      'With [[team]], I mapped [[workflow]], agreed on [[scope and success criteria]], and built [[automation]]. We validated [[acceptance checks]] and handed it to [[owner]] with [[monitoring, documentation, and support plan]].',
  },
  {
    id: 'system-scale',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Describe a system you designed and the scale it handled.',
    answer:
      'For [[system]], I owned [[specific part]]. At [[verified traffic or data volume]], we faced [[constraint]]. I chose [[design]] over [[alternative]] because [[tradeoff]], and verified [[result]].',
  },
  {
    id: 'production-incident',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Describe a production incident you helped resolve.',
    answer:
      'During [[incident]], I diagnosed [[evidence]], mitigated [[impact]], and communicated with [[people affected]]. We identified [[cause]] and prevented recurrence through [[verified change]].',
  },
  {
    id: 'security-example',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'How have you protected sensitive data in a system you built?',
    answer:
      'In [[system, without confidential details]], I implemented [[specific controls]] for [[risk]]. We validated them using [[tests or review]], and I was responsible for [[scope]].',
  },
  {
    id: 'testing-example',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Describe your approach to testing and releasing software.',
    answer:
      'For [[real project]], I tested [[highest-risk behavior]] using [[test types]], released through [[process]], and monitored [[signals]]. When [[problem]] occurred, we used [[rollback or recovery]].',
  },
  {
    id: 'accessible-product',
    category: 'general',
    sampleGroup: 'work_examples',
    question: 'Describe how you made a product accessible.',
    answer:
      'For [[product]], I addressed [[specific access barrier]], tested with [[methods or users]], and verified [[improvement and remaining limitation]].',
  },
  {
    id: 'ai-development-tools',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'How do you use AI tools in software development?',
    answer:
      'I use [[tools actually used]] for [[tasks]]. I check their output through [[review and tests]], protect [[data boundaries]], and retain responsibility for [[decisions]]. A real example is [[example]].',
  },
  {
    id: 'open-source',
    category: 'general',
    sampleGroup: 'qualifications',
    question: 'Can you share an open-source contribution or public code sample?',
    answer:
      '[[Public URL and your exact contribution, or explain that you do not have a shareable sample. Do not share employer-owned code without permission.]]',
  },
  {
    id: 'current-residence',
    category: 'relocation',
    question: 'Where will you physically work from?',
    answer: '[[Actual city, state or province, and country where you will work.]]',
  },
  {
    id: 'on-call',
    category: 'relocation',
    question: 'Are you willing to participate in an on-call rotation?',
    answer: '[[Your actual availability after reviewing the rotation and response expectations.]]',
    choices: yesNo,
  },
  {
    id: 'weekend-work',
    category: 'relocation',
    question: 'Are you available for evening or weekend work?',
    answer: '[[Your actual availability and any limits.]]',
    choices: yesNo,
  },
  {
    id: 'remote-equipment',
    category: 'relocation',
    question: 'Do you have reliable internet and a suitable remote workspace?',
    answer: '[[Answer based on your actual workspace and the employer’s requirements.]]',
    choices: yesNo,
  },
  {
    id: 'base-salary',
    category: 'compensation',
    question: 'What are your base salary expectations?',
    answer: '[[Currency and annual base salary or range, excluding bonus and equity.]]',
  },
  {
    id: 'total-compensation',
    category: 'compensation',
    question: 'What total compensation are you targeting?',
    answer:
      '[[Currency and annual total, with base, bonus, and equity components clearly separated.]]',
  },
  {
    id: 'current-sponsorship',
    category: 'work_auth',
    question: 'Do you currently require employment visa sponsorship?',
    answer: '[[Your current sponsorship requirement for the country of this role.]]',
    choices: yesNo,
  },
  {
    id: 'future-sponsorship',
    category: 'work_auth',
    question: 'Will you require employment visa sponsorship in the future?',
    answer: '[[Your future sponsorship requirement for the country of this role.]]',
    choices: yesNo,
  },
  {
    id: 'clearance-level',
    category: 'work_auth',
    question: 'What active security clearance do you hold?',
    answer:
      '[[Your actual active clearance and jurisdiction, or None. Do not substitute eligibility for an active clearance.]]',
  },
];
