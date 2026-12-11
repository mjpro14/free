# GB Passcode Eraser Telegram Bot — V2 persistence/admin notification fix

## What changed

- Pending activation requests are loaded from and saved to `logs/pending_requests.json` in the configured GitHub repository. This prevents the Device ID / payment state from depending only on one Vercel serverless instance.
- Payment screenshot admin notification tries `sendPhoto` first and falls back to a text report if Telegram rejects photo delivery.
- If both admin notification attempts fail, the customer receives a visible support/error message and the Vercel function logs the Telegram error.
- Added admin-only `/testadmin` command to confirm the configured admin chat and GitHub persistence configuration.
- Existing OCR, approval/rejection, license format, GitHub activation log, and chat relay are retained.

## Required Vercel environment variables

Set these under Project → Settings → Environment Variables, then redeploy:

- `TELEGRAM_BOT_TOKEN` — BotFather token.
- `ADMIN_CHAT_ID` — the numeric Telegram **private chat ID** of the admin account that has already opened the bot and sent `/start`.
- `GITHUB_TOKEN` — GitHub token with Contents read/write access to the target repository.
- `GITHUB_OWNER` — repository owner (defaults to `mjpro14`).
- `GITHUB_REPO` — repository name (required).
- `GITHUB_BRANCH` — branch (defaults to `main`).
- `GITHUB_PENDING_PATH` — optional; defaults to `logs/pending_requests.json`.
- `GITHUB_LOG_PATH` — optional; defaults to `logs/activated_devices.txt`.
- `GITHUB_USERS_PATH` — optional; defaults to `logs/users.txt`.
- `LICENSE_SECRET` — keep the exact legacy secret if existing app licenses depend on it. Do not rotate without updating the app's matching validation logic.

Do not commit `.env` or bot tokens to GitHub.

## Deployment / troubleshooting

1. Deploy this project to Vercel.
2. Set the Telegram webhook to `https://YOUR-DOMAIN.vercel.app/api/webhook` using Telegram's `setWebhook` API.
3. Open the bot from the admin Telegram account and send `/start` once. Telegram bots cannot initiate a private chat before the user starts them.
4. In the admin chat, send `/testadmin`. If it does not answer, verify `TELEGRAM_BOT_TOKEN`, webhook URL, and `ADMIN_CHAT_ID`.
5. Send `/generate` from a test user, provide a Device ID, then upload a screenshot. Confirm that `logs/pending_requests.json` is created/updated in GitHub and that the admin receives the report.
6. Approve only after checking the actual incoming payment in the receiving account. OCR and screenshot appearance are not proof of funds received.

## Important notes

- GitHub Contents API is used as lightweight persistence. It is not a transactional database; simultaneous writes can conflict. For high-volume production use, replace it with a database/KV store that supports atomic updates.
- OCR extraction is best-effort and may fail on compressed/cropped screenshots. Admin approval remains required.
- No live Telegram, Vercel, GitHub, or real-payment test was performed from this build environment. Run the deployment checks above before using it with customers.
