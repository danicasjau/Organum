import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Button,
  ColorPicker,
  Dialog,
  Icon,
  SegmentedControl,
  Text,
  TextField,
} from '../../components/ui';
import { apiClient, type CompanyOut, type DepartmentOut } from '../../lib/api/client';
import { DepartmentMultiSelect } from './DepartmentMultiSelect';

type Kind = 'internal' | 'external' | 'client' | 'group';

const suggestCode = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);

/** Centred "Add" dialog: name, code, departments, colour and kind, then Create. */
export function CreateCompanyDialog({
  open,
  onOpenChange,
  departments,
  projectUuid,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  departments: ReadonlyArray<DepartmentOut>;
  projectUuid: string | null;
  onCreated: (company: CompanyOut) => void | Promise<void>;
}) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [kind, setKind] = useState<Kind>('internal');
  const [color, setColor] = useState('#5b8def');
  const [deptIds, setDeptIds] = useState<string[]>([]);
  const [logo, setLogo] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setCode('');
    setCodeTouched(false);
    setKind('internal');
    setColor('#5b8def');
    setDeptIds([]);
    setLogo(null);
    setError(null);
  }, [open]);

  const effectiveCode = (codeTouched ? code : suggestCode(name)).trim().toUpperCase();
  const valid = name.trim().length > 0 && effectiveCode.length > 0;

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      let created = await apiClient.createCompany(
        {
          name: name.trim(),
          short_code: effectiveCode,
          kind,
          color,
          notes: '',
          department_ids: deptIds,
        },
        projectUuid,
      );
      if (logo) created = await apiClient.uploadCompanyLogo(created.id, logo, projectUuid);
      await onCreated(created);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New studio, client or group"
      footer={
        <>
          <Button size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!valid || busy}
            onClick={() => void submit()}
          >
            Create
          </Button>
        </>
      }
    >
      <form className="org-co-create" onSubmit={(e) => void submit(e)} data-ui="company-create-dialog">
        {error && (
          <Text size="sm" variant="danger" role="alert">
            {error}
          </Text>
        )}
        <label className="org-co-create__field">
          <Text size="sm" variant="muted">
            Name
          </Text>
          <TextField
            aria-label="New company name"
            placeholder="Studio name"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="org-co-create__field">
          <Text size="sm" variant="muted">
            Code
          </Text>
          <TextField
            aria-label="New company code"
            placeholder="CODE"
            value={codeTouched ? code : effectiveCode}
            onChange={(e) => {
              setCodeTouched(true);
              setCode(e.target.value.toUpperCase());
            }}
          />
        </label>
        <div className="org-co-create__field">
          <Text size="sm" variant="muted">
            Type
          </Text>
          <SegmentedControl<Kind>
            size="sm"
            ariaLabel="New company kind"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'internal', label: 'Internal' },
              { value: 'external', label: 'External' },
              { value: 'client', label: 'Client' },
              { value: 'group', label: 'Group' },
            ]}
          />
        </div>
        <div className="org-co-create__row">
          <div className="org-co-create__field">
            <Text size="sm" variant="muted">
              Colour
            </Text>
            <ColorPicker ariaLabel="New company color" value={color} onChange={setColor} />
          </div>
          <div className="org-co-create__field">
            <Text size="sm" variant="muted">
              Logo (optional)
            </Text>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              aria-label="New company logo"
              onChange={(e) => setLogo(e.target.files?.[0] ?? null)}
            />
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              <Icon name="upload" size="sm" /> {logo ? logo.name : 'Choose image…'}
            </Button>
          </div>
        </div>
        <div className="org-co-create__field">
          <Text size="sm" variant="muted">
            Departments
          </Text>
          <DepartmentMultiSelect
            ariaLabel="New company departments"
            departments={departments}
            selectedIds={deptIds}
            onChange={setDeptIds}
          />
        </div>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}
