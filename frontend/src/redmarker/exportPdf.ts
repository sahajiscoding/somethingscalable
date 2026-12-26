// jsPDF export: composite the sheet image + ink strokes + marks onto a
// canvas ("bake" them in), then emit an A4 PDF. Supports download as a
// data:application/pdf URI and opening in a new window via PDFObject.
import { jsPDF } from 'jspdf';
import { drawStrokes2D } from './webgpu/renderer';
import type { DisplayPrefs, GradingMark, ManualMark, Paper, Stroke } from './types';

export interface ExportData {
  paper: Paper;
  strokes: Stroke[];
  manualMarks: ManualMark[];
  gradingMarks: GradingMark[];
  display: DisplayPrefs;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load sheet image'));
    img.src = src;
  });
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number): number {
  const words = text.split(/\s+/).filter(Boolean);
  let line = '';
  let cy = y;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, cy);
      cy += lh;
      line = w;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, cy);
  return cy;
}

/** Bake sheet + strokes + marks into a single canvas at natural resolution. */
export async function bakeCanvas(data: ExportData): Promise<HTMLCanvasElement> {
  const { paper, strokes, manualMarks, gradingMarks, display } = data;
  const canvas = document.createElement('canvas');
  canvas.width = paper.width;
  canvas.height = paper.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  try {
    const img = await loadImage(paper.src);
    ctx.drawImage(img, 0, 0, paper.width, paper.height);
  } catch { /* blank sheet still exports with ink */ }

  drawStrokes2D(ctx, strokes, 1);

  ctx.textBaseline = 'top';
  if (display.showCallouts) {
    for (const mark of manualMarks) {
      if (mark.type !== 'callout') continue;
      ctx.fillStyle = mark.color;
      ctx.font = '600 26px Caveat, cursive';
      if (mark.content) wrapText(ctx, mark.content, mark.position.x + 14, mark.position.y - 10, 340, 30);
    }
  }
  const accepted = gradingMarks.filter(m => m.accepted);
  if (display.showAiMarks && display.showMarginScores) {
    ctx.font = '700 24px "IBM Plex Mono", monospace';
    accepted.forEach((m, i) => {
      const y = 120 + i * 34;
      ctx.fillStyle = display.inkColor;
      ctx.fillText(`-${m.pointsDeducted}`, paper.width - 130, y);
    });
  }
  if (display.showTotalStamp) {
    const total = gradingMarks.reduce((s, m) => s + (m.accepted ? m.maxPoints - m.pointsDeducted : m.maxPoints), 0);
    const max = gradingMarks.reduce((s, m) => s + m.maxPoints, 0);
    if (max > 0) {
      ctx.save();
      ctx.translate(paper.width - 230, paper.height - 150);
      ctx.rotate(-0.12);
      ctx.strokeStyle = display.inkColor;
      ctx.lineWidth = 4;
      ctx.strokeRect(-105, -42, 210, 84);
      ctx.fillStyle = display.inkColor;
      ctx.font = '700 34px Caveat, cursive';
      ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(total * 10) / 10} / ${max}`, 0, -28);
      ctx.restore();
      ctx.textAlign = 'left';
    }
  }
  return canvas;
}

export async function buildPdfDataUri(data: ExportData): Promise<string> {
  const canvas = await bakeCanvas(data);
  const imgData = canvas.toDataURL('image/jpeg', 0.92);
  const portrait = canvas.width <= canvas.height;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: portrait ? 'portrait' : 'landscape' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 24;
  const availW = pageW - margin * 2;
  const availH = pageH - margin * 2;
  const scale = Math.min(availW / canvas.width, availH / canvas.height);
  const w = canvas.width * scale;
  const h = canvas.height * scale;
  doc.addImage(imgData, 'JPEG', (pageW - w) / 2, (pageH - h) / 2, w, h);
  return doc.output('datauristring');
}

function safeFileName(name: string): string {
  return name.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'checked-sheet';
}

/** Download as data:application/pdf;filename=...;base64,... (jsPDF data URI). */
export async function downloadPdf(data: ExportData): Promise<void> {
  const uri = await buildPdfDataUri(data);
  const a = document.createElement('a');
  a.href = uri;
  a.download = `${safeFileName(data.paper.name)}-checked.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const PDFOBJECT_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdfobject/2.1.1/pdfobject.min.js';

interface PdfObjectGlobal { embed: (url: string, el?: string | HTMLElement, opts?: object) => void }

function loadPdfObject(): Promise<PdfObjectGlobal | null> {
  return new Promise(resolve => {
    const w = window as unknown as { PDFObject?: PdfObjectGlobal };
    if (w.PDFObject) { resolve(w.PDFObject); return; }
    const s = document.createElement('script');
    s.src = PDFOBJECT_URL;
    s.onload = () => resolve((window as unknown as { PDFObject?: PdfObjectGlobal }).PDFObject || null);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
}

/** Open the baked PDF in a new window (PDFObject viewer, blob fallback). */
export async function openPdfInNewWindow(data: ExportData): Promise<void> {
  const uri = await buildPdfDataUri(data);
  const base64 = uri.split(',', 2)[1] || '';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const pdfObject = await loadPdfObject();
  if (pdfObject) {
    const win = window.open('', '_blank');
    if (win) {
      win.document.title = `${data.paper.name} — checked`;
      win.document.body.style.margin = '0';
      const host = win.document.createElement('div');
      host.id = 'pdf';
      host.style.height = '100vh';
      win.document.body.appendChild(host);
      try { pdfObject.embed(url, host, { height: '100vh' }); } catch { win.location.href = url; }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
