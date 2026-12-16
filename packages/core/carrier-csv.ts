// Carrier CSVs are business data. Never interpret a formula, drop a column,
// coerce a phone / consignment to a number, or silently skip a broken row.
const maxCsvBytes = 2_000_000;
export function parseCarrierCsv(raw: string): string[][] {
  if (
    !raw ||
    raw.length > maxCsvBytes ||
    new TextEncoder().encode(raw).length > maxCsvBytes ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw)
  )
    throw Error('Use a non-empty UTF-8 CSV no larger than 2 MB.');
  const source = raw.replace(/^\ufeff/, '');
  const rows: string[][] = [];
  let row: string[] = [],
    field = '',
    quoted = false,
    afterQuote = false;
  function endField() {
    if (field.length > 2000 || row.length >= 64)
      throw Error('Use at most 64 columns and 2,000 characters in each cell.');
    row.push(field);
    field = '';
    afterQuote = false;
  }
  function endRow() {
    endField();
    if (row.length !== 1 || row[0].trim()) {
      if (rows.length >= 5001)
        throw Error('Import at most 5,000 rows at once.');
      if (rows.length && row.length !== rows[0].length)
        throw Error(
          'Check the column count on CSV row ' + (rows.length + 1) + '.',
        );
      rows.push(row);
    }
    row = [];
  }
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (source[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        afterQuote = true;
      }
    } else if (c === ',') endField();
    else if (c === '\r' || c === '\n') {
      endRow();
      if (c === '\r' && source[i + 1] === '\n') i++;
    } else if (afterQuote) throw Error('Check the closing quotes in the CSV.');
    else if (c === '"') {
      if (field) throw Error('Check the opening quotes in the CSV.');
      quoted = true;
    } else field += c;
  }
  if (quoted) throw Error('Close the quoted CSV field.');
  if (field || row.length || afterQuote) endRow();
  if (!rows.length) throw Error('Use a CSV with a header row.');
  const headers = rows[0].map((v) => v.trim().toLowerCase());
  if (
    headers.some(
      (v) => !v || v.length > 120 || /[\r\n]/.test(v) || unsafeCell(v),
    ) ||
    new Set(headers).size !== headers.length
  )
    throw Error('Use distinct, non-empty column headings without formulas.');
  return rows;
}
function unsafeCell(value: string) {
  return (
    /^[\s\uFEFF]*[=+@\-＝＋＠－]/u.test(value) || /[\u0000-\u001f]/.test(value)
  );
}
export function carrierCsv(rows: string[][]) {
  if (rows.length < 2 || rows.some((row) => row.length !== rows[0].length))
    throw Error('Keep the headers and complete every selected row.');
  const output =
    '\ufeff' +
    rows
      .map((row) =>
        row
          .map((cell) => {
            if (unsafeCell(cell))
              throw Error(
                'Remove formulas and line breaks before exporting this courier file.',
              );
            return '"' + cell.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n') +
    '\r\n';
  parseCarrierCsv(output);
  return output;
}
