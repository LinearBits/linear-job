import {
  templateReferences,
  type TemplateVariable,
  type TemplateVariableType,
} from '@linearbits/shared/templates';
import type { WritingPayload } from './jobTemplateTypes';
import { STANDARD_VARIABLES } from './templateVariables';

type Rule = readonly [match: RegExp, example: string, type?: TemplateVariableType];

/**
 * An example for each kind of gap in the cover-letter and answer samples, which
 * name what is missing without describing it. First match wins, so narrow names
 * come first. A date here is often "or a number of weeks", so it stays text.
 */
const RULES: readonly Rule[] = [
  // Pay, time and place
  [/hour(ly)?\b.*(range|day)|per hour/i, '$60 to $75 an hour'],
  [/currency|salary/i, '$95,000 to $110,000 a year'],
  [
    /notice period|weeks or date|start date|^date$|^actual date/i,
    'March 2, or 4 weeks after I sign',
  ],
  [/dates and times/i, 'Tuesday 10 AM to 1 PM (GMT+2)'],
  [/dates you choose/i, 'January 2025 to March 2026'],
  [/date if relevant/i, 'valid until May 2028'],
  [/number of days/i, '3'],
  [/number of years/i, '6'],
  [/hours and time zones|hours or shifts/i, '9 AM to 5 PM (GMT+2)'],
  [/duration/i, 'two days a week for six months'],
  [/teams or time zones/i, 'teams in Cairo and Berlin'],
  [/time zone/i, 'Cairo (GMT+2)'],
  [/relocation/i, 'I can move to Berlin within two months'],
  [/location/i, 'Alexandria, Egypt'],
  [/availability details|flexibility|condition/i, 'I can shift two hours earlier for team calls'],
  // Links and names
  [/link|url/i, 'https://example.com/portfolio'],
  [/referrer/i, 'Sara Haddad'],
  [/certification/i, 'AWS Solutions Architect, Amazon, 2025'],
  [/languages/i, 'Arabic and English'],
  [/proficiency/i, 'fluent'],
  // What the posting asks for
  [/responsibility/i, 'planning the monthly release'],
  [
    /(requirement|priority|goal|scope|need|detail|challenge)\b.*\b(posting|opening|role)/i,
    'faster answers for customers',
  ],
  [/success measure|quality measures/i, 'customers who finish sign-up on their own'],
  [/team (priority|goal|challenge)|team’s work/i, 'making the mobile app faster'],
  [/type of impact/i, 'saving people time'],
  // What was hard
  [/constraint|limitation/i, 'only two weeks and no budget'],
  [/bottleneck|failure|incident|cause/i, 'a queue that filled up every Monday'],
  [/risk/i, 'customer data visible to the wrong team'],
  [/barrier/i, 'buttons that a screen reader could not name'],
  [/mistake/i, 'I sent the update to the wrong list'],
  [/problem/i, 'orders that went missing between two systems'],
  // What was done
  [/action and (result|outcome)/i, 'rewrote the import, which cut errors by 60%'],
  [
    /action|specific step|specific change|improvement/i,
    'moved the checks to the start of the process',
  ],
  [/decision|tradeoff|options|alternative/i, 'to ship the simple version first'],
  [/approach|method|design$|technical practice/i, 'small releases behind a switch'],
  [/controls?\b/i, 'two-person approval for every change'],
  [/monitoring|signals/i, 'error rate and response time'],
  [/rollback|recovery/i, 'one command that brings back the last version'],
  [/checks|tests?\b/i, 'tests for the three most used screens'],
  [/automation|workflow|process|habit|practice/i, 'a ten-minute check at the start of each day'],
  [/communication/i, 'a short written summary after each meeting'],
  [/contribution|task|work$|essential work/i, 'the search page and its tests'],
  // What came of it
  [/evidence|metric|traffic|volume/i, '12,000 requests a minute'],
  [/lesson|insight|feedback/i, 'to test with real users before I build'],
  [/progress/i, 'finished two courses and one small project'],
  [/result|outcome|impact|effect|verified/i, 'support requests fell by 30%'],
  // Who
  [/customer|users?|audience|learners|people|reviewers/i, 'small clinics with one receptionist'],
  [/stakeholder|partners|teams?$/i, 'sales, support and finance'],
  [/owner/i, 'the operations team'],
  // The writer
  [/previous field/i, 'hotel management'],
  [/strength|capability/i, 'explaining hard things simply'],
  [/skill|tool/i, 'TypeScript and Postgres'],
  [/setting/i, 'a hospital with three shifts'],
  [/experience|related work|relevant work/i, 'five years of customer support'],
  [
    /specific reason|genuine|mattered|connection|reason/i,
    'I have used your app every week for a year',
  ],
  [/project|initiative|product|system|service|program|mission/i, 'the clinic booking app'],
  [/scope/i, 'three screens and one report, due in June'],
  [/goal|behavior/i, 'fewer people leaving at the payment step'],
  [/challenge|need|requirement|posting detail/i, 'keeping reports fast as the data grows'],
  [/engagement|output/i, 'a six-week redesign of an online shop'],
  [/destination/i, 'the reporting warehouse'],
  [/remote, hybrid/i, 'hybrid, with two days in the office'],
  [/growth opportunity|specific part|^area$|team or role/i, 'the sign-up flow'],
  [/next step/i, 'a small tool for my own team'],
  [/data/i, 'three years of sales records'],
  [/example|situation|context/i, 'our launch week, when two people were ill', 'longText'],
  [/question/i, 'why new customers left after a month'],
  [/explanation/i, 'I took time off to care for a family member'],
];

/** Describe the gaps a sample leaves undescribed, each with an example of an answer. */
export function sampleVariables(
  payload: WritingPayload,
  described: readonly TemplateVariable[],
): readonly TemplateVariable[] {
  const known = new Set([...described, ...STANDARD_VARIABLES].map((variable) => variable.key));
  return templateReferences(payload).flatMap(({ key, label }) => {
    if (known.has(key)) return [];
    const rule = RULES.find(([match]) => match.test(label));
    return rule ? [{ key, label, placeholder: rule[1], type: rule[2] ?? ('text' as const) }] : [];
  });
}
