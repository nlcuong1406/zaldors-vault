import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getCollection, type CollectionEntry } from "astro:content";
import { findLocalPath } from "../../scripts/lib/local-path";
import { stripBom } from "../../scripts/lib/text";
import type { Release } from "../../scripts/lib/types";
import { compareVersionsDesc } from "../../scripts/lib/versions";

export const STATUS_LABEL: Record<string, string> = {
  "choi-thu": "Đã dịch xong, đang chơi thử",
  "dang-dich": "Đang dịch",
  "hoan-thanh": "Hoàn thành",
  "tam-dung": "Tạm dừng",
};

function parseReleases(path: string): Release[] {
  const bad = (what: string): never => {
    throw new Error(`${path}: ${what}`);
  };
  let data: unknown;
  try {
    data = JSON.parse(stripBom(readFileSync(path, "utf8")));
  } catch (e) {
    return bad(`JSON hỏng (${(e as Error).message})`);
  }
  if (!Array.isArray(data)) return bad("phải là một mảng");
  data.forEach((raw, i) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const at = `mục ${i + 1}`;
    const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
    if (!/^\d+(\.\d+)*$/.test(str("version"))) bad(`${at}: trường version không hợp lệ`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str("date"))) bad(`${at}: trường date phải dạng YYYY-MM-DD`);
    if (str("fileName").trim() === "") bad(`${at}: trường fileName trống`);
    if (typeof r.sizeBytes !== "number" || !Number.isFinite(r.sizeBytes) || r.sizeBytes < 0) {
      bad(`${at}: trường sizeBytes phải là số không âm`);
    }
    if (!/^[0-9a-f]{64}$/.test(str("sha256"))) bad(`${at}: trường sha256 phải gồm 64 ký tự hex thường`);
    if (!str("url").startsWith("https://")) bad(`${at}: trường url phải bắt đầu bằng https://`);
    if (str("gameBuild").trim() === "") bad(`${at}: trường gameBuild trống`);
    if (typeof r.notes !== "string") bad(`${at}: trường notes phải là chuỗi`);
    if (r.changes !== undefined) {
      const c = r.changes;
      const valid = Array.isArray(c) && c.length > 0 && c.every((x) => typeof x === "string" && x.trim() !== "");
      if (!valid) bad(`${at}: trường changes nếu có phải là danh sách chữ không rỗng`);
    }
  });
  return data as Release[];
}

export function loadReleases(id: string, opts: { fixtures?: boolean; root?: string } = {}): Release[] {
  const root = opts.root ?? process.cwd();
  const real = join(root, "src", "data", "releases", `${id}.json`);
  const fixture = join(root, "tests", "fixtures", "releases", `${id}.json`);
  const path = opts.fixtures && existsSync(fixture) ? fixture : real;
  if (!existsSync(path)) return [];
  const releases = parseReleases(path);
  return [...releases].sort((a, b) => compareVersionsDesc(a.version, b.version));
}

export function validateGame(g: { id: string; status: string; progress?: number }, releases: Release[]): void {
  if (g.status === "hoan-thanh" && releases.length === 0) {
    throw new Error(`Game "${g.id}" ghi "hoan-thanh" nhưng chưa có bản phát hành nào.`);
  }
  if (g.progress === 100 && g.status !== "choi-thu" && g.status !== "hoan-thanh") {
    throw new Error(`Game "${g.id}" ghi "${g.status}" nhưng tiến độ 100: đổi status thành "choi-thu", hoặc "hoan-thanh" nếu đã có bản tải.`);
  }
}

interface GameSource {
  data: {
    id: string;
    title: string;
    platform: string;
    edition: string;
    status: string;
    progress?: number;
    tagline: string;
    credits: Array<{ name: string; role: string }>;
  };
  body?: string;
}

/** Dừng build khi trạng thái sai luật, hoặc khi nội dung lộ đường dẫn trên máy người viết (repo và trang đều công khai). */
export function checkGame({ data: g, body }: GameSource, releases: Release[]): void {
  validateGame(g, releases);
  const texts = {
    title: g.title,
    platform: g.platform,
    edition: g.edition,
    tagline: g.tagline,
    credits: g.credits.map((c) => `${c.name} ${c.role}`).join("\n"),
    "bài viết": body ?? "",
    "bản phát hành": releases.flatMap((r) => [r.gameBuild, r.notes, ...(r.changes ?? [])]).join("\n"),
  };
  for (const [where, text] of Object.entries(texts)) {
    const hit = findLocalPath(text);
    if (hit) throw new Error(`Game "${g.id}", phần ${where}: có đường dẫn trên máy "${hit}". Xóa đi trước khi đưa lên.`);
  }
}

/** Phần trăm để hiện, hoặc null khi chưa đo được (trống, 0) hay đã dịch xong (nhãn trạng thái đã nói đủ). */
export function visibleProgress(g: { status: string; progress?: number }): number | null {
  if (g.status === "choi-thu" || g.status === "hoan-thanh") return null;
  return g.progress || null;
}

const GROUPS = [
  { key: "tai-duoc", title: "Tải được" },
  { key: "choi-thu", title: STATUS_LABEL["choi-thu"] },
  { key: "dang-dich", title: STATUS_LABEL["dang-dich"] },
  { key: "tam-dung", title: STATUS_LABEL["tam-dung"] },
] as const;

interface Groupable {
  entry: { data: { title: string; status: string; progress?: number } };
  latest: Release | null;
}

/** Mức để xếp thứ tự: đã dịch xong thì đứng đầu, chưa đo được thì đứng cuối. */
function rank(g: { status: string; progress?: number }): number {
  return g.status === "hoan-thanh" || g.status === "choi-thu" ? 100 : (g.progress ?? 0);
}

/** Chia nhóm cho trang chủ. Có bản phát hành thì vào "Tải được", còn lại theo trạng thái; bỏ nhóm trống. */
export function groupGames<T extends Groupable>(games: T[]) {
  const sorted = [...games].sort((a, b) => {
    const [x, y] = [a.entry.data, b.entry.data];
    return rank(y) - rank(x) || x.title.localeCompare(y.title, "vi");
  });
  return GROUPS.map((group) => ({
    ...group,
    games: sorted.filter((g) => (g.latest ? "tai-duoc" : g.entry.data.status) === group.key),
  })).filter((group) => group.games.length > 0);
}

export function useFixtures(env: Record<string, string | undefined>): boolean {
  const on = env.VAULT_FIXTURES === "1";
  // CF_PAGES: build của Cloudflare Pages. WORKERS_CI: build của Cloudflare Workers.
  if (on && (env.CF_PAGES || env.WORKERS_CI)) {
    throw new Error(
      "VAULT_FIXTURES=1 đang bật trong lúc build trên Cloudflare: dữ liệu mẫu không được dùng cho bản build thật. Xóa biến VAULT_FIXTURES khỏi cài đặt build trên Cloudflare.",
    );
  }
  return on;
}

export async function getGames(): Promise<
  Array<{ entry: CollectionEntry<"games">; releases: Release[]; latest: Release | null }>
> {
  const fixtures = useFixtures(process.env);
  const entries = await getCollection("games");
  return entries.map((entry) => {
    const releases = loadReleases(entry.data.id, { fixtures });
    checkGame(entry, releases);
    return { entry, releases, latest: releases[0] ?? null };
  });
}
