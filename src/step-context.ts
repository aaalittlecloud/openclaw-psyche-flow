/** Per-turn host context: local hour and the active slot as a lawful ActivityPlan. */
import type { ResolvedConfig } from './config.js';
import { currentActivity, localHourInZone, type CurrentActivity } from './schedule.js';
import { activityPlan, isCueOnset, type ActivityPlan } from './bridge/activity.js';
import type { ScheduleItem } from './types.js';

export interface ScheduleContext {
  localHour: number;
  activity: CurrentActivity;
  /** Lawful mapping of the active slot; null when free time. */
  plan: ActivityPlan | null;
  /** True when an entraining slot has just started, so its cue should fire once. */
  cueOnset: boolean;
  /** Stable identity of the active slot, used as the once-per-day cue ledger key. */
  cueKey: string | null;
}

/** Build the facade context for `now` from effective config plus this agent's schedule. */
export function stepContext(cfg: ResolvedConfig, now: number, agentSchedule: ScheduleItem[] = []): ScheduleContext {
  const activity = currentActivity([...cfg.scheduleItems, ...agentSchedule], now, cfg.timezone);
  const localHour = localHourInZone(now, cfg.timezone);
  if (activity.kind === 'free') {
    return { activity, plan: null, cueOnset: false, cueKey: null, localHour };
  }
  const item: ScheduleItem = activity.item;
  const plan = activityPlan(item.kind, item.intensity);
  const cueOnset = plan.zeitgeber !== null && plan.cueIntensity !== 0 && isCueOnset(item.start, localHour);
  return { activity, plan, cueOnset, cueKey: item.id || null, localHour };
}

/** @deprecated Use ScheduleContext. TurnContext in turn.ts also includes resolved config. */
export type TurnContext = ScheduleContext;
