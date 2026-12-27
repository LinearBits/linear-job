import type { TemplateVariable } from '@linearbits/shared/templates';
import type { TextTemplate } from '@jobs/shell/hub/templates/textTemplates';

export const BULLET_MAX_LENGTH = 1_000;
export const SUMMARY_MAX_LENGTH = 2_000;

type Blank = readonly [key: string, label: string, placeholder: string];

const blanks = (items: readonly Blank[]): TemplateVariable[] =>
  items.map(([key, label, placeholder]) => ({ key, label, placeholder }));

const snippet = (
  id: string,
  title: string,
  category: string,
  when: string,
  body: string,
  items: readonly Blank[],
): TextTemplate => ({ id, title, category, when, payload: { body }, variables: blanks(items) });

export const BULLET_CATEGORIES = [
  { id: 'improve', label: 'Made it better' },
  { id: 'build', label: 'Built something' },
  { id: 'people', label: 'Worked with people' },
  { id: 'care', label: 'Kept it running' },
] as const;

/** Formulas for one bullet: what you did, how, and what changed. */
export const BULLET_TEMPLATES: readonly TextTemplate[] = [
  snippet(
    'bullet-before-after',
    'From this to that',
    'improve',
    'You have a number before and after',
    'Cut {{what}} from {{before}} to {{after}} by {{how}}.',
    [
      ['what', 'What you cut', 'report time'],
      ['before', 'Before', '3 days'],
      ['after', 'After', '2 hours'],
      ['how', 'How', 'loading only the rows that changed'],
    ],
  ),
  snippet(
    'bullet-raised',
    'Raised a number',
    'improve',
    'Something went up because of you',
    'Raised {{what}} by {{amount}} in {{time}} by {{how}}.',
    [
      ['what', 'What went up', 'repeat orders'],
      ['amount', 'By how much', '12%'],
      ['time', 'In what time', 'two quarters'],
      ['how', 'How', 'reminding customers when stock runs low'],
    ],
  ),
  snippet(
    'bullet-saved-money',
    'Saved money',
    'improve',
    'A bill got smaller',
    'Saved {{amount}} a year on {{cost}} by {{how}}, with no loss of {{kept}}.',
    [
      ['amount', 'How much', '$40,000'],
      ['cost', 'Which cost', 'cloud storage'],
      ['how', 'How', 'moving old files to cheaper disks'],
      ['kept', 'What stayed the same', 'speed'],
    ],
  ),
  snippet(
    'bullet-no-number',
    'No number to give',
    'improve',
    'The result is real but nobody measured it',
    '{{did}}, so {{who}} can now {{can}} without {{without}}.',
    [
      ['did', 'What you did, starting with a verb', 'Wrote a one-page guide to refunds'],
      ['who', 'Who it helped', 'new cashiers'],
      ['can', 'What they can do', 'handle a refund'],
      ['without', 'What they no longer need', 'calling a manager'],
    ],
  ),
  snippet(
    'bullet-built',
    'Built it from nothing',
    'build',
    'You made something new',
    'Built {{thing}} with {{tools}}, now used by {{users}} to {{purpose}}.',
    [
      ['thing', 'What you built', 'a delivery tracker'],
      ['tools', 'With what', 'Go and PostgreSQL'],
      ['users', 'Who uses it', '40 dispatchers'],
      ['purpose', 'For what', 'plan the day before 8 a.m.'],
    ],
  ),
  snippet(
    'bullet-launched',
    'Launched on time',
    'build',
    'A release with a date',
    'Shipped {{thing}} in {{time}} with a team of {{team}}, reaching {{reach}} in the first {{period}}.',
    [
      ['thing', 'What you shipped', 'mobile sign-up'],
      ['time', 'How long it took', '10 weeks'],
      ['team', 'Team size', '5'],
      ['reach', 'Who it reached', '9,000 people'],
      ['period', 'In what period', 'month'],
    ],
  ),
  snippet(
    'bullet-replaced',
    'Replaced something old',
    'build',
    'A move from one system to another',
    'Moved {{what}} from {{old}} to {{new}} with {{risk}}, and retired {{retired}}.',
    [
      ['what', 'What you moved', '14 years of invoices'],
      ['old', 'From', 'a desktop database'],
      ['new', 'To', 'PostgreSQL'],
      ['risk', 'With how little trouble', 'no downtime'],
      ['retired', 'What you switched off', 'two old servers'],
    ],
  ),
  snippet(
    'bullet-automated',
    'Automated a chore',
    'build',
    'A manual job is gone',
    'Automated {{chore}} with {{tool}}, giving {{who}} back {{hours}} a week.',
    [
      ['chore', 'What people did by hand', 'the weekly stock count'],
      ['tool', 'With what', 'a Python script'],
      ['who', 'Who got time back', 'three store managers'],
      ['hours', 'How much time', '6 hours'],
    ],
  ),
  snippet(
    'bullet-led',
    'Led people',
    'people',
    'You were in charge',
    'Led {{team}} to {{goal}}, by {{how}}. {{outcome}}.',
    [
      ['team', 'Who you led', 'a team of 6 engineers'],
      ['goal', 'Toward what', 'replace the booking system'],
      ['how', 'How', 'splitting it into five small releases'],
      ['outcome', 'How it ended', 'Finished two weeks early'],
    ],
  ),
  snippet(
    'bullet-mentored',
    'Helped someone grow',
    'people',
    'Mentoring or training',
    'Mentored {{who}} through {{how}}. {{outcome}}.',
    [
      ['who', 'Who', 'three junior engineers'],
      ['how', 'How', 'weekly pairing and code review'],
      ['outcome', 'What happened', 'Two were promoted within a year'],
    ],
  ),
  snippet(
    'bullet-agreed',
    'Got teams to agree',
    'people',
    'Work across teams',
    'Brought {{teams}} to agree on {{topic}}, which ended {{problem}}.',
    [
      ['teams', 'Which teams', 'sales, finance and support'],
      ['topic', 'On what', 'one price list'],
      ['problem', 'What it ended', 'weekly corrections to invoices'],
    ],
  ),
  snippet(
    'bullet-customers',
    'Served customers',
    'people',
    'Support, sales or a store',
    'Helped {{count}} customers a {{period}} with {{topic}} and kept {{measure}} at {{value}}.',
    [
      ['count', 'How many', '60'],
      ['period', 'Per', 'day'],
      ['topic', 'With what', 'orders and returns'],
      ['measure', 'What was measured', 'satisfaction'],
      ['value', 'The result', '4.8 out of 5'],
    ],
  ),
  snippet(
    'bullet-incident',
    'Handled an emergency',
    'care',
    'An outage, a recall, a crisis',
    'Led the response when {{problem}}, restored {{service}} in {{time}} and {{prevention}} so it has not come back.',
    [
      ['problem', 'What went wrong', 'payments stopped on a Friday night'],
      ['service', 'What you restored', 'checkout'],
      ['time', 'In what time', '35 minutes'],
      ['prevention', 'What you changed after', 'added a health check'],
    ],
  ),
  snippet(
    'bullet-reliable',
    'Kept it running',
    'care',
    'Steady work that nobody notices',
    'Ran {{service}} for {{users}} with {{measure}} over {{time}}.',
    [
      ['service', 'What you ran', 'the scheduling service'],
      ['users', 'For whom', '1,200 clinics'],
      ['measure', 'How well', '99.95% uptime'],
      ['time', 'For how long', 'two years'],
    ],
  ),
  snippet(
    'bullet-compliance',
    'Passed an audit',
    'care',
    'Rules, safety or security',
    'Prepared {{team}} for {{audit}} and passed with {{result}} by {{how}}.',
    [
      ['team', 'Who you prepared', 'four engineering teams'],
      ['audit', 'Which audit', 'the yearly security audit'],
      ['result', 'Result', 'no major findings'],
      ['how', 'How', 'reviewing access every quarter'],
    ],
  ),
];

export const SUMMARY_CATEGORIES = [
  { id: 'steady', label: 'Same field' },
  { id: 'moving', label: 'A change' },
] as const;

/** Short summaries: what you do, proof, and what you want next. */
export const SUMMARY_TEMPLATES: readonly TextTemplate[] = [
  snippet(
    'summary-specialist',
    'Specialist',
    'steady',
    'You are known for one thing',
    '{{role}} who specializes in {{topic}} for {{users}}. Most recently {{proof}}. Looking for {{next}}.',
    [
      ['role', 'What you are', 'Backend engineer'],
      ['topic', 'Your specialty', 'payments and ledgers'],
      ['users', 'For whom', 'online stores'],
      ['proof', 'Your best recent proof', 'moved 4 million accounts to a new ledger'],
      ['next', 'What you want next', 'a team that owns its service'],
    ],
  ),
  snippet(
    'summary-broad',
    'Generalist',
    'steady',
    'Small teams, many hats',
    '{{role}} at home in small teams: {{range}}. {{proof}}. I like {{like}}.',
    [
      ['role', 'What you are', 'Full-stack engineer'],
      ['range', 'What you cover', 'design talks, code, deploys and support'],
      ['proof', 'One result', 'Took a product from sketch to 3,000 paying users'],
      ['like', 'What you enjoy', 'finding the smallest version that works'],
    ],
  ),
  snippet(
    'summary-leader',
    'Leader',
    'steady',
    'You manage people',
    '{{role}} of {{size}}. {{result}}. People would say I {{say}}.',
    [
      ['role', 'What you are', 'Engineering manager'],
      ['size', 'Team size', 'two teams and 13 people'],
      ['result', 'A team result', 'Cut release time from nine days to one'],
      ['say', 'What people say about you', 'keep plans honest and give clear feedback'],
    ],
  ),
  snippet(
    'summary-first-job',
    'First job',
    'moving',
    'Graduating or finishing a course',
    '{{degree}} graduate looking for {{role}}. Built {{project}}, used by {{users}}. Learning {{learning}} now.',
    [
      ['degree', 'Degree', 'Computer science'],
      ['role', 'Role you want', 'a first backend role'],
      ['project', 'Best project', 'a study group finder'],
      ['users', 'Who uses it', '240 students'],
      ['learning', 'What you are learning', 'Go and PostgreSQL'],
    ],
  ),
  snippet(
    'summary-change',
    'Career change',
    'moving',
    'You come from another field',
    '{{new_role}} who spent {{years}} in {{old_field}}. From there I bring {{skills}}. Since then I have {{proof}}.',
    [
      ['new_role', 'What you are now', 'Junior developer'],
      ['years', 'How long before', 'six years'],
      ['old_field', 'Your old field', 'teaching'],
      ['skills', 'What carries over', 'planning and clear explanations'],
      ['proof', 'Proof in the new field', 'built two tools former colleagues use every week'],
    ],
  ),
  snippet(
    'summary-return',
    'Back after a break',
    'moving',
    'You took time away',
    '{{role}} with {{years}} of experience, returning after {{break}}. In that time I {{kept}}. Ready to start {{start}}.',
    [
      ['role', 'What you are', 'Data analyst'],
      ['years', 'Experience', 'seven years'],
      ['break', 'The break, in plain words', 'two years caring for family'],
      ['kept', 'How you stayed current', 'finished a dbt course and kept a public project running'],
      ['start', 'When you can start', 'full time in March'],
    ],
  ),
];
