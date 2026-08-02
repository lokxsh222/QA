import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/core-ui/components/atoms/ui/dialog';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/core-ui/components/atoms/ui/tabs';
import { FileText, Image as ImageIcon, Link as LinkIcon, X } from 'lucide-react';
import type { Attachment } from '@/core-api/redux/wizardStore';
import {
  UPLOAD_DOC_ACCEPT,
  fileToBase64,
  withExplicitOfficeMime,
  isBinaryDocExtension,
} from '@/core-ui/utils/uploadDocUtils';

// Re-export for convenience
export type { Attachment };

interface UploadContentModalProps {
  open: boolean;
  onClose: () => void;
  onSave: (attachments: Attachment[]) => void;
  existing?: Attachment[];
}

export default function UploadContentModal({ open, onClose, onSave, existing = [] }: UploadContentModalProps) {
  const [tab, setTab] = useState<'doc' | 'screenshot' | 'link'>('doc');
  const [docs, setDocs] = useState<Attachment[]>(existing.filter(a => a.type === 'doc'));
  const [screenshots, setScreenshots] = useState<Attachment[]>(existing.filter(a => a.type === 'screenshot'));
  const [links, setLinks] = useState<Attachment[]>(existing.filter(a => a.type === 'link'));
  const [linkInput, setLinkInput] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  /** Compress an image to max 1600px longest side, JPEG quality 0.85.
   *  Reduces typical screenshots from 1-5MB to 100-400KB base64. */
  const compressImage = (dataUrl: string, maxDim = 1600, quality = 0.85): Promise<string> =>
    new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(dataUrl); // fallback to original on error
      img.src = dataUrl;
    });

  useEffect(() => {
    setDocs(existing.filter(a => a.type === 'doc'));
    setScreenshots(existing.filter(a => a.type === 'screenshot'));
    setLinks(existing.filter(a => a.type === 'link'));
    setLinkInput('');
  }, [existing, open]);

  const handleDocUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    setIsProcessing(true);
    const newAttachments: Attachment[] = [];
    for (const f of Array.from(files)) {
      const ext = f.name.split('.').pop()?.toLowerCase();
      let content = '';
      try {
        if (isBinaryDocExtension(ext)) {
          // Raw base64 data URL → Structuring agent /extract (python-docx, PyMuPDF, python-pptx, openpyxl)
          content = withExplicitOfficeMime(await fileToBase64(f), f.name);
        } else {
          content = await f.text();
        }
      } catch { content = ''; }
      newAttachments.push({ name: f.name, size: f.size, type: 'doc', content });
    }
    setDocs(prev => [...prev, ...newAttachments]);
    setIsProcessing(false);
    e.target.value = '';
  };

  const handleScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    setIsProcessing(true);
    const newAttachments: Attachment[] = [];
    for (const f of Array.from(files)) {
      const rawDataUrl = await fileToBase64(f);
      const dataUrl = await compressImage(rawDataUrl);
      newAttachments.push({ name: f.name, size: f.size, type: 'screenshot', content: dataUrl });
    }
    setScreenshots(prev => [...prev, ...newAttachments]);
    setIsProcessing(false);
    e.target.value = '';
  };

  const handleScreenshotPaste = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData.items || []);
    const imageFiles = items
      .filter(item => item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter((file): file is File => !!file);

    if (imageFiles.length === 0) return;

    e.preventDefault();
    setIsProcessing(true);
    const now = Date.now();
    const newAttachments: Attachment[] = [];
    for (let i = 0; i < imageFiles.length; i++) {
      const file = imageFiles[i];
      const rawDataUrl = await fileToBase64(file);
      const dataUrl = await compressImage(rawDataUrl);
      newAttachments.push({
        name: file.name || `pasted-image-${now}-${i + 1}.png`,
        size: file.size,
        type: 'screenshot',
        content: dataUrl,
      });
    }
    setScreenshots(prev => [...prev, ...newAttachments]);
    setIsProcessing(false);
  };

  const handleAddLink = () => {
    if (linkInput.trim()) {
      const normalizedUrl = /^https?:\/\//i.test(linkInput.trim()) ? linkInput.trim() : `https://${linkInput.trim()}`;
      setLinks(prev => [...prev, { name: normalizedUrl, url: normalizedUrl, type: 'link' }]);
      setLinkInput('');
    }
  };

  const handleRemove = (type: 'doc' | 'screenshot' | 'link', idx: number) => {
    if (type === 'doc') setDocs(docs.filter((_, i) => i !== idx));
    if (type === 'screenshot') setScreenshots(screenshots.filter((_, i) => i !== idx));
    if (type === 'link') setLinks(links.filter((_, i) => i !== idx));
  };

  const handleSave = () => {
    onSave([...docs, ...screenshots, ...links]);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl min-h-[480px] overflow-hidden">
        <DialogHeader>
          <DialogTitle>Upload Content</DialogTitle>
        </DialogHeader>
        <Tabs value={tab} onValueChange={v => setTab(v as any)} className="flex-1 min-w-0 overflow-hidden">
          <TabsList className="mb-4 w-full max-w-full overflow-hidden">
            <TabsTrigger value="doc" className="flex-1">
              <FileText className="w-4 h-4 mr-1" /> Docs ({docs.length})
            </TabsTrigger>
            <TabsTrigger value="screenshot" className="flex-1">
              <ImageIcon className="w-4 h-4 mr-1" /> Images ({screenshots.length})
            </TabsTrigger>
            <TabsTrigger value="link" className="flex-1">
              <LinkIcon className="w-4 h-4 mr-1" /> Links ({links.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="doc" className="space-y-3">
            <Label>Upload Documents (PDF, DOCX, PPT/PPTX, XLSX, TXT)</Label>
            <Input
              type="file"
              multiple
              accept={UPLOAD_DOC_ACCEPT}
              onChange={handleDocUpload}
              disabled={isProcessing}
            />
            {isProcessing && <p className="text-xs text-muted-foreground">Extracting text...</p>}
            <ul className="space-y-2 mt-2">
              {docs.length === 0 && <li className="text-xs text-muted-foreground">No documents added yet.</li>}
              {docs.map((f, i) => (
                <li key={i} className="flex items-center gap-2 text-sm border rounded p-2">
                  <FileText className="w-4 h-4 shrink-0 text-[#E8B867]" />
                  <span className="flex-1 truncate">{f.name}</span>
                  {f.size && <span className="text-xs text-muted-foreground shrink-0">{(f.size / 1024).toFixed(1)} KB</span>}
                  <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => handleRemove('doc', i)}><X className="w-3 h-3" /></Button>
                </li>
              ))}
            </ul>
          </TabsContent>

          <TabsContent value="screenshot" className="space-y-3" onPaste={handleScreenshotPaste}>
            <Label>Upload Images</Label>
            <Input type="file" multiple accept="image/*" onChange={handleScreenshotUpload} />
            <p className="text-xs text-muted-foreground">Or paste with Ctrl+V.</p>
            <ul className="space-y-2 mt-2">
              {screenshots.length === 0 && <li className="text-xs text-muted-foreground">No images added yet.</li>}
              {screenshots.map((f, i) => (
                <li key={i} className="flex items-center gap-2 text-sm border rounded p-2">
                  <ImageIcon className="w-4 h-4 shrink-0 text-green-500" />
                  <span className="flex-1 truncate">{f.name}</span>
                  {f.size && <span className="text-xs text-muted-foreground shrink-0">{(f.size / 1024).toFixed(1)} KB</span>}
                  <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => handleRemove('screenshot', i)}><X className="w-3 h-3" /></Button>
                </li>
              ))}
            </ul>
          </TabsContent>

          <TabsContent value="link" className="space-y-3 min-w-0 overflow-hidden">
            <Label>Add Links</Label>
            <div className="flex gap-2">
              <Input
                value={linkInput}
                onChange={e => setLinkInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAddLink()}
                placeholder="Paste URL and press Enter or click Add"
              />
              <Button size="sm" onClick={handleAddLink}>Add</Button>
            </div>
            <ul className="space-y-2 mt-2 w-full max-w-full overflow-hidden">
              {links.length === 0 && <li className="text-xs text-muted-foreground">No links added yet.</li>}
              {links.map((l, i) => (
                <li key={i} className="grid grid-cols-[auto,minmax(0,1fr),auto] items-center gap-2 text-sm border rounded p-2 w-full max-w-full overflow-hidden">
                  <LinkIcon className="w-4 h-4 shrink-0 text-purple-500" />
                  <a
                    href={l.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap hover:underline text-[#E8B867]"
                    title={l.name}
                  >
                    {l.name}
                  </a>
                  <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => handleRemove('link', i)}><X className="w-3 h-3" /></Button>
                </li>
              ))}
            </ul>
          </TabsContent>
        </Tabs>
        <DialogFooter className="mt-4 gap-2">
          <Button variant="outline" onClick={onClose} className="h-11 min-w-24">Cancel</Button>
          <Button onClick={handleSave} className="h-11 min-w-24">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}



