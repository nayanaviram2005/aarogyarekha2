import type { SourceRow } from './convert.js';

export interface CsvResult { rows: SourceRow[]; headers: string[]; delimiter: string; problems: string[] }

const MAX_BYTES = 8 * 1024 * 1024;

function detectDelimiter(head: string): string {
  const line = head.split(/\r?\n/, 1)[0] ?? '';
  const count = (d: string) => { let n = 0, q = false; for (const ch of line) { if (ch === '"') q = !q; else if (!q && ch === d) n++; } return n; };
  return [',', ';', '\t', '|'].map(d => [d, count(d)] as const).sort((a, b) => b[1] - a[1])[0]![0];
}

export function parseCsv(input: string): CsvResult {
  const problems: string[] = [];
  let text = input.length > MAX_BYTES ? (problems.push('The file is larger than 8 MB. Only the first part was read.'), input.slice(0, MAX_BYTES)) : input;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const delimiter = detectDelimiter(text);
  const table: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(c => c.trim() !== '')) table.push(row); row = []; }
    else cell += ch;
  }
  if (quoted) problems.push('A quoted value was never closed. The rest of the file may be merged into one cell.');
  row.push(cell); if (row.some(c => c.trim() !== '')) table.push(row);
  if (table.length === 0) { problems.push('The file has no rows.'); return { rows: [], headers: [], delimiter, problems }; }

  const headers = table[0]!.map(h => h.trim());
  const seen = new Set<string>();
  headers.forEach((h, i) => { if (h === '') problems.push(`Column ${i + 1} has no heading.`); else if (seen.has(h)) problems.push(`The heading "${h}" appears twice. The later column is ignored.`); seen.add(h); });
  const rows: SourceRow[] = table.slice(1).map((cells, n) => {
    if (cells.length !== headers.length) problems.push(`Row ${n + 1} has ${cells.length} values but there are ${headers.length} headings.`);
    const r: SourceRow = {};
    headers.forEach((h, i) => { if (h !== '' && !(h in r)) r[h] = cells[i] ?? ''; });
    return r;
  });
  return { rows, headers: headers.filter(h => h !== ''), delimiter, problems: problems.slice(0, 50) };
}
