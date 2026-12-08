import test from "node:test";
import assert from "node:assert/strict";
import { stationaryStep, type Reading, type StationaryAlert, type StationaryState } from "@/lib/dist/stationary";

const T0 = Date.parse("2026-12-08T09:00:00.000Z");
/** One degree of latitude is about 111 km: metres north of the shop. */
const north = (m: number) => 31.5 + m / 111_195;
const fix = (sec: number, meters = 0, accuracy: number | null = 10): Reading => ({ at: new Date(T0 + sec * 1000).toISOString(), lat: north(meters), lng: 74.3, accuracy });

function run(readings: Reading[]) {
  let state: StationaryState | null = null;
  const alerts: StationaryAlert[] = [];
  for (const r of readings) {
    const step = stationaryStep(state, r);
    state = step.state;
    if (step.alert) alerts.push(step.alert);
  }
  return { state, alerts };
}
/** Every 30 s from `from` to `to` (inclusive) at the same place. */
const stay = (from: number, to: number, meters = 0, accuracy = 10) => Array.from({ length: (to - from) / 30 + 1 }, (_, i) => fix(from + i * 30, meters, accuracy));

test("alerts once after five continuous minutes, not before", () => {
  assert.equal(run(stay(0, 270)).alerts.length, 0);
  const { alerts } = run(stay(0, 900));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].seconds, 300);
  assert.equal(alerts[0].since, new Date(T0).toISOString());
});

test("one jump of GPS drift does not restart the five minutes", () => {
  const readings = stay(0, 330);
  readings[5] = fix(150, 400);
  assert.equal(run(readings).alerts.length, 1);
});

test("small drift inside the reading's own error is not movement", () => {
  const readings = stay(0, 330).map((r, i) => (i % 2 ? fix(i * 30, 70, 40) : r));
  assert.equal(run(readings).alerts.length, 1);
});

test("a salesman who keeps walking is never reported", () => {
  const walking = Array.from({ length: 40 }, (_, i) => fix(i * 30, i * 40));
  assert.equal(run(walking).alerts.length, 0);
});

test("poor and unknown accuracy readings say nothing either way", () => {
  const vague = Array.from({ length: 21 }, (_, i) => fix(i * 30, 0, i % 2 ? null : 500));
  assert.equal(run(vague).alerts.length, 0);
  // Mixed into a real stay they neither reset it nor add to it.
  const mixed = [...stay(0, 300), fix(75, 900, 800)].sort((a, b) => a.at.localeCompare(b.at));
  assert.equal(run(mixed).alerts.length, 1);
});

test("two readings elsewhere confirm movement, and the next stay is reported afresh", () => {
  const { alerts } = run([...stay(0, 330), fix(360, 600), fix(390, 600), ...stay(420, 720, 600)]);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[1].since, new Date(T0 + 360_000).toISOString());
});

test("a long silence is not counted as standing still", () => {
  assert.equal(run([...stay(0, 120), ...stay(600, 840)]).alerts.length, 0);
  assert.equal(run([...stay(0, 120), ...stay(600, 900)]).alerts.length, 1);
});

test("the same stay is not reported again after a short silence", () => {
  assert.equal(run([...stay(0, 330), ...stay(900, 1500)]).alerts.length, 1);
});

test("repeated and out-of-order readings are ignored", () => {
  const once = stay(0, 330);
  const { alerts } = run([...once, ...once]);
  assert.equal(alerts.length, 1);
  assert.equal(run(Array.from({ length: 20 }, () => fix(0))).alerts.length, 0);
});
