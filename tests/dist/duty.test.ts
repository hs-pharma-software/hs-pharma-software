/** On-duty readings and the stationary alert (lib/dist/store.ts reportDuty). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeDist } from "./harness.ts";

async function setup() {
  const d = makeDist();
  const t = d.tenant("t1");
  const admin = d.as(t.owner);
  await admin.setup("general");
  const login = t.staff("ali");
  const man = await admin.saveSalesman({ code: "S1", name: "Ali", user_id: login.userId } as never);
  const phone = d.as(login);
  await phone.startSharing("test");
  return { ...d, admin, phone, man, login };
}

/** Readings every 30 s, the newest `newest` seconds old, `meters` north of the shop. */
const stay = (seconds: number, newest = 0, meters = 0, tag = "a") =>
  Array.from({ length: seconds / 30 + 1 }, (_, i) => ({ lat: 31.5 + meters / 111_195, lng: 74.3, accuracy: 10, deviceAt: `${tag}-${i}`, ageSeconds: newest + seconds - i * 30 }));

test("one alert for five minutes in one place, however the readings are sent", async () => {
  const { phone, admin, man } = await setup();
  const all = stay(390);
  const first = await phone.reportDuty(all.slice(0, 6));
  assert.equal(first.alerts.length, 0);
  const second = await phone.reportDuty(all.slice(6));
  assert.equal(second.alerts.length, 1);
  // The same readings again (an answer lost on the way): nothing new.
  const again = await phone.reportDuty(all);
  assert.deepEqual([again.accepted, again.alerts.length], [0, 0]);
  const alerts = await admin.stationaryAlerts();
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].salesmanId, man.id);
  assert.equal(alerts[0].salesman, "Ali");
  assert.ok(alerts[0].seconds >= 300);
});

test("readings kept without internet arrive late and are marked so", async () => {
  const { phone, admin } = await setup();
  await phone.reportDuty(stay(330, 3600));
  const [a] = await admin.stationaryAlerts();
  assert.equal(a.delayed, true);
  assert.ok(Date.now() - Date.parse(a.since) > 3600_000, "placed at the time it happened");
});

test("a new duty session is reported afresh", async () => {
  const { phone, admin } = await setup();
  await phone.reportDuty(stay(330, 600));
  await phone.stopSharing();
  await assert.rejects(phone.reportDuty(stay(30)), /off duty/);
  await phone.startSharing("test");
  await phone.reportDuty(stay(330, 0, 0, "b"));
  assert.equal((await admin.stationaryAlerts()).length, 2);
});

test("only the owner (or a permitted login) of the same business sees alerts", async () => {
  const d = await setup();
  await d.phone.reportDuty(stay(330));
  await assert.rejects(d.phone.stationaryAlerts(), /permission/i);
  const other = d.tenant("t2");
  const admin2 = d.as(other.owner);
  assert.deepEqual(await admin2.stationaryAlerts(), []);
  await assert.rejects(admin2.reportDuty(stay(30)), /salesman/i);
});
