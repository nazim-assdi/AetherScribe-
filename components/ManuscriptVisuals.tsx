import React from "react";
import { ManuscriptVisual, normalizeManuscriptVisuals } from "../types";

interface ManuscriptVisualsProps {
  visuals?: ManuscriptVisual[];
}

const COLORS = ["#4f46e5", "#0891b2", "#0f766e", "#d97706", "#be123c", "#7c3aed", "#475569", "#65a30d"];

const VisualFigure: React.FC<{ visual: ManuscriptVisual; index: number }> = ({ visual, index }) => {
  if (visual.type === "bar" && visual.labels && visual.values) {
    const max = Math.max(1, ...visual.values.map((value) => Math.abs(value)));
    return (
      <figure className="manuscript-visual break-inside-avoid rounded-2xl border border-zinc-200 bg-white p-5 my-8 shadow-sm">
        <figcaption className="mb-5">
          <p className="text-[10px] uppercase tracking-[0.22em] font-bold text-indigo-600">Figure {index + 1} · Bar chart</p>
          <h3 className="text-lg font-bold text-zinc-900 mt-1">{visual.title}</h3>
        </figcaption>
        <div className="space-y-3">
          {visual.labels.map((label, rowIndex) => {
            const value = visual.values![rowIndex];
            const width = Math.max(1, Math.abs(value) / max * 100);
            return (
              <div key={label + rowIndex} className="grid grid-cols-[minmax(84px,1fr)_minmax(0,3fr)_auto] items-center gap-3 text-sm">
                <span className="text-zinc-700 break-words">{label}</span>
                <div className="h-3 rounded-full bg-zinc-100 overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: width + "%", background: COLORS[rowIndex % COLORS.length] }} />
                </div>
                <span className="tabular-nums text-zinc-800 font-semibold">{value.toLocaleString()}</span>
              </div>
            );
          })}
        </div>
        {visual.caption && <p className="mt-4 text-sm text-zinc-600 leading-relaxed">{visual.caption}</p>}
      </figure>
    );
  }

  if (visual.type === "line" && visual.labels && visual.values) {
    const values = visual.values;
    const width = 640, height = 250, left = 48, right = 22, top = 18, bottom = 48;
    const min = Math.min(...values), max = Math.max(...values);
    const range = max - min || Math.max(1, Math.abs(max));
    const x = (i: number) => left + i * (width - left - right) / Math.max(1, values.length - 1);
    const y = (value: number) => top + (max - value) / range * (height - top - bottom);
    const points = values.map((value, i) => x(i) + "," + y(value)).join(" ");
    return (
      <figure className="manuscript-visual break-inside-avoid rounded-2xl border border-zinc-200 bg-white p-5 my-8 shadow-sm">
        <figcaption className="mb-4">
          <p className="text-[10px] uppercase tracking-[0.22em] font-bold text-indigo-600">Figure {index + 1} · Line graph</p>
          <h3 className="text-lg font-bold text-zinc-900 mt-1">{visual.title}</h3>
        </figcaption>
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={visual.title} className="w-full h-auto overflow-visible">
          {[0, 1, 2, 3].map((tick) => {
            const yy = top + tick * (height - top - bottom) / 3;
            return <line key={tick} x1={left} y1={yy} x2={width - right} y2={yy} stroke="#e4e4e7" strokeDasharray="4 5" />;
          })}
          <line x1={left} y1={top} x2={left} y2={height - bottom} stroke="#a1a1aa" />
          <line x1={left} y1={height - bottom} x2={width - right} y2={height - bottom} stroke="#a1a1aa" />
          <polyline points={points} fill="none" stroke="#4f46e5" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          {values.map((value, i) => <circle key={i} cx={x(i)} cy={y(value)} r="5" fill="#4f46e5" stroke="white" strokeWidth="2" />)}
          {visual.labels.map((label, i) => <text key={i} x={x(i)} y={height - 18} textAnchor="middle" fontSize="12" fill="#52525b">{label.slice(0, 16)}</text>)}
        </svg>
        <div className="flex justify-between flex-wrap gap-2 text-xs text-zinc-500 mt-1">
          <span>Min: {Math.min(...values).toLocaleString()}</span>
          <span>Max: {Math.max(...values).toLocaleString()}</span>
        </div>
        {visual.caption && <p className="mt-4 text-sm text-zinc-600 leading-relaxed">{visual.caption}</p>}
      </figure>
    );
  }

  if (visual.type === "pie" && visual.labels && visual.values) {
    const total = visual.values.reduce((sum, value) => sum + value, 0) || 1;
    let cursor = 0;
    const gradient = visual.values.map((value, i) => {
      const start = cursor;
      cursor += value / total * 100;
      return COLORS[i % COLORS.length] + " " + start + "% " + cursor + "%";
    }).join(", ");
    return (
      <figure className="manuscript-visual break-inside-avoid rounded-2xl border border-zinc-200 bg-white p-5 my-8 shadow-sm">
        <figcaption className="mb-5">
          <p className="text-[10px] uppercase tracking-[0.22em] font-bold text-indigo-600">Figure {index + 1} · Pie chart</p>
          <h3 className="text-lg font-bold text-zinc-900 mt-1">{visual.title}</h3>
        </figcaption>
        <div className="flex flex-wrap items-center gap-7">
          <div role="img" aria-label={visual.title} className="w-40 h-40 rounded-full shrink-0 border border-white shadow-inner" style={{ background: "conic-gradient(" + gradient + ")" }} />
          <div className="flex-1 min-w-[180px] space-y-2">
            {visual.labels.map((label, i) => (
              <div key={label + i} className="flex items-center justify-between gap-4 text-sm">
                <span className="flex items-center gap-2 text-zinc-700"><span className="w-3 h-3 rounded-sm shrink-0" style={{ background: COLORS[i % COLORS.length] }} />{label}</span>
                <strong className="tabular-nums text-zinc-900">{visual.values![i].toLocaleString()} · {(visual.values![i] / total * 100).toFixed(1)}%</strong>
              </div>
            ))}
          </div>
        </div>
        {visual.caption && <p className="mt-4 text-sm text-zinc-600 leading-relaxed">{visual.caption}</p>}
      </figure>
    );
  }

  if (visual.type === "flowchart" && visual.steps) {
    return (
      <figure className="manuscript-visual break-inside-avoid rounded-2xl border border-zinc-200 bg-white p-5 my-8 shadow-sm">
        <figcaption className="mb-5">
          <p className="text-[10px] uppercase tracking-[0.22em] font-bold text-indigo-600">Figure {index + 1} · Process flow</p>
          <h3 className="text-lg font-bold text-zinc-900 mt-1">{visual.title}</h3>
        </figcaption>
        <div className="max-w-xl mx-auto flex flex-col items-stretch">
          {visual.steps.map((step, i) => (
            <React.Fragment key={step + i}>
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-center text-sm font-semibold text-zinc-800">{step}</div>
              {i < visual.steps!.length - 1 && <div className="text-center text-indigo-500 font-bold py-1" aria-hidden="true">↓</div>}
            </React.Fragment>
          ))}
        </div>
        {visual.caption && <p className="mt-4 text-sm text-zinc-600 leading-relaxed">{visual.caption}</p>}
      </figure>
    );
  }

  if (visual.type === "timeline" && visual.events) {
    return (
      <figure className="manuscript-visual break-inside-avoid rounded-2xl border border-zinc-200 bg-white p-5 my-8 shadow-sm">
        <figcaption className="mb-5">
          <p className="text-[10px] uppercase tracking-[0.22em] font-bold text-indigo-600">Figure {index + 1} · Timeline</p>
          <h3 className="text-lg font-bold text-zinc-900 mt-1">{visual.title}</h3>
        </figcaption>
        <div className="border-l-2 border-indigo-200 ml-2 pl-5 space-y-5">
          {visual.events.map((event, i) => (
            <div key={event.date + event.title + i} className="relative">
              <span className="absolute -left-[27px] top-1.5 w-3 h-3 rounded-full bg-indigo-600 border-2 border-white shadow" />
              <p className="text-xs font-bold uppercase tracking-wider text-indigo-700">{event.date}</p>
              <h4 className="font-semibold text-zinc-900 mt-1">{event.title}</h4>
              {event.description && <p className="text-sm text-zinc-600 mt-1 leading-relaxed">{event.description}</p>}
            </div>
          ))}
        </div>
        {visual.caption && <p className="mt-4 text-sm text-zinc-600 leading-relaxed">{visual.caption}</p>}
      </figure>
    );
  }

  if (visual.type === "table" && visual.columns && visual.rows) {
    return (
      <figure className="manuscript-visual break-inside-avoid rounded-2xl border border-zinc-200 bg-white p-5 my-8 shadow-sm">
        <figcaption className="mb-4">
          <p className="text-[10px] uppercase tracking-[0.22em] font-bold text-indigo-600">Figure {index + 1} · Comparison table</p>
          <h3 className="text-lg font-bold text-zinc-900 mt-1">{visual.title}</h3>
        </figcaption>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead><tr>{visual.columns.map((column) => <th key={column} className="bg-zinc-100 border border-zinc-200 p-2.5 font-semibold text-zinc-800">{column}</th>)}</tr></thead>
            <tbody>{visual.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} className="border border-zinc-200 p-2.5 text-zinc-700 align-top">{cell}</td>)}</tr>)}</tbody>
          </table>
        </div>
        {visual.caption && <p className="mt-4 text-sm text-zinc-600 leading-relaxed">{visual.caption}</p>}
      </figure>
    );
  }

  if ((visual.type === "diagram" || visual.type === "illustration") && visual.nodes) {
    return (
      <figure className="manuscript-visual break-inside-avoid rounded-2xl border border-zinc-200 bg-gradient-to-br from-white to-indigo-50/60 p-5 my-8 shadow-sm">
        <figcaption className="mb-5">
          <p className="text-[10px] uppercase tracking-[0.22em] font-bold text-indigo-600">Figure {index + 1} · {visual.type === "illustration" ? "Concept illustration" : "Concept diagram"}</p>
          <h3 className="text-lg font-bold text-zinc-900 mt-1">{visual.title}</h3>
        </figcaption>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {visual.nodes.map((node, i) => (
            <div key={node.label + i} className="rounded-xl border border-indigo-100 bg-white/90 p-4 shadow-sm">
              <div className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-xs font-bold text-white" style={{ background: COLORS[i % COLORS.length] }}>{i + 1}</span>
                <div className="min-w-0"><h4 className="font-semibold text-zinc-900">{node.label}</h4>{node.description && <p className="mt-1 text-sm leading-relaxed text-zinc-600">{node.description}</p>}</div>
              </div>
            </div>
          ))}
        </div>
        {visual.caption && <p className="mt-4 text-sm text-zinc-600 leading-relaxed">{visual.caption}</p>}
      </figure>
    );
  }

  return null;
};

const ManuscriptVisuals: React.FC<ManuscriptVisualsProps> = ({ visuals }) => {
  const safeVisuals = normalizeManuscriptVisuals(visuals);
  if (!safeVisuals.length) return null;
  return <section className="manuscript-visuals mt-8" aria-label="Chapter illustrations, charts, and diagrams">
    <h3 className="text-xs uppercase tracking-[0.24em] font-bold text-zinc-500 mb-3">Figures, Charts & Diagrams</h3>
    {safeVisuals.map((visual, index) => <VisualFigure key={visual.id} visual={visual} index={index} />)}
  </section>;
};

const escapeHtml = (value: string): string => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

/** Build self-contained HTML figures so Word DOC and browser print exports keep generated visuals. */
export const manuscriptVisualsToHtml = (input: ManuscriptVisual[] | undefined): string => {
  const visuals = normalizeManuscriptVisuals(input);
  return visuals.map((visual, index) => {
    const heading = '<h3 style="font-size:14pt;margin:0 0 12pt;color:#222">' + escapeHtml(visual.title) + '</h3>';
    let body = "";
    if (visual.type === "line" && visual.labels && visual.values) {
      const width = 640, height = 250, left = 48, right = 20, top = 18, bottom = 42;
      const values = visual.values;
      const min = Math.min(...values), max = Math.max(...values), range = max - min || Math.max(1, Math.abs(max));
      const x = (i: number) => left + i * (width - left - right) / Math.max(1, values.length - 1);
      const y = (value: number) => top + (max - value) / range * (height - top - bottom);
      const points = values.map((value, i) => x(i) + "," + y(value)).join(" ");
      const dots = values.map((value, i) => '<circle cx="' + x(i) + '" cy="' + y(value) + '" r="5" fill="#4f46e5"/>').join("");
      const labels = visual.labels.map((label, i) => '<text x="' + x(i) + '" y="' + (height - 12) + '" text-anchor="middle" font-size="12" fill="#52525b">' + escapeHtml(label.slice(0, 16)) + '</text>').join("");
      body = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" style="width:100%;height:auto"><line x1="' + left + '" y1="' + (height-bottom) + '" x2="' + (width-right) + '" y2="' + (height-bottom) + '" stroke="#a1a1aa"/><line x1="' + left + '" y1="' + top + '" x2="' + left + '" y2="' + (height-bottom) + '" stroke="#a1a1aa"/><polyline points="' + points + '" fill="none" stroke="#4f46e5" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' + dots + labels + '</svg>';
    } else if (visual.type === "pie" && visual.labels && visual.values) {
      const total = visual.values.reduce((sum, value) => sum + value, 0) || 1;
      let angle = -Math.PI / 2;
      const slices = visual.values.map((value, i) => {
        const next = angle + value / total * Math.PI * 2;
        const cx = 120, cy = 120, radius = 100;
        const x1 = cx + radius * Math.cos(angle), y1 = cy + radius * Math.sin(angle);
        const x2 = cx + radius * Math.cos(next), y2 = cy + radius * Math.sin(next);
        const large = next - angle > Math.PI ? 1 : 0;
        const path = '<path d="M ' + cx + ' ' + cy + ' L ' + x1 + ' ' + y1 + ' A ' + radius + ' ' + radius + ' 0 ' + large + ' 1 ' + x2 + ' ' + y2 + ' Z" fill="' + COLORS[i % COLORS.length] + '"/>';
        angle = next;
        return path;
      }).join("");
      const legend = '<table style="border-collapse:collapse;margin-left:18pt">' + visual.labels.map((label, i) => '<tr><td style="padding:4pt"><span style="display:inline-block;width:10pt;height:10pt;background:' + COLORS[i % COLORS.length] + '"></span></td><td style="padding:4pt">' + escapeHtml(label) + '</td><td style="padding:4pt;text-align:right">' + escapeHtml(visual.values![i].toLocaleString()) + ' (' + (visual.values![i] / total * 100).toFixed(1) + '%)</td></tr>').join("") + '</table>';
      body = '<table style="width:100%"><tr><td style="width:40%"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" style="width:100%;height:auto">' + slices + '</svg></td><td>' + legend + '</td></tr></table>';
    } else if (visual.type === "bar" && visual.labels && visual.values) {
      const max = Math.max(1, ...visual.values);
      body = '<table style="width:100%;border-collapse:collapse">' + visual.labels.map((label, i) => {
        const value = visual.values![i];
        const width = Math.max(1, value / max * 100);
        const color = COLORS[i % COLORS.length];
        return '<tr><td style="padding:5pt;width:28%">' + escapeHtml(label) + '</td><td style="padding:5pt"><div style="height:10pt;background:#eee;border-radius:8pt"><div style="height:10pt;width:' + width + '%;background:' + color + ';border-radius:8pt"></div></div></td><td style="padding:5pt;text-align:right;white-space:nowrap">' + escapeHtml(value.toLocaleString()) + '</td></tr>';
      }).join("") + '</table>';
    } else if (visual.type === "flowchart" && visual.steps) {
      body = '<table style="width:100%;border-collapse:collapse"><tbody>' + visual.steps.map((step, i) => '<tr><td style="border:1px solid #c7d2fe;background:#eef2ff;text-align:center;padding:10pt;border-radius:6pt">' + escapeHtml(step) + '</td></tr>' + (i < visual.steps!.length - 1 ? '<tr><td style="text-align:center;padding:3pt;color:#4f46e5">↓</td></tr>' : '')).join("") + '</tbody></table>';
    } else if (visual.type === "timeline" && visual.events) {
      body = '<table style="width:100%;border-collapse:collapse">' + visual.events.map((event) => '<tr><td style="padding:7pt;width:24%;color:#4338ca;font-weight:bold;vertical-align:top">' + escapeHtml(event.date) + '</td><td style="padding:7pt;border-bottom:1px solid #ddd"><strong>' + escapeHtml(event.title) + '</strong>' + (event.description ? '<br>' + escapeHtml(event.description) : '') + '</td></tr>').join("") + '</table>';
    } else if (visual.type === "table" && visual.columns && visual.rows) {
      body = '<table style="width:100%;border-collapse:collapse">' +
        '<thead><tr>' + visual.columns.map((column) => '<th style="border:1px solid #ccc;background:#eee;padding:7pt;text-align:left">' + escapeHtml(column) + '</th>').join("") + '</tr></thead>' +
        '<tbody>' + visual.rows.map((row) => '<tr>' + row.map((cell) => '<td style="border:1px solid #ccc;padding:7pt;vertical-align:top">' + escapeHtml(cell) + '</td>').join("") + '</tr>').join("") + '</tbody></table>';
    } else if ((visual.type === "diagram" || visual.type === "illustration") && visual.nodes) {
      body = '<table style="width:100%;border-collapse:separate;border-spacing:6pt"><tbody>' +
        visual.nodes.reduce<string[][]>((rows, node, i) => {
          if (i % 2 === 0) rows.push([]);
          rows[rows.length - 1].push('<strong>' + escapeHtml(node.label) + '</strong>' + (node.description ? '<br>' + escapeHtml(node.description) : ''));
          return rows;
        }, []).map((row) => '<tr>' + row.map((cell) => '<td style="width:50%;border:1px solid #c7d2fe;background:#f8fafc;padding:10pt;vertical-align:top">' + cell + '</td>' + (row.length === 1 ? '<td></td>' : '')).join("") + '</tr>').join("") + '</tbody></table>';
    }
    if (!body) return "";
    const caption = visual.caption ? '<figcaption style="margin-top:8pt;color:#555;font-style:italic;font-size:9pt">' + escapeHtml(visual.caption) + '</figcaption>' : "";
    return '<figure style="page-break-inside:avoid;break-inside:avoid;margin:22pt 0;padding:12pt;border:1px solid #ddd;background:#fff">' + '<div style="font-size:8pt;letter-spacing:2pt;text-transform:uppercase;color:#4f46e5;margin-bottom:5pt">FIGURE ' + (index + 1) + '</div>' + heading + body + caption + '</figure>';
  }).join("");
};

export default ManuscriptVisuals;
