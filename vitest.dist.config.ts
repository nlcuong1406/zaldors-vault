import { defineConfig } from "vitest/config";

// Kiểm trang đã dựng. Tách khỏi `npm test` vì cần có dist/ mới nhất.
export default defineConfig({
  test: { include: ["tests/built/**/*.dist.ts"] },
});
