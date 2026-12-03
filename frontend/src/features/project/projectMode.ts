import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { v04, type ProjectCard } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';
import { useProjectStore } from './projectStore';

/** single: the active project. mine / all: aggregate across projects (all = Admin and EP). */
export type ProjectMode = 'single' | 'mine' | 'all';

export const useProjectMode = create<{ mode: ProjectMode; setMode: (m: ProjectMode) => void }>(
  (set) => ({ mode: 'single', setMode: (mode) => set({ mode }) }),
);

export function useProjectCards() {
  const account = useAuthStore((s) => s.auth?.account_id);
  return useQuery({
    queryKey: ['projects', 'cards', account],
    queryFn: () => v04.projects(),
    enabled: Boolean(account),
  });
}

export function useActiveProject(): ProjectCard | null {
  const uuid = useProjectStore((s) => s.activeProjectUuid);
  return useProjectCards().data?.find((p) => p.uuid === uuid) ?? null;
}

/** Projects covered by an aggregate mode. The server still decides what each one returns. */
export function projectsInMode(
  cards: ReadonlyArray<ProjectCard>,
  mode: ProjectMode,
  activeUuid: string | null,
  isSuper: boolean,
): ProjectCard[] {
  if (mode === 'single') return cards.filter((c) => c.uuid === activeUuid);
  const active = cards.filter((c) => c.status === 'active');
  return mode === 'all' && isSuper ? active : active.filter((c) => c.is_member);
}

/** Switch project without signing in again; the server remembers it for next time. */
export async function activateProject(uuid: string): Promise<void> {
  const me = await v04.setActiveProject(uuid);
  useProjectMode.getState().setMode('single');
  useAuthStore.getState().setAuth(me);
}
