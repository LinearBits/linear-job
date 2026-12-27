import { HIRING_ROLE_CATEGORIES } from '../roleCategories';

export const LOCATION_SUGGESTIONS = [
  'Remote, worldwide',
  'Remote, Europe',
  'Remote, Middle East and Africa',
  'Remote, United States',
  'Cairo, Egypt',
  'Dubai, United Arab Emirates',
  'Riyadh, Saudi Arabia',
  'Amman, Jordan',
  'London, United Kingdom',
  'Berlin, Germany',
  'Amsterdam, Netherlands',
  'Paris, France',
  'Madrid, Spain',
  'Warsaw, Poland',
  'Istanbul, Türkiye',
  'Lagos, Nigeria',
  'Nairobi, Kenya',
  'Bengaluru, India',
  'Singapore',
  'Toronto, Canada',
  'New York, NY',
  'San Francisco, CA',
  'Austin, TX',
  'Chicago, IL',
  'Seattle, WA',
] as const;

export const SENIORITY_SUGGESTIONS = [
  'Internship',
  'Junior',
  'Mid-level',
  'Senior',
  'Staff',
  'Principal',
  'Lead',
  'Manager',
  'Director',
] as const;

export const INDUSTRY_SUGGESTIONS = [
  'Software',
  'Financial services',
  'Healthcare',
  'Retail',
  'Education',
  'Manufacturing',
  'Telecommunications',
  'Transport and logistics',
  'Energy and utilities',
  'Government',
  'Hospitality and travel',
  'Media and entertainment',
  'Real estate',
  'Construction',
  'Agriculture',
  'Consulting',
  'Nonprofit',
  'Security and defense',
] as const;

export const COMPANY_SIZE_SUGGESTIONS = [
  '1–10 employees',
  '11–50 employees',
  '51–200 employees',
  '201–500 employees',
  '501–1,000 employees',
  '1,001–5,000 employees',
  'More than 5,000 employees',
] as const;

export const BENEFIT_SUGGESTIONS = [
  'Health insurance',
  'Flexible hours',
  'Learning budget',
  'Paid parental leave',
  'Retirement plan',
  'Equipment budget',
  'Stock options',
  'Work from anywhere weeks',
  'Paid overtime',
  'Transport allowance',
] as const;

type CategoryId = (typeof HIRING_ROLE_CATEGORIES)[number]['id'];

const SKILLS: Readonly<Record<CategoryId, readonly string[]>> = {
  software: [
    'Python',
    'Java',
    'TypeScript',
    'SQL',
    'Testing',
    'Git',
    'API design',
    'Cloud services',
  ],
  frontend: [
    'TypeScript',
    'React',
    'CSS',
    'Accessibility',
    'Web performance',
    'Testing',
    'Vue',
    'Design systems',
  ],
  backend: [
    'Go',
    'Java',
    'Python',
    'PostgreSQL',
    'API design',
    'Kafka',
    'Redis',
    'Distributed systems',
  ],
  fullstack: [
    'TypeScript',
    'React',
    'Node.js',
    'PostgreSQL',
    'API design',
    'Testing',
    'Docker',
    'GraphQL',
  ],
  mobile: [
    'Swift',
    'Kotlin',
    'React Native',
    'Flutter',
    'Offline storage',
    'App releases',
    'Push notifications',
    'Testing',
  ],
  data: ['SQL', 'Python', 'dbt', 'Airflow', 'Spark', 'Data modeling', 'Snowflake', 'BigQuery'],
  ai: ['Python', 'PyTorch', 'Model evaluation', 'LLMs', 'Retrieval', 'SQL', 'MLOps', 'Statistics'],
  devops: [
    'Kubernetes',
    'Terraform',
    'AWS',
    'Linux',
    'CI/CD',
    'Observability',
    'Incident response',
    'Networking',
  ],
  security: [
    'Threat modeling',
    'Code review',
    'Identity and access',
    'Cloud security',
    'Incident response',
    'Penetration testing',
    'Compliance',
    'Python',
  ],
  qa: [
    'Playwright',
    'Selenium',
    'API testing',
    'Test planning',
    'TypeScript',
    'Load testing',
    'CI/CD',
    'Accessibility testing',
  ],
  it_ops: [
    'Windows Server',
    'Linux',
    'Microsoft 365',
    'Networking',
    'Active Directory',
    'Troubleshooting',
    'Backups',
    'Scripting',
  ],
  architect: [
    'System design',
    'Cloud architecture',
    'Integration',
    'Security',
    'APIs',
    'Data architecture',
    'Cost planning',
    'Presenting',
  ],
  leadership: [
    'People management',
    'Hiring',
    'Delivery planning',
    'System design',
    'Budgeting',
    'Coaching',
    'Stakeholder management',
    'Roadmaps',
  ],
};

/** Skills that fit the chosen role category. */
export function skillSuggestions(department: string | null | undefined): readonly string[] {
  const wanted = department?.trim().toLowerCase();
  const category =
    HIRING_ROLE_CATEGORIES.find((entry) => entry.label.toLowerCase() === wanted) ??
    HIRING_ROLE_CATEGORIES[0];
  return SKILLS[category.id];
}

export const SCREENING_SUGGESTIONS = [
  'Are you allowed to work in this location without a new visa?',
  'When could you start, or how long is your notice period?',
  'Which time zone do you work in, and what hours suit you?',
  'Briefly describe one production system you owned and its measurable impact.',
  'Share a link to work you are proud of. Which part is yours?',
  'What would you want to know about this team before you decide?',
] as const;
