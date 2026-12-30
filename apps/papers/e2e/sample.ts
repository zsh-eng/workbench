// A small, deterministic multi-page fixture without embedded private material.
export function samplePDF(count = 14, bookmark = true) {
  const records = [
    !bookmark
      ? "<< /Type /Catalog /Pages 2 0 R >>"
      : "<< /Type /Catalog /Pages 2 0 R /Outlines " + (4 + count * 2) + " 0 R >>",
    "<< /Type /Pages /Count " +
      count +
      " /Kids [" +
      Array.from({ length: count }, (_, i) => 4 + 2 * i + " 0 R").join(" ") +
      "] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 0; i < count; i++) {
    const block = [
      "BT /F1 23 Tf 64 720 Td (Observations on Paper " + (i + 1) + ") Tj",
      "/F1 14 Tf 0 -48 Td (An original selection can cross several lines.) Tj",
      "0 -21 Td (It should keep its position on every device.) Tj",
      "0 -21 Td (This is our reading room.) Tj ET",
      "q 0.18 0.62 0.31 rg 68 493 140 117 re f Q",
    ].join("\n");
    records.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents " +
        (records.length + 2) +
        " 0 R >>",
    );
    records.push("<< /Length " + block.length + " >>\nstream\n" + block + "\nendstream");
  }
  const outline = records.length + 1;
  const node = outline + 1;
  records.push(
    "<< /Type /Outlines /Count 1 /First " + node + " 0 R /Last " + node + " 0 R >>",
    "<< /Title (Results and evaluation) /Parent " +
      outline +
      " 0 R /Dest [" +
      (4 + 2 * Math.min(count - 1, 7)) +
      " 0 R /XYZ null 680 null] >>",
  );
  let result = "%PDF-1.7\n";
  const offsets: number[] = [];
  for (const [i, record] of records.entries()) {
    offsets.push(result.length);
    result += i + 1 + " 0 obj\n" + record + "\nendobj\n";
  }
  const start = result.length;
  result += "xref\n0 " + (records.length + 1) + "\n0000000000 65535 f \n";
  for (const n of offsets) result += n.toString().padStart(10, "0") + " 00000 n \n";
  result +=
    "trailer\n<< /Size " +
    (records.length + 1) +
    " /Root 1 0 R >>\nstartxref\n" +
    start +
    "\n%%EOF\n";
  return Buffer.from(result);
}
export const article =
  "# Computing in context\n\nA short introduction to the rhythm of systems.\n\n## Further reading\n\nA quiet place for diagrams, figures and notes.\n\n$$x^2 + y^2 = z^2$$\n";
