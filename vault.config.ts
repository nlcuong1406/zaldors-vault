export default {
  siteName: "Zaldor's Vault",
  credit: "Zaldor (Vergilize)",
  repo: "nlcuong1406/zaldors-vault" as string | null, // "chu-so-huu/ten-repo"
  giscus: null as { repoId: string; category: string; categoryId: string } | null,
  donate: null as { label: string; url: string } | null,
  /** Dự án VH mà `npm run sync` không đưa lên trang. Onmyoji chỉ dùng công cụ dịch màn hình, không có bản vá. */
  skipProjects: ["onmyoji-steam"] as string[],
};
