import type { Product } from '@/lib/api';

/**
 * Up to `n` tiles that do not all look alike, in their original order. Items added
 * together are usually one vendor's line, so "newest" alone filled the Living Room
 * clearance row with eight fireplace consoles. One per collection and two per
 * category first; the rest only if the row would otherwise be short.
 */
export function pickVaried<T extends Pick<Product, 'id' | 'name' | 'collection' | 'category'>>(items: T[], n: number): T[] {
  const collections = new Set<string>();
  const perCategory = new Map<string, number>();
  const picked = new Set<T>();
  for (const p of items) {
    if (picked.size === n) break;
    const line = (p.collection || p.name || p.id).toLowerCase();
    const category = (p.category || '').toLowerCase();
    if (collections.has(line) || (perCategory.get(category) ?? 0) >= 2) continue;
    collections.add(line);
    perCategory.set(category, (perCategory.get(category) ?? 0) + 1);
    picked.add(p);
  }
  for (const p of items) {
    if (picked.size === n) break;
    picked.add(p);
  }
  return items.filter((p) => picked.has(p));
}
