/**
 * Client-side Mermaid → PNG for PRD PDF/DOCX export.
 * Keeps rendering logic in one place (Step3 preview + Jira export download).
 */
import mermaid from 'mermaid';

/** Default for app UI (structuring, dark panels). Restored after light renders. */
export const MERMAID_DARK_UI_CONFIG = {
  startOnLoad: false,
  theme: 'dark' as const,
  securityLevel: 'loose' as const,
  fontFamily: 'monospace',
  logLevel: 'error' as const,
  flowchart: { htmlLabels: true, curve: 'basis' as const },
  sequence: { useMaxWidth: true },
};

/**
 * PRD preview on white background — matches export readability (neutral + readable grays),
 * avoids dark-theme Mermaid (black nodes / harsh contrast) inside the white document panel.
 */
export const MERMAID_LIGHT_ON_WHITE_CONFIG = {
  startOnLoad: false,
  theme: 'neutral' as const,
  securityLevel: 'loose' as const,
  fontFamily: 'Inter, system-ui, sans-serif',
  logLevel: 'error' as const,
  themeVariables: {
    primaryTextColor: '#0f172a',
    secondaryTextColor: '#1e293b',
    tertiaryTextColor: '#334155',
    textColor: '#0f172a',
    lineColor: '#64748b',
    primaryColor: '#e2e8f0',
    secondaryColor: '#cbd5e1',
    tertiaryColor: '#f1f5f9',
    mainBkg: '#ffffff',
    secondBkg: '#f8fafc',
    nodeBorder: '#64748b',
    clusterBkg: '#f8fafc',
    edgeLabelBackground: '#ffffff',
    nodeTextColor: '#0f172a',
    titleColor: '#0f172a',
    primaryBorderColor: '#64748b',
    secondaryBorderColor: '#94a3b8',
    arrowheadColor: '#334155',
    // Sequence: explicit contrast on light canvas (avoids dark message text on dark UI behind transparent SVG)
    actorBorder: '#64748b',
    actorBkg: '#ffffff',
    actorTextColor: '#0f172a',
    actorLineColor: '#94a3b8',
    signalColor: '#475569',
    signalTextColor: '#0f172a',
    labelBoxBkgColor: '#f1f5f9',
    labelBoxBorderColor: '#64748b',
    labelTextColor: '#0f172a',
    loopTextColor: '#0f172a',
    noteBorderColor: '#ca8a04',
    noteBkgColor: '#fef9c3',
    noteTextColor: '#1e293b',
    activationBorderColor: '#64748b',
    activationBkgColor: '#f1f5f9',
    sequenceNumberColor: '#0f172a',
    sectionBkgColor: '#ffffff',
    altSectionBkgColor: '#f8fafc',
    excludeBkgColor: '#f1f5f9',
  },
  flowchart: { htmlLabels: true, curve: 'basis' as const },
  sequence: { useMaxWidth: true },
};

const EXPORT_CONFIG = {
  startOnLoad: false,
  theme: 'neutral' as const,
  securityLevel: 'loose' as const,
  fontFamily: 'Arial, sans-serif',
  themeVariables: {
    primaryTextColor: '#111111',
    secondaryTextColor: '#111111',
    tertiaryTextColor: '#111111',
    textColor: '#111111',
    lineColor: '#333333',
    primaryColor: '#f3f4f6',
    mainBkg: '#ffffff',
    secondBkg: '#f8fafc',
    nodeBorder: '#555555',
    clusterBkg: '#fafafa',
    actorBorder: '#555555',
    actorBkg: '#ffffff',
    actorTextColor: '#111111',
    actorLineColor: '#888888',
    signalColor: '#333333',
    signalTextColor: '#111111',
    labelBoxBkgColor: '#f3f4f6',
    labelBoxBorderColor: '#555555',
    labelTextColor: '#111111',
    loopTextColor: '#111111',
    noteTextColor: '#111111',
    sectionBkgColor: '#ffffff',
    altSectionBkgColor: '#f8fafc',
  },
  flowchart: { htmlLabels: false, curve: 'basis' as const },
  sequence: { useMaxWidth: true },
};

function restoreMermaidTheme(): void {
  mermaid.initialize(MERMAID_DARK_UI_CONFIG as Parameters<typeof mermaid.initialize>[0]);
}

/** Match ```mermaid ... ``` (case-insensitive on fence tag). */
export function extractMermaidBlocks(content: string): { text: string; mermaidBlocks: string[] } {
  const mermaidRegex = /```\s*mermaid\s*([\s\S]*?)```/gi;
  const mermaidBlocks: string[] = [];
  let match;
  while ((match = mermaidRegex.exec(content)) !== null) {
    const block = match[1]?.trim();
    if (block) mermaidBlocks.push(block);
  }
  const text = content.replace(mermaidRegex, '').trim();
  return { text, mermaidBlocks };
}

export type MermaidContentSegment =
  | { type: 'text'; content: string }
  | { type: 'mermaid'; content: string };

/**
 * Text and ```mermaid``` blocks in document order so headings stay with the correct diagram.
 * Uses the same fence rule as {@link extractMermaidBlocks}.
 */
export function parseContentWithMermaidSegments(content: string): MermaidContentSegment[] {
  const mermaidRegex = /```\s*mermaid\s*([\s\S]*?)```/gi;
  const segments: MermaidContentSegment[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = mermaidRegex.exec(content)) !== null) {
    if (m.index > lastIndex) {
      const t = content.slice(lastIndex, m.index);
      if (t.trim()) segments.push({ type: 'text', content: t });
    }
    const block = m[1]?.trim();
    if (block) segments.push({ type: 'mermaid', content: block });
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < content.length) {
    const t = content.slice(lastIndex);
    if (t.trim()) segments.push({ type: 'text', content: t });
  }
  if (segments.length === 0 && content.trim()) {
    segments.push({ type: 'text', content });
  }
  return segments;
}

/** Preview card title from mermaid source (flow vs sequence, etc.). */
export function getMermaidPreviewKindLabel(code: string): string {
  const first =
    code
      .replace(/^\uFEFF/, '')
      .split(/\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('%%')) ?? '';
  const lower = first.toLowerCase();
  if (lower.startsWith('sequencediagram')) return 'Sequence diagram';
  if (lower.startsWith('flowchart') || /^graph\s/.test(lower)) return 'Flow diagram';
  if (lower.startsWith('classdiagram')) return 'Class diagram';
  if (lower.startsWith('statediagram')) return 'State diagram';
  if (lower.startsWith('erdiagram')) return 'ER diagram';
  if (lower.startsWith('gantt')) return 'Gantt chart';
  if (lower.startsWith('pie')) return 'Pie chart';
  if (lower.startsWith('journey')) return 'User journey';
  if (lower.startsWith('mindmap')) return 'Mind map';
  return 'Diagram';
}

function normalizeMermaidCode(code: string): string {
  return code.replace(/\r\n/g, '\n').replace(/\t/g, '    ').trim();
}

const MAX_CANVAS_DIM = 6144;

function svgToPngDataUrl(svgString: string): Promise<{ base64: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');

    let width = 800;
    let height = 400;
    if (svgEl) {
      const vb = svgEl.getAttribute('viewBox');
      if (vb) {
        const parts = vb.trim().split(/[\s,]+/).map((s) => parseFloat(s));
        if (parts.length >= 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
          width = Math.ceil(parts[2]);
          height = Math.ceil(parts[3]);
        }
      }
      const wAttr = svgEl.getAttribute('width');
      const hAttr = svgEl.getAttribute('height');
      if (wAttr && !/%/.test(wAttr)) {
        const wn = parseFloat(wAttr);
        if (Number.isFinite(wn) && wn > 0) width = Math.ceil(wn);
      }
      if (hAttr && !/%/.test(hAttr)) {
        const hn = parseFloat(hAttr);
        if (Number.isFinite(hn) && hn > 0) height = Math.ceil(hn);
      }
      while (width > 2 && height > 2 && (width * 2 > MAX_CANVAS_DIM || height * 2 > MAX_CANVAS_DIM)) {
        width = Math.floor(width * 0.85);
        height = Math.floor(height * 0.85);
      }
      svgEl.setAttribute('width', String(width));
      svgEl.setAttribute('height', String(height));
    }

    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(doc);

    const canvas = document.createElement('canvas');
    const scale = 2;
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }
    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    const img = new Image();
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgStr)}`;

    img.onload = () => {
      try {
        ctx.drawImage(img, 0, 0, width, height);
        const base64 = canvas.toDataURL('image/png').split(',')[1];
        resolve({ base64, width, height });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

const RENDER_TIMEOUT_MS = 60000;

/**
 * Rasterize one Mermaid diagram for server-side PDF/DOCX embedding.
 * Does not rely on mermaid.parse() alone — Mermaid v10+ can return objects where `if (!ok)` was wrong; we render and catch errors.
 */
export async function renderMermaidToPng(code: string): Promise<{ base64: string; width: number; height: number } | null> {
  const clean = normalizeMermaidCode(code);
  if (!clean) return null;

  const attempt = async (): Promise<{ base64: string; width: number; height: number } | null> => {
    mermaid.initialize(EXPORT_CONFIG as Parameters<typeof mermaid.initialize>[0]);
    const id = `mmdexp-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    const { svg } = await mermaid.render(id, clean);
    restoreMermaidTheme();
    return svgToPngDataUrl(svg);
  };

  try {
    const result = await Promise.race([
      attempt(),
      new Promise<null>((r) => setTimeout(() => r(null), RENDER_TIMEOUT_MS)),
    ]);
    return result;
  } catch (err) {
    console.warn('renderMermaidToPng failed:', err);
    restoreMermaidTheme();
    return null;
  }
}

export async function renderAllPrdDiagrams(
  sections: { id: string; content: string }[],
): Promise<Record<string, { base64: string; width: number; height: number }>> {
  const diagrams: Record<string, { base64: string; width: number; height: number }> = {};
  for (const section of sections) {
    const sid = section.id || `section-${diagrams.length}`;
    const { mermaidBlocks } = extractMermaidBlocks(section.content);
    for (let i = 0; i < mermaidBlocks.length; i++) {
      const result = await renderMermaidToPng(mermaidBlocks[i]);
      if (result) {
        diagrams[`${sid}_${i}`] = result;
      }
    }
  }
  return diagrams;
}
