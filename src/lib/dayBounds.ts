/** The day after `day` ("YYYY-MM-DD"), for `date >= day AND date < nextDay(day)`.
 * That finds a day's rows through an index on the date; `substr(date, 1, 10) = day`
 * cannot use one, so the database read every row the business ever saved.
 * Dates are saved as "YYYY-MM-DD" or "YYYY-MM-DD<time>": both sort inside the day. */
export function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
