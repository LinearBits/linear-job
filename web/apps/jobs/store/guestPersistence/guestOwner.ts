/**
 * Guest records a sign-in pass could not move to the account stay on this
 * device stamped with that account (`ownerProfileId`). A signed-out visitor
 * sees only unstamped records, an account sees its own plus unstamped ones,
 * and nobody sees or migrates another account's leftovers.
 */
interface Owned {
  id: string;
  ownerProfileId?: string;
}

export function visibleToViewer<T extends Owned>(items: readonly T[], viewer?: string | null): T[] {
  const owner = viewer?.trim() ?? '';
  return items.filter((item) => !item.ownerProfileId || (!!owner && item.ownerProfileId === owner));
}

/** Stamps the unstamped records in `ids` (all of them when omitted) with `userId`. */
export function stampOwner<T extends Owned>(
  items: T[],
  userId: string,
  ids?: ReadonlySet<string>,
): T[] {
  const owner = userId.trim();
  if (!owner) return items;
  let changed = false;
  const next = items.map((item) => {
    if (item.ownerProfileId || (ids && !ids.has(item.id))) return item;
    changed = true;
    return { ...item, ownerProfileId: owner };
  });
  return changed ? next : items;
}
