import { useEffect, useState } from 'react';
import { Badge, Banner, Button, Checkbox, Dialog, Select, Text } from '../../components/ui';
import {
  errorText,
  v04,
  type CostScope,
  type ImportParsed,
  type ImportReportRow,
} from '../../lib/api/v04';
import type { Run } from './FinancingTab';

/** Upload, map columns, check every row, then confirm. Nothing is written before that. */
export function ImportDialog({
  scope,
  run,
  onClose,
}: {
  scope: CostScope;
  run: Run;
  onClose: () => void;
}) {
  const { project_uuid: p, studio_id: s } = scope;
  const [parsed, setParsed] = useState<ImportParsed | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [report, setReport] = useState<ImportReportRow[]>([]);
  const [skip, setSkip] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!parsed) return;
    let stale = false;
    v04
      .importPreview(p, s, { mapping, rows: parsed.rows })
      .then((r) => {
        if (stale) return;
        setReport(r.rows);
        // Errors and duplicates are left out unless the user chooses otherwise.
        setSkip(new Set(r.rows.filter((x) => x.errors.length || x.duplicate).map((x) => x.row)));
        setError(null);
      })
      .catch((e: unknown) => !stale && setError(errorText(e)));
    return () => {
      stale = true;
    };
  }, [parsed, mapping, p, s]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const res = await v04.importParse(p, s, file);
      setMapping(res.mapping);
      setParsed(res);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const count = report.filter((r) => !skip.has(r.row) && !r.errors.length).length;
  return (
    <Dialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title="Import costs"
      footer={
        <Button
          variant="primary"
          disabled={!parsed || count === 0}
          onClick={() =>
            parsed &&
            void run(() =>
              v04.importCommit(p, s, { mapping, rows: parsed.rows, skip: [...skip] }),
            ).then((ok) => ok && onClose())
          }
        >
          Import {count} costs
        </Button>
      }
    >
      <div className="org-xpage">
        {error && <Banner severity="danger">{error}</Banner>}
        <label>
          <Text>CSV, Excel or PDF table </Text>
          <input
            type="file"
            accept=".csv,.xlsx,.xlsm,.pdf"
            onChange={(e) => void upload(e.target.files?.[0])}
          />
        </label>
        {parsed && (
          <>
            <div className="org-xpage__bar">
              {parsed.fields.map((f) => (
                <label key={f} className="org-xpage__bar">
                  <Text>{f}</Text>
                  <Select
                    ariaLabel={`Column for ${f}`}
                    value={String(mapping[f] ?? -1)}
                    options={[
                      { value: '-1', label: '—' },
                      ...parsed.headers.map((h, i) => ({ value: String(i), label: h })),
                    ]}
                    onChange={(v) => setMapping({ ...mapping, [f]: Number(v) })}
                  />
                </label>
              ))}
            </div>
            <table className="org-xmatrix">
              <thead>
                <tr>
                  <th>Import</th>
                  <th>Row</th>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Start</th>
                  <th>Amount</th>
                  <th>Problems</th>
                </tr>
              </thead>
              <tbody>
                {report.slice(0, 500).map((r) => (
                  <tr key={r.row}>
                    <td>
                      <Checkbox
                        ariaLabel={`Import row ${r.row + 1}`}
                        checked={!skip.has(r.row)}
                        disabled={r.errors.length > 0}
                        onChange={(on) => {
                          const next = new Set(skip);
                          if (on) next.delete(r.row);
                          else next.add(r.row);
                          setSkip(next);
                        }}
                      />
                    </td>
                    <td>{r.row + 1}</td>
                    <td>{r.item?.name ?? parsed.rows[r.row]?.[mapping.name ?? -1] ?? ''}</td>
                    <td>{r.item?.type ?? ''}</td>
                    <td>{r.item?.start ?? ''}</td>
                    <td data-num="true">
                      {r.item ? (r.item.type === 'periodical' ? r.item.monthly : r.item.amount) : ''}
                    </td>
                    <td>
                      {r.errors.join('; ')}
                      {r.duplicate && <Badge tone="warning">Duplicate</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {report.length > 500 && (
              <Text variant="muted">Showing the first 500 of {report.length} rows.</Text>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
