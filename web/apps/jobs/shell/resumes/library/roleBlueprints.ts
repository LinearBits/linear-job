import type { ResumeBullet, ResumeMapping, ResumeSkill } from '../data/resumesApi';

import backendArt from './art/backend.webp';
import staffArt from './art/staff.webp';
import llmArt from './art/llm.webp';
import productArt from './art/product-fullstack.webp';

export interface RoleBlueprint {
  art: string;
  id: 'backend' | 'staff' | 'llm' | 'product-fullstack';
  label: string;
  title: string;
  blurb: string;
  mapping: ResumeMapping;
}

const sk = (name: string, category: string): ResumeSkill => ({
  name,
  category,
  tags: [],
  weight: 1,
});

const bl = (text: string): ResumeBullet => ({
  text,
  tags: [],
});

export const ROLE_BLUEPRINTS: readonly RoleBlueprint[] = [
  {
    id: 'backend',
    art: backendArt,
    label: 'Backend / Systems',
    title: 'Senior Backend Engineer',
    blurb: 'APIs, databases and reliability',
    mapping: {
      templateId: 'faang',
      contact: {
        name: 'Your Name',
        headline: 'Senior Backend & Distributed Systems Engineer',
        email: 'you@example.com',
        phone: '',
        location: 'City, State',
        links: ['github.com/yourhandle', 'linkedin.com/in/yourhandle'],
      },
      summary:
        'Backend engineer specializing in high-throughput APIs, relational storage tuning, and fault-tolerant distributed workflows.',
      skills: [
        sk('Go', 'Languages'),
        sk('TypeScript', 'Languages'),
        sk('PostgreSQL', 'Databases'),
        sk('Kafka', 'Infrastructure'),
        sk('Kubernetes', 'Infrastructure'),
      ],
      experience: [
        {
          company: 'Acme Cloud',
          role: 'Senior Software Engineer',
          start: 'Jan 2023',
          end: 'Present',
          bullets: [
            bl(
              'Architected partitioned ingestion pipeline processing [120k events/sec], cutting p99 tail latency by [38%].',
            ),
            bl(
              'Eliminated database lock contention during peak traffic by redesigning [query path], saving [$XXk/yr] in compute.',
            ),
          ],
        },
      ],
      projects: [],
      education: [
        {
          school: 'University Name',
          degree: 'B.S. in Computer Science',
          start: '',
          end: '2020',
          details: '',
        },
      ],
      certifications: [],
    },
  },
  {
    id: 'staff',
    art: staffArt,
    label: 'Staff / Principal',
    title: 'Staff Software Engineer',
    blurb: 'Architecture and technical leadership',
    mapping: {
      templateId: 'executive',
      contact: {
        name: 'Your Name',
        headline: 'Staff Software Engineer · Platform & Architecture',
        email: 'you@example.com',
        phone: '',
        location: 'City, State',
        links: ['linkedin.com/in/yourhandle'],
      },
      summary:
        'Technical leader aligning multi-team platform architecture with product velocity, reliability SLOs, and durable cost reduction.',
      skills: [
        sk('System Architecture', 'Leadership'),
        sk('Technical Strategy', 'Leadership'),
        sk('Distributed Systems', 'Systems'),
        sk('Observability', 'Infrastructure'),
      ],
      experience: [
        {
          company: 'Scale Corp',
          role: 'Staff Software Engineer',
          start: 'Mar 2022',
          end: 'Present',
          bullets: [
            bl(
              'Defined multi-region failover architecture across [4 product teams], improving availability from [99.9%] to [99.99%].',
            ),
            bl(
              'Mentored [8 senior engineers] through RFC reviews, cutting cross-service integration lead time by [40%].',
            ),
          ],
        },
      ],
      projects: [],
      education: [
        {
          school: 'University Name',
          degree: 'M.S. in Computer Science',
          start: '',
          end: '2017',
          details: '',
        },
      ],
      certifications: [],
    },
  },
  {
    id: 'llm',
    art: llmArt,
    label: 'LLM Engineer',
    title: 'LLM Engineer',
    blurb: 'Retrieval, prompts and evaluation',
    mapping: {
      templateId: 'modern',
      contact: {
        name: 'Your Name',
        headline: 'LLM Application Engineer',
        email: 'you@example.com',
        phone: '',
        location: 'City, State',
        links: ['github.com/yourhandle'],
      },
      summary:
        'I build LLM applications that retrieve source documents, cite evidence and measure answer quality.',
      skills: [
        sk('Python', 'Languages'),
        sk('TypeScript', 'Languages'),
        sk('Retrieval-augmented generation', 'LLM applications'),
        sk('Tool calling', 'LLM applications'),
        sk('Prompt evaluation', 'Testing'),
      ],
      experience: [
        {
          company: 'Vector Labs',
          role: 'LLM Engineer',
          start: 'Jun 2022',
          end: 'Present',
          bullets: [
            bl(
              'Built a support assistant that cited source documents and raised answer accuracy from [72%] to [89%] on [500] test questions.',
            ),
            bl(
              'Cut tokens per request by [35%] by removing duplicate passages and caching shared prompts.',
            ),
          ],
        },
      ],
      projects: [],
      education: [
        {
          school: 'University Name',
          degree: 'B.S. in Computer Science',
          start: '',
          end: '2021',
          details: '',
        },
      ],
      certifications: [],
    },
  },
  {
    id: 'product-fullstack',
    art: productArt,
    label: 'Full-Stack / Product',
    title: 'Senior Full-Stack Engineer',
    blurb: 'Frontend, APIs and product growth',
    mapping: {
      templateId: 'product',
      contact: {
        name: 'Your Name',
        headline: 'Senior Full-Stack Product Engineer',
        email: 'you@example.com',
        phone: '',
        location: 'City, State',
        links: ['github.com/yourhandle'],
      },
      summary:
        'Product-minded full-stack engineer pairing accessible frontend craft with pragmatic backend services.',
      skills: [
        sk('React', 'Frontend'),
        sk('TypeScript', 'Languages'),
        sk('Node.js', 'Backend'),
        sk('PostgreSQL', 'Databases'),
      ],
      experience: [
        {
          company: 'Studio App',
          role: 'Senior Product Engineer',
          start: 'Feb 2022',
          end: 'Present',
          bullets: [
            bl(
              'Redesigned onboarding and editor workflow for [45k MAU], lifting activation conversion by [19%].',
            ),
          ],
        },
      ],
      projects: [],
      education: [
        {
          school: 'University Name',
          degree: 'B.S. in Software Engineering',
          start: '',
          end: '2020',
          details: '',
        },
      ],
      certifications: [],
    },
  },
];

/** Match a starter's design. Other documents keep a stable cover as the library is sorted. */
export function resumeCover(id: string, templateId?: string): string {
  const starter = ROLE_BLUEPRINTS.find((role) => role.mapping.templateId === templateId);
  if (starter) return starter.art;
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return ROLE_BLUEPRINTS[hash % ROLE_BLUEPRINTS.length]!.art;
}
