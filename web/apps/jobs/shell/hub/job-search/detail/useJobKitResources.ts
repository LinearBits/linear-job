import { useEffect, useRef, useState } from 'react';
import {
  getCredits,
  listAnswers,
  listCoverLetters,
  type Answer,
  type CoverLetter,
  type JobsCredits,
  type KitReadiness,
} from '../../auto-apply/autoApplyApi';
import { outOfCreditsTitle } from '@jobs/shell/hub/shared/creditsRefill';
import { useCreditsVersion } from '@jobs/shell/hub/shared/creditsSignal';

export function useJobKitResources({
  jobId,
  applicationId,
  applicationCoverLetterId,
  canWrite,
  guestSave,
  hasApplication,
}: {
  jobId: string;
  applicationId: string | undefined;
  applicationCoverLetterId: string | null | undefined;
  canWrite: boolean;
  guestSave: boolean;
  hasApplication: boolean;
}) {
  const [credits, setCredits] = useState<JobsCredits | null>(null);
  const creditsVersion = useCreditsVersion();
  const [coverLetters, setCoverLetters] = useState<CoverLetter[]>([]);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [selectedCoverLetterId, setSelectedCoverLetterId] = useState('');
  const [selectedAnswerIds, setSelectedAnswerIds] = useState<string[]>([]);
  const [kitReadiness, setKitReadiness] = useState<KitReadiness | null>(null);

  const creditsUnlimited = credits?.unlimited === true;
  const outOfCredits = !creditsUnlimited && (credits?.availableBalance ?? credits?.balance) === 0;
  const creditsHeldByRuns = outOfCredits && (credits?.balance ?? 0) > 0;
  const creditsUnavailableTitle = outOfCreditsTitle(credits?.monthlyAllowance, creditsHeldByRuns);
  const readinessComplete =
    !kitReadiness || (kitReadiness.total > 0 && kitReadiness.ready === kitReadiness.total);

  useEffect(() => {
    if (!canWrite || guestSave || !hasApplication) return;
    let alive = true;
    void Promise.all([listCoverLetters(), listAnswers()])
      .then(([letters, ans]) => {
        if (!alive) return;
        setCoverLetters(letters);
        setAnswers(ans);
      })
      .catch(() => {
        /* kit builder falls back to no cover letter / default answers */
      });
    return () => {
      alive = false;
    };
  }, [canWrite, guestSave, hasApplication]);

  useEffect(() => {
    setKitReadiness(null);
  }, [applicationId]);

  useEffect(() => {
    setSelectedCoverLetterId('');
    setSelectedAnswerIds([]);
    setKitReadiness(null);
  }, [jobId]);

  const autoLetterJobRef = useRef<string | null>(null);
  useEffect(() => {
    if (!jobId || coverLetters.length === 0 || autoLetterJobRef.current === jobId) return;
    autoLetterJobRef.current = jobId;
    const pick =
      coverLetters.find((letter) => letter.id === applicationCoverLetterId) ??
      coverLetters.find((letter) => letter.jobId === jobId);
    if (pick) setSelectedCoverLetterId(pick.id);
  }, [applicationCoverLetterId, coverLetters, jobId]);

  useEffect(() => setCredits(null), [canWrite, applicationId, guestSave]);

  useEffect(() => {
    if (!canWrite || guestSave || !applicationId) return;
    let alive = true;
    void (async () => {
      try {
        const summary = await getCredits(applicationId);
        if (alive) setCredits(summary);
      } catch {
        /* balance stays unknown — apply falls back to enabled */
      }
    })();
    return () => {
      alive = false;
    };
  }, [canWrite, applicationId, creditsVersion, guestSave]);

  const toggleAnswerSelection = (id: string) => {
    setSelectedAnswerIds((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id],
    );
  };

  const creditsLeft = (balance: number) =>
    creditsUnlimited ? '' : ` — ${balance} application credit${balance === 1 ? '' : 's'} left`;

  return {
    credits,
    coverLetters,
    answers,
    selectedCoverLetterId,
    setSelectedCoverLetterId,
    selectedAnswerIds,
    toggleAnswerSelection,
    kitReadiness,
    setKitReadiness,
    outOfCredits,
    creditsHeldByRuns,
    creditsUnavailableTitle,
    readinessComplete,
    creditsLeft,
  };
}
