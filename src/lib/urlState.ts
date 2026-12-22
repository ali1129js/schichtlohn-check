const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function parseMonthParam(search: string | undefined | null): string | null {
  if (!search) return null;
  const value = new URLSearchParams(search).get("month");
  return value && MONTH_RE.test(value) ? value : null;
}

export function readMonthFromUrl(fallback: string): string {
  if (typeof window === "undefined" || !window.location) return fallback;
  return parseMonthParam(window.location.search) ?? fallback;
}

export function writeMonthToUrl(month: string): void {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  if (!MONTH_RE.test(month)) return;
  const params = new URLSearchParams(window.location.search);
  params.set("month", month);
  const query = params.toString();
  const next = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", next);
}
