/**
 * How a fit score was made, for the ring's tooltip: keyword overlap only, or
 * keywords blended with semantic similarity. Unknown versions say nothing.
 */
export function matchScorerLabel(version: string | null | undefined): string | null {
  switch (version) {
    case 'lexicon-v1':
      return 'Keyword match';
    case 'hybrid-v1':
      return 'Keyword + semantic match';
    case 'lexicon-semantic-v1':
      return 'Keyword match with paraphrase credit';
    default:
      return null;
  }
}
