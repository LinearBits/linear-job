import { useCallback, useState } from 'react';
import { isGuestResumeId } from '@jobs/store/guestPersistence';

export function useResumeVaultSync(resumeId: string, readOnly: boolean, isGuest: boolean) {
  const [syncingVault, setSyncingVault] = useState(false);
  const [syncVaultNotice, setSyncVaultNotice] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  const handleSyncToVault = useCallback(async () => {
    if (syncingVault || readOnly || isGuest || isGuestResumeId(resumeId)) return;
    setSyncingVault(true);
    setSyncVaultNotice(null);
    try {
      const { importApplicantProfileWithEnrichment } =
        await import('@jobs/shell/hub/auto-apply/autoApplyApi');
      const res = await importApplicantProfileWithEnrichment(resumeId);
      const created = res.enrichment?.answersCreated ?? 0;
      setSyncVaultNotice({
        kind: 'ok',
        text:
          created > 0
            ? `Synced to Applicant Vault (+${created} starter answers).`
            : 'Synced contact and skills to Applicant Vault.',
      });
    } catch (err) {
      setSyncVaultNotice({
        kind: 'err',
        text:
          err instanceof Error && err.message ? err.message : 'Could not sync to Applicant Vault.',
      });
    } finally {
      setSyncingVault(false);
    }
  }, [isGuest, readOnly, resumeId, syncingVault]);

  return { syncingVault, syncVaultNotice, handleSyncToVault };
}
