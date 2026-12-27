// A small valid PDF with one built-in font and a page per supplied text string.
export function pdf(...pages: string[]) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (4 + i * 2) + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const text of pages) {
    const stream = text ? 'BT /F1 12 Tf 10 100 Td (' + text + ') Tj ET\n' : '\n';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
      (objects.length + 2) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  }
  let body = '%PDF-1.4\n', refs = '0000000000 65535 f \n';
  for (const [i, object] of objects.entries()) {
    refs += String(body.length).padStart(10, '0') + ' 00000 n \n';
    body += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const count = objects.length + 1;
  return Buffer.from(body + 'xref\n0 ' + count + '\n' + refs +
    'trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + body.length + '\n%%EOF\n');
}
