/**
 * 最小的 PDF 產生器：每頁一張無損圖片，加上看不見的文字層，令編號可以搜尋、選取和再次掃描。
 * 用圖片是因為要正確顯示中文，又不想附帶數 MB 的字型。
 *
 * pages: [{ width, height（像素）, data（zlib 壓縮的 RGB）, texts: [{ x, y, size, text }]（點，左上角為原點） }]
 */
// A4 橫向，以點計
export const PAGE_W = 841.89;
export const PAGE_H = 595.28;

export function buildPdf(pages, title) {
  const enc = new TextEncoder();
  const chunks = [], offsets = [];
  let length = 0;
  const push = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; chunks.push(b); length += b.length; };
  const object = (id, ...parts) => { offsets[id] = length; push(`${id} 0 obj\n`); parts.forEach(push); push("\nendobj\n"); };
  const num = (n) => +n.toFixed(2);
  const hex = (s) => `<FEFF${[...Array(s.length).keys()].map((i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join("").toUpperCase()}>`;
  const ascii = (s) => s.replace(/[^\x20-\x7e]/g, " ").replace(/[\\()]/g, "\\$&");

  push("%PDF-1.5\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const pageId = (i) => 5 + i * 3;
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`);
  object(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  object(4, `<< /Title ${hex(title)} >>`);
  pages.forEach((p, i) => {
    const id = pageId(i);
    const text = p.texts.map((t) => `BT 3 Tr /F1 ${num(t.size)} Tf ${num(t.x)} ${num(PAGE_H - t.y)} Td (${ascii(t.text)}) Tj ET`).join("\n");
    const content = enc.encode(`q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q\n${text}`);
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${id + 1} 0 R /Resources << /Font << /F1 3 0 R >> /XObject << /Im0 ${id + 2} 0 R >> >> >>`);
    object(id + 1, `<< /Length ${content.length} >>\nstream\n`, content, "\nendstream");
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${p.data.length} >>\nstream\n`, p.data, "\nendstream");
  });
  const start = length, size = offsets.length;
  push(`xref\n0 ${size}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${size} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
