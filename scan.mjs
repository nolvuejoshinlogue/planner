/**
 * 由文字（PDF 文字層或 OCR 結果）找出 section。只接受課程資料中真正存在的編號，所以認錯字不會產生不存在的科目。
 */
const TO_DIGIT = { O: "0", Q: "0", D: "0", I: "1", L: "1", "|": "1", S: "5", B: "8", Z: "2", G: "6" };
const digits = (s) => s.replace(/[OQDIL|SBZG]/g, (c) => TO_DIGIT[c]);
const loose = (s) => digits(s.toUpperCase().replace(/[^A-Z0-9|]/g, ""));

function matchSection(course, rest) {
  const token = /^[\s\-–—:_./,()[\]]*((?:[A-Z0-9]{1,5}-)?[A-Z0-9|]{1,6}(?:-[A-Z]{3})?)(?![A-Z0-9])/.exec(rest)?.[1];
  if (!token) return null;
  const names = course.sections.filter((s) => s.section).map((s) => ({ s, all: [s.section.toUpperCase(), s.section.toUpperCase().replace(/-[A-Z]{3}$/, "")] }));
  const exact = names.filter((n) => n.all.includes(token));
  if (exact.length) return exact[0].s;
  // 理大的「213-LEC001」在時間表上可能只寫 LEC001，只有一個組別時才可確定
  const component = names.filter((n) => n.s.section.replace(/^\w+-(?=[A-Z]{3}\d{3}$)/, "") === token);
  if (component.length) return component.length === 1 ? component[0].s : null;
  if (!/\d|[OIL|]$/.test(token)) return null;
  const near = names.filter((n) => n.all.some((x) => loose(x) === loose(token)));
  return near.length === 1 ? near[0].s : null;
}

/** 回傳 { sections: [{ course, section }], unresolved: [course] }，unresolved 是只認到科目、認不到 section 的。 */
export function recognise(text, byCode, byCrn) {
  const t = text.toUpperCase().replace(/[\u2010-\u2015]/g, "-").replace(/\s+/g, " ");
  const found = new Map(), codes = new Map();
  for (const m of t.matchAll(/(?<![A-Z0-9])([A-Z]{2,5}) ?-? ?([0-9OQIL|SBZG]{4})(?![0-9])/g)) {
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 24);
    const suffix = /^[A-Z]{1,3}(?![A-Z0-9])/.exec(after)?.[0] ?? "";
    for (const number of new Set([m[2], digits(m[2])])) {
      const long = suffix && byCode.get(m[1] + number + suffix);
      const course = long || byCode.get(m[1] + number);
      if (!course) continue;
      codes.set(course.code, course);
      const section = matchSection(course, long ? after.slice(suffix.length) : after);
      if (section) found.set(section.crn, { course, section });
      break;
    }
  }
  // 其他格式的編號（AF210、CSE30312、A231F）不猜測認錯的字，要完全相同
  for (const m of t.matchAll(/(?<![A-Z0-9])([A-Z]{2,5}) ?-? ?([A-Z]?\d[A-Z0-9]{2,6})(?![A-Z0-9])/g)) {
    const course = byCode.get(m[1] + m[2]);
    if (!course || codes.has(course.code)) continue;
    codes.set(course.code, course);
    const section = matchSection(course, t.slice(m.index + m[0].length, m.index + m[0].length + 24));
    if (section) found.set(section.crn, { course, section });
  }
  // 五位數字的 CRN 足以單獨確認；較短的編號容易和年份、時間混淆，所以要同時認到該科
  for (const m of t.matchAll(/(?<![\d:.])\d{4,5}(?![\d:])/g)) {
    const hit = byCrn.get(m[0]);
    if (hit && (m[0].length === 5 || codes.has(hit.course.code))) {
      if (m[0].length === 4 && codes.has(hit.course.code) && hit.course.number.startsWith(m[0])) continue;
      found.set(m[0], hit);
      codes.set(hit.course.code, hit.course);
    }
  }
  const done = new Set([...found.values()].map((f) => f.course.code));
  return {
    sections: [...found.values()].sort((a, b) => a.course.code.localeCompare(b.course.code) || a.section.section.localeCompare(b.section.section)),
    unresolved: [...codes.values()].filter((c) => !done.has(c.code)),
  };
}
