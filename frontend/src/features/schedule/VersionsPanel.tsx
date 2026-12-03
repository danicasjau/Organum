import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  Icon,
  Text,
  formatDisplayDate,
  useToast,
} from '../../components/ui';
import { apiClient, type ScheduleVersionOut } from '../../lib/api/client';
import { DiffTable } from './DraftBar';
import { useScheduleCompareStore } from './compareStore';
import { useScheduleDraft } from './useScheduleDraft';
import './schedule.css';

/**
 * CR04 §5: schedule versions (S0001…), styled like the product version list: current marker,
 * star (baseline), comment, author, date, diff summary, jump back (as a draft) and compare.
 */
export function VersionsPanel({ context }: { context: 'gantt' | 'calendar' }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { projectUuid, count, canVersion } = useScheduleDraft();
  const versions = useQuery({
    queryKey: ['schedule-versions', projectUuid],
    queryFn: () => apiClient.listScheduleVersions(projectUuid),
    enabled: Boolean(projectUuid),
  });
  const [jumpTo, setJumpTo] = useState<ScheduleVersionOut | null>(null);
  const [compareOf, setCompareOf] = useState<ScheduleVersionOut | null>(null);
  const compare = useQuery({
    queryKey: ['schedule-compare', projectUuid, compareOf?.id],
    queryFn: () => apiClient.compareScheduleVersions(compareOf!.id, 'live', projectUuid),
    enabled: Boolean(compareOf && projectUuid),
  });
  const ghostVersionId = useScheduleCompareStore((s) => s.versionId);
  const setCompare = useScheduleCompareStore((s) => s.setCompare);

  // Gantt: overlay an older version's bars (grey-yellow ghosts) behind the live ones.
  const toggleGhost = async (v: ScheduleVersionOut) => {
    if (ghostVersionId === v.id) {
      setCompare(null);
      return;
    }
    try {
      const res = await queryClient.fetchQuery({
        queryKey: ['schedule-compare', projectUuid, v.id],
        queryFn: () => apiClient.compareScheduleVersions(v.id, 'live', projectUuid),
      });
      setCompare({ versionId: v.id, label: v.label, diff: res.diff ?? [] });
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Could not compare');
    }
  };

  const list = versions.data ?? [];

  return (
    <aside className="org-sched-versions" data-ui={`versions-panel-${context}`} aria-label="Schedule versions">
      <header className="org-sched-versions__head">
        <strong>Schedule versions</strong>
        <Badge tone="neutral">{list.length}</Badge>
      </header>
      {list.length === 0 && (
        <Text size="sm" variant="muted">
          No versions yet. Save your first draft (or snapshot the current schedule) to create S0001.
        </Text>
      )}
      <ul className="org-sched-versions__list" role="list">
        {list.map((v) => (
          <li
            key={v.id}
            className="org-sched-version"
            data-current={v.is_current ? 'true' : undefined}
            data-starred={v.is_starred ? 'true' : undefined}
          >
            <div className="org-sched-version__top">
              <span className="org-sched-version__label">{v.label}</span>
              {v.is_current && <Badge tone="success">current</Badge>}
              {v.is_starred && <Badge tone="warning">baseline</Badge>}
              <span className="org-sched-version__spacer" />
              <Button
                size="sm"
                variant="icon"
                aria-label={v.is_starred ? `Unstar ${v.label}` : `Star ${v.label} as baseline`}
                aria-pressed={v.is_starred}
                disabled={!canVersion}
                title={v.is_starred ? 'Baseline (master) version' : 'Star as baseline'}
                onClick={async () => {
                  await apiClient.starScheduleVersion(v.id, !v.is_starred, projectUuid);
                  await queryClient.invalidateQueries({ queryKey: ['schedule-versions', projectUuid] });
                }}
              >
                <Icon name={v.is_starred ? 'star-filled' : 'star'} size="sm" />
              </Button>
            </div>
            {v.comment && <span className="org-sched-version__comment">{v.comment}</span>}
            <span className="org-sched-version__meta">
              {v.author_name ?? 'unknown'} · {formatDisplayDate(v.created_at.slice(0, 10))}{' '}
              {v.created_at.slice(11, 16)}
            </span>
            <span className="org-sched-version__meta" aria-label={`${v.label} summary`}>
              {Number(v.diff_summary?.tasks ?? 0)} tasks · {Number(v.diff_summary?.milestones ?? 0)} ms ·{' '}
              {Number(v.diff_summary?.activations ?? 0)} periods
            </span>
            <div className="org-sched-version__actions">
              {context === 'gantt' && (
                <Button
                  size="sm"
                  variant={ghostVersionId === v.id ? 'primary' : 'default'}
                  aria-pressed={ghostVersionId === v.id}
                  title="Compare: show this version behind the live bars"
                  onClick={() => void toggleGhost(v)}
                >
                  <Icon name="layers" size="sm" /> Compare
                </Button>
              )}
              <Button
                size="sm"
                variant="icon"
                aria-label={`Differences of ${v.label}`}
                title="List the differences with live data"
                onClick={() => setCompareOf(v)}
              >
                <Icon name="table" size="sm" />
              </Button>
              <Button
                size="sm"
                variant="icon"
                aria-label={`Jump to ${v.label}`}
                title="Jump to this version (loads it as a draft)"
                disabled={v.is_current}
                onClick={() => setJumpTo(v)}
              >
                <Icon name="reset" size="sm" />
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={Boolean(jumpTo)}
        onOpenChange={(o) => !o && setJumpTo(null)}
        title={`Load ${jumpTo?.label ?? ''} as your draft?`}
        confirmLabel="Load as draft"
        danger={false}
        onConfirm={async () => {
          if (!jumpTo) return;
          try {
            const d = await apiClient.jumpToScheduleVersion(jumpTo.id, projectUuid);
            queryClient.setQueryData(['schedule-draft', projectUuid], d);
            await queryClient.invalidateQueries({ queryKey: ['schedule-preview', projectUuid] });
            toast.push('info', `${jumpTo.label} loaded as a draft (${d.count ?? 0} changes). Save to apply it.`);
          } catch (err) {
            toast.push('danger', err instanceof Error ? err.message : 'Could not load the version');
          }
        }}
      >
        <Text>
          Nothing is overwritten: the differences become draft changes you can review, adjust and
          save as a new version.{' '}
          {count > 0 && <strong>Your current draft ({count} changes) will be replaced.</strong>}
        </Text>
      </ConfirmDialog>

      <Dialog
        open={Boolean(compareOf)}
        onOpenChange={(o) => !o && setCompareOf(null)}
        title={`Compare ${compareOf?.label ?? ''} → live`}
        wide
      >
        <DiffTable items={compare.data?.diff ?? []} empty="Identical to live data." />
      </Dialog>
    </aside>
  );
}
