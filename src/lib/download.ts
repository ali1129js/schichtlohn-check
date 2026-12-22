export function paySummaryFilename(month: string): string {
  const clean = month.trim();
  if (/^\d{4}-\d{2}$/.test(clean)) {
    return `schichtlohn-${clean}.md`;
  }
  return "schichtlohn-summary.md";
}

export function buildMarkdownBlob(markdown: string): Blob {
  return new Blob([markdown], { type: "text/markdown;charset=utf-8" });
}

export function downloadPaySummaryMarkdown(month: string, markdown: string): string {
  const filename = paySummaryFilename(month);
  if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) {
    return filename;
  }
  const blob = buildMarkdownBlob(markdown);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
  return filename;
}
