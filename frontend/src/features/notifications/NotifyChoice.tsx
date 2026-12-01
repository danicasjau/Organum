import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, Checkbox, Dialog, Text, useToast } from '../../components/ui';
import { registerNotifyAsker, type NotifyScope } from '../../lib/api/client';
import { errorText, v04 } from '../../lib/api/v04';

/** Asked once per save when dates or assignees of a task change. */
export function NotifyChoiceHost() {
  const [resolve, setResolve] = useState<((s: NotifyScope | null) => void) | null>(null);
  useEffect(
    () =>
      registerNotifyAsker(
        () => new Promise((done) => setResolve(() => done)),
      ),
    [],
  );
  const answer = (s: NotifyScope | null) => {
    resolve?.(s);
    setResolve(null);
  };
  return (
    <Dialog
      open={resolve !== null}
      onOpenChange={(o) => !o && answer(null)}
      title="Notify people?"
      footer={
        <>
          <Button onClick={() => answer('none')}>Don&apos;t notify</Button>
          <Button onClick={() => answer('connected')}>Involved and connected tasks</Button>
          <Button variant="primary" onClick={() => answer('involved')}>
            Involved people
          </Button>
        </>
      }
    >
      <Text>
        Dates or assignees are about to change. Connected tasks are the ones that depend on this one.
      </Text>
    </Dialog>
  );
}

/** Notify toggle and participants of a task or entity. */
export function WatchToggle({ project, target }: { project: string; target: string }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = ['notifications', 'watch', project, target];
  const { data } = useQuery({ queryKey: key, queryFn: () => v04.watch(project, target) });
  if (!data) return null;
  return (
    <span className="org-xpage__bar">
      <Checkbox
        label="Notify me"
        checked={data.enabled}
        onChange={(on) =>
          void v04
            .putWatch(project, target, on)
            .then((next) => queryClient.setQueryData(key, next))
            .catch((e: unknown) => toast.push('danger', errorText(e)))
        }
      />
      <Text variant="muted" size="sm">
        {data.participants.map((p) => p.name).join(', ') || 'No participants'}
      </Text>
    </span>
  );
}
