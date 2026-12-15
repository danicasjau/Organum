import { useEffect, useState } from 'react';
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  Dialog,
  Inline,
  Select,
  Stack,
  Text,
  TextArea,
  TextField,
  useToast,
} from '../../components/ui';
import type { DepartmentOut, EntityOut, LauncherOut } from '../../lib/api/client';
import { errorText } from '../../lib/api/v04';
import { EntityCostFields, useEntityCost } from '../cost/EntityCost';
import './EntityDialogs.css';

export function sanitizePreview(raw: string): string {
  return raw
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function CreateEntityDialog({
  open,
  onOpenChange,
  parentFolder,
  departments,
  availableTypes,
  availableTags,
  presets = {},
  projectUuid = null,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The entity is created in this folder: where the person opened the dialog from. */
  parentFolder: string;
  departments: ReadonlyArray<DepartmentOut>;
  availableTypes: ReadonlyArray<string>;
  availableTags: ReadonlyArray<string>;
  /** Department ids each entity type starts with (Settings > Departments & tasks). */
  presets?: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Project of the entity: its budget can be bound here (people who edit costs only). */
  projectUuid?: string | null;
  /** Resolves with the new entity's id, so its cost can be bound. */
  onCreate: (payload: {
    name: string;
    parent_rel_path: string;
    entity_type: string | null;
    description: string | null;
    tags: string[];
    department_ids: string[];
  }) => Promise<string | void>;
}) {
  const active = departments.filter((d) => d.is_active);
  const toast = useToast();
  const cost = useEntityCost(projectUuid, null, open);
  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState('');
  const [description, setDescription] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [selectedDepts, setSelectedDepts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setEntityType('');
      setDescription('');
      setTagDraft('');
      setTags([]);
      setSelectedDepts([]);
      setBusy(false);
    }
  }, [open]);

  const addTag = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (!tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTags([...tags, clean]);
    }
    setTagDraft('');
  };

  const presetOf = (type: string) =>
    (presets[type] ?? []).filter((id) => active.some((d) => d.id === id));
  const chooseType = (type: string) => {
    setEntityType(type);
    // A type with a preset starts with its departments; the list stays editable.
    if (presetOf(type).length > 0) setSelectedDepts(presetOf(type));
  };
  const presetNames = Object.keys(presets).filter((t) => presetOf(t).length > 0);
  const nameOf = (id: string) => active.find((d) => d.id === id)?.name ?? '?';
  const safeFolder = sanitizePreview(name);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New Entity"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!safeFolder || busy || cost.invalid}
            onClick={async () => {
              setBusy(true);
              try {
                const id = await onCreate({
                  name: name.trim(),
                  parent_rel_path: parentFolder,
                  entity_type: entityType.trim() ? entityType.trim() : null,
                  description: description.trim() ? description.trim() : null,
                  tags,
                  department_ids: selectedDepts,
                });
                if (id) {
                  // The entity exists now: a failed binding must not offer to create it again.
                  await cost
                    .apply(id, name.trim())
                    .catch((err: unknown) =>
                      toast.push(
                        'danger',
                        `The entity was created, but not its cost: ${errorText(err)}`,
                      ),
                    );
                }
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            Create
          </Button>
        </>
      }
    >
      <Stack gap="2" className="org-edialog">
        <div className="org-edialog__row">
          <Text size="sm">Name</Text>
          <TextField
            aria-label="Entity name"
            placeholder="Hero Robot"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="org-edialog__row">
          <Text size="sm" variant="muted">
            Folder
          </Text>
          <Text size="sm" variant="mono">
            01_Production/{parentFolder ? `${parentFolder}/` : ''}
            {safeFolder || '…'}
          </Text>
        </div>
        <div className="org-edialog__row">
          <Text size="sm">Type</Text>
          <Select
            ariaLabel="Entity type"
            value={entityType}
            placeholder="No type"
            onChange={chooseType}
            options={[
              { value: '', label: 'No type' },
              ...availableTypes.map((t) => ({ value: t, label: t })),
            ]}
          />
        </div>
        <div className="org-edialog__row">
          <Text size="sm">Tags</Text>
          <Stack gap="1">
            <Inline gap="1">
              <TextField
                aria-label="Add entity tag"
                list="org-entity-tag-suggestions"
                placeholder="Type tag & press Enter"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTag(tagDraft);
                  }
                }}
              />
              <datalist id="org-entity-tag-suggestions">
                {availableTags.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <Button size="sm" onClick={() => addTag(tagDraft)}>
                Add
              </Button>
            </Inline>
            {tags.length > 0 && (
              <Inline gap="1" wrap>
                {tags.map((t) => (
                  <Badge key={t} tone="neutral">
                    {t}{' '}
                    <button
                      type="button"
                      className="org-edialog__tag-x"
                      aria-label={`Remove tag ${t}`}
                      onClick={() => setTags(tags.filter((x) => x !== t))}
                    >
                      ×
                    </button>
                  </Badge>
                ))}
              </Inline>
            )}
          </Stack>
        </div>
        <div className="org-edialog__row">
          <Text size="sm">Description</Text>
          <TextArea
            aria-label="Entity description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
          />
        </div>
        <Stack gap="1">
          <div className="org-edialog__depthead">
            <Text size="sm" variant="accent">
              Departments ({selectedDepts.length})
            </Text>
            <span className="org-xpage__grow" />
            <Select
              ariaLabel="Department preset"
              placeholder="Preset…"
              value=""
              onChange={(v) =>
                setSelectedDepts(v === '__all__' ? active.map((d) => d.id) : presetOf(v))
              }
              options={[
                { value: '__all__', label: 'All departments' },
                ...presetNames.map((t) => ({ value: t, label: `${t} preset` })),
              ]}
            />
            <Button
              size="sm"
              disabled={selectedDepts.length === 0}
              onClick={() => setSelectedDepts([])}
            >
              Clear all
            </Button>
          </div>
          <div className="org-edialog__depts" aria-label="Chosen departments">
            {selectedDepts.map((id) => (
              <Badge key={id} tone="neutral">
                {nameOf(id)}{' '}
                <button
                  type="button"
                  className="org-edialog__tag-x"
                  aria-label={`Remove department ${nameOf(id)}`}
                  onClick={() => setSelectedDepts(selectedDepts.filter((x) => x !== id))}
                >
                  ×
                </button>
              </Badge>
            ))}
            <Select
              ariaLabel="Add department"
              placeholder="Add department…"
              value=""
              onChange={(id) => setSelectedDepts([...selectedDepts, id])}
              options={active
                .filter((d) => !selectedDepts.includes(d.id))
                .map((d) => ({ value: d.id, label: d.name }))}
            />
          </div>
        </Stack>
        <EntityCostFields cost={cost} entityName={name.trim()} />
      </Stack>
    </Dialog>
  );
}

export function CreateFolderDialog({
  open,
  onOpenChange,
  parentFolder,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parentFolder: string;
  onCreate: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setBusy(false);
    }
  }, [open]);

  const safe = sanitizePreview(name);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New Folder"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!safe || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onCreate(name.trim());
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            Create
          </Button>
        </>
      }
    >
      <Stack gap="2">
        <Text size="sm" variant="muted">
          Parent: 01_Production{parentFolder ? `/${parentFolder}` : ''}
        </Text>
        <TextField
          aria-label="Folder name"
          placeholder="characters"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {name.trim() !== '' && (
          <Text size="sm" variant="mono">
            Folder preview: {safe || '(invalid)'}
          </Text>
        )}
      </Stack>
    </Dialog>
  );
}

export function EditEntityDialog({
  open,
  onOpenChange,
  entity,
  availableTypes,
  availableTags,
  projectUuid = null,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entity: EntityOut | null;
  projectUuid?: string | null;
  availableTypes: ReadonlyArray<string>;
  availableTags: ReadonlyArray<string>;
  onSave: (patch: {
    name: string;
    entity_type: string | null;
    description: string | null;
    tags: string[];
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cost = useEntityCost(projectUuid, entity?.id ?? null, open);

  useEffect(() => {
    if (open && entity) {
      setName(entity.name);
      setEntityType(entity.entity_type ?? '');
      setDescription(entity.description ?? '');
      setTags(entity.tags ?? []);
      setTagDraft('');
      setError(null);
      setBusy(false);
    }
  }, [open, entity]);

  const addTag = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (!tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTags([...tags, clean]);
    }
    setTagDraft('');
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={entity ? `Edit Entity — ${entity.name}` : 'Edit Entity'}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!sanitizePreview(name) || busy || cost.invalid}
            onClick={() => {
              setBusy(true);
              setError(null);
              void onSave({
                name: name.trim(),
                entity_type: entityType.trim() ? entityType.trim() : null,
                description: description.trim() ? description.trim() : null,
                tags,
              })
                .then(() => (entity ? cost.apply(entity.id, name.trim()) : undefined))
                .then(() => onOpenChange(false))
                .catch((err: unknown) => {
                  setError(err instanceof Error ? err.message : 'Unable to save entity');
                })
                .finally(() => setBusy(false));
            }}
          >
            {busy ? 'Saving...' : 'Save'}
          </Button>
        </>
      }
    >
      <Stack gap="2" className="org-edialog">
        {error && <Banner severity="danger">{error}</Banner>}
        <div className="org-edialog__row">
          <Text size="sm">Name</Text>
          <TextField
            aria-label="Edit entity name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="org-edialog__row">
          <Text size="sm">Type</Text>
          <div>
            <TextField
              aria-label="Edit entity type"
              list="org-edit-type-suggestions"
              value={entityType}
              onChange={(e) => setEntityType(e.target.value)}
            />
            <datalist id="org-edit-type-suggestions">
              {availableTypes.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
        </div>
        <div className="org-edialog__row">
          <Text size="sm">Tags</Text>
          <Stack gap="1">
            <Inline gap="1">
              <TextField
                aria-label="Edit entity tag"
                list="org-edit-tag-suggestions"
                placeholder="Add tag..."
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTag(tagDraft);
                  }
                }}
              />
              <datalist id="org-edit-tag-suggestions">
                {availableTags.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <Button size="sm" onClick={() => addTag(tagDraft)}>
                Add
              </Button>
            </Inline>
            <Inline gap="1" wrap>
              {tags.map((t) => (
                <Badge key={t} tone="neutral">
                  {t}{' '}
                  <button
                    type="button"
                    className="org-edialog__tag-x"
                    aria-label={`Remove tag ${t}`}
                    onClick={() => setTags(tags.filter((x) => x !== t))}
                  >
                    ×
                  </button>
                </Badge>
              ))}
            </Inline>
          </Stack>
        </div>
        <div className="org-edialog__row">
          <Text size="sm">Description</Text>
          <TextArea
            aria-label="Edit entity description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
          />
        </div>
        <EntityCostFields cost={cost} entityName={name.trim()} />
      </Stack>
    </Dialog>
  );
}

export function PublishDialog({
  open,
  onOpenChange,
  fileLabels,
  isFirstVersion,
  onPublish,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileLabels: ReadonlyArray<string>;
  isFirstVersion: boolean;
  onPublish: (comment: string, setMaster: boolean) => Promise<void>;
}) {
  const [comment, setComment] = useState('');
  const [setMaster, setSetMaster] = useState(isFirstVersion);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setComment('');
      setSetMaster(isFirstVersion);
      setBusy(false);
    }
  }, [open, isFirstVersion]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Publish to Product Version"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={fileLabels.length === 0 || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onPublish(comment, setMaster);
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            Publish
          </Button>
        </>
      }
    >
      <Stack gap="2">
        <Text size="sm">
          Copies selected files into the next immutable <Text variant="mono">products/vNNNN/</Text>{' '}
          folder (originals remain untouched):
        </Text>
        <div className="org-edialog__filelist">
          {fileLabels.map((lbl) => (
            <Text key={lbl} size="sm" variant="mono">
              • {lbl}
            </Text>
          ))}
        </div>
        <TextField
          aria-label="Publish comment"
          placeholder="Publish comment (optional)"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <Checkbox label="Star as MASTER version" checked={setMaster} onChange={setSetMaster} />
      </Stack>
    </Dialog>
  );
}

export function ConfirmTrashDialog({
  open,
  onOpenChange,
  title,
  message,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  message: string;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            Move to Trash
          </Button>
        </>
      }
    >
      <Text size="sm">{message}</Text>
    </Dialog>
  );
}

export function PromptNameDialog({
  open,
  onOpenChange,
  title,
  label,
  initialValue = '',
  confirmLabel = 'Confirm',
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  label: string;
  initialValue?: string;
  confirmLabel?: string;
  onConfirm: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setError(null);
      setBusy(false);
    }
  }, [open, initialValue]);

  const handleConfirm = async () => {
    const clean = value.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(clean);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save name');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!value.trim() || busy}
            onClick={() => void handleConfirm()}
          >
            {busy ? 'Saving...' : confirmLabel}
          </Button>
        </>
      }
    >
      <Stack gap="1">
        {error && <Banner severity="danger">{error}</Banner>}
        <Text size="sm">{label}</Text>
        <TextField
          aria-label={label}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && value.trim()) {
              e.preventDefault();
              void handleConfirm();
            }
          }}
        />
      </Stack>
    </Dialog>
  );
}

export function OpenWithDialog({
  open,
  onOpenChange,
  targetLabel,
  launchers,
  onLaunch,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetLabel: string;
  launchers: ReadonlyArray<LauncherOut>;
  onLaunch: (launcherId: string | null) => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<string>('');

  useEffect(() => {
    if (open) {
      setSelectedId(launchers[0]?.id ?? '__os__');
    }
  }, [open, launchers]);

  const options = [
    ...launchers.map((l) => ({
      value: l.id,
      label: `${l.label} (${l.extension})`,
    })),
    { value: '__os__', label: 'OS Default Application' },
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Open With..."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant="primary"
            onClick={async () => {
              await onLaunch(selectedId === '__os__' ? null : selectedId);
              onOpenChange(false);
            }}
          >
            Launch
          </Button>
        </>
      }
    >
      <Stack gap="2">
        <Text size="sm" variant="mono">
          Target: {targetLabel}
        </Text>
        <Select
          ariaLabel="Choose application launcher"
          options={options}
          value={selectedId}
          onChange={setSelectedId}
          filterable={false}
        />
        <Text size="sm" variant="muted">
          Executed by local backend (loopback only; browsers block direct file:// launches).
        </Text>
      </Stack>
    </Dialog>
  );
}
