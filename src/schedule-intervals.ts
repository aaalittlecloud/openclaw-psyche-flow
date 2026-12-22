import { timeInZone, currentActivity, type ScheduleItem } from './schedule.js';
import { activityPlan, DEFAULT_DRIFT_SLOPE_FACTOR } from './bridge/activity.js';
import type { RateInterval } from './core/index.js';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const LOOKBACK = 28 * DAY;

function minute(text: string): number {
  return Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
}

/** Browser replay consumes these numeric rates, never the original timetable.
 * A sparse conversation may cross midnight and DST in either direction.
 * Work is bounded to four weeks. Older time uses the neutral awake law.
 */
export function scheduleIntervals(
  items: ScheduleItem[], zone: string, from: number, now: number,
): RateInterval[] {
  if (!items.length || !Number.isFinite(from) || from >= now) return [];
  const result: RateInterval[] = [];
  const boundaries = [...new Set(items.flatMap(s => [minute(s.start), minute(s.end)]))].sort((a, b) => a - b);
  const local = (at: number) => {
    const t = timeInZone(at, zone);
    const clock = t.hours * 60 + t.minutes;
    const offset = Date.parse(t.dateISO + 'T00:00Z') / MINUTE + clock - Math.floor(at / MINUTE);
    return { clock, offset };
  };
  let start = Math.max(from, now - LOOKBACK);
  if (start > from) result.push({ until: start, asleep: false, tauWakeFactor: 1, driftFactor: DEFAULT_DRIFT_SLOPE_FACTOR });
  while (start < now) {
    const { clock, offset } = local(start);
    const next = boundaries.find(m => m > clock) ?? 1440;
    const base = Math.floor(start / MINUTE);
    let end = Math.min(now, (base + Math.min(360, next - clock)) * MINUTE);
    // Cut at the first real minute on the new UTC offset and resolve the
    // activity again. A skipped wall hour costs no time, a repeated one counts twice.
    if (Math.floor(end / MINUTE) > base && local(end).offset !== offset) {
      let lo = base, hi = Math.floor(end / MINUTE);
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (local(mid * MINUTE).offset === offset) lo = mid;
        else hi = mid;
      }
      end = hi * MINUTE;
    }
    const active = currentActivity(items, start, zone);
    const plan = active.kind === 'item' ? activityPlan(active.item.kind, active.item.intensity) : null;
    const asleep = plan?.sleepMode === 'asleep';
    const tauWakeFactor = plan?.tauWakeFactor ?? 1;
    const driftFactor = plan?.stimulationFactor ?? DEFAULT_DRIFT_SLOPE_FACTOR;
    const last = result.at(-1);
    if (last && last.asleep === asleep && last.tauWakeFactor === tauWakeFactor && last.driftFactor === driftFactor) {
      last.until = end;
    } else result.push({ until: end, asleep, tauWakeFactor, driftFactor });
    start = end;
  }
  return result;
}
