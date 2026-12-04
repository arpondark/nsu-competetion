/** Distinct identities keep their keys when unrelated rows are inserted or reordered. */
export function keyedItems<T>(items: readonly T[], identify: (item: T) => string | readonly unknown[]) {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const identity = JSON.stringify(identify(item));
    // Indistinguishable rows have no independent ID. Keep each one with its own occurrence key.
    const occurrence = counts.get(identity) ?? 0;
    counts.set(identity, occurrence + 1);
    return { item, key: `${identity}:${occurrence}` };
  });
}
