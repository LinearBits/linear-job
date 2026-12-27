import { starter, type RoleBlueprint } from './roleBlueprint';

/**
 * Bullets are formulas: what you did, how, and what changed. Every number and
 * name in brackets is an example to replace.
 */
export const MORE_ROLE_BLUEPRINTS: readonly RoleBlueprint[] = [
  starter({
    id: 'frontend',
    label: 'Frontend',
    title: 'Frontend Engineer',
    blurb: 'Fast, accessible interfaces',
    templateId: 'modern',
    headline: 'Frontend Engineer',
    links: ['yourname.dev', 'github.com/yourhandle'],
    summary:
      'Frontend engineer who builds fast, accessible interfaces for [the people who use it]. Most recently owned [checkout] from first sketch to release.',
    skills: {
      Languages: ['TypeScript', 'JavaScript', 'HTML', 'CSS'],
      Frontend: ['React', 'Design systems', 'Accessibility', 'Web performance'],
      Testing: ['Playwright', 'Vitest'],
    },
    jobs: [
      {
        role: 'Frontend Engineer',
        bullets: [
          'Cut load time of [the search page] from [4.1s] to [1.6s] on mid-range phones by [splitting the bundle and loading images late].',
          'Rebuilt [checkout] as a keyboard-friendly flow that passes WCAG AA, and form errors fell by [22%].',
          'Moved [40 screens] to a shared component library with [2 designers], so new screens take [2 days instead of 5].',
          'Wrote end-to-end tests for [the 12 flows that take money], which caught [9] regressions before release.',
        ],
      },
      {
        role: 'Web Developer',
        bullets: [
          'Built [the booking page] in React and tested it with [6 customers] before launch.',
          'Fixed [30] layout bugs across [Safari and older Android] and wrote down the patterns that caused them.',
        ],
      },
    ],
    degree: '[B.S. in Computer Science]',
  }),
  starter({
    id: 'site-reliability',
    label: 'DevOps / SRE',
    title: 'Site Reliability Engineer',
    blurb: 'Uptime, deploys and cost',
    templateId: 'principal',
    headline: 'Site Reliability Engineer',
    links: ['github.com/yourhandle'],
    summary:
      'Reliability engineer who keeps [payment services] running for [2 million users]. I shorten incidents, make deploys boring and cut cloud waste.',
    skills: {
      Platform: ['Kubernetes', 'Terraform', 'AWS', 'Linux'],
      Observability: ['Prometheus', 'Grafana', 'OpenTelemetry'],
      Delivery: ['GitHub Actions', 'Argo CD'],
      Languages: ['Go', 'Python', 'Bash'],
    },
    jobs: [
      {
        role: 'Site Reliability Engineer',
        bullets: [
          'Raised availability of [the payments API] from [99.9%] to [99.97%] by [adding health-based routing and removing a single database].',
          'Cut time to recover from [48 minutes] to [11 minutes] with runbooks, better alerts and one-step rollback.',
          'Reduced pages from [60] to [14] a month by [deleting alerts nobody acted on and tuning the rest].',
          'Saved [$18,000 a month] in cloud spend by [right-sizing nodes and moving batch work to spot capacity].',
        ],
      },
      {
        role: 'Systems Engineer',
        bullets: [
          'Moved [35 services] to infrastructure as code, so a new environment takes [30 minutes instead of 3 days].',
          'Ran [quarterly] recovery drills and closed [17] gaps they found.',
        ],
      },
    ],
    degree: '[B.S. in Information Systems]',
    certifications: [{ name: '[Certified Kubernetes Administrator]', issuer: 'CNCF' }],
  }),
  starter({
    id: 'data-engineer',
    label: 'Data Engineer',
    title: 'Data Engineer',
    blurb: 'Pipelines people can trust',
    templateId: 'slate',
    headline: 'Data Engineer',
    links: ['github.com/yourhandle'],
    summary:
      'Data engineer who turns raw events into tables that [finance and product] rely on every morning. I care about tests, lineage and cost.',
    skills: {
      Languages: ['SQL', 'Python'],
      Pipelines: ['dbt', 'Airflow', 'Spark', 'Kafka'],
      Warehouses: ['Snowflake', 'BigQuery', 'PostgreSQL'],
      Practice: ['Data modeling', 'Data quality tests'],
    },
    jobs: [
      {
        role: 'Data Engineer',
        bullets: [
          'Built [the orders pipeline] that loads [80 million rows a day] and is ready by [7 a.m.] on [99%] of days.',
          'Added tests to [120 models], so broken data is caught before a report instead of by [the finance team].',
          'Cut warehouse cost by [31%] by [partitioning large tables and removing unused jobs].',
          'Agreed on one definition of [active customer] with [4 teams] and retired [9] reports that disagreed.',
        ],
      },
    ],
    projects: [
      {
        name: '[Public data project]',
        tags: ['dbt', 'DuckDB'],
        bullets: [
          'Modeled [10 years of city transit data] with tests and docs. [140] people starred the repository.',
        ],
      },
    ],
    degree: '[B.S. in Statistics]',
  }),
  starter({
    id: 'data-analyst',
    label: 'Data Analyst',
    title: 'Data Analyst',
    blurb: 'Questions, answers and decisions',
    templateId: 'classic-serif',
    headline: 'Data Analyst',
    summary:
      'Analyst who helps [sales and operations] decide with numbers they understand. Comfortable from the first question to the chart in the meeting.',
    skills: {
      Analysis: ['SQL', 'Excel', 'Python', 'A/B testing'],
      Reporting: ['Tableau', 'Looker', 'Power BI'],
      Practice: ['Data storytelling', 'Stakeholder interviews'],
    },
    jobs: [
      {
        role: 'Data Analyst',
        bullets: [
          'Found that [new customers left after a late first delivery]. The fix kept [8%] more of them after [90 days].',
          'Replaced [14 weekly spreadsheets] with one dashboard that [60 people] open each week.',
          'Designed and read [11] experiments, and stopped [3] that would have cost [conversion].',
          'Taught [25] colleagues to answer their own questions in [Looker], and requests to my team fell by [40%].',
        ],
      },
      {
        role: 'Operations Coordinator',
        bullets: [
          'Built the first [stock report], which cut empty shelves by [15%] in [6 stores].',
        ],
      },
    ],
    degree: '[B.A. in Economics]',
  }),
  starter({
    id: 'mobile',
    label: 'Mobile',
    title: 'Mobile Engineer',
    blurb: 'iOS and Android apps',
    templateId: 'horizon',
    headline: 'Mobile Engineer, iOS and Android',
    links: ['github.com/yourhandle'],
    summary:
      'Mobile engineer who ships apps that work on old phones and bad networks. Took [the driver app] from [3.1] to [4.6] stars.',
    skills: {
      Languages: ['Swift', 'Kotlin', 'TypeScript'],
      Mobile: ['SwiftUI', 'Jetpack Compose', 'React Native', 'Offline sync'],
      Delivery: ['Fastlane', 'App Store releases', 'Crash reporting'],
    },
    jobs: [
      {
        role: 'Mobile Engineer',
        bullets: [
          'Made [deliveries] work offline with a local queue, and lost updates fell from [2%] to [under 0.1%].',
          'Raised crash-free sessions from [98.2%] to [99.8%] by [fixing the top 10 crashes and adding a release check].',
          'Cut app start from [3.4s] to [1.2s] on [a four-year-old Android phone].',
          'Shipped a release every [two weeks] for [18 months] with staged rollouts and no emergency fix.',
        ],
      },
    ],
    projects: [
      {
        name: '[Your app]',
        tags: ['SwiftUI'],
        bullets: ['Published [a habit tracker] with [3,000] downloads and a [4.7] rating.'],
      },
    ],
    degree: '[B.S. in Computer Science]',
  }),
  starter({
    id: 'test-automation',
    label: 'Test Automation',
    title: 'Test Automation Engineer',
    blurb: 'Quality without slowing releases',
    templateId: 'compact',
    headline: 'Test Automation Engineer',
    links: ['github.com/yourhandle'],
    summary:
      'Quality engineer who finds the risky parts first and automates what people should not repeat. Helped [5 teams] release [daily instead of monthly].',
    skills: {
      Automation: ['Playwright', 'Cypress', 'Appium', 'API testing'],
      Languages: ['TypeScript', 'Python'],
      Delivery: ['GitHub Actions', 'Test reporting'],
      Practice: ['Risk-based testing', 'Exploratory testing'],
    },
    jobs: [
      {
        role: 'Test Automation Engineer',
        bullets: [
          'Automated [180] regression checks, which cut release testing from [3 days] to [40 minutes].',
          'Brought failed-for-no-reason tests down from [12%] to [under 1%] by [fixing data setup and removing fixed waits].',
          'Found [a rounding error in invoices] before release that would have reached [4,000 customers].',
          'Set up contract tests between [7 services], and integration bugs in staging fell by [half].',
        ],
      },
      {
        role: 'QA Analyst',
        bullets: [
          'Wrote test plans for [23] releases and led [weekly] bug reviews with engineers and support.',
        ],
      },
    ],
    degree: '[B.S. in Information Technology]',
    certifications: [{ name: '[ISTQB Certified Tester]', issuer: 'ISTQB' }],
  }),
  starter({
    id: 'security',
    label: 'Security',
    title: 'Security Engineer',
    blurb: 'Risk, detection and response',
    templateId: 'compact',
    headline: 'Security Engineer, Applications and Cloud',
    links: ['github.com/yourhandle'],
    summary:
      'Security engineer who works beside product teams, not behind them. I find what matters, help fix it and prove it stays fixed.',
    skills: {
      Security: ['Threat modeling', 'Penetration testing', 'Incident response', 'OWASP Top 10'],
      Cloud: ['AWS IAM', 'Kubernetes security', 'Secrets management'],
      Detection: ['SIEM', 'Detection rules'],
      Languages: ['Python', 'Go'],
    },
    jobs: [
      {
        role: 'Security Engineer',
        bullets: [
          'Closed [46] high-risk findings in [6 months] by [pairing with the teams that owned them], down to [3] open.',
          'Cut time to detect [stolen credentials] from [9 days] to [2 hours] with [14] new detection rules.',
          'Led the response to [a leaked key], rotated [120] secrets in [one day] and wrote the public summary.',
          'Ran threat modeling for [9] new features, and changed the design of [4] before code was written.',
        ],
      },
    ],
    degree: '[B.S. in Computer Science]',
    certifications: [{ name: '[OSCP]', issuer: 'OffSec' }],
  }),
  starter({
    id: 'support-engineer',
    label: 'Technical Support',
    title: 'Technical Support Engineer',
    blurb: 'Hard tickets, happy customers',
    templateId: 'classic',
    headline: 'Technical Support Engineer',
    summary:
      'Support engineer who reads logs, talks to people plainly and fixes the cause, not only the ticket. [96%] satisfaction over [1,900] tickets.',
    skills: {
      Technical: ['SQL', 'Linux', 'REST APIs', 'Networking', 'Log analysis'],
      Tools: ['Zendesk', 'Jira', 'Datadog'],
      People: ['Written communication', 'De-escalation', 'Training'],
    },
    jobs: [
      {
        role: 'Technical Support Engineer',
        bullets: [
          'Solved [35] technical tickets a week with a median first reply of [22 minutes].',
          'Traced [a billing error] to [a time zone bug], wrote the test case, and [300] customers stopped writing in.',
          'Wrote [48] help articles that answer [a third] of questions before they become tickets.',
          'Trained [6] new teammates, who now handle tickets alone after [3 weeks instead of 8].',
        ],
      },
      {
        role: 'IT Help Desk Technician',
        bullets: [
          'Set up and supported [220] laptops across [3 offices], with [95%] of requests closed the same day.',
        ],
      },
    ],
    degree: '[A.S. in Network Administration]',
    certifications: [{ name: '[CompTIA Network+]', issuer: 'CompTIA' }],
  }),
  starter({
    id: 'product-manager',
    label: 'Product Manager',
    title: 'Product Manager',
    blurb: 'Problems worth solving',
    templateId: 'ivy',
    headline: 'Product Manager',
    summary:
      'Product manager for [business software]. I spend time with customers, say no often and ship small steps that can be measured.',
    skills: {
      Discovery: ['Customer interviews', 'Usability testing', 'Market sizing'],
      Delivery: ['Roadmaps', 'Experiment design', 'Technical specifications'],
      Analysis: ['SQL', 'Funnel analysis', 'Pricing'],
    },
    jobs: [
      {
        role: 'Product Manager',
        bullets: [
          'Interviewed [32] customers, cut the plan from [9] features to [2], and raised weekly use from [18%] to [34%].',
          'Launched [self-serve billing] with a team of [6], which now brings in [$1.2M a year] and [40%] fewer support tickets.',
          'Stopped [a six-month project] after [two weeks] of testing showed [customers would not pay for it].',
          'Set one measure for the team, [orders sent without help], and moved it from [51%] to [73%] in [3 quarters].',
        ],
      },
      {
        role: 'Business Analyst',
        bullets: [
          'Mapped [the returns process] with [5 warehouse teams] and removed [4] approval steps.',
        ],
      },
    ],
    degree: '[B.S. in Industrial Engineering]',
  }),
  starter({
    id: 'engineering-manager',
    label: 'Engineering Manager',
    title: 'Engineering Manager',
    blurb: 'Teams, delivery and hiring',
    templateId: 'briefing',
    headline: 'Engineering Manager',
    summary:
      'Engineering manager of [2 teams and 13 people]. I hire carefully, keep plans honest and grow people into the next role.',
    skills: {
      Leadership: ['Hiring', 'Coaching', 'Performance reviews', 'Planning'],
      Delivery: ['Incident management', 'Budgeting', 'Roadmaps'],
      Technical: ['System design', 'AWS', 'TypeScript', 'PostgreSQL'],
    },
    jobs: [
      {
        role: 'Engineering Manager',
        bullets: [
          'Grew the team from [5] to [13] in [a year] while [91%] of offers were accepted and nobody left.',
          'Cut time from first commit to production from [9 days] to [1 day] by [smaller changes and one release path].',
          'Promoted [4] engineers and moved [1] manager into a role that suited them better.',
          'Delivered [the move to a new billing system] on [the planned date] with no lost invoices.',
        ],
      },
      {
        role: 'Senior Software Engineer',
        bullets: [
          'Led [4] engineers on [customer search], which [70%] of customers use every week.',
          'Wrote the on-call guide that [3] other teams adopted.',
        ],
      },
    ],
    degree: '[B.S. in Computer Engineering]',
  }),
  starter({
    id: 'product-designer',
    label: 'Product Designer',
    title: 'Product Designer',
    blurb: 'Research, flows and craft',
    templateId: 'minimal',
    headline: 'Product Designer',
    links: ['yourname.design'],
    summary:
      'Product designer who tests early and hands over designs engineers can build. Case studies: [yourname.design].',
    skills: {
      Design: ['Interaction design', 'Prototyping', 'Design systems', 'Figma'],
      Research: ['User interviews', 'Usability testing', 'Journey mapping'],
      Practice: ['Accessibility', 'Content design'],
    },
    jobs: [
      {
        role: 'Product Designer',
        bullets: [
          'Redesigned [sign-up] after watching [12] people get stuck, and completion rose from [54%] to [71%].',
          'Built a design system of [60] components with [2 engineers]. [9 of 10] new screens now need nothing custom.',
          'Tested [3] versions of [pricing] with [20] customers and shipped the one people could explain back to us.',
          'Fixed contrast and focus on [every main screen], closing [38] accessibility issues.',
        ],
      },
      {
        role: 'Visual Designer',
        bullets: [
          'Designed [the launch site and 14 emails] for [a new product], delivered in [5 weeks].',
        ],
      },
    ],
    degree: '[B.F.A. in Graphic Design]',
  }),
  starter({
    id: 'new-graduate',
    label: 'New Graduate',
    title: 'New Graduate Software Engineer',
    blurb: 'Projects, internship and courses',
    templateId: 'graduate',
    sectionOrder: ['summary', 'education', 'projects', 'experience', 'skills'],
    headline: 'Computer Science Graduate',
    links: ['github.com/yourhandle'],
    summary:
      'New graduate looking for [a first backend role]. Built [2] projects people outside class use, and finished [one internship].',
    skills: {
      Languages: ['Python', 'Java', 'JavaScript', 'SQL'],
      Tools: ['Git', 'Docker', 'React', 'PostgreSQL'],
    },
    projects: [
      {
        name: '[Study group finder]',
        tags: ['React', 'PostgreSQL'],
        bullets: [
          'Built and run an app that matched [240] students in its first term. [Live link].',
          'Added sign-in, email alerts and [35] tests, and fixed [18] bugs reported by users.',
        ],
      },
      {
        name: '[Team project]',
        tags: ['Java'],
        bullets: [
          'Wrote [the search part] of [a library system] in a team of [4], and reviewed [30] changes from others.',
        ],
      },
    ],
    jobs: [
      {
        role: 'Software Engineering Intern',
        bullets: [
          'Added [an export button] used by [150] customers, from ticket to release in [3 weeks].',
          'Wrote tests for [an old module], raising coverage from [20%] to [65%].',
        ],
      },
    ],
    degree: '[B.S. in Computer Science]',
    study: 'Courses: [operating systems, databases, algorithms]. [Dean’s list, 3 terms].',
  }),
  starter({
    id: 'career-change',
    label: 'Career Change',
    title: 'Junior Developer, Career Change',
    blurb: 'Bring your past work with you',
    templateId: 'pivot',
    sectionOrder: ['summary', 'skills', 'projects', 'experience', 'education'],
    headline: 'Junior Developer, former [Teacher]',
    links: ['github.com/yourhandle'],
    summary:
      'Developer who spent [6 years] in [teaching] before learning to code. I explain things clearly, plan well and finish what I start.',
    skills: {
      Technical: ['JavaScript', 'React', 'Node.js', 'SQL', 'Git'],
      'From my last field': ['Planning', 'Presenting', 'Working with difficult customers'],
    },
    projects: [
      {
        name: '[A tool for your old field]',
        tags: ['React', 'Node.js'],
        bullets: [
          'Built [a lesson planner] that [12] former colleagues use every week, because [the old one took an hour a day].',
          'Asked users what to fix first and shipped [9] small updates in [2 months].',
        ],
      },
    ],
    jobs: [
      {
        role: '[Teacher]',
        bullets: [
          'Planned and ran [5] classes a day for [140] students, and [88%] passed the state exam.',
          'Taught [20] colleagues to use [the new grading system] and wrote the guide for it.',
          'Automated [attendance reports] with [a spreadsheet script], saving [4] hours a week.',
        ],
      },
    ],
    degree: '[Your degree]',
    certifications: [{ name: '[Coding course]', issuer: '[School]' }],
  }),
  starter({
    id: 'researcher',
    label: 'Research Scientist',
    title: 'Research Scientist',
    blurb: 'Papers, grants and code',
    templateId: 'scholar',
    sectionOrder: ['summary', 'education', 'publications', 'experience', 'skills', 'awards'],
    headline: 'Research Scientist, [Computational Biology]',
    links: ['scholar.google.com/yourprofile', 'orcid.org/your-id'],
    summary:
      'Researcher in [protein structure prediction]. [7] papers, [2] as first author, and open code used by [30] labs.',
    skills: {
      Methods: ['Bayesian statistics', 'Experimental design', 'Deep learning'],
      Tools: ['Python', 'R', 'PyTorch', 'LaTeX', 'Slurm'],
    },
    jobs: [
      {
        role: 'Postdoctoral Researcher',
        bullets: [
          'Designed [a sampling method] that reaches the same accuracy with [one fifth] of the compute.',
          'Won [$85,000] from [a national foundation] as [co-investigator], and reported on time.',
          'Supervised [2] doctoral and [3] master’s students. [One] paper came from a master’s thesis.',
          'Taught [Introduction to Statistics] to [90] students with a [4.6 of 5] rating.',
        ],
      },
    ],
    degree: '[Ph.D. in Computational Biology]',
    study: 'Thesis: [Title of your thesis]. Advisor: [Name].',
    publications: [
      '[Your Name], [Co-author]. "[Paper title]." [Journal], [Year].',
      '[Co-author], [Your Name]. "[Conference paper title]." [Conference], [Year].',
    ],
  }),
  starter({
    id: 'government-it',
    label: 'Government IT',
    title: 'Information Technology Specialist',
    blurb: 'Hours, grade and full detail',
    templateId: 'federal',
    headline: 'Information Technology Specialist',
    summary:
      'IT specialist with [8 years] of experience in [network services] for [public agencies]. Meets the requirements in announcement [number].',
    skills: {
      Technical: ['Windows Server', 'Active Directory', 'Network administration', 'PowerShell'],
      Compliance: ['NIST 800-53', 'Section 508', 'Access reviews'],
    },
    jobs: [
      {
        role: 'IT Specialist, [grade], [40] hours a week',
        bullets: [
          'Administered [Active Directory] for [1,400] users in [9] offices, with [99.9%] uptime.',
          'Led [the move of 60 servers] to [a government cloud] within [the approved budget of $400,000].',
          'Passed [3] yearly security audits with no major finding by [reviewing access every quarter].',
          'Supervisor: [name, phone]. May be contacted: [yes or no].',
        ],
      },
      {
        role: 'Computer Technician, [40] hours a week',
        bullets: ['Answered [25] requests a day and closed [92%] within the agreed time.'],
      },
    ],
    degree: '[B.S. in Information Technology]',
    study: '[120] credit hours. GPA [3.4].',
    certifications: [{ name: '[CompTIA Security+]', issuer: 'CompTIA' }],
  }),
];
