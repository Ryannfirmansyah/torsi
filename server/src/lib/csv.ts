type Cell = string | number | null;

function escape(cell: Cell): string {
  if (cell === null) return "";
  if (typeof cell === "number") return String(cell);
  // A leading =, +, - or @ would run as a formula when the file is opened in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Builds a CSV file that spreadsheets open with accents intact. */
export const toCsv = (header: string[], rows: Cell[][]): string =>
  `\uFEFF${[header, ...rows].map((row) => row.map(escape).join(",")).join("\r\n")}\r\n`;
