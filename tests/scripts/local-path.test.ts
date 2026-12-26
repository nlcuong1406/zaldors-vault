import { expect, test } from "vitest";
import { findLocalPath } from "../../scripts/lib/local-path";

test.each([
  ["Steam (AppID 551170), D:\\Games\\Onmyoji", "D:\\Games\\Onmyoji"],
  ["Bản cài ở d:/Games/P5X (launcher)", "d:/Games/P5X"],
  ["file:///E:/work/a.txt", "E:/work/a.txt"],
  ["C:\\Users\\ten\\Desktop\\x", "C:\\Users\\ten\\Desktop\\x"],
  ["mở `C:\\Prjs\\ffx`", "C:\\Prjs\\ffx"],
])("tìm thấy đường dẫn trên máy trong %j", (text, hit) => {
  expect(findLocalPath(text)).toBe(hit);
});

test.each([
  ["https://github.com/a/b và http://x.y/z"],
  ["C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stellar Blade"],
  ["c:/Program Files/Epic Games"],
  ["<thư mục game>\\SB\\Content\\Paks\\~mods"],
  ["%LOCALAPPDATA%\\DuckStation"],
  ["Phiên bản: 0.9.2, tỉ lệ 16:9"],
  [""],
])("không báo nhầm trong %j", (text) => {
  expect(findLocalPath(text)).toBeNull();
});

test("đường dẫn cấm đứng sau một đường dẫn được phép vẫn bị thấy", () => {
  expect(findLocalPath("C:\\Program Files\\Steam rồi D:\\Games\\X")).toBe("D:\\Games\\X");
});
