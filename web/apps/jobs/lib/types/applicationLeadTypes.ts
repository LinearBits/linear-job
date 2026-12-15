export type ApplicationPriority = 'high' | 'medium' | 'low';

export type ApplicationLeadSource =
  | ''
  | 'job_board'
  | 'company_site'
  | 'referral'
  | 'recruiter_inbound'
  | 'hiring_post'
  | 'staffing_agency'
  | 'cold_outreach'
  | 'extension'
  | 'ai_apply'
  | 'email_forward'
  | 'other';

/** Lead organization fields shared by applications and their PATCH body. */
export interface ApplicationLeadFields {
  employmentType?: string;
  contractType?: string;
  workMode?: string;
  compMin?: number | null;
  compMax?: number | null;
  compCurrency?: string;
  compUnit?: string;
  priority?: ApplicationPriority;
  leadSource?: ApplicationLeadSource | string;
  tags?: string[];
  nextFollowUpAt?: string | null;
  nextAction?: string;
  snoozedUntil?: string | null;
}
