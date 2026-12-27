import type { WrittenTemplate } from './jobTemplateTypes';
import { detail, picks } from './templateVariables';

const MY_TITLE = detail('my_title', 'Your title', 'Product designer', {
  sources: ['my_role'],
  remember: true,
});
const YEARS = detail('years', 'Years of experience', '6', { type: 'number', remember: true });
const SKILLS = detail('skills', 'Two or three skills', 'TypeScript, React and Postgres', {
  remember: true,
});

const ACTION = detail('action', 'What you did', 'Rebuilt', {
  options: picks('Led', 'Built', 'Rebuilt', 'Launched', 'Cut', 'Trained'),
});

export const RESUME_TEMPLATES: readonly WrittenTemplate[] = [
  {
    id: 'resume/summary-new-grad',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary: new graduate',
    description: 'Lead with what you built, not with what you studied.',
    variables: [
      detail('degree', 'Your degree', 'Computer science'),
      detail('built', 'What you have built', 'three web apps'),
      SKILLS,
      detail('best_project', 'Your best project', 'a timetable app'),
      detail('result', 'What happened with it', '1,200 students used it in its first term'),
      detail('team', 'The team you want', 'a team that reviews each other’s work'),
    ],
    body: '{{degree}} graduate who has built {{built}} with {{skills}}. Best known for {{best_project}}: {{result}}. Looking for a first {{role}} job on {{team}}.',
  },
  {
    id: 'resume/summary-mid',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary: mid-level',
    description: 'What you do, for how long, and one number.',
    variables: [
      MY_TITLE,
      YEARS,
      detail('area', 'What you work on', 'payment and billing systems'),
      SKILLS,
      detail('result', 'Your best result', 'Cut failed payments by a third'),
      detail('how', 'How you did it', 'adding retries and clearer errors'),
    ],
    body: '{{my_title}} with {{years}} years of experience in {{area}}. Works mostly with {{skills}}. {{result}} by {{how}}. Ready to take on the same kind of problem as {{role}}.',
  },
  {
    id: 'resume/summary-senior',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary: senior or staff',
    description: 'Scope, judgment and how you help other people.',
    variables: [
      MY_TITLE,
      YEARS,
      detail('scale', 'The scale you work at', 'systems that serve 4 million people a month'),
      detail('owned', 'What you owned', 'the move from one database to six'),
      detail('result', 'How it ended', 'finished with no downtime'),
      detail('known_for', 'What people come to you for', 'turning a vague goal into a plan'),
    ],
    body: '{{my_title}} with {{years}} years of experience on {{scale}}. Owned {{owned}}, {{result}}. Colleagues come to me for {{known_for}}, and I spend part of every week helping others grow.',
  },
  {
    id: 'resume/summary-manager',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary: manager',
    description: 'The team, what it delivered, and how you lead.',
    variables: [
      detail('team_size', 'Team size', '9', { type: 'number' }),
      detail('team_kind', 'Who they are', 'engineers and designers'),
      detail('growth', 'How the team changed', 'from 4 to 9 people in a year'),
      detail('delivered', 'What the team delivered', 'a new booking system in 5 months'),
      detail('belief', 'How you lead', 'clear goals, short meetings and honest feedback'),
    ],
    body: 'Manager of {{team_size}} {{team_kind}}. Grew the team {{growth}} and delivered {{delivered}}. Leads with {{belief}}.',
  },
  {
    id: 'resume/summary-career-change',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary: career change',
    description: 'Connect what you did before to what you want now.',
    variables: [
      detail('old_field', 'What you did before', 'Nurse'),
      detail('new_field', 'What you do now', 'data analysis'),
      detail('carries_over', 'What carries over', 'staying calm and exact under pressure'),
      detail('recent_work', 'Recent work in the new field', 'a dashboard for a local clinic'),
      detail('result', 'What it changed', 'cut their weekly reporting from a day to an hour'),
    ],
    body: '{{old_field}} turned {{role}}, now working in {{new_field}}. Brings {{carries_over}}. Recently built {{recent_work}}, which {{result}}.',
  },
  {
    id: 'resume/summary-returning',
    family: 'resume',
    kind: 'snippet',
    group: 'Summaries',
    title: 'Summary: back after a break',
    description: 'Lead with the experience. Give the break half a line.',
    variables: [
      MY_TITLE,
      YEARS,
      detail('area', 'Your field', 'payroll and finance'),
      detail('result', 'Your best result', 'Ran payroll for 300 people with no late payment'),
      detail('break_note', 'The break, in a few words', 'two years of family care'),
      detail('refreshed', 'How you got ready', 'a course on the new tax rules'),
    ],
    body: '{{my_title}} with {{years}} years of experience in {{area}}. {{result}}. Returning to work after {{break_note}}, with skills refreshed through {{refreshed}}.',
  },
  {
    id: 'resume/bullet-xyz',
    family: 'resume',
    kind: 'snippet',
    group: 'Bullet points',
    title: 'Bullet: what changed, by how much, and how',
    description: 'The safest shape for any bullet point.',
    variables: [
      detail('changed', 'What changed', 'Cut support tickets'),
      detail('amount', 'By how much', '35% in three months'),
      detail('how', 'What you did', 'rewriting the help pages and adding a search box'),
    ],
    body: '{{changed}} by {{amount}} by {{how}}.',
  },
  {
    id: 'resume/bullet-impact',
    family: 'resume',
    kind: 'snippet',
    group: 'Bullet points',
    title: 'Bullet: action, size, result',
    description: 'A strong verb, how big it was, and what came of it.',
    variables: [
      ACTION,
      detail('what', 'What it was', 'the booking page'),
      detail('scope', 'How big it was', '40,000 visitors a week'),
      detail('result', 'What came of it', 'raising completed bookings from 61% to 74%'),
    ],
    body: '{{action}} {{what}} for {{scope}}, {{result}}.',
  },
  {
    id: 'resume/bullet-problem',
    family: 'resume',
    kind: 'snippet',
    group: 'Bullet points',
    title: 'Bullet: problem, fix, effect',
    description: 'For repairs, speed and cleaning up.',
    variables: [
      detail('problem', 'The problem', 'a memory leak that stopped the site twice a week'),
      detail('fix', 'What you did', 'replaced the image cache'),
      detail('metric', 'What improved', 'weekly outages'),
      detail('before', 'Before', '2'),
      detail('after', 'After', '0'),
    ],
    body: 'Found {{problem}} and {{fix}}, taking {{metric}} from {{before}} to {{after}}.',
  },
  {
    id: 'resume/bullet-people',
    family: 'resume',
    kind: 'snippet',
    group: 'Bullet points',
    title: 'Bullet: helping other people do better',
    description: 'For teaching, hiring and leading without the title.',
    variables: [
      detail('who', 'Who you helped', '6 new support agents'),
      detail('how', 'How', 'a two-week course and a shared answer book'),
      detail('result', 'What changed for them', 'they worked alone after 10 days instead of 30'),
    ],
    body: 'Trained {{who}} with {{how}}; {{result}}.',
  },
  {
    id: 'resume/project-entry',
    family: 'resume',
    kind: 'snippet',
    group: 'Projects',
    title: 'Project entry',
    description: 'For portfolios, side projects and course work.',
    variables: [
      detail('project', 'Project name', 'Clinic Queue'),
      detail('about', 'What it does', 'shows patients how long they will wait'),
      detail('project_link', 'Link', 'https://example.com/clinic-queue', {
        type: 'url',
        optional: true,
      }),
      SKILLS,
      detail('my_part', 'Your part in it', 'I designed the screens and wrote the server'),
      detail('hard_part', 'The hardest part you solved', 'it keeps working when the network drops'),
      detail('outcome', 'Who uses it, or what it changed', '3 clinics use it every day'),
    ],
    body: `{{project}}: {{about}}{{#if project_link}} ({{project_link}}){{/if}}
• Built with {{skills}}. {{my_part}}
• {{hard_part | capitalize}}
• {{outcome | capitalize}}`,
  },
];
