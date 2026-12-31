import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils/cn';
import adobe from './company-logos/adobe.svg?url&no-inline';
import airbnb from './company-logos/airbnb.svg?url&no-inline';
import amazon from './company-logos/amazon.svg?url&no-inline';
import apple from './company-logos/apple.svg?url&no-inline';
import bloomberg from './company-logos/bloomberg.svg?url&no-inline';
import google from './company-logos/google.svg?url&no-inline';
import linkedin from './company-logos/linkedin.svg?url&no-inline';
import meta from './company-logos/meta.svg?url&no-inline';
import microsoft from './company-logos/microsoft.svg?url&no-inline';
import netflix from './company-logos/netflix.svg?url&no-inline';
import nvidia from './company-logos/nvidia.svg?url&no-inline';
import oracle from './company-logos/oracle.svg?url&no-inline';
import salesforce from './company-logos/salesforce.svg?url&no-inline';
import uber from './company-logos/uber.svg?url&no-inline';
import './company-avatar.css';

const companyLogos: Readonly<Record<string, string>> = {
  adobe,
  airbnb,
  amazon,
  apple,
  bloomberg,
  google,
  linkedin,
  meta,
  microsoft,
  netflix,
  nvidia,
  oracle,
  salesforce,
  uber,
};

export function companyLogoUrl(id: string): string | undefined {
  return companyLogos[id];
}

export function CompanyAvatar({
  company,
  size = 'sm',
  className,
}: {
  company: { id: string; name: string; color: string };
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn('company-avatar', `company-avatar--${size}`, className)}
      style={{ '--company-color': company.color } as CSSProperties}
    >
      <img
        src={companyLogos[company.id]}
        alt=""
        className="company-avatar__logo"
        width={24}
        height={24}
        draggable={false}
        decoding="async"
      />
    </span>
  );
}
