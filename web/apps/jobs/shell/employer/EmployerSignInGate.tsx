import {
  BriefcaseBusinessIcon,
  CalendarCheck2Icon,
  ShieldCheckIcon,
  Users2Icon,
} from 'lucide-react';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';

const HIRING_STEPS = [
  'Publish a verified tech role',
  'Review engineers who chose to apply',
  'Interview them in the Interview Room',
];

export function EmployerSignInGate() {
  return (
    <ProductAuthGate
      variant="pipeline"
      headingLevel="h1"
      icon={<BriefcaseBusinessIcon className="h-6 w-6" />}
      eyebrow="Hiring"
      title="Sign in to hire engineers"
      lede="Create or join your company, post tech roles, and move candidates from first review to offer in one shared workspace."
      features={[
        { icon: <ShieldCheckIcon className="h-4 w-4" />, label: 'Verified job publishing' },
        { icon: <Users2Icon className="h-4 w-4" />, label: 'Consent-based candidate review' },
        {
          icon: <CalendarCheck2Icon className="h-4 w-4" />,
          label: 'Interview Room and team inbox',
        },
      ]}
      preview={
        <div className="grid gap-4">
          <div className="product-auth-gate__preview-top">
            <span>Steps to your first hire</span>
            <strong>3</strong>
          </div>
          <p className="text-sm leading-relaxed text-ink2">
            A focused workflow for the work your hiring team does together.
          </p>
          <div className="product-auth-gate__mini-list">
            {HIRING_STEPS.map((step, index) => (
              <span key={step} className="flex items-center gap-2.5">
                <b className="text-accent">{index + 1}</b>
                {step}
              </span>
            ))}
          </div>
          <p className="rounded-theme border border-edge bg-panel/70 p-3 text-xs leading-relaxed text-ink3">
            Candidate documents stay private until the candidate applies.
          </p>
        </div>
      }
    />
  );
}
