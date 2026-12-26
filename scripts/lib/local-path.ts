/** Đường dẫn ổ đĩa Windows (D:\..., E:/...). Chữ cái đứng ngay sau chữ khác (như "https:/") không tính. */
const DRIVE_PATH = /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s,;`"'<>()|]*/g;
/** Nơi cài mặc định, giống nhau trên mọi máy: được phép xuất hiện trong hướng dẫn. */
const SHARED_PATH = /^c:[\\/]+program files\b/i;

/** Đường dẫn đầu tiên chỉ có trên máy người viết (repo công khai nên không được lộ), hoặc null. */
export function findLocalPath(text: string): string | null {
  for (const m of text.matchAll(DRIVE_PATH)) {
    if (!SHARED_PATH.test(text.slice(m.index))) return m[0];
  }
  return null;
}
