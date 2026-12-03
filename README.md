# TalentChater

A Telegram bot that registers people for job, livelihood and assistance programs. People sign up through a guided form; admins get each new registration in Telegram and can download them all as a spreadsheet. Optionally, with a Claude API key, it also chats freely using Claude.

## What users see

`/start` shows the main menu:

- **📝 Register:** a step-by-step form with buttons.
  1. Personal details: full name, age, mobile number. People under 18 can't register. The mobile number is optional; they can tap "Share my number" or type it.
  2. Location: region (buttons), province, city/municipality, barangay. NCR fills in Metro Manila automatically.
  3. Background: education, employment status, skills, experience.
  4. Support needs, as many as apply: employment, freelance / temporary work, financial assistance, business / livelihood, education / training, other.
  5. Follow-up questions for the needs they picked. For example, desired salary for employment, or household income and dependents for financial help.
  6. A summary to check, then Submit.
- **👤 My Profile:** shows the saved registration, with buttons to update or delete it.
- **💼 Explore Opportunity:** for registered users, a button that opens the community channel (`@dogs_community`, set with `EXPLORE_COMMUNITY`). People who haven't registered are asked to register first. The bot only decides who it shows the link to: a public channel can still be found in Telegram search by anyone.
- **📞 Contact Admin:** the person types a message and the bot passes it to the admins.

Optional questions have a Skip button. `/cancel` stops at any time.

## What admins get

- A Telegram message for every new or updated registration, and when someone deletes theirs.
- Contact Admin messages. **Reply** to any of these bot messages and your reply goes to that user.
- `/export`: all registrations as a CSV file that opens in Excel or Google Sheets.

Set admins with `ADMIN_IDS` in `.env`. To find your ID, send `/myid` to the bot. Each admin must open the bot and press Start once, or Telegram won't let the bot message them.

## Setup

1. **Create the bot:** in Telegram, open **@BotFather**, send `/newbot`, and copy the token. Bot usernames must end in `bot`.
2. **Configure:**

   ```powershell
   Copy-Item .env.example .env
   ```

   ```powershell
   notepad .env
   ```

   Fill in `TELEGRAM_BOT_TOKEN`, `ADMIN_IDS` and `MONGODB_URI` (see [Where the data is](#where-the-data-is)). `ANTHROPIC_API_KEY` is optional and only needed for AI chat.
3. **Run:**

   ```powershell
   npm.cmd start
   ```

   (`npm start` also works if PowerShell allows scripts on your PC.) You should see `@YourBotName is online`. Press `Ctrl+C` to stop it.

The bot only runs while that window is open. To keep it online 24/7, run it on an always-on machine or a small cloud server with Node.js 23.6 or newer.

## Where the data is

**Registrations** go into **MongoDB** when `MONGODB_URI` is set:

- database `talentchater` (change it with `MONGODB_DB`), collection `registrations`;
- one document per person: `_id` is their Telegram user ID, and their form answers are under `answers`.

To look at them, open **MongoDB Compass**, connect to `mongodb://localhost:27017`, then open `talentchater` › `registrations`. Admins can also send `/export` to the bot for a spreadsheet.

Without `MONGODB_URI`, registrations are saved as `data/profiles/<telegram-id>.json` instead. When you switch to MongoDB, the bot copies those files into MongoDB on its next start and moves them to `data/profiles-imported/`. Once you've checked the data in Compass, you can delete that folder.

AI chat memory stays in `data/chats/`.

Registrations hold people's personal information, so keep the database and the `data` folder private, and back them up. MongoDB on this PC only accepts connections from this PC.

### Installing MongoDB on Windows

```powershell
winget install --id MongoDB.Server --exact --source winget
```

```powershell
winget install --id MongoDB.Compass.Community --exact --source winget
```

MongoDB installs as a Windows service named `MongoDB` that starts with Windows. Then set `MONGODB_URI=mongodb://localhost:27017` in `.env`.

## Changing the questions

All questions, options and follow-ups live in [src/registration/questions.ts](src/registration/questions.ts). In that file you can:

- edit the wording or the options;
- mark a question `optional: true`;
- change which needs trigger a follow-up (`when: ifNeeds(...)`).

Restart the bot after editing. Don't rename a question's `id` once people have registered, because saved answers are stored under it.

## Settings (`.env`)

| Variable               | Meaning |
| ---------------------- | ------- |
| `TELEGRAM_BOT_TOKEN`   | Required. From @BotFather. |
| `ADMIN_IDS`            | Admin Telegram user IDs, comma-separated. |
| `MONGODB_URI`          | Where registrations are saved, for example `mongodb://localhost:27017`. Leave it empty to use JSON files. |
| `MONGODB_DB`           | MongoDB database name. Default `talentchater`. |
| `EXPLORE_COMMUNITY`    | Where Explore Opportunity sends registered users: `@username`, a `t.me` link, or a private invite link. Default `@dogs_community`. |
| `ANTHROPIC_API_KEY`    | Optional. Turns on AI chat for messages outside the menu. |
| `ALLOWED_USER_IDS`     | Optional. Only these users (plus admins) can use the bot. Leave empty for a public bot. |
| `CLAUDE_MODEL`, `CLAUDE_EFFORT`, `MAX_HISTORY_MESSAGES` | AI chat tuning. |

## Code layout

- [src/bot.ts](src/bot.ts): startup and handler order.
- [src/registration/](src/registration/): the registration feature.
  - [questions.ts](src/registration/questions.ts): the form.
  - [flow.ts](src/registration/flow.ts): the step-by-step logic, with no Telegram code.
  - [telegram.ts](src/registration/telegram.ts): menus, buttons, admin tools.
  - [mongo-profiles.ts](src/registration/mongo-profiles.ts): saving registrations in MongoDB.
  - [profiles.ts](src/registration/profiles.ts): the profile format, and the JSON-file fallback.
  - [summary.ts](src/registration/summary.ts): summaries and the CSV export.
- [src/chat.ts](src/chat.ts) and [src/claude.ts](src/claude.ts): optional AI chat.

## Development

```powershell
npm.cmd test
```

The MongoDB tests are skipped unless `MONGODB_TEST_URI` is set. They use a throwaway database and drop it afterwards:

```powershell
$env:MONGODB_TEST_URI = "mongodb://localhost:27017"; npm.cmd test
```

```powershell
npm.cmd run typecheck
```

```powershell
npm.cmd run dev
```

`npm.cmd run dev` restarts the bot whenever a file changes.
