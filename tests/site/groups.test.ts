import { expect, test } from "vitest";
import { STATUS_LABEL, checkGame, groupGames, validateGame, visibleProgress } from "../../src/lib/games";
import type { Release } from "../../scripts/lib/types";

const release: Release = {
  version: "1.0",
  date: "2026-12-01",
  fileName: "a.zip",
  sizeBytes: 1,
  sha256: "a".repeat(64),
  url: "https://example.invalid/a.zip",
  gameBuild: "1",
  notes: "",
};

function game(title: string, status: string, progress?: number, latest: Release | null = null) {
  return { entry: { data: { title, status, progress } }, latest };
}

const shape = (groups: ReturnType<typeof groupGames<ReturnType<typeof game>>>) =>
  groups.map((g) => [g.title, g.games.map((x) => x.entry.data.title)]);

test("có nhãn cho trạng thái chơi thử", () => {
  expect(STATUS_LABEL["choi-thu"]).toBe("Đã dịch xong, đang chơi thử");
});

test("chia nhóm theo thứ tự cố định, bản tải được luôn đứng đầu dù trạng thái là gì", () => {
  const groups = groupGames([
    game("Dừng", "tam-dung"),
    game("Đang", "dang-dich"),
    game("Thử", "choi-thu"),
    game("Tải A", "dang-dich", 90, release),
    game("Tải B", "tam-dung", undefined, release),
    game("Tải C", "hoan-thanh", undefined, release),
    game("Tải D", "choi-thu", undefined, release),
  ]);
  expect(shape(groups)).toEqual([
    ["Tải được", ["Tải C", "Tải D", "Tải A", "Tải B"]],
    ["Đã dịch xong, đang chơi thử", ["Thử"]],
    ["Đang dịch", ["Đang"]],
    ["Tạm dừng", ["Dừng"]],
  ]);
});

test("nhóm trống không hiện", () => {
  expect(shape(groupGames([game("Đang", "dang-dich")]))).toEqual([["Đang dịch", ["Đang"]]]);
  expect(groupGames([])).toEqual([]);
});

test("trong nhóm: tiến độ cao trước, không có số thì xuống cuối theo tên", () => {
  const groups = groupGames([
    game("Zelda", "dang-dich"),
    game("Ít", "dang-dich", 9),
    game("Đảo", "dang-dich"),
    game("Nhiều", "dang-dich", 25),
    game("Bách", "dang-dich", 0),
  ]);
  expect(shape(groups)).toEqual([["Đang dịch", ["Nhiều", "Ít", "Bách", "Đảo", "Zelda"]]]);
});

test("chỉ hiện phần trăm khi có số thật và chưa dịch xong", () => {
  expect(visibleProgress({ status: "dang-dich", progress: 25 })).toBe(25);
  expect(visibleProgress({ status: "tam-dung", progress: 40 })).toBe(40);
  expect(visibleProgress({ status: "dang-dich" })).toBeNull();
  expect(visibleProgress({ status: "dang-dich", progress: 0 })).toBeNull();
  expect(visibleProgress({ status: "choi-thu", progress: 100 })).toBeNull();
  expect(visibleProgress({ status: "hoan-thanh", progress: 100 })).toBeNull();
});

test("chưa dịch xong mà ghi 100% thì lỗi, chỉ cách sửa", () => {
  expect(() => validateGame({ id: "cc", status: "tam-dung", progress: 100 }, [])).toThrow(/cc.*choi-thu/);
  expect(() => validateGame({ id: "cc", status: "dang-dich", progress: 100 }, [])).toThrow(/cc.*choi-thu/);
  expect(() => validateGame({ id: "cc", status: "choi-thu", progress: 100 }, [])).not.toThrow();
  expect(() => validateGame({ id: "cc", status: "dang-dich", progress: 99 }, [])).not.toThrow();
});

test("nội dung có đường dẫn trên máy thì lỗi, nêu game, chỗ và đoạn chữ", () => {
  const data = { id: "sp", title: "SP", platform: "PC", edition: "Global", status: "dang-dich", tagline: "x", credits: [] };
  const path = "D:\\Games\\SP";
  expect(() => checkGame({ data, body: "Mở C:\\Program Files (x86)\\Steam" }, [release])).not.toThrow();
  expect(() => checkGame({ data }, [])).not.toThrow();
  expect(() => checkGame({ data: { ...data, edition: `Global, ${path}` } }, [])).toThrow(/sp.*edition.*D:\\Games\\SP/);
  expect(() => checkGame({ data: { ...data, tagline: path } }, [])).toThrow(/tagline/);
  expect(() => checkGame({ data: { ...data, credits: [{ name: "Z", role: path }] } }, [])).toThrow(/credits/);
  expect(() => checkGame({ data, body: `Chép vào ${path}` }, [])).toThrow(/bài viết/);
  expect(() => checkGame({ data }, [{ ...release, notes: path }])).toThrow(/bản phát hành/);
  expect(() => checkGame({ data }, [{ ...release, changes: [path] }])).toThrow(/bản phát hành/);
});
