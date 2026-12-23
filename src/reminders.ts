/*
 * Signed command -> versioned SQLite preference -> scheduled daily callback
 * Callback -> rearm -> claim local date -> count due -> Discord DM
 *
 * The fixed-name agent can change owners. Read current credentials at use
 * and recheck the version after scheduling and during DM setup. Claiming
 * before network I/O favors a missed reminder over a duplicate after a crash.
 */
import type { ReminderCommand } from "./discord";
import { sendReminder } from "./reminder-dm";
import { nextReminder, reminderDay } from "./reminder-time";
import { dueCount } from "./study/review";

type Reminder = { owner: string; version: string; time: string; zone: string; job: string; next: number };
export type ReminderJob = { version: string; at: number };
type ReminderEnv = { DISCORD_OWNER_ID?: string; DISCORD_BOT_TOKEN?: string; STUDY_DB: D1Database };

export class Reminders {
  /** Initialize owner preferences and daily claims independently of chat. */
  constructor(
    private readonly sql: SqlStorage,
    private readonly env: () => ReminderEnv,
    private readonly schedule: (job: ReminderJob) => Promise<{ id: string }>,
    private readonly cancel: (id: string | undefined, runId: string) => Promise<void>,
  ) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS reminder (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1), owner TEXT NOT NULL, version TEXT NOT NULL,
        time TEXT NOT NULL, zone TEXT NOT NULL, job TEXT NOT NULL, next INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reminder_days (
        owner TEXT NOT NULL, day TEXT NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY (owner, day)
      );
    `);
  }

  /** An absent row or an empty job means off. Retain the version across opt-out. */
  current(): Reminder | undefined {
    return this.sql.exec<Reminder>("SELECT * FROM reminder WHERE owner = ?", this.env().DISCORD_OWNER_ID ?? "").toArray()[0];
  }

  /** Moving the check later or opting back in cannot reopen a completed local date. */
  #nextCheck(owner: string, time: string, zone: string, now: number) {
    let next = nextReminder(time, zone, now);
    const sql = this.sql;
    while (sql.exec("SELECT 1 FROM reminder_days WHERE owner = ? AND day = ?", owner, reminderDay(zone, next)).toArray().length) {
      next = nextReminder(time, zone, next);
    }
    return next;
  }

  /** Share one readout between /schedule show and /status. */
  status(row = this.current()) {
    if (!row?.job) return "Reminders: off. Use /schedule set to enable.";
    const next = row.next < Date.now() - 300_000 ? "overdue; use /schedule set to reset" : `<t:${row.next / 1000}:F>`;
    return `Reminders: ${row.time} ${row.zone}. Next check: ${next}.`;
  }

  /** Publish a new job before retiring the old one. A newer signed command always wins. */
  async command(command: ReminderCommand, version: string, expiresAt: number, runId: string, owner: string) {
    if (!owner || owner !== this.env().DISCORD_OWNER_ID) return "The configured owner changed. Send the command again.";
    if (command.schedule === "show") return this.status();
    const stale = "Schedule command expired or superseded. Check /schedule show.";
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt || BigInt(version) <= BigInt(this.current()?.version ?? 0)) return stale;

    let time = "", zone = "", job = "", next = 0;
    if (command.schedule === "set") {
      if (!this.env().DISCORD_BOT_TOKEN) return "Reminders need a bot token.";
      time = command.time;
      zone = command.timezone;
      try {
        next = this.#nextCheck(owner, time, zone, Date.now());
      } catch {
        return "Use a 24-hour time and an IANA time zone, for example 19:00 and Asia/Kolkata.";
      }
      try {
        job = (await this.schedule({ version, at: next })).id;
      } catch {
        console.warn({ event: "reminder.schedule_failed", runId });
        return "Could not schedule reminders. Your previous setting is unchanged.";
      }
    }

    const previous = this.sql.exec<Reminder>("SELECT * FROM reminder").toArray()[0];
    if (owner !== this.env().DISCORD_OWNER_ID || Date.now() > expiresAt || BigInt(version) <= BigInt(previous?.version ?? 0)) {
      await this.cancel(job, runId);
      return stale;
    }
    this.sql.exec("INSERT OR REPLACE INTO reminder VALUES (1, ?, ?, ?, ?, ?, ?)", owner, version, time, zone, job, next);
    console.log({ event: "reminder.changed", runId, next, enabled: !!job });
    await this.cancel(previous?.job, runId);
    return this.status();
  }

  /** Rearm before Discord I/O, even on empty days and when DMs are blocked. */
  async deliver({ version, at }: ReminderJob) {
    const row = this.current();
    const now = Date.now();
    if (!row?.job || row.version !== version || row.next !== at || now < at) return;

    const runId = crypto.randomUUID();
    const next = this.#nextCheck(row.owner, row.time, row.zone, now);
    const job = await this.schedule({ version, at: next });
    const sql = this.sql;
    const changed = sql.exec("UPDATE reminder SET job = ?, next = ? WHERE owner = ? AND version = ? AND next = ?",
      job.id, next, this.env().DISCORD_OWNER_ID ?? "", version, at);
    if (!changed.rowsWritten) {
      await this.cancel(job.id, runId);
      return;
    }

    // A delayed alarm catches up only for today, and only after today's local check time.
    const day = reminderDay(row.zone, now);
    if (reminderDay(row.zone, next) === day || reminderDay(row.zone, Date.now()) !== day) return;
    if (!sql.exec("INSERT OR IGNORE INTO reminder_days VALUES (?, ?, 'pending')", row.owner, day).rowsWritten) return;
    const count = await dueCount(this.env().STUDY_DB);
    console.log({ event: "reminder.check", runId, day, count, next });
    const token = this.env().DISCORD_BOT_TOKEN;
    const outcome = !count ? "empty" : token ? await sendReminder(token, row.owner, day, count, async () =>
      await dueCount(this.env().STUDY_DB) > 0 && this.current()?.version === version && reminderDay(row.zone, Date.now()) === day,
    ) : "failed";
    sql.exec("UPDATE reminder_days SET outcome = ? WHERE owner = ? AND day = ?", outcome, row.owner, day);
    console.log({ event: "reminder.delivery", runId, day, outcome });
  }
}
