"use client";

import { useEffect, useRef, useState } from "react";
import { QuoteDocument, PAGE_WIDTH_PX, type QuoteDocumentProps } from "./quote-document";

/**
 * Client-side shell around the unified QuoteDocument: scales the fixed-width
 * page down to the available column (used in the constructor preview and on
 * the public page). The document markup itself lives in quote-document.tsx —
 * this wrapper adds no markup of its own.
 */

export type { DocumentClientView, DocumentCompanyView, DocumentItemView } from "./quote-document";

function PageScaler({ pageWidthPx, children }: { pageWidthPx: number; children: React.ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => {
      setScale(Math.min(1, entry.contentRect.width / pageWidthPx));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [pageWidthPx]);

  return (
    <div ref={containerRef} className="w-full">
      <div style={{ transform: `scale(${scale})`, transformOrigin: "top left", width: pageWidthPx }}>{children}</div>
    </div>
  );
}

export function QuoteDocumentPreview(props: QuoteDocumentProps) {
  const pageWidth = PAGE_WIDTH_PX[props.company.pageSize] ?? PAGE_WIDTH_PX.LETTER;
  return (
    <PageScaler pageWidthPx={pageWidth}>
      <QuoteDocument {...props} />
    </PageScaler>
  );
}
