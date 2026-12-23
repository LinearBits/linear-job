import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  pageAnswers,
  type Answer,
  type AnswerCategory,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { subscribeInferredAnswerIds } from '@jobs/shell/hub/auto-apply/inferredAnswerStore';
import { ANSWER_PAGE_SIZE, CATEGORIES } from './answerLibraryHelpers';

interface AnswersQueryData {
  answers: Answer[];
  totals: Partial<Record<AnswerCategory, number>>;
  stats: { coveredCategories: number; defaultCount: number };
  nextOffsets: Partial<Record<AnswerCategory, number>>;
  loadedQuery: { search: string; favorites?: string | undefined };
}

const EMPTY_STATS = { coveredCategories: 0, defaultCount: 0 };

/** Paginated, searchable saved answers data plus inferred-answer subscription. */
export function useAnswerLibraryData(signedIn: boolean, favorites: string | undefined) {
  const { queryClient } = useAppRuntime();
  const [savedSearch, setSavedSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loadingMoreCategory, setLoadingMoreCategory] = useState<AnswerCategory | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const [auditRevision, setAuditRevision] = useState(0);
  const [inferredIds, setInferredIds] = useState<ReadonlySet<string>>(() => new Set());

  const trimmedSearch = savedSearch.trim();
  const effectiveSearch = trimmedSearch ? debouncedSearch : '';

  useEffect(() => {
    if (!trimmedSearch) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearch(trimmedSearch), 200);
    return () => window.clearTimeout(timer);
  }, [trimmedSearch]);

  const queryKey = useMemo(
    () => ['jobs', 'apply', 'answers', effectiveSearch, favorites ?? ''] as const,
    [effectiveSearch, favorites],
  );

  const query = useQuery<AnswersQueryData>(
    {
      queryKey,
      enabled: signedIn,
      staleTime: 30_000,
      placeholderData: keepPreviousData,
      queryFn: async () => {
        const version = ++requestVersion.current;
        const page = await pageAnswers({
          search: effectiveSearch,
          favorites,
          limit: ANSWER_PAGE_SIZE,
        });
        if (version !== requestVersion.current) {
          throw new Error('Superseded answers request');
        }
        return {
          answers: page.answers,
          totals: page.totals,
          stats: page.stats ?? EMPTY_STATS,
          nextOffsets: Object.fromEntries(
            CATEGORIES.map((cat) => [
              cat.id,
              page.answers.filter((item) => item.category === cat.id).length,
            ]),
          ) as Partial<Record<AnswerCategory, number>>,
          loadedQuery: { search: effectiveSearch, favorites },
        };
      },
    },
    queryClient,
  );

  const answers = signedIn ? (query.data?.answers ?? []) : [];
  const totals = signedIn ? (query.data?.totals ?? {}) : {};
  const stats = signedIn ? (query.data?.stats ?? EMPTY_STATS) : EMPTY_STATS;
  const nextOffsets = signedIn ? (query.data?.nextOffsets ?? {}) : {};
  const loadedQuery = signedIn ? (query.data?.loadedQuery ?? { search: '' }) : { search: '' };
  const resultsCurrent =
    trimmedSearch === loadedQuery.search && favorites === loadedQuery.favorites;
  const searching =
    signedIn && (trimmedSearch !== effectiveSearch || (query.isFetching && !resultsCurrent));
  const loading = signedIn && query.isPending;
  const listError = !signedIn
    ? null
    : (loadMoreError ??
      (query.error
        ? query.error instanceof Error
          ? query.error.message
          : 'Could not load your answers'
        : null));

  const totalMatches = CATEGORIES.reduce((count, cat) => count + (totals[cat.id] ?? 0), 0);

  const setAnswers: Dispatch<SetStateAction<Answer[]>> = useCallback(
    (updater) => {
      queryClient.setQueryData<AnswersQueryData>(queryKey, (previous) => {
        const current = previous?.answers ?? [];
        const next = typeof updater === 'function' ? updater(current) : updater;
        return previous
          ? { ...previous, answers: next }
          : {
              answers: next,
              totals: {},
              stats: EMPTY_STATS,
              nextOffsets: {},
              loadedQuery: { search: effectiveSearch, favorites },
            };
      });
    },
    [effectiveSearch, favorites, queryClient, queryKey],
  );

  const refresh = () => {
    setAuditRevision((v) => v + 1);
    setLoadMoreError(null);
    return query.refetch();
  };

  const loadMore = async (category: AnswerCategory) => {
    if (loadingMoreCategory || searching || !resultsCurrent) return;
    const offset = nextOffsets[category] ?? 0;
    if (offset >= (totals[category] ?? 0)) return;
    const version = requestVersion.current;
    setLoadingMoreCategory(category);
    try {
      const page = await pageAnswers({
        ...loadedQuery,
        category,
        limit: ANSWER_PAGE_SIZE,
        offset,
      });
      if (version === requestVersion.current) {
        queryClient.setQueryData<AnswersQueryData>(queryKey, (previous) => {
          const prevAnswers = previous?.answers ?? [];
          const seen = new Set(prevAnswers.map((item) => item.id));
          return {
            answers: [...prevAnswers, ...page.answers.filter((item) => !seen.has(item.id))],
            nextOffsets: {
              ...(previous?.nextOffsets ?? {}),
              [category]: offset + page.answers.length,
            },
            totals: {
              ...(previous?.totals ?? {}),
              [category]: page.totals[category] ?? offset,
            },
            stats: previous?.stats ?? EMPTY_STATS,
            loadedQuery: previous?.loadedQuery ?? loadedQuery,
          };
        });
        setLoadMoreError(null);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setLoadMoreError(err instanceof Error ? err.message : 'Could not load more answers');
      }
    } finally {
      setLoadingMoreCategory(null);
    }
  };

  useEffect(() => {
    if (!signedIn) {
      setInferredIds(new Set());
      return;
    }
    if (typeof subscribeInferredAnswerIds !== 'function') return;
    return subscribeInferredAnswerIds((ids) => setInferredIds(ids));
  }, [signedIn]);

  return {
    answers,
    setAnswers,
    savedSearch,
    setSavedSearch,
    totals,
    stats,
    nextOffsets,
    searching,
    loadingMoreCategory,
    loading,
    listError,
    auditRevision,
    inferredIds,
    setInferredIds,
    resultsCurrent,
    totalMatches,
    refresh,
    loadMore,
  };
}
