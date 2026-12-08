/**
 * A time within the next few days, for a sentence: "3:40 pm", "3:40 pm
 * tomorrow" or "3:40 pm on Thursday". The time itself never breaks across two
 * lines.
 */
export function soonTime(iso: string, now = new Date()): string {
  const when = new Date(iso);
  const time = when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/ /g, "\u00a0");
  if (when.toDateString() === now.toDateString()) return time;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (when.toDateString() === tomorrow.toDateString()) return `${time} tomorrow`;
  return `${time} on ${when.toLocaleDateString(undefined, { weekday: "long" })}`;
}
