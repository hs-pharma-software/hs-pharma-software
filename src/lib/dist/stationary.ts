/** Has an on-duty salesman stayed in one place for five minutes?
 *
 * Pure: the caller keeps the state of one duty session and feeds it location
 * readings in time order. GPS drifts, so a reading is only "moved" when it is
 * outside the circle even allowing for its own error, and movement is believed
 * after two such readings in a row. A reading too vague to use says nothing. */
import { distanceKm } from "./engine";

export interface StationaryRule {
  /** Staying within this distance of one spot counts as not moving. */
  radiusMeters: number;
  minutes: number;
  /** A reading less accurate than this is ignored. */
  maxAccuracyMeters: number;
  /** With no usable reading for longer than this, the time cannot be called continuous. */
  maxGapSeconds: number;
}

export const DEFAULT_STATIONARY_RULE: StationaryRule = { radiusMeters: 50, minutes: 5, maxAccuracyMeters: 100, maxGapSeconds: 180 };

export interface Reading {
  /** ISO time the reading was taken (not the time it arrived). */
  at: string;
  lat: number;
  lng: number;
  accuracy: number | null;
}

export interface StationaryState {
  /** The spot being measured from. */
  lat: number;
  lng: number;
  accuracy: number;
  /** Start of the unbroken stay. */
  since: string;
  lastAt: string;
  /** Readings inside the circle since `since`. */
  inside: number;
  /** The first of the readings outside the circle, while movement is unconfirmed. */
  leaving: Reading | null;
  /** This stay has had its alert. */
  alerted: boolean;
}

export interface StationaryAlert {
  lat: number;
  lng: number;
  since: string;
  at: string;
  seconds: number;
}

export interface StationaryStep {
  state: StationaryState | null;
  alert: StationaryAlert | null;
}

const seconds = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 1000;

function startAt(r: Reading, since = r.at, alerted = false): StationaryState {
  return { lat: r.lat, lng: r.lng, accuracy: r.accuracy ?? 0, since, lastAt: r.at, inside: 1, leaving: null, alerted };
}

export function stationaryStep(state: StationaryState | null, r: Reading, rule: StationaryRule = DEFAULT_STATIONARY_RULE): StationaryStep {
  const usable = r.accuracy != null && Number.isFinite(r.accuracy) && r.accuracy >= 0 && r.accuracy <= rule.maxAccuracyMeters && Number.isFinite(Date.parse(r.at));
  if (!usable) return { state, alert: null };
  if (!state) return { state: startAt(r), alert: null };
  // A repeated or late reading changes nothing.
  if (seconds(state.lastAt, r.at) <= 0) return { state, alert: null };

  const meters = distanceKm(state, r) * 1000;
  const outside = meters - r.accuracy! > rule.radiusMeters;
  if (seconds(state.lastAt, r.at) > rule.maxGapSeconds) {
    // Nothing is known about the gap: the clock starts again. Back at the same
    // spot, it is still the same stay and is not reported a second time.
    return { state: startAt(r, r.at, !outside && state.alerted), alert: null };
  }

  if (outside) {
    if (!state.leaving) return { state: { ...state, lastAt: r.at, leaving: r }, alert: null };
    return { state: startAt(r, state.leaving.at), alert: null };
  }

  // Inside, or too close to the edge to say: any single step outside was drift.
  const next: StationaryState = { ...state, lastAt: r.at, leaving: null };
  if (meters > rule.radiusMeters) return { state: next, alert: null };
  next.inside += 1;
  // A sharper first fix is a better centre.
  if (r.accuracy! < state.accuracy && seconds(state.since, r.at) <= 60) Object.assign(next, { lat: r.lat, lng: r.lng, accuracy: r.accuracy! });
  const stayed = seconds(next.since, r.at);
  if (next.alerted || next.inside < 3 || stayed < rule.minutes * 60) return { state: next, alert: null };
  next.alerted = true;
  return { state: next, alert: { lat: next.lat, lng: next.lng, since: next.since, at: r.at, seconds: Math.round(stayed) } };
}
