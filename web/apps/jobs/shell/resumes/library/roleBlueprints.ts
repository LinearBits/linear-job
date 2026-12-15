import type { ResumeBullet, ResumeMapping, ResumeSkill } from '../data/resumesApi';

export interface RoleBlueprint {
  id: string;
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
    label: 'Backend / Systems',
    title: 'Senior Backend Engineer',
    blurb: 'Distributed APIs, storage engines, reliability & latency metrics',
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
    label: 'Staff / Principal',
    title: 'Staff Software Engineer',
    blurb: 'Cross-team architecture, RFCs, org leverage & business outcomes',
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
    id: 'ai-ml',
    label: 'AI / ML Engineer',
    title: 'AI & ML Systems Engineer',
    blurb: 'LLM pipelines, RAG evaluation, inference latency & model serving',
    mapping: {
      templateId: 'modern',
      contact: {
        name: 'Your Name',
        headline: 'AI & Machine Learning Systems Engineer',
        email: 'you@example.com',
        phone: '',
        location: 'City, State',
        links: ['github.com/yourhandle'],
      },
      summary:
        'ML systems engineer shipping production retrieval, evaluation harnesses, and low-latency model inference pipelines.',
      skills: [
        sk('Python', 'Languages'),
        sk('PyTorch', 'ML & AI'),
        sk('pgvector', 'Data'),
        sk('LLM Evaluation', 'ML & AI'),
      ],
      experience: [
        {
          company: 'Vector Labs',
          role: 'Machine Learning Engineer',
          start: 'Jun 2022',
          end: 'Present',
          bullets: [
            bl(
              'Built hybrid semantic + lexical retrieval pipeline over [2.5M documents], boosting answer precision by [24%].',
            ),
            bl(
              'Reduced token cost by [52%] via semantic caching and structured prompt compression without accuracy regression.',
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
    label: 'Full-Stack / Product',
    title: 'Senior Full-Stack Engineer',
    blurb: 'End-to-end React/TypeScript UX, API design & product conversion',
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
