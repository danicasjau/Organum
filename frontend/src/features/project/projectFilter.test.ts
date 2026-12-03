import { describe, expect, it } from 'vitest';
import type { ProjectCard } from '../../lib/api/v04';
import { filterCards } from './projectFilter';

const card = (uuid: string, patch: Partial<ProjectCard> = {}) =>
  ({ uuid, status: 'active', is_member: true, ...patch }) as ProjectCard;
const cards = [
  card('a'),
  card('b', { is_member: false }),
  card('c', { status: 'archived' }),
  card('d'),
];
const ids = (list: ProjectCard[]) => list.map((c) => c.uuid).join('');

describe('projects window filters', () => {
  it('separates active, own and archived projects', () => {
    expect(ids(filterCards(cards, 'active'))).toBe('abd');
    expect(ids(filterCards(cards, 'mine'))).toBe('ad');
    expect(ids(filterCards(cards, 'archived'))).toBe('c');
  });
  it('puts starred projects first', () => {
    expect(ids(filterCards(cards, 'active', ['d']))).toBe('dab');
    expect(ids(filterCards(cards, 'starred', ['c', 'd']))).toBe('cd');
  });
  it('hidden projects appear only under Hidden', () => {
    expect(ids(filterCards(cards, 'active', ['a'], ['a']))).toBe('bd');
    expect(ids(filterCards(cards, 'starred', ['a'], ['a']))).toBe('');
    expect(ids(filterCards(cards, 'hidden', [], ['a', 'c']))).toBe('ac');
  });
});
