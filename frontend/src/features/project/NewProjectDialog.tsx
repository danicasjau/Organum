import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Dialog, Text, TextField, useToast } from '../../components/ui';
import { apiClient } from '../../lib/api/client';
import { errorText } from '../../lib/api/v04';
import { FolderBrowserDialog } from '../settings/FolderBrowserDialog';

/** New project from the projects window. The API also checks that the person is an admin. */
export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      // Without a list of departments the server adds the default ones from Settings.
      const created = await apiClient.createProject({ name: name.trim(), path: path.trim() });
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
      toast.push('success', `Created project '${created.name}'`);
      onClose();
    } catch (err) {
      toast.push('danger', errorText(err));
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title="New project"
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              disabled={busy || !name.trim() || !path.trim()}
              onClick={() => void create()}
            >
              Create project
            </Button>
          </>
        }
      >
        <div className="org-xform">
          <Text>Name</Text>
          <TextField
            aria-label="Project name"
            placeholder="My Show"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Text>Folder</Text>
          <div className="org-xpage__bar">
            <TextField
              aria-label="Project folder"
              placeholder="M:/Shows/MyShow"
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
            <Button onClick={() => setBrowsing(true)}>Browse…</Button>
          </div>
        </div>
      </Dialog>
      <FolderBrowserDialog
        open={browsing}
        onOpenChange={setBrowsing}
        initialPath={path}
        onSelect={(p) => {
          setPath(p);
          if (!name.trim()) setName(p.split(/[\\/]/).filter(Boolean).pop() ?? '');
          setBrowsing(false);
        }}
      />
    </>
  );
}
