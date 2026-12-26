import { expect, test } from "vitest";
import { z } from "astro/zod";
import { collections } from "../../src/content.config";

const schema = (collections.games.schema as any)({ image: () => z.any() });
const base = { id: "a", title: "A", platform: "PC", edition: "", status: "dang-dich", tagline: "x" };

test("progress: thiếu dòng hoặc để trống đều được, coi như chưa đo", () => {
  expect(schema.parse(base).progress).toBeUndefined();
  expect(schema.parse({ ...base, progress: null }).progress).toBeUndefined(); // YAML đọc `progress:` thành null
  expect(schema.parse({ ...base, progress: 9 }).progress).toBe(9);
});

test("progress sai thì vẫn lỗi", () => {
  for (const progress of [101, -1, 2.5, "9"]) expect(schema.safeParse({ ...base, progress }).success).toBe(false);
});

test("nhận trạng thái chơi thử, từ chối trạng thái lạ", () => {
  expect(schema.safeParse({ ...base, status: "choi-thu" }).success).toBe(true);
  expect(schema.safeParse({ ...base, status: "xong" }).success).toBe(false);
});
