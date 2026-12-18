import { useCallback, useEffect, useRef, useState } from 'react';
import {
  pageAnswers,
  type Answer,
  type AnswerCategory,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { subscribeInferredAnswerIds } from '@jobs/shell/hub/auto-apply/inferredAnswerStore';
import { ANSWER_PAGE_SIZE, CATEGORIES } from './answerLibraryHelpers';

/** Paginated, searchable saved answers data plus inferred-answer subscription. */
export function useAnswerLibraryData(signedIn: boolean, favorites: string | undefined) {
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [savedSearch, setSavedSearch] = useState('');
  const [loadedQuery, setLoadedQuery] = useState<{
    search: string;
    favorites?: string | undefined;
  }>({ search: '' });
  const [totals, setTotals] = useState<Partial<Record<AnswerCategory, number>>>({});
  const [stats, setStats] = useState({ coveredCategories: 0, defaultCount: 0 });
  const [nextOffsets, setNextOffsets] = useState<Partial<Record<AnswerCategory, number>>>({});
  const [searching, setSearching] = useState(false);
  const [loadingMoreCategory, setLoadingMoreCategory] = useState<AnswerCategory | null>(null);
  const requestVersion = useRef(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [auditRevision, setAuditRevision] = useState(0);
  const [inferredIds, setInferredIds] = useState<ReadonlySet<string>>(() => new Set());

  const latestQuery = useRef({ search: '', favorites });
  latestQuery.current = { search: savedSearch.trim(), favorites };

  const resultsCurrent =
    savedSearch.trim() === loadedQuery.search && favorites === loadedQuery.favorites;
  const totalMatches = CATEGORIES.reduce((count, cat) => count + (totals[cat.id] ?? 0), 0);

  const loadFirstPage = useCallback(
    async (query: { search: string; favorites?: string | undefined }) => {
      const version = ++requestVersion.current;
      try {
        const page = await pageAnswers({ ...query, limit: ANSWER_PAGE_SIZE });
        if (version === requestVersion.current) {
          setAnswers(page.answers);
          setTotals(page.totals);
          if (page.stats) setStats(page.stats);
          setNextOffsets(
            Object.fromEntries(
              CATEGORIES.map((cat) => [
                cat.id,
                page.answers.filter((item) => item.category === cat.id).length,
              ]),
            ) as Partial<Record<AnswerCategory, number>>,
          );
          setLoadedQuery(query);
          setListError(null);
        }
      } catch (err) {
        if (version === requestVersion.current) {
          setListError(err instanceof Error ? err.message : 'Could not load your answers');
        }
      }
    },
    [],
  );

  const refresh = () => {
    setAuditRevision((v) => v + 1);
    return loadFirstPage(latestQuery.current);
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
        setAnswers((previous) => {
          const seen = new Set(previous.map((item) => item.id));
          return [...previous, ...page.answers.filter((item) => !seen.has(item.id))];
        });
        setNextOffsets((previous) => ({
          ...previous,
          [category]: offset + page.answers.length,
        }));
        setTotals((previous) => ({
          ...previous,
          [category]: page.totals[category] ?? offset,
        }));
        setListError(null);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setListError(err instanceof Error ? err.message : 'Could not load more answers');
      }
    } finally {
      setLoadingMoreCategory(null);
    }
  };

  useEffect(() => {
    if (!signedIn) {
      setAnswers([]);
      setTotals({});
      setNextOffsets({});
      setLoadedQuery({ search: '' });
      setStats({ coveredCategories: 0, defaultCount: 0 });
      setLoading(false);
      return;
    }
    let alive = true;
    const requestCounter = requestVersion;
    setSearching(true);
    const timer = window.setTimeout(
      () => {
        void loadFirstPage({ search: savedSearch.trim(), favorites }).finally(() => {
          if (alive) {
            setLoading(false);
            setSearching(false);
          }
        });
      },
      savedSearch ? 200 : 0,
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
      requestCounter.current++;
    };
  }, [signedIn, savedSearch, favorites, loadFirstPage]);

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
