/** Câu giữ chỗ mà `sync` ghi vào game mới; trang không dùng nó làm mô tả khi chia sẻ link. */
export const NO_TAGLINE = "Chưa có giới thiệu.";

export function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/** Bỏ dấu tiếng Việt (kể cả đ → d), về chữ thường. */
export function foldVietnamese(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

/** UTF-16 (có BOM) hoặc UTF-8 nghiêm ngặt; byte không hợp lệ thì ném lỗi (không đoán bảng mã cũ). */
export function decodeText(buf: Buffer, name: string): string {
  const text = decodeRaw(buf, name);
  if (text.includes("\u0000")) throw new Error(`${name} chứa ký tự NUL (có thể là UTF-16 không BOM)`);
  return text;
}

function decodeRaw(buf: Buffer, name: string): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    const body = buf.subarray(2);
    if (body.length % 2 !== 0) throw new Error(`${name} không phải UTF-16 hợp lệ`);
    return stripBom(body.toString("utf16le"));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2));
    if (body.length % 2 !== 0) throw new Error(`${name} không phải UTF-16 hợp lệ`);
    body.swap16();
    return body.toString("utf16le");
  }
  try {
    return stripBom(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf));
  } catch {
    throw new Error(`${name} không phải UTF-8 hợp lệ`);
  }
}

