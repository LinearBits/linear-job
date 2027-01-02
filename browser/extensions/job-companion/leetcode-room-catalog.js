// Spatial Memory Rooms catalog and LeetCode problem-slug matcher.
// Merged from @linearbits/extension-leetcode (AGPL-3.0-or-later).
// Loaded both as a standalone content script on leetcode.com and inside the
// Job Companion service worker and popup. No DOM, no chrome.* calls, no module syntax.
(function () {
  'use strict';

  const DEFAULT_LEARN_ORIGIN = 'https://linearbits.com';
  const ROOMS = {
    'two-pointers': {
      pattern: 'Two Pointers',
      roomTitle: 'Two Pointers Hall',
      character: 'Ness',
      district: 'Lower Invariant Gates',
      linearBitsSlug: 'two-pointers',
      chamber: 'two-pointers',
      onboarding: 'two-pointers',
      invariant: 'left < right; if (sum > target) right-- else left++',
      spatialCue: 'Enter the Grand Hall. Two sentinels stand at opposite walls. The golden scale in the center tilts — too heavy, the right walker steps inward.',
    },
    'sliding-window': {
      pattern: 'Sliding Window',
      roomTitle: 'Conservatory of the Expanding Frame',
      character: 'Aria',
      district: 'Lakeside Glassworks',
      linearBitsSlug: 'sliding-window',
      chamber: 'sliding-window',
      onboarding: 'sliding-window',
      invariant: 'right pointer expands window; left pointer contracts while window condition breaks.',
      spatialCue: 'A brass frame on oiled glass rails. Aria expands the frame to the right until the glass clouds, then slides the left edge forward to clear it.',
    },
    'prefix-sum': {
      pattern: 'Prefix Sum & Cumulative Hashing',
      roomTitle: 'The Precalculated Archives',
      character: 'Vaughn',
      district: 'Central Ledger District',
      linearBitsSlug: 'prefix-sum',
      chamber: 'prefix-sum',
      onboarding: 'hash-map',
      invariant: 'sum(i..j) = prefix[j] - prefix[i-1]. Hash map checks target diff in O(1).',
      spatialCue: 'Stacked stone tablets. Rather than counting every tablet on each query, Vaughn measures the height difference between two markers.',
    },
    'monotonic-stack': {
      pattern: 'Monotonic Stack',
      roomTitle: 'The Foundry of Ordered Staves',
      character: 'Kael',
      district: 'Iron Foundry Ward',
      linearBitsSlug: 'monotonic-stack',
      chamber: 'monotonic-stack',
      onboarding: null,
      invariant: 'Strict monotonic slope; new arrival violating order pops predecessors and claims distance.',
      spatialCue: 'A chute of decreasing iron rods. When a towering rod arrives, all shorter rods in front are cast down into the crucible.',
    },
    'graph-bfs-dfs': {
      pattern: 'Graph Traversal (BFS & Island Flood Fill)',
      roomTitle: 'The Archipelago Transit Tower',
      character: 'Milo',
      district: 'Canal Works & Bridges',
      linearBitsSlug: 'graph-bfs',
      chamber: 'breadth-first-search',
      onboarding: 'bfs',
      invariant: 'Visited matrix prevents cycles; FIFO queue processes level-by-level shortest path.',
      spatialCue: 'Milo stands at the beacon tower. Lanterns light outwards ring by ring across the canal network, turning visited stones from blue to gold.',
    },
    'tree-traversal': {
      pattern: 'Binary Tree & Divide-and-Conquer',
      roomTitle: 'The Arbor of Branching Paths',
      character: 'Lyra',
      district: 'Upper Canopy Spire',
      linearBitsSlug: 'binary-tree',
      chamber: 'divide-and-conquer',
      onboarding: null,
      invariant: 'Base case returns null/0; root combines left subtree result and right subtree result.',
      spatialCue: 'A symmetrical twin-trunk redwood. Lyra climbs the trunk to the split; rope bridges stretch left and right, carrying return messages.',
    },
    'dynamic-programming': {
      pattern: 'Dynamic Programming & Memoization',
      roomTitle: 'The Tapestry of Subproblems',
      character: 'Silas',
      district: 'Weavers Quarter',
      linearBitsSlug: 'dynamic-programming',
      chamber: 'dynamic-programming',
      onboarding: 'dp',
      invariant: 'dp[i] depends only on optimal solutions to smaller subproblems; cached in table.',
      spatialCue: 'Silas weaves a geometric rug from top to bottom. Each thread knot relies precisely on the knot directly above and diagonally left.',
    },
  };

  const SLUG_MAP = {
    'two-sum': 'prefix-sum',
    'two-sum-ii-input-array-is-sorted': 'two-pointers',
    '3sum': 'two-pointers',
    '3sum-closest': 'two-pointers',
    '4sum': 'two-pointers',
    'container-with-most-water': 'two-pointers',
    'trapping-rain-water': 'two-pointers',
    'sort-colors': 'two-pointers',
    'valid-palindrome': 'two-pointers',
    'valid-palindrome-ii': 'two-pointers',
    'move-zeroes': 'two-pointers',
    'boats-to-save-people': 'two-pointers',
    'reverse-string': 'two-pointers',
    'remove-duplicates-from-sorted-array': 'two-pointers',
    'squares-of-a-sorted-array': 'two-pointers',
    'longest-substring-without-repeating-characters': 'sliding-window',
    'minimum-window-substring': 'sliding-window',
    'sliding-window-maximum': 'sliding-window',
    'longest-repeating-character-replacement': 'sliding-window',
    'permutation-in-string': 'sliding-window',
    'find-all-anagrams-in-a-string': 'sliding-window',
    'fruit-into-baskets': 'sliding-window',
    'max-consecutive-ones-iii': 'sliding-window',
    'minimum-size-subarray-sum': 'sliding-window',
    'maximum-average-subarray-i': 'sliding-window',
    'subarray-product-less-than-k': 'sliding-window',
    'subarray-sum-equals-k': 'prefix-sum',
    'range-sum-query-immutable': 'prefix-sum',
    'product-of-array-except-self': 'prefix-sum',
    'continuous-subarray-sum': 'prefix-sum',
    'daily-temperatures': 'monotonic-stack',
    'next-greater-element-i': 'monotonic-stack',
    'next-greater-element-ii': 'monotonic-stack',
    'largest-rectangle-in-histogram': 'monotonic-stack',
    'online-stock-span': 'monotonic-stack',
    'car-fleet': 'monotonic-stack',
    'remove-k-digits': 'monotonic-stack',
    'sum-of-subarray-minimums': 'monotonic-stack',
    'number-of-islands': 'graph-bfs-dfs',
    'clone-graph': 'graph-bfs-dfs',
    'course-schedule': 'graph-bfs-dfs',
    'course-schedule-ii': 'graph-bfs-dfs',
    'pacific-atlantic-water-flow': 'graph-bfs-dfs',
    'word-ladder': 'graph-bfs-dfs',
    'rotting-oranges': 'graph-bfs-dfs',
    'graph-valid-tree': 'graph-bfs-dfs',
    'max-area-of-island': 'graph-bfs-dfs',
    'surrounded-regions': 'graph-bfs-dfs',
    'walls-and-gates': 'graph-bfs-dfs',
    'flood-fill': 'graph-bfs-dfs',
    '01-matrix': 'graph-bfs-dfs',
    'shortest-path-in-binary-matrix': 'graph-bfs-dfs',
    'number-of-provinces': 'graph-bfs-dfs',
    'open-the-lock': 'graph-bfs-dfs',
    'invert-binary-tree': 'tree-traversal',
    'maximum-depth-of-binary-tree': 'tree-traversal',
    'validate-binary-search-tree': 'tree-traversal',
    'binary-tree-level-order-traversal': 'tree-traversal',
    'lowest-common-ancestor-of-a-binary-search-tree': 'tree-traversal',
    'diameter-of-binary-tree': 'tree-traversal',
    'path-sum': 'tree-traversal',
    'path-sum-ii': 'tree-traversal',
    'path-sum-iii': 'tree-traversal',
    'sum-root-to-leaf-numbers': 'tree-traversal',
    'sum-of-left-leaves': 'tree-traversal',
    'two-sum-iv-input-is-a-bst': 'tree-traversal',
    'binary-tree-maximum-path-sum': 'tree-traversal',
    'kth-smallest-element-in-a-bst': 'tree-traversal',
    'convert-sorted-array-to-binary-search-tree': 'tree-traversal',
    'range-sum-of-bst': 'tree-traversal',
    'climbing-stairs': 'dynamic-programming',
    'coin-change': 'dynamic-programming',
    'house-robber': 'dynamic-programming',
    'longest-increasing-subsequence': 'dynamic-programming',
    'partition-equal-subset-sum': 'dynamic-programming',
    'minimum-path-sum': 'dynamic-programming',
    'longest-palindromic-substring': 'dynamic-programming',
    'maximum-subarray': 'dynamic-programming',
    'maximum-product-subarray': 'dynamic-programming',
    'palindromic-substrings': 'dynamic-programming',
    'coin-change-ii': 'dynamic-programming',
    'house-robber-ii': 'dynamic-programming',
    'word-break': 'dynamic-programming',
    'decode-ways': 'dynamic-programming',
    'unique-paths': 'dynamic-programming',
    'unique-paths-ii': 'dynamic-programming',
    'edit-distance': 'dynamic-programming',
    'longest-common-subsequence': 'dynamic-programming',
    'unique-binary-search-trees': 'dynamic-programming',
    'target-sum': 'dynamic-programming',
    'min-cost-climbing-stairs': 'dynamic-programming',
    'best-time-to-buy-and-sell-stock-with-cooldown': 'dynamic-programming',
  };

  function normalizeOrigin(rawOrigin) {
    const fallback = DEFAULT_LEARN_ORIGIN;
    const candidate = String(rawOrigin || '').trim();
    if (!candidate) return fallback;
    try {
      const parsed = new URL(candidate);
      const loopback = ['localhost', '127.0.0.1'].includes(parsed.hostname);
      if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && loopback)) {
        return parsed.origin;
      }
    } catch {
      // Fall back to default origin.
    }
    return fallback;
  }

  // `/learn/rooms-studio?palace=algorithms-house&chamber=<chamber>&ref=leetcode_ext`
  // opens the canonical public 3D Rooms Studio directly in the matched chamber.
  function roomUrl(data, origin = DEFAULT_LEARN_ORIGIN) {
    const query = ['palace=algorithms-house'];
    if (data?.chamber) query.push(`chamber=${encodeURIComponent(data.chamber)}`);
    query.push('ref=leetcode_ext');
    return `${normalizeOrigin(origin)}/learn/rooms-studio?${query.join('&')}`;
  }

  const PATTERN_ROOMS = Object.freeze(
    Object.fromEntries(
      Object.entries(ROOMS).map(([key, room]) => [
        key,
        Object.freeze({ ...room, matched: true, roomUrl: roomUrl(room) }),
      ]),
    ),
  );

  // A keyword in the title is a guess, so the drawer offers the other rooms as well.
  const GUESSED_ROOMS = Object.freeze(
    Object.fromEntries(
      Object.entries(PATTERN_ROOMS).map(([key, room]) => [
        key,
        Object.freeze({ ...room, guessed: true }),
      ]),
    ),
  );

  const UNMATCHED_ROOM = Object.freeze({
    pattern: 'Unmatched Pattern',
    roomTitle: 'Choose a Pattern Room',
    character: 'Select a pattern below',
    district: 'Algorithms House',
    linearBitsSlug: 'algorithms-house',
    chamber: '',
    onboarding: 'algorithms',
    invariant: 'Pick the algorithmic pattern for this problem to reveal its core invariant.',
    spatialCue: 'This problem is not auto-mapped yet. Pick a pattern room below to load its spatial anchor and 3D room.',
    matched: false,
    roomUrl: roomUrl({ chamber: '' }),
  });

  function extractLeetCodeSlug(pathname) {
    const match = String(pathname || '').match(/^\/problems\/([^/?#]+)/);
    return match ? match[1].trim().toLowerCase() : null;
  }

  function isLeetCodeUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ''));
      const host = parsed.hostname.toLowerCase();
      return (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        (host === 'leetcode.com' || host.endsWith('.leetcode.com'))
      );
    } catch {
      return false;
    }
  }

  function matchPatternRoom(rawSlug, origin = DEFAULT_LEARN_ORIGIN) {
    const slug = rawSlug?.trim().toLowerCase();
    const withOrigin = (room) => {
      const normalized = normalizeOrigin(origin);
      return normalized === DEFAULT_LEARN_ORIGIN
        ? room
        : Object.freeze({ ...room, roomUrl: roomUrl(room, normalized) });
    };
    if (!slug) return withOrigin(UNMATCHED_ROOM);
    const key = Object.prototype.hasOwnProperty.call(SLUG_MAP, slug) ? SLUG_MAP[slug] : undefined;
    if (key && Object.prototype.hasOwnProperty.call(PATTERN_ROOMS, key)) {
      return withOrigin(PATTERN_ROOMS[key]);
    }

    // Whole words only: "tree" must not match "street", nor "sum" match "consumed".
    const words = new Set(slug.split('-'));
    const has = (...keywords) => keywords.some((word) => words.has(word) || words.has(`${word}s`));
    if (has('window', 'substring')) return withOrigin(GUESSED_ROOMS['sliding-window']);
    if (has('tree', 'depth')) return withOrigin(GUESSED_ROOMS['tree-traversal']);
    if (has('graph', 'island')) return withOrigin(GUESSED_ROOMS['graph-bfs-dfs']);
    if (has('stack', 'temperature', 'histogram')) return withOrigin(GUESSED_ROOMS['monotonic-stack']);
    if (has('sum', 'subarray')) return withOrigin(GUESSED_ROOMS['prefix-sum']);
    if (has('dp', 'coin', 'robber')) return withOrigin(GUESSED_ROOMS['dynamic-programming']);

    return withOrigin(UNMATCHED_ROOM);
  }

  globalThis.LinearBitsRoomCatalog = Object.freeze({
    DEFAULT_LEARN_ORIGIN,
    PATTERN_ROOMS,
    UNMATCHED_ROOM,
    extractLeetCodeSlug,
    isLeetCodeUrl,
    matchPatternRoom,
    roomUrl,
  });
})();
