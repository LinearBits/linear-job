import type { FormEvent } from 'react';
import { Building2Icon, ShieldCheckIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import type { EmployerClaimChallenge, EmployerOrganization } from '@jobs/platform/api/employerApi';
import { EmployerField, EmployerPanel, StatusPill, inputClass } from './employerUi';

interface EmployerOrganizationPanelProps {
  organization: EmployerOrganization;
  name: string;
  website: string;
  websiteError: string;
  domain: string;
  canManageTeam: boolean;
  verified: boolean;
  showDomainActions: boolean;
  organizationBusy: boolean;
  organizationChanged: boolean;
  saving: string;
  claimChallenge: EmployerClaimChallenge | null;
  onNameChange: (value: string) => void;
  onWebsiteChange: (value: string) => void;
  onDomainChange: (value: string) => void;
  onCancelDomainChange: () => void;
  onStartDomainChange: () => void;
  onSaveOrganization: (event: FormEvent) => void;
  onClaimDomain: () => void;
  onVerifyDomain: () => void;
  onRequestManualVerification: () => void;
}

/** Organization identity, website, and domain DNS/manual verification panel. */
export function EmployerOrganizationPanel({
  organization,
  name,
  website,
  websiteError,
  domain,
  canManageTeam,
  verified,
  showDomainActions,
  organizationBusy,
  organizationChanged,
  saving,
  claimChallenge,
  onNameChange,
  onWebsiteChange,
  onDomainChange,
  onCancelDomainChange,
  onStartDomainChange,
  onSaveOrganization,
  onClaimDomain,
  onVerifyDomain,
  onRequestManualVerification,
}: EmployerOrganizationPanelProps) {
  return (
    <EmployerPanel
      title="Organization"
      action={<StatusPill status={organization.verificationStatus} />}
    >
      <form noValidate className="grid gap-3 p-3 sm:grid-cols-2" onSubmit={onSaveOrganization}>
        <EmployerField label="Company name" required>
          <input
            className={inputClass}
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            disabled={!canManageTeam || organizationBusy}
            required
          />
        </EmployerField>
        <EmployerField label="Website" error={websiteError || undefined}>
          <input
            className={inputClass}
            type="url"
            inputMode="url"
            value={website}
            onChange={(event) => onWebsiteChange(event.target.value)}
            disabled={!canManageTeam || organizationBusy}
            placeholder="https://company.com"
          />
        </EmployerField>
        {showDomainActions ? (
          <>
            <EmployerField
              label="Company domain"
              hint="The domain your work email uses. Verifying it unlocks publishing."
            >
              <input
                className={inputClass}
                value={domain}
                inputMode="url"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => onDomainChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  if (canManageTeam && !organizationBusy && domain.trim()) onClaimDomain();
                }}
                disabled={!canManageTeam || organizationBusy}
                placeholder="company.com"
              />
            </EmployerField>
            <div className="flex flex-wrap items-end gap-2">
              <Button
                type="button"
                onClick={onClaimDomain}
                loading={saving === 'claim'}
                disabled={!canManageTeam || organizationBusy || !domain.trim()}
              >
                <Building2Icon className="size-4" aria-hidden />
                Claim domain
              </Button>
              {organization.verificationStatus === 'pending' ? (
                <Button
                  type="button"
                  onClick={onVerifyDomain}
                  loading={saving === 'verify'}
                  disabled={
                    !canManageTeam ||
                    organizationBusy ||
                    !organization.domain ||
                    domain.trim().toLowerCase() !== organization.domain.trim().toLowerCase()
                  }
                >
                  <ShieldCheckIcon className="size-4" aria-hidden />
                  Check verification
                </Button>
              ) : null}
              <Button
                type="button"
                variant="quiet"
                onClick={onRequestManualVerification}
                loading={saving === 'manual-verify'}
                disabled={!canManageTeam || organizationBusy || !domain.trim()}
              >
                Request manual review
              </Button>
              {verified ? (
                <Button type="button" variant="quiet" onClick={onCancelDomainChange}>
                  Cancel
                </Button>
              ) : null}
            </div>
            {!claimChallenge &&
            organization.verificationStatus === 'pending' &&
            organization.domain ? (
              <p className="text-[length:var(--fs-xs)] leading-snug text-ink3 sm:col-span-2">
                Waiting for the TXT record at{' '}
                <code className="break-all font-mono text-ink2">
                  _linearbits-verification.{organization.domain}
                </code>{' '}
                with the value shown when you claimed the domain. Lost it? Claim the domain again
                for a new value.
              </p>
            ) : null}
            {organization.verificationStatus === 'manual_pending' ? (
              <p className="text-[length:var(--fs-xs)] leading-snug text-ink3 sm:col-span-2">
                A manual review of {organization.domain || 'your company'} is in progress. Drafts
                keep saving; publishing opens once it is approved.
              </p>
            ) : null}
            {organization.verificationStatus === 'rejected' ? (
              <p className="text-[length:var(--fs-xs)] leading-snug text-bad sm:col-span-2">
                The last review could not confirm this company. Claim the domain to verify it by
                DNS, or request another review.
              </p>
            ) : null}
          </>
        ) : (
          <div className="grid content-start gap-1 text-[length:var(--fs-xs)] font-medium text-ink2 sm:col-span-2">
            <span>Company domain</span>
            <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex min-w-0 items-center gap-1.5 text-[length:var(--fs-sm)] font-normal text-ink">
                <ShieldCheckIcon className="size-4 shrink-0 text-good" aria-hidden />
                <span className="truncate">{organization.domain || 'Verified by review'}</span>
              </span>
              <span className="font-normal text-ink3">Verified. Your roles can be published.</span>
              {canManageTeam ? (
                <Button type="button" size="xs" variant="quiet" onClick={onStartDomainChange}>
                  Change domain
                </Button>
              ) : null}
            </div>
          </div>
        )}
        {claimChallenge ? (
          <div className="border-t border-border-muted pt-3 sm:col-span-2">
            <p className="text-xs font-semibold text-ink">Add this DNS TXT record</p>
            <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-ink3">Name</dt>
                <dd className="mt-0.5 break-all font-mono text-ink2">{claimChallenge.record}</dd>
              </div>
              <div>
                <dt className="text-ink3">Value</dt>
                <dd className="mt-0.5 break-all font-mono text-ink2">{claimChallenge.token}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-ink3">
              After DNS propagation, choose Check verification.
            </p>
          </div>
        ) : null}
        {canManageTeam ? (
          <div className="-mx-3 -mb-3 flex justify-end border-t border-border-default bg-surface-75 px-3 py-2.5 sm:col-span-2">
            <Button
              type="submit"
              variant="primary"
              loading={saving === 'organization'}
              disabled={
                organizationBusy || !organizationChanged || !name.trim() || Boolean(websiteError)
              }
            >
              Save organization
            </Button>
          </div>
        ) : null}
      </form>
    </EmployerPanel>
  );
}
