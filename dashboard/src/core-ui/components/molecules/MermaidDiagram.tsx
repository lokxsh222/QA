import React, { useEffect, useRef, useState, useCallback } from 'react';
import mermaid from 'mermaid';
import { MERMAID_LIGHT_ON_WHITE_CONFIG, MERMAID_DARK_UI_CONFIG } from '@/core-ui/utils/mermaidPrdExport';

interface MermaidDiagramProps {
  chart: string;
  className?: string;
  /** `light` = readable neutrals on white PRD preview; `dark` = default app chrome. */
  appearance?: 'dark' | 'light';
}

mermaid.initialize(MERMAID_LIGHT_ON_WHITE_CONFIG as Parameters<typeof mermaid.initialize>[0]);

export default function MermaidDiagram({ chart, className = '', appearance = 'light' }: MermaidDiagramProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svgContent, setSvgContent] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const renderChart = useCallback(async () => {
    if (!chart?.trim()) return;

    setIsLoading(true);
    setRenderError(null);
    setSvgContent(null);

    const cfg =
      appearance === 'light'
        ? MERMAID_LIGHT_ON_WHITE_CONFIG
        : MERMAID_DARK_UI_CONFIG;

    try {
      const cleanChart = chart
        .replace(/\r\n/g, '\n')
        .replace(/\t/g, '    ')
        .trim();

      const id = `mmd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      mermaid.initialize(cfg as Parameters<typeof mermaid.initialize>[0]);
      const { svg } = await mermaid.render(id, cleanChart);
      setSvgContent(svg);
      setIsLoading(false);
    } catch (err: any) {
      console.error('Mermaid render error:', err);
      setRenderError(err?.message || 'Failed to render diagram');
      setIsLoading(false);
    }
  }, [chart, appearance]);

  useEffect(() => {
    renderChart();
  }, [renderChart]);

  // If we have SVG content, render it
  if (svgContent) {
    return (
      <div className={`mermaid-container w-full min-w-0 ${className}`}>
        <div
          ref={containerRef}
          className="flex w-full justify-center items-center overflow-x-auto [&_svg]:max-w-full [&_svg]:h-auto [&_svg]:min-w-0"
          dangerouslySetInnerHTML={{ __html: svgContent }}
        />
      </div>
    );
  }

  // If still loading
  if (isLoading) {
    return (
      <div className={`mermaid-container ${className}`}>
        <div className="flex items-center justify-center p-4 text-muted-foreground text-sm">
          <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-cyan-500 mr-2" />
          Loading diagram...
        </div>
      </div>
    );
  }

  // Error fallback — show diagram code
  return (
    <div className={`mermaid-container ${className}`}>
      <div className="text-amber-400 text-xs p-3 border border-amber-500/20 rounded bg-amber-500/5 space-y-2">
        <div className="font-semibold">⚠️ Diagram Preview Unavailable</div>
        <div className="text-muted-foreground text-[11px]">{renderError}</div>
        <details className="mt-2">
          <summary className="cursor-pointer hover:text-amber-300">View Diagram Code</summary>
          <pre className="mt-2 p-2 bg-black/20 rounded text-[10px] overflow-x-auto whitespace-pre-wrap">
            <code>{chart}</code>
          </pre>
        </details>
        <button
          onClick={renderChart}
          className="mt-2 px-3 py-1 text-[11px] bg-amber-500/20 border border-amber-500/30 rounded hover:bg-amber-500/30 transition-colors"
        >
          Retry Render
        </button>
      </div>
    </div>
  );
}
