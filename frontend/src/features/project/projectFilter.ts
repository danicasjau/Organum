import type { ProjectCard } from '../../lib/api/v04';

export type ProjectFilter = 'active' | 'mine' | 'starred' | 'archived' | 'hidden';

/** Hidden projects only show under "Hidden"; starred ones come first. */
export function filterCards(
  cards: ReadonlyArray<ProjectCard>,
  filter: ProjectFilter,
  starred: ReadonlyArray<string> = [],
  hidden: ReadonlyArray<string> = [],
): ProjectCard[] {
  const match = (c: ProjectCard): boolean => {
    if (filter === 'hidden') return hidden.includes(c.uuid);
    if (hidden.includes(c.uuid)) return false;
    if (filter === 'archived') return c.status === 'archived';
    if (filter === 'starred') return starred.includes(c.uuid);
    return c.status === 'active' && (filter !== 'mine' || c.is_member);
  };
  const rank = (c: ProjectCard) => (starred.includes(c.uuid) ? 0 : 1);
  return cards.filter(match).sort((a, b) => rank(a) - rank(b));
}
