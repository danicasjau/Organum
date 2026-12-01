import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Banner, Button, ConfirmDialog, Dialog, Text, TextField } from '../../components/ui';
import { money, v04, type CostDiff, type CostScope } from '../../lib/api/v04';
import type { Run } from './FinancingTab';

const show = (v: unknown) =>
  v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);

export function DiffTable({ diff }: { diff: CostDiff }) {
  return (
    <>
      <table className="org-xmatrix">
        <thead>
          <tr>
            <th>Total</th>
            <th>Before</th>
            <th>After</th>
          </tr>
        </thead>
        <tbody>
          {Object.keys(diff.after).map((k) => (
            <tr key={k}>
              <td>{k}</td>
              <td data-num="true">{money(diff.before[k] ?? 0)}</td>
              <td data-num="true">{money(diff.after[k] ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {diff.changes.length === 0 ? (
        <Text variant="muted">No changes.</Text>
      ) : (
        <table className="org-xmatrix">
          <thead>
            <tr>
              <th>Change</th>
              <th>Item</th>
              <th>Fields</th>
            </tr>
          </thead>
          <tbody>
            {diff.changes.map((c) => (
              <tr key={`${c.kind}${c.id}`}>
                <td className="org-cost-diff" data-action={c.action}>
                  {c.action}
                </td>
                <td>{c.name}</td>
                <td>
                  {Object.entries(c.fields ?? {}).map(([k, [a, b]]) => (
                    <div key={k}>
                      {k}: {show(a)} → {show(b)}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function SavesTab({ scope, run }: { scope: CostScope; run: Run }) {
  const { project_uuid: p, studio_id: s } = scope;
  const { data } = useQuery({ queryKey: ['cost', 'versions', p, s], queryFn: () => v04.versions(p, s) });
  const [label, setLabel] = useState('');
  const [compare, setCompare] = useState<CostDiff | null>(null);
  const [restore, setRestore] = useState<string | null>(null);
  if (!data) return null;
  return (
    <>
      <div className="org-xbox">
        <Text variant="accent">Current state, compared with the last version</Text>
        {data.conflicts.map((c, i) => (
          <Banner key={i} severity="warning">
            {c.name}: {c.message}
          </Banner>
        ))}
        <DiffTable diff={data.diff} />
        <div className="org-xpage__bar">
          <TextField
            aria-label="Version label"
            placeholder="Version label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <Button
            variant="primary"
            disabled={!scope.can_write}
            onClick={() =>
              void run(() => v04.saveVersion(p, s, label)).then((ok) => ok && setLabel(''))
            }
          >
            Save as draft
          </Button>
        </div>
      </div>
      <div className="org-xlist">
        {data.versions.map((v) => (
          <div key={v.id} className="org-xlist__row">
            <strong>v{v.number}</strong>
            <Badge tone="neutral">{v.state}</Badge>
            {v.is_master && <Badge tone="success">Master</Badge>}
            <Text>{v.label}</Text>
            <Text variant="muted">
              {v.created_at.slice(0, 16).replace('T', ' ')} {v.created_by}
            </Text>
            <span className="org-xpage__grow" />
            <Text>Projected {money(v.totals.projected ?? 0)}</Text>
            <Button
              size="sm"
              onClick={() => void run(async () => setCompare(await v04.versionDiff(p, s, v.id)))}
            >
              Compare with current
            </Button>
            <Button
              size="sm"
              disabled={!scope.can_write || v.is_master}
              onClick={() => void run(() => v04.setMaster(p, s, v.id))}
            >
              Set as master
            </Button>
            <Button size="sm" disabled={!scope.can_write} onClick={() => setRestore(v.id)}>
              Restore
            </Button>
          </div>
        ))}
      </div>
      <Dialog
        open={compare !== null}
        wide
        onOpenChange={(o) => !o && setCompare(null)}
        title="Version compared with the current state"
      >
        <div className="org-xpage">{compare && <DiffTable diff={compare} />}</div>
      </Dialog>
      <ConfirmDialog
        open={restore !== null}
        onOpenChange={(o) => !o && setRestore(null)}
        title="Restore version"
        confirmLabel="Restore"
        danger={false}
        onConfirm={async () => {
          if (restore) await run(() => v04.restoreVersion(p, s, restore));
        }}
      >
        The restored state becomes a new draft. Unsaved work is saved as a version first.
      </ConfirmDialog>
    </>
  );
}
