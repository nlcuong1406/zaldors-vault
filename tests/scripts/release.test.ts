import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { sha256File } from "../../scripts/lib/hash";
import type { Runner } from "../../scripts/lib/github";
import { readStore, upsertRelease } from "../../scripts/lib/releases-store";
import { parseArgs, runRelease } from "../../scripts/release";
import { cleanupFakeVh, makeFakeVh } from "../helpers/fake-vh";

const dirs: string[] = [];
afterAll(async () => {
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
  await cleanupFakeVh();
});

const LAD8_ZIP = "LAD8-VietHoa-v0.9.1.zip";
const wrongSha = "00".repeat(32);

let vhRoot: string;
let repoRoot: string;
let lad8Sha: string;
let calls: Array<{ cmd: string; args: string[] }>;
let logs: string[];
let handler: (args: string[]) => { code: number; stdout: string; stderr: string };
let base: Parameters<typeof runRelease>[0];

const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const notFound = () => ({ code: 1, stdout: "", stderr: "release not found" });
const viewWith = (digest: string | undefined) =>
  ok(JSON.stringify({ isDraft: false, assets: [{ name: LAD8_ZIP, ...(digest ? { digest: `sha256:${digest}` } : {}) }] }));

beforeAll(async () => {
  vhRoot = await makeFakeVh({
    lad8: {
      projectJson: { id: "lad8", title: "Like a Dragon: Infinite Wealth", platform: "PC", edition: "Steam", inputs: [{ path: "orig.bin", sha256: "ff".repeat(32) }] },
      zips: {
        [LAD8_ZIP]: {
          "LAD8-VietHoa-v0.9.1/PHAT-HANH.txt": "Bản Việt hóa đầu tiên.",
          "LAD8-VietHoa-v0.9.1/manifest.json": JSON.stringify({ version: "0.9.1", date: "2026-11-27", game: { build: "17233673" } }),
          "LAD8-VietHoa-v0.9.1/data/text.bin": "dữ liệu",
        },
      },
    },
    la: {
      projectJson: { id: "la", title: "La", platform: "PC", edition: "Steam", inputs: [] },
      zips: { "LA Viet Hoa v1.0.zip": { "LA/PHAT-HANH.txt": "ghi chú", "LA/manifest.json": JSON.stringify({ game: { build: "1" } }), "LA/a.bin": "x" } },
    },
    lo: {
      projectJson: { id: "lo", title: "Lộ D:\\Games\\Lo", platform: "PC", edition: "Steam", inputs: [] },
      zips: { "LO-v1.0.zip": { "LO/PHAT-HANH.txt": "ghi chú", "LO/manifest.json": JSON.stringify({ game: { build: "1" } }), "LO/a.bin": "x" } },
    },
    pk: {
      projectJson: { id: "pk", title: "Pk", platform: "PC", edition: "Steam", inputs: [] },
      zips: { "PK-v1.0.zip": { "PK/PHAT-HANH.txt": "ghi chú", "PK/manifest.json": JSON.stringify({ game: { build: "1" } }), "PK/VH_v1_P.pak": "x" } },
    },
    pkok: {
      projectJson: { id: "pkok", title: "Pk Ok", platform: "PC", edition: "Steam", inputs: [] },
      zips: {
        "PKOK-v1.0.zip": {
          "PKOK/PHAT-HANH.txt": "ghi chú",
          "PKOK/manifest.json": JSON.stringify({
            game: { build: "1" },
            pak: { name: "VH_v1_P.pak", sha256: createHash("sha256").update("x").digest("hex"), members: [{ path: "G/a.uasset", sha256: "11".repeat(32) }] },
          }),
          "PKOK/VH_v1_P.pak": "x",
        },
      },
    },
    sb: {
      projectJson: { id: "sb", title: "Stellar Blade", platform: "PC", edition: "Steam", inputs: [] },
      zips: { "SB-VH-v0.3-internal.zip": { "README.txt": "(NOI BO, KHONG PHAN PHOI)" } },
    },
    lech: {
      projectJson: { id: "lech", title: "Lệch", platform: "PC", edition: "Steam", inputs: [] },
      zips: {
        "LECH-v1.0.zip": { "LECH/PHAT-HANH.txt": "ghi chú", "LECH/manifest.json": JSON.stringify({ game: { build: "1" } }), "LECH/a.bin": "x" },
        "LECH2-v2.0.zip": { "LECH2/PHAT-HANH.txt": "ghi chú", "LECH2/manifest.json": JSON.stringify({ game: { build: "1" } }), "LECH2/a.bin": "x" },
      },
    },
  });
  const rel = (id: string, name: string) => join(vhRoot, "projects", id, "release", name);
  lad8Sha = await sha256File(rel("lad8", LAD8_ZIP));
  writeFileSync(rel("lad8", LAD8_ZIP + ".sha256"), `${lad8Sha}  ${LAD8_ZIP}\n`, "utf8");
  writeFileSync(rel("lech", "LECH-v1.0.zip.sha256"), `${wrongSha}  LECH-v1.0.zip\n`, "utf8");
  writeFileSync(rel("lech", "LECH2-v2.0.zip.sha256"), "không có mã băm\n", "utf8");
});

beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "vault-repo-"));
  dirs.push(repoRoot);
  mkdirSync(join(repoRoot, "src", "data", "releases"), { recursive: true });
  calls = [];
  logs = [];
  handler = () => ok();
  const run: Runner = async (cmd, args) => {
    calls.push({ cmd, args });
    return handler(args);
  };
  base = {
    vhRoot,
    repoRoot,
    repo: "chu/kho",
    id: "lad8",
    version: "0.9.1",
    notesFileText: null,
    changesFileText: null,
    gameBuildFlag: null,
    confirm: true,
    today: "2026-12-01",
    run,
    log: (l) => logs.push(l),
  };
});

test("gói bị chặn: không gọi gh, không ghi kho", async () => {
  const r = await runRelease({ ...base, id: "sb", version: "0.3", confirm: true });
  expect(r.outcome).toBe("blocked");
  expect(r.blocks.map((b) => b.rule)).toEqual(expect.arrayContaining(["internal-name", "no-distribute-notice"]));
  expect(calls).toEqual([]);
  expect(readStore(repoRoot, "sb")).toEqual([]);
  expect(logs.join("\n")).toContain("internal-name");
});

test("không có --confirm thì chỉ xem trước", async () => {
  const r = await runRelease({ ...base, confirm: false });
  expect(r.outcome).toBe("preview");
  expect(calls).toEqual([]);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
  const out = logs.join("\n");
  expect(out).toContain(LAD8_ZIP);
  expect(out).toContain(lad8Sha);
  expect(out).toContain("17233673");
  expect(out).toContain("--confirm");
});

test("xem trước chạy được khi repo chưa cấu hình", async () => {
  const r = await runRelease({ ...base, repo: null, confirm: false });
  expect(r.outcome).toBe("preview");
});

test("file .sha256 lệch thì dừng trước khi tải", async () => {
  await expect(runRelease({ ...base, id: "lech", version: "1.0" })).rejects.toThrow(/mã băm/);
  expect(calls).toEqual([]);
});

test("file .sha256 không đọc được mã băm thì coi là lệch", async () => {
  await expect(runRelease({ ...base, id: "lech", version: "2.0" })).rejects.toThrow(/mã băm/);
  expect(calls).toEqual([]);
});

test("phát hành mới: tạo release rồi ghi kho", async () => {
  let created = false;
  handler = (args) => {
    if (args[1] === "create") {
      created = true;
      return ok();
    }
    return created ? viewWith(lad8Sha) : notFound();
  };
  const r = await runRelease(base);
  expect(r.outcome).toBe("published");
  expect(r.release).toMatchObject({
    version: "0.9.1",
    fileName: LAD8_ZIP,
    gameBuild: "17233673",
    date: "2026-11-27",
    sha256: lad8Sha,
    url: "https://github.com/chu/kho/releases/download/lad8-v0.9.1/LAD8-VietHoa-v0.9.1.zip",
  });
  expect(r.release!.sizeBytes).toBeGreaterThan(0);
  expect(readStore(repoRoot, "lad8")).toHaveLength(1);
  expect(calls.every((c) => c.cmd === "gh")).toBe(true);
  const create = calls.find((c) => c.args[1] === "create")!;
  expect(create.args[create.args.indexOf("--title") + 1]).toBe("Like a Dragon: Infinite Wealth – Việt hóa v0.9.1");
  expect(logs.join("\n")).toMatch(/git add[\s\S]*git commit[\s\S]*git push/);
  expect(calls.some((c) => c.cmd === "git")).toBe(false);
});

test("chạy lại sau khi hỏng giữa chừng: không tải lại", async () => {
  handler = () => viewWith(lad8Sha);
  const r = await runRelease(base);
  expect(r.outcome).toBe("resumed");
  expect(calls.some((c) => c.args.includes("create"))).toBe(false);
  expect(readStore(repoRoot, "lad8")).toHaveLength(1);
});

test("chạy lại: giữ ngày của bản đã ghi cùng version và sha256", async () => {
  const old = { version: "0.9.1", date: "2026-01-02", fileName: LAD8_ZIP, sizeBytes: 1, sha256: lad8Sha, url: "https://x/y", gameBuild: "old", notes: "cũ" };
  upsertRelease(repoRoot, "lad8", old);
  handler = () => viewWith(lad8Sha);
  const r = await runRelease(base);
  expect(r.outcome).toBe("resumed");
  expect(r.release!.date).toBe("2026-01-02");
  expect(r.release!.gameBuild).toBe("17233673");
  expect(readStore(repoRoot, "lad8")[0].date).toBe("2026-01-02");
});

test("chạy lại: kho có cùng version nhưng sha256 khác thì dùng ngày mới", async () => {
  upsertRelease(repoRoot, "lad8", { version: "0.9.1", date: "2026-01-02", fileName: LAD8_ZIP, sizeBytes: 1, sha256: wrongSha, url: "https://x/y", gameBuild: "old", notes: "cũ" });
  handler = () => viewWith(lad8Sha);
  const r = await runRelease(base);
  expect(r.release!.date).toBe("2026-11-27");
});

test("ghi chú từ --notes có chữ cấm phân phối thì bị chặn, không gọi gh, không ghi kho", async () => {
  for (const confirm of [false, true]) {
    const r = await runRelease({ ...base, confirm, notesFileText: "Bản nội\r\nbộ, đừng chia sẻ" });
    expect(r.outcome).toBe("blocked");
    expect(r.blocks).toEqual([{ rule: "no-distribute-notice", detail: "--notes" }]);
  }
  expect(calls).toEqual([]);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
  expect(logs.join("\n")).toContain("--notes");
});

test("ghi chú --notes sạch thì không bị chặn", async () => {
  const r = await runRelease({ ...base, confirm: false, notesFileText: "Ghi chú công khai." });
  expect(r.outcome).toBe("preview");
});

test("gói có file .pak bị chặn bằng container-file", async () => {
  const r = await runRelease({ ...base, id: "pk", version: "1.0" });
  expect(r.outcome).toBe("blocked");
  expect(r.blocks).toEqual([{ rule: "container-file", detail: "PK/VH_v1_P.pak: không có manifest.json mô tả" }]);
  expect(calls).toEqual([]);
});

test("gói có file .pak khớp manifest thì qua được bản xem trước", async () => {
  const r = await runRelease({ ...base, id: "pkok", version: "1.0", confirm: false });
  expect(r.outcome).toBe("preview");
  expect(r.blocks).toEqual([]);
  expect(calls).toEqual([]);
});

test("tag đã có nhưng file khác: dừng, không ghi kho", async () => {
  handler = () => viewWith(wrongSha);
  await expect(runRelease(base)).rejects.toThrow(/đã tồn tại/);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
});

test("tag đã có nhưng không có file đó: dừng, không ghi kho", async () => {
  handler = () => ok(JSON.stringify({ isDraft: false, assets: [] }));
  await expect(runRelease(base)).rejects.toThrow(/đã tồn tại/);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
  expect(calls.some((c) => c.args.includes("create"))).toBe(false);
});

test("file đã tải nhưng thiếu digest: dừng, không ghi kho", async () => {
  handler = () => viewWith(undefined);
  await expect(runRelease(base)).rejects.toThrow(/digest/);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
  expect(calls.some((c) => c.args.includes("create"))).toBe(false);
});

test("gh xem release lỗi khác (không phải not found): dừng, không tạo", async () => {
  handler = () => ({ code: 1, stdout: "", stderr: "HTTP 401: Bad credentials" });
  await expect(runRelease(base)).rejects.toThrow(/401/);
  expect(calls.some((c) => c.args.includes("create"))).toBe(false);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
});

test("release đang là bản nháp: không coi là đã phát hành, không ghi kho", async () => {
  handler = () => ok(JSON.stringify({ isDraft: true, assets: [{ name: LAD8_ZIP, digest: `sha256:${lad8Sha}` }] }));
  await expect(runRelease(base)).rejects.toThrow(/bản nháp/);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
  expect(calls.some((c) => c.args.includes("create"))).toBe(false);
});

test("sau khi tạo, GitHub báo file khác: không ghi kho", async () => {
  let created = false;
  handler = (args) => {
    if (args[1] === "create") {
      created = true;
      return ok();
    }
    return created ? viewWith(wrongSha) : notFound();
  };
  await expect(runRelease(base)).rejects.toThrow(/không khớp/);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
});

test("kho hỏng thì dừng trước khi gọi gh", async () => {
  writeFileSync(join(repoRoot, "src", "data", "releases", "lad8.json"), "{hỏng", "utf8");
  await expect(runRelease(base)).rejects.toThrow(/kho/i);
  expect(calls).toEqual([]);
});

test("tên file zip có ký tự lạ bị từ chối trước khi gọi gh", async () => {
  await expect(runRelease({ ...base, id: "la", version: "1.0" })).rejects.toThrow(/Tên file/);
  expect(calls).toEqual([]);
});

test("mã dự án sai định dạng bị từ chối", async () => {
  await expect(runRelease({ ...base, id: "../lad8" })).rejects.toThrow(/Mã dự án/);
  expect(calls).toEqual([]);
});

test("chưa cấu hình repo", async () => {
  await expect(runRelease({ ...base, repo: null })).rejects.toThrow(/vault\.config\.ts/);
  expect(calls).toEqual([]);
});

test("tải lên thất bại thì không ghi kho", async () => {
  handler = (args) => (args[1] === "view" ? notFound() : { code: 1, stdout: "", stderr: "boom" });
  await expect(runRelease(base)).rejects.toThrow(/boom/);
  expect(readStore(repoRoot, "lad8")).toEqual([]);
});

test("phiên bản sai định dạng bị từ chối trước khi làm gì", async () => {
  await expect(runRelease({ ...base, version: "../x" })).rejects.toThrow(/phiên bản/i);
  await expect(runRelease({ ...base, version: "" })).rejects.toThrow(/phiên bản/i);
  expect(calls).toEqual([]);
});

describe("danh sách thay đổi", () => {
  const stored = (version: string, extra: object = {}) => ({
    version, date: "2026-01-02", fileName: `x-${version}.zip`, sizeBytes: 1, sha256: wrongSha, url: "https://x/y", gameBuild: "1", notes: "cũ", ...extra,
  });
  /** gh giả: chưa có release cho tới khi tạo; ghi lại nội dung ghi chú gửi lên. */
  function fakeGitHub(): { body: string } {
    const seen = { body: "" };
    let created = false;
    handler = (args) => {
      if (args[1] === "create") {
        created = true;
        seen.body = readFileSync(args[args.indexOf("--notes-file") + 1], "utf8");
        return ok();
      }
      return created ? viewWith(lad8Sha) : notFound();
    };
    return seen;
  }

  test("bản thứ hai thiếu danh sách thay đổi thì bị từ chối, kể cả khi xem trước", async () => {
    upsertRelease(repoRoot, "lad8", stored("0.9.0"));
    for (const confirm of [false, true]) {
      await expect(runRelease({ ...base, confirm })).rejects.toThrow(/--changes/);
    }
    expect(calls).toEqual([]);
    expect(readStore(repoRoot, "lad8")).toHaveLength(1);
  });

  test("bản đầu tiên không cần danh sách thay đổi và không ghi trường changes", async () => {
    const seen = fakeGitHub();
    const r = await runRelease(base);
    expect(r.release).not.toHaveProperty("changes");
    expect(seen.body).toBe("Bản Việt hóa đầu tiên.");
  });

  test("chạy lại bản cũ khi kho chỉ có bản mới hơn thì không đòi danh sách", async () => {
    upsertRelease(repoRoot, "lad8", stored("0.10.0"));
    expect((await runRelease({ ...base, confirm: false })).outcome).toBe("preview");
  });

  test("có danh sách: ghi vào kho và đứng trước ghi chú trên GitHub", async () => {
    upsertRelease(repoRoot, "lad8", stored("0.9.0"));
    const seen = fakeGitHub();
    const r = await runRelease({ ...base, changesFileText: "\uFEFF- Thêm logo\r\n\r\n* Sửa lỗi dấu\r\nChữ trơn - giữ gạch\r\n" });
    const items = ["Thêm logo", "Sửa lỗi dấu", "Chữ trơn - giữ gạch"];
    expect(r.release!.changes).toEqual(items);
    expect(readStore(repoRoot, "lad8").find((x) => x.version === "0.9.1")!.changes).toEqual(items);
    expect(seen.body).toBe("Thay đổi:\n\n- Thêm logo\n- Sửa lỗi dấu\n- Chữ trơn - giữ gạch\n\nBản Việt hóa đầu tiên.");
    expect(logs.join("\n")).toContain("- Thêm logo");
  });

  test("file danh sách rỗng thì lỗi", async () => {
    await expect(runRelease({ ...base, changesFileText: " \n-\n" })).rejects.toThrow(/--changes/);
    expect(calls).toEqual([]);
  });

  test("chạy lại không kèm danh sách thì giữ danh sách đã ghi của đúng file đó", async () => {
    upsertRelease(repoRoot, "lad8", stored("0.9.0"));
    upsertRelease(repoRoot, "lad8", stored("0.9.1", { sha256: lad8Sha, changes: ["Đã ghi"] }));
    handler = () => viewWith(lad8Sha);
    const r = await runRelease(base);
    expect(r.outcome).toBe("resumed");
    expect(r.release!.changes).toEqual(["Đã ghi"]);
  });

  test("danh sách có chữ cấm phân phối thì bị chặn", async () => {
    const r = await runRelease({ ...base, changesFileText: "- Bản nội bộ" });
    expect(r.blocks).toEqual([{ rule: "no-distribute-notice", detail: "--changes" }]);
    expect(calls).toEqual([]);
  });

  test("ghi chú hoặc danh sách có đường dẫn trên máy thì dừng trước khi tải lên", async () => {
    await expect(runRelease({ ...base, notesFileText: "Chép từ D:\\Games\\X" })).rejects.toThrow(/D:\\Games\\X/);
    await expect(runRelease({ ...base, changesFileText: "- Sửa D:\\VH\\a" })).rejects.toThrow(/D:\\VH\\a/);
    await expect(runRelease({ ...base, gameBuildFlag: "D:\\Games\\L8 build 7" })).rejects.toThrow(/D:\\Games\\L8/);
    await expect(runRelease({ ...base, id: "lo", version: "1.0" })).rejects.toThrow(/D:\\Games\\Lo/);
    expect(calls).toEqual([]);
  });
});

describe("parseArgs", () => {
  test("hợp lệ", () => {
    expect(parseArgs(["lad8", "0.9.1"])).toEqual({ id: "lad8", version: "0.9.1", notes: null, changes: null, gameBuild: null, confirm: false });
    expect(parseArgs(["lad8", "0.9.1", "--notes", "n.txt", "--changes", "c.txt", "--game-build", "42", "--confirm"])).toEqual({
      id: "lad8", version: "0.9.1", notes: "n.txt", changes: "c.txt", gameBuild: "42", confirm: true,
    });
  });
  test.each([
    [[]],
    [["lad8"]],
    [["lad8", "0.9.1", "extra"]],
    [["lad8", "0.9.1", "--allow-internal"]],
    [["lad8", "0.9.1", "--notes"]],
    [["lad8", "0.9.1", "--game-build"]],
    [["lad8", "0.9.1", "--notes", "--confirm"]],
    [["lad8", "0.9.1", "--confirm=yes"]],
    [["lad8", "v0.9.1"]],
    [["../x", "0.9.1"]],
    [["Lad8", "0.9.1"]],
    [["lad8", "0.9.x"]],
    [["lad8", "0.9.1", "--notes", "a", "--notes", "b"]],
    [["lad8", "0.9.1", "--changes"]],
    [["lad8", "0.9.1", "--changes", "a", "--changes", "b"]],
  ])("từ chối %j", (argv) => {
    expect(parseArgs(argv as string[])).toHaveProperty("error");
  });
});
