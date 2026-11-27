/**
 * Serialización a CSV (RFC 4180) para las descargas del panel de admin.
 *
 * Se antepone un BOM UTF-8 para que Excel abra los acentos correctamente y se
 * escapan los campos que contienen comillas, comas o saltos de línea.
 */
const BOM = '\uFEFF';
const NEEDS_QUOTES = /[",\r\n]/;

function escapeField(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Convierte filas de objetos a texto CSV.
 *
 * @param {{ key: string, header: string }[]} columns Columnas en el orden del archivo.
 * @param {Record<string, unknown>[]} rows Filas; cada una se lee por `key`.
 * @returns {string} CSV listo para enviarse como `text/csv`.
 */
export function toCsv(columns, rows) {
  const header = columns.map((column) => escapeField(column.header)).join(',');
  const body = rows.map((row) =>
    columns.map((column) => escapeField(row[column.key])).join(','),
  );
  return BOM + [header, ...body].join('\r\n') + '\r\n';
}
