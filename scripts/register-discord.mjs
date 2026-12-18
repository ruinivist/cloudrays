/*
 * One-time Discord command registration
 *
 *   shell: application ID + bot token
 *                     |
 *                     v
 *       POST one global command at a time
 *                     |
 *       /chat ------> required prompt, 1-1,000 characters
 *       /study -----> no options
 *       /status ----> no options
 *       /sleep -----> no options
 *       /repo ------> list, or add/sync/remove with owner/repo
 *       /schedule --> show, off, or set with local time and zone
 *
 * This script changes the app's command list. It is not part of the Worker
 * and does not install the app or set its interactions endpoint. Discord
 * uses the application ID to choose which app to update and the bot token
 * to authorize the write. The token is read from the shell, not printed.
 *
 * Review the command names and prompt bounds against discord.ts. The script
 * posts each definition separately, so it does not replace unrelated global
 * commands. It stops at the first failed request; commands registered before
 * that failure stay registered. Re-running it updates the same command names.
 */

// Registration credentials stay in the shell.
const { DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN } = process.env;

if (!/^\d{17,20}$/.test(DISCORD_APPLICATION_ID ?? "") || !DISCORD_BOT_TOKEN) {
  console.error("Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN before registering commands.");
  process.exit(1);
}

// Only /repo list omits the repository name.
const repoOptions = [{
  type: 3,
  name: "repo",
  description: "GitHub repository in owner/repo form",
  required: true,
  min_length: 1,
  max_length: 140,
}];

const commands = [
  {
    name: "chat",
    description: "Ask the study agent a question",
    options: [{
      type: 3,
      name: "prompt",
      description: "Your question",
      required: true,
      min_length: 1,
      max_length: 1000,
    }],
  },
  { name: "study", description: "Practice due study cards" },
  { name: "status", description: "Check the study assistant's DM session" },
  { name: "sleep", description: "Close the study assistant's DM session" },
  {
    name: "schedule",
    description: "Manage daily study reminders",
    options: [
      { type: 1, name: "show", description: "Show the daily reminder schedule" },
      { type: 1, name: "off", description: "Turn off daily reminders" },
      {
        type: 1, name: "set", description: "Set a daily reminder",
        options: [
          { type: 3, name: "time", description: "Local time (HH:mm)", required: true, min_length: 5, max_length: 5 },
          { type: 3, name: "timezone", description: "IANA time zone (e.g. America/New_York)", required: true, max_length: 64 },
        ],
      },
    ],
  },
  {
    name: "repo",
    description: "Manage GitHub repositories for study notes",
    options: [
      { type: 1, name: "add", description: "Import notes from your public or private repository", options: repoOptions },
      { type: 1, name: "list", description: "List registered repositories" },
      { type: 1, name: "sync", description: "Refresh notes from main", options: repoOptions },
      { type: 1, name: "remove", description: "Remove a repository and its notes", options: repoOptions },
    ],
  },
];

// Upsert these commands without replacing unrelated commands.
for (const command of commands) {
  const reply = await fetch(`https://discord.com/api/v10/applications/${DISCORD_APPLICATION_ID}/commands`, {
    method: "POST",
    headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      ...command,
      contexts: [1], // BOT_DM
      integration_types: [1], // USER_INSTALL
    }),
    signal: AbortSignal.timeout(10_000),
  });

  await reply.body?.cancel();
  if (!reply.ok) throw new Error(`Discord rejected /${command.name} (HTTP ${reply.status}).`);

  console.log(`Registered /${command.name}`);
}
