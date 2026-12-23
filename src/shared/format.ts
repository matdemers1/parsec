/** How long something takes: "45m", "7h 57m", "2d 4h". Every duration on screen goes through this. */
export const hours = (h: number) => {
  const min = Math.round(Math.max(0, h) * 60);
  if (min < 60) return `${min}m`;
  if (min < 48 * 60) return min % 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min / 60}h`;
  const whole = Math.round(min / 60);
  return whole % 24 ? `${Math.floor(whole / 24)}d ${whole % 24}h` : `${whole / 24}d`;
};
/** "1 piece", "12 pieces". */
export const pieces = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "piece" : "pieces"}`;
/** A plate's number where its printer is already clear, e.g. '#0042'. Numbers run per printer. */
export const plateNo = (seq: number) => `#${String(seq).padStart(4, "0")}`;
