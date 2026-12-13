/*
 * Local schedule -> absolute UTC minute
 *   ordinary day | fractional offsets | missing and repeated hours
 * Tests pin instants so the host time zone and test clock do not matter.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { nextReminder, reminderDay } from "../src/reminder-time.ts";

test("daily checks use local dates and advance strictly past the current minute", () => {
  const now = Date.parse("2026-12-31T18:29:59Z");
  assert.equal(reminderDay("Asia/Kolkata", now), "2026-12-31");
  const midnight = nextReminder("00:00", "Asia/Kolkata", now);
  assert.equal(midnight, now + 1000);
  assert.equal(reminderDay("Asia/Kolkata", midnight), "2027-01-01");
  assert.equal(nextReminder("00:00", "Asia/Kolkata", midnight), midnight + 86400000);
  assert.equal(nextReminder("00:00", "Asia/Kathmandu", now), Date.parse("2027-01-01T18:15:00Z"));
  for (const [time, zone] of [["25:00", "UTC"], ["12:60", "UTC"], ["12:00", "+05:00"], ["12:00", "Bad/Zone"]]) {
    assert.throws(() => nextReminder(time, zone, now), RangeError);
  }
});

test("spring gaps use the first valid minute; fall folds use only the first occurrence", () => {
  const zone = "America/New_York";
  const spring = nextReminder("02:30", zone, Date.parse("2026-03-08T05:00:00Z"));
  assert.equal(spring, Date.parse("2026-03-08T07:00:00Z"));
  assert.equal(nextReminder("02:30", zone, spring), Date.parse("2026-03-09T06:30:00Z"));
  const fall = nextReminder("01:30", zone, Date.parse("2026-11-01T04:00:00Z"));
  assert.equal(fall, Date.parse("2026-11-01T05:30:00Z"));
  assert.equal(nextReminder("01:30", zone, fall + 45 * 60_000), Date.parse("2026-11-02T06:30:00Z"));
});
