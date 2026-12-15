import { useEffect, useRef, useState } from 'react';
import { Banner, Button, Checkbox, Dialog, Stack, Text, TextField } from '../../components/ui';
import { apiClient, type ProductVersionOut } from '../../lib/api/client';

/** Save a new version of a task's product from files on this computer. */
export function SaveVersionDialog({
  open,
  onOpenChange,
  taskId,
  taskCode,
  projectUuid,
  isFirstVersion,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  taskId: string;
  taskCode: string;
  projectUuid: string | null;
  isFirstVersion: boolean;
  onSaved: (version: ProductVersionOut) => void | Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [comment, setComment] = useState('');
  const [master, setMaster] = useState(isFirstVersion);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setFiles([]);
      setComment('');
      setMaster(isFirstVersion);
      setErr(null);
    }
  }, [open, isFirstVersion]);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const v = await apiClient.publishUploads(taskId, files, comment, master, projectUuid);
      await onSaved(v);
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'The version could not be saved');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Save a version — ${taskCode}`}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy || files.length === 0}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : 'Save version'}
          </Button>
        </>
      }
    >
      <Stack gap="2">
        {err && <Banner severity="danger">{err}</Banner>}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          aria-label="Version files"
          onChange={(e) => {
            setFiles([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        <Button size="sm" onClick={() => input.current?.click()}>
          Choose files…
        </Button>
        {files.length === 0 ? (
          <Text size="sm" variant="muted">
            No files chosen.
          </Text>
        ) : (
          files.map((f) => (
            <Text key={f.name} size="sm" variant="mono">
              {f.name}
            </Text>
          ))
        )}
        <TextField
          aria-label="Version comment"
          placeholder="Comment (optional)"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <Checkbox label="Star as MASTER version" checked={master} onChange={setMaster} />
      </Stack>
    </Dialog>
  );
}
