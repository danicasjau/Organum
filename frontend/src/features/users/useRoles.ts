import { useQuery } from '@tanstack/react-query';
import { learnRoles, SYSTEM_ROLE_ROWS, v04, type RoleRow } from '../../lib/api/v04';

/** Every role a person can hold (built-in first, then the ones Admins created). */
export function useRoles(): readonly RoleRow[] {
  const { data } = useQuery({
    queryKey: ['roles'],
    queryFn: async () => {
      const rows = await v04.roles();
      learnRoles(rows);
      return rows;
    },
    staleTime: 60_000,
  });
  return data ?? SYSTEM_ROLE_ROWS;
}
