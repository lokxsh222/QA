/** Server-side helpers for USQA PRD document handling. */

const BINARY_DOC_EXTENSIONS = new Set(['pdf', 'docx', 'pptx', 'ppt', 'xlsx']);

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function base64ToDocAttachmentContent(b64: string, fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext && BINARY_DOC_EXTENSIONS.has(ext)) {
    const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream';
    return `data:${mime};base64,${b64}`;
  }
  return Buffer.from(b64, 'base64').toString('utf-8');
}

export interface UsqaPrdAttachmentInput {
  name: string;
  content: string;
}

export async function resolveUsqaPrdPayload(
  input: {
    prdAttachments?: UsqaPrdAttachmentInput[];
    prdContent?: string | null;
    prdName?: string | null;
  },
  projectContext: string,
  runExtractContent: (
    attachments: Array<{ name: string; type: 'doc'; content: string }>,
    context: string,
  ) => Promise<{ combinedText: string }>,
): Promise<{ prdContent: string | null; prdName: string | null }> {
  const validAttachments = (input.prdAttachments ?? []).filter(
    (a) => a?.name?.trim() && a?.content?.trim(),
  );

  if (validAttachments.length > 1) {
    const extractAtts = validAttachments.map((a) => ({
      name: a.name,
      type: 'doc' as const,
      content: base64ToDocAttachmentContent(a.content, a.name),
    }));
    const { combinedText } = await runExtractContent(extractAtts, projectContext);
    return {
      prdContent: Buffer.from(combinedText, 'utf-8').toString('base64'),
      prdName: 'combined-prd.txt',
    };
  }

  if (validAttachments.length === 1) {
    return { prdContent: validAttachments[0].content, prdName: validAttachments[0].name };
  }

  const prdContent =
    typeof input.prdContent === 'string' && input.prdContent.trim() ? input.prdContent : null;
  const prdName = typeof input.prdName === 'string' ? input.prdName : null;
  return { prdContent, prdName };
}
