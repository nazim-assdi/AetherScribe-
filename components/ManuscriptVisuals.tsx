import React from "react";
import { normalizeManuscriptVisuals, type ManuscriptVisual } from "../types";

interface ManuscriptVisualsProps {
  visuals?: ManuscriptVisual[];
}

const PALETTE = ["#2563eb", "#0f766e", "#7c3aed", "#d97706", "#db2777", "#0891b2", "#65a30d", "#475569"];
const TYPE_LABELS: Record<ManuscriptVisual["type"], string> = {
  bar: "COMPARISON CHART",
  line: "TREND GRAPH",
  pie: "PROPORTION CHART",
  flowchart: "PROCESS MAP",
  timeline: "CHRONOLOGY",
  table: "REFERENCE TABLE",
  diagram: "CONCEPT MAP",
  illustration: "VISUAL EXPLANATION",
};

const escapeHtml = (value: string): string => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

const fmt = (value: number, unit?: string): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: 2 }) + (unit ? " " + escapeHtml(unit) : "");

const svgText = (value: string): string => escapeHtml(value).replace(/\n/g, " ");

const renderBar = (visual: ManuscriptVisual): string => {
  const labels = visual.labels ?? [];
  const values = visual.values ?? [];
  const max = Math.max(1, ...values);
  const peakIndex = values.indexOf(Math.max(...values));
  const rows = labels.map((label, i) => {
    const width = Math.max(values[i] > 0 ? 1.5 : 0, values[i] / max * 100);
    const color = i === peakIndex ? "#0f766e" : "#5b8def";
    return '<div style="display:grid;grid-template-columns:minmax(105px,1.05fr) minmax(90px,3fr) auto;align-items:center;gap:14px;padding:11px 0;border-bottom:1px solid #edf1f5">' +
      '<div style="font-size:13px;font-weight:600;color:#334155;overflow-wrap:anywhere">' + escapeHtml(label) + '</div>' +
      '<div style="height:12px;border-radius:99px;background:#eef2f7;overflow:hidden"><div style="height:100%;width:' + width + '%;border-radius:99px;background:' + color + '"></div></div>' +
      '<div style="min-width:64px;text-align:right;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;color:#172b4d">' + fmt(values[i], visual.unit) + '</div>' +
      '</div>';
  }).join("");
  return '<div style="display:flex;justify-content:space-between;gap:12px;margin-bottom:7px;color:#8491a3;font-size:10px;font-weight:700;letter-spacing:1.3px;text-transform:uppercase"><span>Category</span><span>Measured value</span></div>' +
    rows + '<div style="display:flex;justify-content:space-between;gap:10px;margin-top:10px;color:#8a96a6;font-size:10px"><span>Scale starts at zero</span><span>' + (visual.unit ? "Unit: " + escapeHtml(visual.unit) : "Values as stated in the chapter") + '</span></div>';
};

const renderLine = (visual: ManuscriptVisual): string => {
  const labels = visual.labels ?? [];
  const values = visual.values ?? [];
  const width = 920, height = 350, left = 86, right = 26, top = 28, bottom = 74;
  let min = Math.min(...values), max = Math.max(...values);
  if (min === max) { min -= 1; max += 1; }
  const range = max - min;
  const plotHeight = height - top - bottom;
  const plotWidth = width - left - right;
  const x = (i: number) => left + (values.length === 1 ? plotWidth / 2 : i * plotWidth / Math.max(1, values.length - 1));
  const y = (value: number) => top + (max - value) / range * plotHeight;
  const linePath = values.map((value, i) => (i === 0 ? "M " : "L ") + x(i) + " " + y(value)).join(" ");
  const areaPath = linePath + " L " + x(values.length - 1) + " " + (height - bottom) + " L " + x(0) + " " + (height - bottom) + " Z";
  const yTicks = Array.from({ length: 5 }, (_, i) => max - i * range / 4);
  const grid = yTicks.map((value, i) => {
    const yy = y(value);
    return '<line x1="' + left + '" y1="' + yy + '" x2="' + (width - right) + '" y2="' + yy + '" stroke="#e8eef5" stroke-width="1"/>' +
      '<text x="' + (left - 14) + '" y="' + (yy + 4) + '" text-anchor="end" font-size="12" fill="#8491a3">' + svgText(value.toLocaleString(undefined, { maximumFractionDigits: 2 })) + '</text>';
  }).join("");
  const xLabels = labels.map((label, i) => {
    if (labels.length > 7 && i % Math.ceil(labels.length / 7) !== 0 && i !== labels.length - 1) return "";
    return '<text x="' + x(i) + '" y="' + (height - 34) + '" text-anchor="middle" font-size="11" fill="#66758a">' + svgText(label.length > 16 ? label.slice(0, 15) + "…" : label) + '</text>';
  }).join("");
  const dots = values.map((value, i) =>
    '<circle cx="' + x(i) + '" cy="' + y(value) + '" r="6" fill="#0f766e" stroke="#ffffff" stroke-width="3"/>' +
    (values.length <= 7 ? '<text x="' + x(i) + '" y="' + (y(value) - 14) + '" text-anchor="middle" font-size="12" font-weight="700" fill="#164e63">' + svgText(value.toLocaleString(undefined, { maximumFractionDigits: 2 })) + '</text>' : "")
  ).join("");
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + escapeHtml(visual.title) + '" style="display:block;width:100%;height:auto;overflow:visible">' +
    grid + '<path d="' + areaPath + '" fill="#e8f3f1"/>' +
    '<path d="' + linePath + '" fill="none" stroke="#0f766e" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' + dots + xLabels +
    '<text x="' + left + '" y="14" font-size="10" font-weight="700" fill="#8491a3" letter-spacing="1">' + (visual.unit ? "VALUE · " + svgText(visual.unit.toUpperCase()) : "VALUE") + '</text>' +
    '</svg>';
};

const renderPie = (visual: ManuscriptVisual): string => {
  const labels = visual.labels ?? [];
  const values = visual.values ?? [];
  const total = values.reduce((sum, value) => sum + value, 0) || 1;
  let angle = -Math.PI / 2;
  const slices = values.map((value, i) => {
    const next = angle + value / total * Math.PI * 2;
    const cx = 150, cy = 150, radius = 112;
    const x1 = cx + radius * Math.cos(angle), y1 = cy + radius * Math.sin(angle);
    const x2 = cx + radius * Math.cos(next), y2 = cy + radius * Math.sin(next);
    const large = next - angle > Math.PI ? 1 : 0;
    const path = value <= 0 ? "" : '<path d="M ' + cx + ' ' + cy + ' L ' + x1 + ' ' + y1 + ' A ' + radius + ' ' + radius + ' 0 ' + large + ' 1 ' + x2 + ' ' + y2 + ' Z" fill="' + PALETTE[i % PALETTE.length] + '" stroke="#ffffff" stroke-width="3"/>';
    angle = next;
    return path;
  }).join("");
  const legend = labels.map((label, i) =>
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 0;border-bottom:1px solid #edf1f5">' +
      '<span style="display:flex;align-items:center;gap:10px;min-width:0;font-size:13px;color:#334155"><span style="display:inline-block;width:10px;height:10px;flex:0 0 10px;border-radius:3px;background:' + PALETTE[i % PALETTE.length] + '"></span><span style="overflow-wrap:anywhere">' + escapeHtml(label) + '</span></span>' +
      '<strong style="white-space:nowrap;font-size:12px;color:#172b4d;font-variant-numeric:tabular-nums">' + fmt(values[i], visual.unit) + ' <span style="color:#8491a3;font-weight:500">· ' + (values[i] / total * 100).toFixed(1) + '%</span></strong></div>'
  ).join("");
  return '<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:24px">' +
    '<div style="width:min(100%,260px);flex:0 1 240px;position:relative"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" role="img" aria-label="' + escapeHtml(visual.title) + '" style="display:block;width:100%;height:auto">' + slices + '<circle cx="150" cy="150" r="70" fill="#ffffff"/><text x="150" y="142" text-anchor="middle" font-size="12" fill="#8491a3" letter-spacing="1">TOTAL</text><text x="150" y="169" text-anchor="middle" font-size="24" font-weight="700" fill="#172b4d">' + svgText(total.toLocaleString(undefined, { maximumFractionDigits: 2 })) + '</text></svg></div>' +
    '<div style="flex:1 1 230px;min-width:210px">' + legend + '</div></div>';
};

const renderFlowchart = (visual: ManuscriptVisual): string => {
  const steps = visual.steps ?? [];
  return '<div style="max-width:760px;margin:0 auto">' + steps.map((step, i) =>
    (i ? '<div style="height:32px;display:flex;align-items:center;justify-content:center"><span style="width:2px;height:100%;background:#cbd5e1;position:relative"><span style="position:absolute;left:-5px;bottom:-1px;width:10px;height:10px;border-right:2px solid #0f766e;border-bottom:2px solid #0f766e;transform:rotate(45deg)"></span></span></div>' : '') +
    '<div style="display:flex;align-items:center;gap:14px;padding:15px 18px;border:1px solid ' + (i === 0 || i === steps.length - 1 ? "#99d3c8" : "#dce5ef") + ';border-radius:14px;background:' + (i === 0 || i === steps.length - 1 ? "#f0fdfa" : "#ffffff") + ';box-shadow:0 3px 10px rgba(20,40,70,.04)">' +
      '<span style="display:flex;align-items:center;justify-content:center;width:34px;height:34px;flex:0 0 34px;border-radius:11px;background:' + (i === 0 || i === steps.length - 1 ? "#0f766e" : "#eaf0f7") + ';color:' + (i === 0 || i === steps.length - 1 ? "#ffffff" : "#42536b") + ';font-size:12px;font-weight:800">' + String(i + 1).padStart(2, "0") + '</span>' +
      '<span style="font-size:14px;line-height:1.55;font-weight:650;color:#26364b">' + escapeHtml(step) + '</span>' +
      (i === 0 ? '<span style="margin-left:auto;font-size:9px;letter-spacing:1px;font-weight:800;color:#0f766e">START</span>' : i === steps.length - 1 ? '<span style="margin-left:auto;font-size:9px;letter-spacing:1px;font-weight:800;color:#0f766e">END</span>' : '') +
    '</div>'
  ).join("") + '</div>';
};

const renderTimeline = (visual: ManuscriptVisual): string => {
  const events = visual.events ?? [];
  return '<div style="position:relative;max-width:820px;margin:0 auto;padding:4px 0">' +
    '<div style="position:absolute;left:138px;top:14px;bottom:14px;width:2px;background:linear-gradient(#0f766e,#cbd5e1)"></div>' +
    events.map((event, i) =>
      '<div style="display:grid;grid-template-columns:112px 28px minmax(0,1fr);gap:0 12px;position:relative;padding:11px 0 19px">' +
        '<div style="padding-top:3px;text-align:right;font-size:11px;font-weight:800;color:#0f766e;overflow-wrap:anywhere">' + escapeHtml(event.date) + '</div>' +
        '<div style="display:flex;justify-content:center;padding-top:3px"><span style="width:12px;height:12px;border-radius:50%;background:#0f766e;border:3px solid #d8f2ec;box-shadow:0 0 0 2px #ffffff;z-index:1"></span></div>' +
        '<div style="padding:0 0 2px 4px"><div style="font-size:14px;font-weight:750;color:#25364b;line-height:1.45">' + escapeHtml(event.title) + '</div>' +
        (event.description ? '<div style="margin-top:5px;font-size:12px;line-height:1.65;color:#66758a">' + escapeHtml(event.description) + '</div>' : '') + '</div>' +
      '</div>'
    ).join("") + '</div>';
};

const renderTable = (visual: ManuscriptVisual): string => {
  const columns = visual.columns ?? [];
  const rows = visual.rows ?? [];
  return '<div style="overflow-x:auto;border:1px solid #e1e8f0;border-radius:12px"><table style="width:100%;border-collapse:collapse;text-align:left;font-size:12px;min-width:420px">' +
    '<thead><tr>' + columns.map((column, i) => '<th style="padding:13px 14px;background:#f0f5f9;color:#263b53;font-size:10px;letter-spacing:.8px;text-transform:uppercase;font-weight:800;border-bottom:1px solid #dce5ee;' + (i === 0 ? 'border-left:3px solid #0f766e;' : '') + '">' + escapeHtml(column) + '</th>').join("") + '</tr></thead>' +
    '<tbody>' + rows.map((row, i) => '<tr style="background:' + (i % 2 ? "#ffffff" : "#f9fbfd") + '">' + row.map((cell, j) => '<td style="padding:12px 14px;border-bottom:1px solid #edf1f5;vertical-align:top;line-height:1.6;color:' + (j === 0 ? "#263b53;font-weight:700" : "#526176") + '">' + escapeHtml(cell) + '</td>').join("") + '</tr>').join("") + '</tbody></table></div>';
};

const renderDiagram = (visual: ManuscriptVisual): string => {
  const nodes = visual.nodes ?? [];
  const relationships = visual.relationships ?? [];
  const nodeCards = nodes.map((node, i) =>
    '<div style="display:flex;align-items:flex-start;gap:12px;min-height:84px;padding:15px;border:1px solid #e1e8f0;border-radius:13px;background:linear-gradient(145deg,#ffffff,#f8fbfe);box-shadow:0 3px 10px rgba(20,40,70,.035)">' +
      '<span style="display:flex;align-items:center;justify-content:center;flex:0 0 30px;height:30px;border-radius:10px;background:' + PALETTE[i % PALETTE.length] + ';color:white;font-size:11px;font-weight:800">' + String(i + 1).padStart(2, "0") + '</span>' +
      '<span style="min-width:0"><strong style="display:block;font-size:13px;line-height:1.4;color:#263b53">' + escapeHtml(node.label) + '</strong>' +
      (node.description ? '<span style="display:block;margin-top:4px;font-size:11px;line-height:1.55;color:#718096">' + escapeHtml(node.description) + '</span>' : '') + '</span></div>'
  ).join("");
  const relationMarkup = relationships.length ? '<div style="margin-top:18px;padding:14px 16px;border-radius:12px;background:#f0f7f7;border:1px solid #d5e9e6"><div style="margin-bottom:9px;font-size:9px;font-weight:800;letter-spacing:1.2px;color:#0f766e;text-transform:uppercase">How the concepts connect</div>' +
    relationships.map((relation) => '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:7px;padding:5px 0;font-size:11px;color:#40546a"><strong>' + escapeHtml(relation.from) + '</strong><span style="color:#0f766e;font-size:16px">→</span><strong>' + escapeHtml(relation.to) + '</strong>' + (relation.label ? '<span style="color:#718096">· ' + escapeHtml(relation.label) + '</span>' : '') + '</div>').join("") + '</div>' : "";
  return '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:11px">' + nodeCards + '</div>' + relationMarkup;
};

const renderVisualBody = (visual: ManuscriptVisual): string => {
  switch (visual.type) {
    case "bar": return renderBar(visual);
    case "line": return renderLine(visual);
    case "pie": return renderPie(visual);
    case "flowchart": return renderFlowchart(visual);
    case "timeline": return renderTimeline(visual);
    case "table": return renderTable(visual);
    case "diagram":
    case "illustration": return renderDiagram(visual);
    default: return "";
  }
};

/** One safe, self-contained HTML/SVG renderer shared by the manuscript, DOC and print/PDF exports. */
const renderVisualHtml = (visual: ManuscriptVisual, index: number): string => {
  const subtitle = visual.subtitle ? '<p style="margin:6px 0 0;font-size:12px;line-height:1.6;color:#718096;max-width:760px">' + escapeHtml(visual.subtitle) + '</p>' : "";
  const caption = visual.caption ? '<div style="margin-top:17px;padding-top:13px;border-top:1px solid #edf1f5;font-size:11px;line-height:1.65;color:#617187"><strong style="color:#40546a">What to notice: </strong>' + escapeHtml(visual.caption) + '</div>' : "";
  const source = visual.sourceNote ? '<div style="margin-top:9px;font-size:10px;color:#8a96a6"><strong>Source / note:</strong> ' + escapeHtml(visual.sourceNote) + '</div>' : "";
  return '<figure class="manuscript-visual" style="margin:26px 0;padding:0;border:1px solid #dfe7ef;border-radius:17px;overflow:hidden;background:#ffffff;box-shadow:0 8px 25px rgba(25,45,75,.055);color:#26364b;break-inside:avoid;page-break-inside:avoid">' +
    '<div style="padding:18px 22px 17px;background:linear-gradient(115deg,#f6f9fc,#ffffff);border-bottom:1px solid #e8eef4">' +
      '<div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:9px"><span style="font-size:9px;font-weight:900;letter-spacing:1.4px;color:#0f766e">FIGURE ' + String(index + 1).padStart(2, "0") + '</span><span style="width:3px;height:3px;border-radius:50%;background:#aab6c4"></span><span style="font-size:9px;font-weight:800;letter-spacing:1.15px;color:#8290a2">' + TYPE_LABELS[visual.type] + '</span><span style="margin-left:auto;padding:4px 8px;border:1px solid #dce8e9;border-radius:99px;background:#f0fdfa;font-size:8px;font-weight:800;letter-spacing:.7px;color:#0f766e">EDITORIAL VISUAL</span></div>' +
      '<h3 style="margin:0;font-size:19px;line-height:1.35;letter-spacing:-.35px;font-weight:800;color:#172b4d">' + escapeHtml(visual.title) + '</h3>' + subtitle +
    '</div>' +
    '<div style="padding:20px 22px 19px">' + renderVisualBody(visual) + caption + source + '</div>' +
  '</figure>';
};

const ManuscriptVisuals: React.FC<ManuscriptVisualsProps> = ({ visuals }) => {
  const safeVisuals = normalizeManuscriptVisuals(visuals);
  if (!safeVisuals.length) return null;
  return <section className="manuscript-visuals mt-9" aria-label="Chapter illustrations, charts, and diagrams">
    <div className="flex items-end justify-between gap-3 mb-3 border-b border-slate-200 pb-3">
      <div>
        <p className="text-[10px] uppercase tracking-[0.2em] font-extrabold text-teal-700">Visual learning aids</p>
        <h3 className="mt-1 text-base font-bold tracking-tight text-slate-800">Figures, charts & diagrams</h3>
      </div>
      <span className="text-[10px] font-semibold text-slate-400">{safeVisuals.length} {safeVisuals.length === 1 ? "figure" : "figures"}</span>
    </div>
    {safeVisuals.map((visual, index) => <div key={visual.id} dangerouslySetInnerHTML={{ __html: renderVisualHtml(visual, index) }} />)}
  </section>;
};

/** Build the same self-contained HTML/SVG figures for Word DOC and browser print/PDF exports. */
export const manuscriptVisualsToHtml = (input: ManuscriptVisual[] | undefined): string =>
  normalizeManuscriptVisuals(input).map(renderVisualHtml).join("");

export default ManuscriptVisuals;
