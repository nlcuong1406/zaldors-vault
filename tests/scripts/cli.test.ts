// Chạy lệnh thật như người dùng gõ, để chắc cờ và cấu hình được nối tới phần xử lý. Không có --confirm nên không gọi gh.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import config from "../../vault.config";
import { cleanupFakeVh, makeFakeVh } from "../helpers/fake-vh";

const project = process.cwd();
let vhRoot: string;
let repoRoot: string;

beforeAll(async () => {
  const pkg = { "G/PHAT-HANH.txt": "Ghi chú gói.", "G/manifest.json": JSON.stringify({ game: { build: "1" } }), "G/a.bin": "x" };
  vhRoot = await makeFakeVh({
    "game-a": { projectJson: { id: "game-a", title: "Game A", platform: "PC", edition: "Steam" }, zips: { "G-v1.1.zip": pkg } },
    ...Object.fromEntries(config.skipProjects.map((id) => [id, { projectJson: { id, title: id, platform: "PC", edition: "Steam" } }])),
  });
  repoRoot = mkdtempSync(join(tmpdir(), "vault-cli-"));
  mkdirSync(join(repoRoot, "src/data/releases"), { recursive: true });
  const old = { version: "1.0", date: "2026-01-01", fileName: "G-v1.0.zip", sizeBytes: 1, sha256: "a".repeat(64), url: "https://x/y", gameBuild: "1", notes: "" };
  writeFileSync(join(repoRoot, "src/data/releases/game-a.json"), JSON.stringify([old]));
});

afterAll(async () => {
  rmSync(repoRoot, { recursive: true, force: true });
  await cleanupFakeVh();
});

function cli(script: string, ...args: string[]) {
  const tsx = join(project, "node_modules/tsx/dist/cli.mjs");
  const r = spawnSync(process.execPath, [tsx, join(project, "scripts", script), ...args], {
    cwd: repoRoot,
    env: { ...process.env, VH_ROOT: vhRoot },
    encoding: "utf8",
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

/** File như `"..." > c.txt` của Windows PowerShell 5.1 tạo ra: UTF-16 LE có BOM. */
function utf16File(name: string, text: string): string {
  const path = join(repoRoot, name);
  writeFileSync(path, Buffer.from("\uFEFF" + text, "utf16le"));
  return path;
}

test("release đọc --changes và --notes, kể cả file UTF-16", () => {
  const changes = utf16File("c.txt", "- Thêm logo\r\n");
  const notes = utf16File("n.txt", "Ghi chú riêng.\r\n");
  const r = cli("release.ts", "game-a", "1.1", "--changes", changes, "--notes", notes);
  expect(r.out).toContain("  - Thêm logo\n");
  expect(r.out).toContain("  Ghi chú riêng.\n");
  expect(r.code).toBe(0);
});

test("chữ cấm phân phối trong file UTF-16 vẫn bị chặn", () => {
  const r = cli("release.ts", "game-a", "1.1", "--changes", utf16File("cam.txt", "- Bản nội bộ"));
  expect(r.out).toContain("[no-distribute-notice] --changes");
  expect(r.code).toBe(1);
});

test("file không rõ bảng mã thì dừng, nêu tên cờ", () => {
  const path = join(repoRoot, "la.txt");
  writeFileSync(path, Buffer.from("- Them logo", "utf16le")); // không BOM: đọc ra NUL
  const r = cli("release.ts", "game-a", "1.1", "--changes", path);
  expect(r.out).toMatch(/--changes.*NUL/);
  expect(r.code).toBe(1);
});

test("sync bỏ qua các dự án khai trong vault.config.ts", () => {
  const r = cli("sync.ts");
  expect(r.code).toBe(0);
  expect(existsSync(join(repoRoot, "src/content/games/game-a.md"))).toBe(true);
  for (const id of config.skipProjects) expect(existsSync(join(repoRoot, `src/content/games/${id}.md`)), id).toBe(false);
});
