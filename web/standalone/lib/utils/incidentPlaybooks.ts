export interface TechIncidentPlaybook {
  readonly symptom: string;
  readonly rootCause: string;
  readonly mitigation: string;
  /** The server withheld the answer: it belongs to a plan the viewer lacks. */
  readonly locked?: boolean;
}

interface WithIncidents {
  readonly incidentPlaybooks?: readonly TechIncidentPlaybook[];
}

/** Matches freeIncidentPlaybooks in the techskills API. */
const FREE_INCIDENTS = 1;

export function incidentWithheld(playbook: TechIncidentPlaybook): boolean {
  return playbook.locked === true || !playbook.rootCause || !playbook.mitigation;
}

export function openIncidents(skill: WithIncidents): readonly TechIncidentPlaybook[] {
  return (skill.incidentPlaybooks ?? []).filter((playbook) => !incidentWithheld(playbook));
}

/** The bundled catalog answers like the API does for a viewer without Pro. */
export function lockPaidIncidents<T extends WithIncidents>(skill: T): T {
  const playbooks = skill.incidentPlaybooks;
  if (!playbooks || playbooks.length <= FREE_INCIDENTS) return skill;
  return {
    ...skill,
    incidentPlaybooks: playbooks.map((playbook, index) =>
      index < FREE_INCIDENTS
        ? playbook
        : { symptom: playbook.symptom, rootCause: '', mitigation: '', locked: true },
    ),
  };
}

export type PaidIncidentStanding = 'none' | 'withheld' | 'open';

/** Whether a loaded catalog carries the paid answers. */
export function paidIncidentStanding(skills: readonly WithIncidents[]): PaidIncidentStanding {
  let standing: PaidIncidentStanding = 'none';
  for (const skill of skills) {
    for (const playbook of (skill.incidentPlaybooks ?? []).slice(FREE_INCIDENTS)) {
      if (incidentWithheld(playbook)) return 'withheld';
      standing = 'open';
    }
  }
  return standing;
}
