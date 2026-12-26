import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import config from "../vault.config";
import { resolveVhRoot } from "./lib/env";
import { assetUrl, createRelease, getExistingAssetSha, ghRunner, releaseTag, type Runner } from "./lib/github";
import { checkPackage, hasNoDistributeNotice, type Block } from "./lib/guard";
import { parseSha256File, sha256File } from "./lib/hash";
import { findLocalPath } from "./lib/local-path";
import { parseChanges, releaseBody, resolveReleaseInfo } from "./lib/release-info";
import { readStore, upsertRelease } from "./lib/releases-store";
import { decodeText } from "./lib/text";
import type { Release } from "./lib/types";
import { compareVersionsDesc } from "./lib/versions";
import { findReleaseZip, loadProject } from "./lib/vh";
import { listEntries, readRootTexts } from "./lib/zip";

export type Outcome = "blocked" | "preview" | "published" | "resumed";

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const FILE_NAME_RE = /^[A-Za-z0-9._-]+$/;
const VERSION_RE = /^\d+(\.\d+)*$/;

function humanSize(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return i === 0 ? `${n} B` : `${v.toFixed(2)} ${units[i]}`;
}

export async function runRelease(opts: {
  vhRoot: string;
  repoRoot: string;
  repo: string | null;
  id: string;
  version: string;
  notesFileText: string | null;
  changesFileText: string | null;
  gameBuildFlag: string | null;
  confirm: boolean;
  today: string;
  run: Runner;
  log: (line: string) => void;
}): Promise<{ outcome: Outcome; blocks: Block[]; release: Release | null }> {
  const { vhRoot, repoRoot, repo, id, version, run, log } = opts;
  if (!VERSION_RE.test(version)) {
    throw new Error(`Phiên bản "${version}" không hợp lệ: chỉ nhận số và dấu chấm, ví dụ 0.9.1.`);
  }

  if (!ID_RE.test(id)) throw new Error(`Mã dự án "${id}" không hợp lệ: chỉ nhận chữ thường, số và dấu gạch ngang.`);

  // 1. Tìm dự án và file zip.
  const project = loadProject(vhRoot, id);
  const zipPath = findReleaseZip(project, version);
  const fileName = basename(zipPath);

  // 2. Chặn cứng.
  const entries = await listEntries(zipPath);
  const rootTexts = await readRootTexts(zipPath, entries);
  const blocks = checkPackage({ zipFileName: fileName, entries, inputHashes: project.inputHashes, rootTexts });
  // Chữ từ --notes và --changes cũng phải qua kiểm tra (PHAT-HANH.txt trong gói đã được kiểm ở trên).
  if (opts.notesFileText !== null && hasNoDistributeNotice(opts.notesFileText)) {
    blocks.push({ rule: "no-distribute-notice", detail: "--notes" });
  }
  if (opts.changesFileText !== null && hasNoDistributeNotice(opts.changesFileText)) {
    blocks.push({ rule: "no-distribute-notice", detail: "--changes" });
  }
  if (blocks.length > 0) {
    log(`Gói ${fileName} bị chặn, không phát hành:`);
    for (const b of blocks) log(`  [${b.rule}] ${b.detail}`);
    log("Muốn công khai bản này thì đóng gói lại bên VH.");
    return { outcome: "blocked", blocks, release: null };
  }

  // 3. Mã băm và file .sha256 bên cạnh.
  const sha256 = await sha256File(zipPath);
  const sidecar = `${zipPath}.sha256`;
  if (existsSync(sidecar)) {
    const expected = parseSha256File(readFileSync(sidecar, "utf8"));
    if (expected === null) {
      throw new Error(`Không đọc được mã băm trong ${basename(sidecar)}; coi như lệch. Kiểm tra lại file này bên VH.`);
    }
    if (expected !== sha256) {
      throw new Error(`Lệch mã băm: ${basename(sidecar)} ghi ${expected}, nhưng file zip tính ra ${sha256}.`);
    }
  }

  // 4. Thông tin bản phát hành.
  const info = resolveReleaseInfo({
    notesFileText: opts.notesFileText,
    gameBuildFlag: opts.gameBuildFlag,
    rootTexts,
    today: opts.today,
  });
  const stored = readStore(repoRoot, id); // kho hỏng thì dừng trước khi tải lên
  // Chạy lại sau khi hỏng giữa chừng: bản đã ghi nếu cùng version và cùng mã băm.
  const prior = stored.find((x) => x.version === version && x.sha256 === sha256);
  const changes = opts.changesFileText === null ? prior?.changes : parseChanges(opts.changesFileText);
  if (changes?.length === 0) throw new Error("File --changes không có mục nào: ghi mỗi thay đổi một dòng.");
  if (!changes && stored.some((x) => compareVersionsDesc(version, x.version) < 0)) {
    throw new Error(
      `Thiếu danh sách thay đổi: "${id}" đã có bản cũ hơn ${version}, hãy truyền --changes <file>, mỗi thay đổi một dòng.`,
    );
  }
  const leak = findLocalPath([project.title, info.gameBuild, info.notes, ...(changes ?? [])].join("\n"));
  if (leak) throw new Error(`Tên game, bản game, ghi chú hoặc danh sách thay đổi có đường dẫn trên máy: ${leak}. Sửa lại trước khi công khai.`);

  // 5. Tóm tắt.
  const sizeBytes = statSync(zipPath).size;
  log(`File: ${fileName}`);
  log(`Dung lượng: ${humanSize(sizeBytes)} (${sizeBytes} byte)`);
  log(`SHA-256: ${sha256}`);
  log(`Số file trong gói: ${entries.length}`);
  log("20 file lớn nhất:");
  [...entries]
    .sort((a, b) => b.sizeBytes - a.sizeBytes || (a.path < b.path ? -1 : 1))
    .slice(0, 20)
    .forEach((e) => log(`  ${e.path}  ${humanSize(e.sizeBytes)} (${e.sizeBytes} byte)`));
  log(`Ngày: ${info.date}`);
  log(`Bản game: ${info.gameBuild}`);
  if (changes) {
    log("Thay đổi:");
    changes.forEach((c) => log(`  - ${c}`));
  }
  log("Ghi chú:");
  info.notes.split("\n").forEach((l) => log(`  ${l}`));
  if (!opts.confirm) {
    log("");
    log("Đây mới là bản xem trước, chưa có gì được tải lên hay ghi lại.");
    log(`Để phát hành, chạy lại lệnh này kèm --confirm.`);
    return { outcome: "preview", blocks: [], release: null };
  }

  if (!FILE_NAME_RE.test(fileName)) {
    throw new Error(`Tên file "${fileName}" có ký tự GitHub sẽ đổi tên khi tải lên; chỉ dùng chữ, số, ".", "_", "-". Đổi tên bên VH.`);
  }

  // 6. Kiểm tra tag trên GitHub.
  if (repo === null) {
    throw new Error("Chưa cấu hình repo GitHub: điền `repo` trong vault.config.ts (dạng chu-so-huu/ten-repo).");
  }
  const tag = releaseTag(id, version);
  const existing = await getExistingAssetSha(run, repo, tag, fileName);
  let outcome: Outcome;
  if (existing === "no-release") {
    // 7. Tạo release và tải file lên.
    await createRelease(run, { repo, tag, title: `${project.title} – Việt hóa v${version}`, notes: releaseBody(info.notes, changes), zipPath });
    const after = await getExistingAssetSha(run, repo, tag, fileName);
    if (after !== sha256) {
      throw new Error(`Sau khi tải lên, release ${tag} không khớp file cục bộ (GitHub trả ${String(after)}, cần ${sha256}). Chưa ghi vào kho.`);
    }
    outcome = "published";
  } else if (existing === sha256) {
    log(`Release ${tag} đã có file giống hệt, bỏ qua bước tải lên và ghi tiếp vào kho.`);
    outcome = "resumed";
  } else {
    throw new Error(
      `Tag ${tag} đã tồn tại trên GitHub` +
        (existing === null ? ` nhưng không có file ${fileName}.` : ` với file khác (mã băm ${existing}, bản này ${sha256}).`) +
        " Bản đã phát hành không bị ghi đè; nếu sửa lỗi thì ra số phiên bản mới.",
    );
  }

  // 8. Ghi kho.
  const release: Release = {
    version,
    date: outcome === "resumed" && prior ? prior.date : info.date,
    fileName,
    sizeBytes,
    sha256,
    url: assetUrl(repo, tag, fileName),
    gameBuild: info.gameBuild,
    notes: info.notes,
    ...(changes ? { changes } : {}),
  };
  upsertRelease(repoRoot, id, release);

  // 9. Hướng dẫn bước tiếp theo, không tự chạy git.
  log("");
  log(outcome === "published" ? `Đã phát hành ${tag}.` : `Đã ghi lại ${tag} vào kho.`);
  log("Chạy tiếp các lệnh sau để đưa lên trang:");
  log(`  git add src/data/releases/${id}.json`);
  log(`  git commit -m "release: ${id} v${version}"`);
  log("  git push");
  return { outcome, blocks: [], release };
}

export interface ParsedArgs {
  id: string;
  version: string;
  notes: string | null;
  changes: string | null;
  gameBuild: string | null;
  confirm: boolean;
}

export const USAGE =
  "Cách dùng: npm run release -- <id> <version> [--changes <file>] [--notes <file>] [--game-build <chuỗi>] [--confirm]";

export function parseArgs(argv: string[]): ParsedArgs | { error: string } {
  const positional: string[] = [];
  const values: Record<string, string | null> = { "--notes": null, "--changes": null, "--game-build": null };
  let confirm = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--confirm") {
      if (confirm) return { error: "Cờ --confirm bị lặp." };
      confirm = true;
    } else if (Object.hasOwn(values, a)) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) return { error: `Cờ ${a} cần một giá trị.` };
      i++;
      if (values[a] !== null) return { error: `Cờ ${a} bị lặp.` };
      values[a] = v;
    } else if (a.startsWith("--")) {
      return { error: `Tham số lạ: ${a}` };
    } else {
      positional.push(a);
    }
  }
  if (positional.length !== 2) return { error: "Cần đúng hai tham số: <id> và <version>." };
  const [id, version] = positional;
  if (!ID_RE.test(id)) return { error: `Mã dự án "${id}" không hợp lệ: chỉ nhận chữ thường, số và dấu gạch ngang.` };
  if (!VERSION_RE.test(version)) return { error: `Phiên bản "${version}" không hợp lệ: chỉ nhận số và dấu chấm, ví dụ 0.9.1.` };
  return { id, version, notes: values["--notes"], changes: values["--changes"], gameBuild: values["--game-build"], confirm };
}

function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(parsed.error);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  const repoRoot = process.cwd();
  try {
    // PowerShell 5.1 ghi file bằng UTF-16: đọc như chữ trong gói, bảng mã lạ thì dừng.
    const readText = (flag: string, file: string | null) => (file === null ? null : decodeText(readFileSync(file), `File ${flag}`));
    const r = await runRelease({
      vhRoot: resolveVhRoot(repoRoot),
      repoRoot,
      repo: config.repo,
      id: parsed.id,
      version: parsed.version,
      notesFileText: readText("--notes", parsed.notes),
      changesFileText: readText("--changes", parsed.changes),
      gameBuildFlag: parsed.gameBuild,
      confirm: parsed.confirm,
      today: localDate(),
      run: ghRunner,
      log: (l) => console.log(l),
    });
    if (r.outcome === "blocked") process.exitCode = 1;
  } catch (e) {
    console.error(`Lỗi: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
