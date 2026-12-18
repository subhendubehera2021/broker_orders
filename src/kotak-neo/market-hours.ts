export function isAfterMarketHours(now = new Date()): boolean {
  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
  }).format(now);
  if (weekday === "Sat" || weekday === "Sun") return true;

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const hour = Number(parts.find(({ type }) => type === "hour")?.value ?? 0);
  const minute = Number(parts.find(({ type }) => type === "minute")?.value ?? 0);
  const timeMinutes = hour * 60 + minute;

  const marketOpenMinutes = 9 * 60;
  const marketCloseMinutes = 15 * 60 + 30;
  return timeMinutes < marketOpenMinutes || timeMinutes > marketCloseMinutes;
}
