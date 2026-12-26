// Đọc trang đã dựng trong dist/ và so với nội dung nguồn. `npm run build` chạy sau bước dựng.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parse } from "yaml";
import config from "../../vault.config";
import { findLocalPath } from "../../scripts/lib/local-path";
import type { Release } from "../../scripts/lib/types";

const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const unescape = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const page = (...p: string[]) => unescape(read("dist", ...p));

const games = readdirSync("src/content/games")
  .filter((f) => f.endsWith(".md"))
  .map((f) => {
    const front = parse(/^---\r?\n([\s\S]*?)\r?\n---/.exec(read("src/content/games", f))![1]);
    const store = join("src/data/releases", `${front.id}.json`);
    const releases: Release[] = existsSync(store) ? JSON.parse(read(store)) : [];
    return { front, releases, html: page("game", front.id, "index.html") };
  });
const home = page("index.html");

test("trang chủ có đủ mọi game, không có dự án bị bỏ qua", () => {
  const links = [...home.matchAll(/href="\/game\/([^/"]+)\/"/g)].map((m) => m[1]).sort();
  expect(links).toEqual(games.map((g) => g.front.id).sort());
  expect(links.filter((id) => config.skipProjects.includes(id))).toEqual([]);
});

test("không thẻ game hay dòng trạng thái nào hiện 0% hay 100%", () => {
  const visible = home.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ");
  expect(visible).not.toMatch(/(?<!\d)(0|100)%/);
  // Trang game chỉ xét dòng trạng thái: bài viết được phép nhắc "100%".
  for (const g of games) {
    const status = /<p class="status"[^>]*>([^<]+)</.exec(g.html)?.[1];
    expect(status, g.front.id).toBeTruthy();
    expect(status, g.front.id).not.toMatch(/(?<!\d)(0|100)%/);
  }
});

test("nhật ký hiện danh sách thay đổi trước phần ghi chú thu gọn", () => {
  const withChanges = games.flatMap((g) => g.releases.filter((r) => r.changes).map((r) => ({ html: g.html, r })));
  expect(withChanges.length).toBeGreaterThan(0);
  for (const { html, r } of withChanges) {
    const log = html.slice(html.indexOf('id="changelog"'));
    const entry = log.slice(log.indexOf(`v${r.version} `)).split("</details>")[0];
    const [before, after] = entry.split("<details");
    for (const c of r.changes!) expect(before).toContain(c);
    expect(after).toContain("Ghi chú đầy đủ");
  }
});

test("mỗi trang có ảnh chia sẻ: ảnh bìa nếu có, không thì ảnh chung", () => {
  const shared = (html: string) => /<meta property="og:image" content="(https:\/\/[^"]+)"/.exec(html)?.[1] ?? "";
  const file = (url: string) => join(process.cwd(), "dist", new URL(url).pathname);
  expect(shared(home)).toContain("/chia-se.");
  for (const g of games) {
    expect(shared(g.html), g.front.id).toContain(g.front.cover ? "/cover." : "/chia-se.");
    expect(existsSync(file(shared(g.html))), g.front.id).toBe(true);
  }
});

test("không trang nào lộ đường dẫn trên máy", () => {
  const pages = readdirSync("dist", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".html"));
  expect(pages.length).toBeGreaterThan(games.length);
  for (const f of pages) expect(findLocalPath(page(f)), f).toBeNull();
});
