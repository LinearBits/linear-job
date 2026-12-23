import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  getCredits,
  listAnswers,
  listCoverLetters,
  type Answer,
  type CoverLetter,
  type KitReadiness,
} from '../../auto-apply/autoApplyApi';
import { outOfCreditsTitle } from '@jobs/shell/hub/shared/creditsRefill';
import { useCreditsVersion } from '@jobs/shell/hub/shared/creditsSignal';

const EMPTY_COVER_LETTERS: CoverLetter[] = [];
const EMPTY_ANSWERS: Answer[] = [];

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
  const { queryClient } = useAppRuntime();
  const creditsVersion = useCreditsVersion();
  const [selectedCoverLetterId, setSelectedCoverLetterId] = useState('');
  const [selectedAnswerIds, setSelectedAnswerIds] = useState<string[]>([]);
  const [kitReadiness, setKitReadiness] = useState<KitReadiness | null>(null);

  const kitAssetsQuery = useQuery(
    {
      queryKey: ['jobs', 'kit-resources'],
      enabled: canWrite && !guestSave && hasApplication,
      queryFn: async () => {
        try {
          const [letters, ans] = await Promise.all([listCoverLetters(), listAnswers()]);
          return { coverLetters: letters, answers: ans };
        } catch {
          /* kit builder falls back to no cover letter / default answers */
          return { coverLetters: EMPTY_COVER_LETTERS, answers: EMPTY_ANSWERS };
        }
      },
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );
  const creditsQuery = useQuery(
    {
      queryKey: ['jobs', 'credits', applicationId, creditsVersion],
      enabled: canWrite && !guestSave && Boolean(applicationId),
      queryFn: async () => {
        try {
          return await getCredits(applicationId!);
        } catch {
          /* balance stays unknown — apply falls back to enabled */
          return null;
        }
      },
      staleTime: 0,
      retry: false,
    },
    queryClient,
  );

  const credits = canWrite && !guestSave && applicationId ? (creditsQuery.data ?? null) : null;
  const coverLetters = kitAssetsQuery.data?.coverLetters ?? EMPTY_COVER_LETTERS;
  const answers = kitAssetsQuery.data?.answers ?? EMPTY_ANSWERS;

  const creditsUnlimited = credits?.unlimited === true;
  const outOfCredits = !creditsUnlimited && (credits?.availableBalance ?? credits?.balance) === 0;
  const creditsHeldByRuns = outOfCredits && (credits?.balance ?? 0) > 0;
  const creditsUnavailableTitle = outOfCreditsTitle(credits?.monthlyAllowance, creditsHeldByRuns);
  const readinessComplete =
    !kitReadiness || (kitReadiness.total > 0 && kitReadiness.ready === kitReadiness.total);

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
