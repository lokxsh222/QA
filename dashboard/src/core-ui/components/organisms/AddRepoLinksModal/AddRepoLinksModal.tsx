import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/core-ui/components/atoms/ui/dialog';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Link as LinkIcon, X } from 'lucide-react';
import type { ProjectRepoConfig } from '@shared/schema';
import { repoDisplayLabel } from '@shared/repoConfig';
import { parseRepoUrl } from '@shared/repoUrl';
import './AddRepoLinksModal.css';

interface AddRepoLinksModalProps {
  open: boolean;
  onClose: () => void;
  onSave: (repos: ProjectRepoConfig[]) => void;
  existing?: ProjectRepoConfig[];
}

function normalizeRepoUrl(url: string): string {
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    parsed.hash = '';
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    const base = `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
    return base.toLowerCase();
  } catch {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
}

function nextRepoId(existing: ProjectRepoConfig[]): string {
  const used = new Set(existing.map((r) => r.id));
  for (let i = 1; i <= existing.length + 1; i++) {
    const id = `r${i}`;
    if (!used.has(id)) return id;
  }
  return `r${Date.now()}`;
}

export default function AddRepoLinksModal({
  open,
  onClose,
  onSave,
  existing = [],
}: AddRepoLinksModalProps) {
  const [repos, setRepos] = useState<ProjectRepoConfig[]>(existing);
  const [linkInput, setLinkInput] = useState('');
  const [linkError, setLinkError] = useState('');

  useEffect(() => {
    setRepos(existing);
    setLinkInput('');
    setLinkError('');
  }, [existing, open]);

  const handleAddLink = () => {
    const raw = linkInput.trim();
    if (!raw) return;

    const normalizedUrl = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = parseRepoUrl(normalizedUrl);
    if (!parsed.provider) return;

    const normalizedCandidate = normalizeRepoUrl(normalizedUrl);
    const isDuplicate = repos.some((repo) => normalizeRepoUrl(repo.url) === normalizedCandidate);
    if (isDuplicate) {
      setLinkError('This link has already been added.');
      return;
    }

    const id = nextRepoId(repos);
    const entry: ProjectRepoConfig = {
      id,
      url: normalizedUrl,
      branch: parsed.branch || undefined,
      label: repoDisplayLabel({ id, url: normalizedUrl, branch: parsed.branch }),
    };
    setRepos((prev) => [...prev, entry]);
    setLinkInput('');
    setLinkError('');
  };

  const handleRemove = (idx: number) => {
    setRepos((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleBranchChange = (idx: number, branch: string) => {
    setRepos((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, branch: branch.trim() || undefined } : r)),
    );
  };

  const handleSave = () => {
    onSave(repos);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) return;
      }}
    >
      <DialogContent
        className="AddRepoLinksModal max-w-2xl min-h-[360px] max-h-[85vh] flex flex-col overflow-hidden [&>button]:hidden"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Repository links</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 min-w-0 flex-1 overflow-y-auto">
          <Label>Add repository links</Label>
          <div className="flex gap-2">
            <Input
              value={linkInput}
              onChange={(e) => {
                setLinkInput(e.target.value);
                if (linkError) setLinkError('');
              }}
              onKeyDown={(e) => e.key === 'Enter' && handleAddLink()}
              placeholder="Paste GitHub or Bitbucket URL and press Enter or click Add"
            />
            <Button size="sm" onClick={handleAddLink}>
              Add
            </Button>
          </div>
          {linkError && <p className="text-xs text-destructive">{linkError}</p>}

          <ul className="space-y-2 mt-2 w-full max-w-full overflow-hidden">
            {repos.length === 0 && (
              <li className="text-xs text-muted-foreground">No repository links added yet.</li>
            )}
            {repos.map((repo, i) => {
              const parsed = parseRepoUrl(repo.url);
              const branchLocked = Boolean(parsed.branch);
              return (
                <li
                  key={repo.id}
                  className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-2 text-sm border rounded p-2 pr-9 w-full max-w-full overflow-hidden"
                >
                  <LinkIcon className="w-4 h-4 shrink-0 text-[#E8B867] mt-1" />
                  <div className="min-w-0 space-y-1.5">
                    <a
                      href={repo.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap hover:underline text-[#E8B867]"
                      title={repo.url}
                    >
                      {repoDisplayLabel(repo)}
                    </a>
                    {!branchLocked && (
                      <Input
                        className="h-8 text-xs"
                        placeholder="Branch (optional, e.g. main)"
                        value={repo.branch ?? ''}
                        onChange={(e) => handleBranchChange(i, e.target.value)}
                      />
                    )}
                    {branchLocked && (
                      <p className="text-xs text-muted-foreground">Branch: {parsed.branch}</p>
                    )}
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="absolute top-2 right-2 h-6 w-6 shrink-0"
                    onClick={() => handleRemove(i)}
                  >
                    <X className="w-3 h-3" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="mt-4 shrink-0 flex items-center justify-end gap-2">
          <Button variant="outline" onClick={onClose} className="h-11 min-w-24">
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={repos.length === 0} className="h-11 min-w-24">
            Apply
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
