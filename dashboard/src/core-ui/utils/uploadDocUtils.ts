/** Shared document upload helpers — used by Upload Context and USQA PRD upload. */

export const UPLOAD_DOC_ACCEPT =
  '.pdf,.docx,.ppt,.pptx,.xlsx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain';

export const UPLOAD_DOC_LABEL = 'PDF, DOCX, PPT/PPTX, XLSX, TXT';

export const MAX_UPLOAD_PAYLOAD_MB = 90;

const BINARY_DOC_EXTENSIONS = new Set(['pdf', 'docx', 'pptx', 'ppt', 'xlsx']);

export function isBinaryDocExtension(ext: string | undefined): boolean {
  return !!ext && BINARY_DOC_EXTENSIONS.has(ext);
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * Browsers often emit data:;base64,... or application/octet-stream for PPTX/DOCX/XLSX/PDF.
 * The structuring agent routes by MIME; normalize from the file extension so extraction works.
 */
export function withExplicitOfficeMime(dataUrl: string, fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase();
  const mimeByExt: Record<string, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ppt: 'application/vnd.ms-powerpoint',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  const want = ext ? mimeByExt[ext] : undefined;
  if (!want) return dataUrl;
  const marker = ';base64,';
  const i = dataUrl.indexOf(marker);
  if (i === -1) return dataUrl;
  const declared = dataUrl.slice(5, i);
  const generic =
    !declared ||
    declared === 'application/octet-stream' ||
    declared === 'application/x-download' ||
    declared === 'application/x-zip-compressed';
  if (generic || declared !== want) {
    return `data:${want}${marker}${dataUrl.slice(i + marker.length)}`;
  }
  return dataUrl;
}

export interface ReadDocFileResult {
  name: string;
  size: number;
  content: string;
}

/** Read a document file the same way Upload Context does. */
export async function readDocFileContent(file: File): Promise<ReadDocFileResult> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  let content = '';
  try {
    if (isBinaryDocExtension(ext)) {
      content = withExplicitOfficeMime(await fileToBase64(file), file.name);
    } else {
      content = await file.text();
    }
  } catch {
    content = '';
  }
  return { name: file.name, size: file.size, content };
}

/** Convert stored attachment content to raw base64 for APIs that expect encoded files. */
export function encodeDocContentForApi(content: string): string {
  const marker = ';base64,';
  const i = content.indexOf(marker);
  if (content.startsWith('data:') && i !== -1) {
    return content.slice(i + marker.length);
  }
  const bytes = new TextEncoder().encode(content);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

export function estimateAttachmentPayloadBytes(parts: Array<string | undefined | null>): number {
  return parts.reduce((sum, part) => sum + (part?.length ?? 0), 0);
}
