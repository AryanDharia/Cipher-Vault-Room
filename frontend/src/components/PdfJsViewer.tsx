import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ZoomIn, ZoomOut, ChevronLeft, ChevronRight, Download, Loader2, FileText } from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

interface PdfJsViewerProps {
  pdfBytes: Uint8Array | null;
  filename?: string;
}

export const PdfJsViewer: React.FC<PdfJsViewerProps> = ({ pdfBytes, filename = 'document.pdf' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.15);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: any = null;

    if (!pdfBytes || pdfBytes.length === 0) {
      setPdfDoc(null);
      setNumPages(0);
      setPageNum(1);
      return;
    }

    setLoading(true);
    setError(null);

    const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
    loadingTask.promise
      .then((doc: any) => {
        if (cancelled) {
          doc.destroy?.();
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNum(1);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.message || 'Failed to parse compiled PDF');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      loadedDoc?.destroy?.();
    };
  }, [pdfBytes]);

  useEffect(() => {
    let renderTask: any = null;
    let cancelled = false;

    if (!pdfDoc || !canvasRef.current) return;

    pdfDoc.getPage(pageNum).then((page: any) => {
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      if (!context) return;

      canvas.height = viewport.height;
      canvas.width = viewport.width;

      renderTask = page.render({ canvasContext: context, viewport });
      renderTask.promise.catch(() => {
        // Ignore cancelled renders
      });
    });

    return () => {
      cancelled = true;
      renderTask?.cancel?.();
    };
  }, [pdfDoc, pageNum, scale]);

  const handleDownload = () => {
    if (!pdfBytes) return;
    const blob = new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    try {
      a.click();
    } finally {
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
  };

  if (!pdfBytes) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-6 text-[#91a4a7]">
        <FileText className="w-10 h-10 mb-3 text-[#21d4e5]/50" />
        <p className="text-xs font-mono uppercase tracking-wider text-[#f2f7f7] mb-1">No Compiled PDF Yet</p>
        <p className="text-xs max-w-xs">
          Click <strong className="text-[#21d4e5]">Compile PDF</strong> using your local TeX companion (LuaLaTeX, pdfLaTeX, or Tectonic) to preview output here.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#060b0e]">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[rgba(100,220,205,0.14)] bg-[#0b1115]">
        <div className="flex items-center space-x-1.5">
          <button
            type="button"
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            disabled={pageNum <= 1}
            className="p-1 rounded border border-[rgba(100,220,205,0.16)] text-[#91a4a7] hover:text-[#f2f7f7] disabled:opacity-40"
            title="Previous page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono text-[#f2f7f7] px-1.5">
            {pageNum} / {numPages || 1}
          </span>
          <button
            type="button"
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            disabled={pageNum >= numPages}
            className="p-1 rounded border border-[rgba(100,220,205,0.16)] text-[#91a4a7] hover:text-[#f2f7f7] disabled:opacity-40"
            title="Next page"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center space-x-1.5">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}
            className="p-1 rounded border border-[rgba(100,220,205,0.16)] text-[#91a4a7] hover:text-[#f2f7f7]"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono text-[#21d4e5] w-11 text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.5, +(s + 0.15).toFixed(2)))}
            className="p-1 rounded border border-[rgba(100,220,205,0.16)] text-[#91a4a7] hover:text-[#f2f7f7]"
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="ml-2 flex items-center space-x-1 px-2.5 py-1 rounded bg-[#10bfa5]/15 border border-[#10bfa5]/40 text-[#10bfa5] hover:bg-[#10bfa5]/25 text-[11px] font-mono"
          >
            <Download className="w-3 h-3" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 flex justify-center items-start">
        {loading ? (
          <div className="flex items-center space-x-2 text-xs font-mono text-[#21d4e5] mt-12">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Rendering PDF with PDF.js...</span>
          </div>
        ) : error ? (
          <div className="text-xs font-mono text-red-400 bg-red-950/30 border border-red-700/40 rounded p-3">
            {error}
          </div>
        ) : (
          <canvas ref={canvasRef} className="shadow-2xl rounded bg-white max-w-full h-auto" />
        )}
      </div>
    </div>
  );
};
