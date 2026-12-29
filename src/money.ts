export function parseMoneyToCents(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const text = raw.replace(/\u00a0/g, " ").trim();
  const match = text.match(/-?\$?\s*([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\.([0-9]{2}))?/);
  if (!match) return undefined;
  const dollars = Number((match[1] ?? "0").replace(/,/g, ""));
  const cents = Number(match[2] ?? "0");
  if (!Number.isFinite(dollars) || !Number.isFinite(cents)) return undefined;
  const sign = text.trim().startsWith("-") ? -1 : 1;
  return sign * (dollars * 100 + cents);
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function extractAllMoney(text: string): number[] {
  const matches = text.match(/\$\s*[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{2})|\$\s*[0-9]+(?:\.[0-9]{2})/g) ?? [];
  return matches
    .map((m) => parseMoneyToCents(m))
    .filter((n): n is number => typeof n === "number");
}
