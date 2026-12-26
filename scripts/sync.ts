import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import config from "../vault.config";
import { resolveVhRoot } from "./lib/env";
import { findLocalPath } from "./lib/local-path";
import { readStore } from "./lib/releases-store";
import { NO_TAGLINE } from "./lib/text";
import { listProjectIds, listReleaseZips, loadProject } from "./lib/vh";

export interface SyncResult {
  created: string[];
  filled: Array<{ id: string; fields: string[] }>;
  unpublished: Array<{ id: string; zip: string }>;
  orphans: string[];
  /** Dự án có bên VH nhưng nằm trong danh sách bỏ qua. */
  skipped: string[];
  /** Trường để trống vì giá trị bên VH có đường dẫn trên máy; người dùng tự điền. */
  needsManual: Array<{ id: string; field: string; value: string }>;
  errors: Array<{ id: string; message: string }>;
}

const FILL_FIELDS = ["title", "platform", "edition"] as const;

/** JSON.stringify cho ra chuỗi YAML hợp lệ (dấu nháy kép, thoát ký tự). */
const q = (s: string) => JSON.stringify(s);

function newMarkdown(p: { id: string; title: string; platform: string; edition: string }): string {
  return [
    "---",
    `id: ${q(p.id)}`,
    `title: ${q(p.title)}`,
    `platform: ${q(p.platform)}`,
    `edition: ${q(p.edition)}`,
    "status: dang-dich",
    `tagline: ${q(NO_TAGLINE)}`,
    "credits:",
    `  - name: ${q("Zaldor (Vergilize)")}`,
    `    role: ${q("Dịch và kỹ thuật")}`,
    "---",
    "",
    "## Giới thiệu",
    "",
    "Chưa có nội dung.",
    "",
    "## Hướng dẫn cài đặt",
    "",
    "Chưa có nội dung.",
    "",
  ].join("\n");
}

function isEmptyValue(raw: string): boolean {
  const v = raw.trim();
  return v === "" || v === '""' || v === "''" || v === "~" || v === "null";
}

/** Dòng `<trường>:` trong khối đầu file: vị trí (-1 nếu không có) và giá trị thô. */
function findField(lines: string[], field: string): { index: number; raw: string } {
  const end = lines.indexOf("---", 1);
  const re = new RegExp(`^${field}:(.*)$`);
  for (let i = 1; i < end; i++) {
    const m = re.exec(lines[i]);
    if (m) return { index: i, raw: m[1] };
  }
  return { index: -1, raw: "" };
}

/** Điền các trường trống bằng cách sửa đúng dòng trong khối đầu file. Trả về nội dung mới và các trường đã điền. */
function fillFrontMatter(text: string, values: Record<string, string>): { text: string; fields: string[] } {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(eol);
  if (lines[0] !== "---") return { text, fields: [] };
  if (lines.indexOf("---", 1) < 0) return { text, fields: [] };
  const fields: string[] = [];
  let insertAt = -1; // vị trí chèn kế tiếp, giữ thứ tự các trường vừa chèn
  for (const f of FILL_FIELDS) {
    if (!values[f]) continue; // VH cũng trống: không có gì để điền
    const end = lines.indexOf("---", 1);
    const { index, raw } = findField(lines, f);
    if (index >= 0) {
      if (!isEmptyValue(raw)) continue;
      lines[index] = `${f}: ${q(values[f])}`;
    } else {
      if (insertAt < 0) {
        insertAt = 1;
        for (let i = 1; i < end; i++) if (/^id:/.test(lines[i])) insertAt = i + 1;
      }
      lines.splice(insertAt++, 0, `${f}: ${q(values[f])}`);
    }
    fields.push(f);
  }
  return { text: lines.join(eol), fields };
}

export function runSync(opts: { vhRoot: string; repoRoot: string; skip?: string[] }): SyncResult {
  const { vhRoot, repoRoot } = opts;
  const gamesDir = join(repoRoot, "src", "content", "games");
  const storeDir = join(repoRoot, "src", "data", "releases");
  const result: SyncResult = { created: [], filled: [], unpublished: [], orphans: [], skipped: [], needsManual: [], errors: [] };
  if (!existsSync(join(vhRoot, "projects"))) {
    throw new Error(`Không tìm thấy thư mục projects trong VH_ROOT=${vhRoot}`);
  }
  mkdirSync(gamesDir, { recursive: true });

  const ids = listProjectIds(vhRoot);
  for (const id of ids) {
    if (opts.skip?.includes(id)) {
      result.skipped.push(id);
      continue;
    }
    try {
      const project = loadProject(vhRoot, id);
      const values = { title: project.title, platform: project.platform, edition: project.edition };
      const unsafe = FILL_FIELDS.filter((f) => findLocalPath(values[f]) !== null);
      for (const f of unsafe) values[f] = "";
      const md = join(gamesDir, `${id}.md`);
      if (!existsSync(md)) {
        writeFileSync(md, newMarkdown({ id, ...values }), "utf8");
        result.created.push(id);
      } else {
        const before = readFileSync(md, "utf8");
        const { text, fields } = fillFrontMatter(before, values);
        if (fields.length > 0) {
          writeFileSync(md, text, "utf8");
          result.filled.push({ id, fields });
        }
      }
      const lines = readFileSync(md, "utf8").split(/\r?\n/);
      for (const f of unsafe) {
        if (isEmptyValue(findField(lines, f).raw)) result.needsManual.push({ id, field: f, value: project[f] });
      }
      const store = join(storeDir, `${id}.json`);
      if (!existsSync(store)) {
        mkdirSync(storeDir, { recursive: true });
        writeFileSync(store, "[]\n", "utf8");
      }
      const published = new Set(readStore(repoRoot, id).map((r) => r.fileName));
      for (const zip of listReleaseZips(project.releaseDir)) {
        if (!published.has(zip)) result.unpublished.push({ id, zip });
      }
    } catch (e) {
      result.errors.push({ id, message: (e as Error).message });
    }
  }

  const known = new Set(ids);
  for (const f of readdirSync(gamesDir).sort()) {
    if (!f.endsWith(".md")) continue;
    const base = f.slice(0, -3);
    if (!known.has(base)) result.orphans.push(base);
  }
  return result;
}

function main(): void {
  const repoRoot = process.cwd();
  const vhRoot = resolveVhRoot(repoRoot);
  let r: SyncResult;
  try {
    r = runSync({ vhRoot, repoRoot, skip: config.skipProjects });
  } catch (e) {
    console.error(`Lỗi: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Thư mục VH: ${vhRoot}`);
  console.log(`\nĐã tạo file game (${r.created.length}):`);
  r.created.forEach((id) => console.log(`  ${id}`));
  console.log(`\nĐã điền trường trống (${r.filled.length}):`);
  r.filled.forEach((f) => console.log(`  ${f.id}: ${f.fields.join(", ")}`));
  console.log(`\nZip chưa phát hành (${r.unpublished.length}):`);
  r.unpublished.forEach((u) => console.log(`  ${u.id}: ${u.zip}`));
  if (r.needsManual.length > 0) {
    console.log(`\nCần điền tay, giá trị bên VH có đường dẫn trên máy (${r.needsManual.length}):`);
    r.needsManual.forEach((m) => console.log(`  ${m.id}: ${m.field} (VH ghi "${m.value}")`));
  }
  if (r.skipped.length > 0) {
    console.log(`\nBỏ qua theo vault.config.ts (${r.skipped.length}):`);
    r.skipped.forEach((id) => console.log(`  ${id}`));
  }
  console.log(`\nGame không còn dự án bên VH (${r.orphans.length}):`);
  r.orphans.forEach((id) => console.log(`  ${id}`));
  if (r.errors.length > 0) {
    console.log(`\nLỗi (${r.errors.length}):`);
    r.errors.forEach((e) => console.log(`  ${e.id}: ${e.message}`));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
