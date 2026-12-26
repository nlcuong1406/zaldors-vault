// Đọc trang đã dựng trong dist/ và so với nội dung nguồn. `npm run build` chạy sau bước dựng.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parse } from "yaml";
import config from "../../vault.config";
import { findLocalPath } from "../../scripts/lib/local-path";
import { readStore } from "../../scripts/lib/releases-store";

const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const unescape = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const page = (...p: string[]) => unescape(read("dist", ...p));

const games = readdirSync("src/content/games")
  .filter((f) => f.endsWith(".md"))
  .map((f) => {
    const front = parse(/^---\r?\n([\s\S]*?)\r?\n---/.exec(read("src/content/games", f))![1]);
    return { front, releases: readStore(process.cwd(), front.id), html: page("game", front.id, "index.html") };
  });
const home = page("index.html");

test("trang chủ có đủ mọi game, không có dự án bị bỏ qua", () => {
  const links = [...home.matchAll(/href="\/game\/([^/"]+)\/"/g)].map((m) => m[1]).sort();
  expect(links).toEqual(games.map((g) => g.front.id).sort());
  expect(links.filter((id) => config.skipProjects.includes(id))).toEqual([]);
});

test("không chỗ nào ghi tiến độ 0% hay 100%", () => {
  // Chỉ xét ô chữ kết thúc bằng phần trăm ("25%", "Đang dịch · 90%"): tên game và bài viết được phép nhắc "100%".
  const bad = />\s*(?:[^<>]* · )?(?:0|100)%\s*</;
  expect(home).not.toMatch(bad);
  for (const g of games) {
    const status = /<p class="status"[^>]*>[^<]+</.exec(g.html)?.[0];
    expect(status, g.front.id).toBeTruthy();
    expect(status, g.front.id).not.toMatch(bad);
  }
});

test("nhật ký hiện danh sách thay đổi trước phần ghi chú thu gọn", () => {
  for (const g of games) {
    // Mỗi bản một mục, bắt đầu bằng tiêu đề: chữ trong mục khác có thể nhắc tới số phiên bản này.
    const entries = g.html.slice(g.html.indexOf('id="changelog"')).split(/<h3[^>]*>\s*/);
    for (const r of g.releases.filter((x) => x.changes)) {
      const entry = entries.find((e) => e.startsWith(`v${r.version} `)) ?? "";
      const [list, notes] = entry.split("<details");
      for (const c of r.changes!) expect(list, `${g.front.id} ${r.version}`).toContain(c);
      if (!r.notes) continue;
      expect(notes, `${g.front.id} ${r.version}`).toContain("Ghi chú đầy đủ");
      expect(notes.split(">")[0], `${g.front.id} ${r.version}: ghi chú phải thu gọn`).not.toMatch(/\bopen\b/);
    }
  }
});

test("mỗi trang có ảnh chia sẻ: ảnh bìa nếu có, không thì ảnh chung", () => {
  const shared = (html: string) => /<meta property="og:image" content="(https:\/\/[^"]+)"/.exec(html)?.[1] ?? "";
  const file = (url: string) => join(process.cwd(), "dist", new URL(url).pathname);
  expect(shared(home)).toContain("/chia-se.");
  for (const g of games) {
    expect(shared(g.html).includes("/chia-se."), g.front.id).toBe(!g.front.cover);
    expect(existsSync(file(shared(g.html))), g.front.id).toBe(true);
  }
});

test("không trang nào lộ đường dẫn trên máy", () => {
  const pages = readdirSync("dist", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".html"));
  expect(pages.length).toBeGreaterThan(games.length);
  for (const f of pages) expect(findLocalPath(page(f)), f).toBeNull();
});
