/** 讀取 .xlsx 的第一張工作表，回傳每行 { 欄名字母: 文字 }。只用瀏覽器內建的解壓功能。 */

async function unzip(buffer, wanted) {
  const bytes = new Uint8Array(buffer), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = {};
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("這不是有效的 .xlsx 檔。");
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (wanted.test(name)) {
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      const packed = bytes.subarray(start, start + size);
      out[name] = method === 0 ? new TextDecoder().decode(packed) : await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return out;
}

const unescapeXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&");
const textOf = (xml) => unescapeXml([...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(""));

export async function readXlsx(buffer) {
  const files = await unzip(buffer, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/);
  const sheet = Object.keys(files).filter((f) => f.includes("worksheets")).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  if (!sheet) throw new Error("檔案內沒有工作表。");
  const shared = [...(files["xl/sharedStrings.xml"] ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const rows = [];
  for (const [, xml] of files[sheet].matchAll(/<row\b[^>]*[^/]>([\s\S]*?)<\/row>/g)) {
    const row = {};
    for (const [, attributes, inner] of xml.matchAll(/<c\b([^>]*[^/])>([\s\S]*?)<\/c>/g)) {
      const column = /\br="([A-Z]+)/.exec(attributes)?.[1], type = /\bt="(\w+)"/.exec(attributes)?.[1], value = /<v>([^<]*)<\/v>/.exec(inner)?.[1];
      const text = type === "inlineStr" ? textOf(inner) : value == null ? "" : type === "s" ? shared[+value] ?? "" : unescapeXml(value);
      if (column && text) row[column] = text;
    }
    rows.push(row);
  }
  return rows;
}
