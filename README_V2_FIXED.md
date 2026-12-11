# GB Passcode Eraser Telegram Bot — V2 persistence/admin notification fix

## What changed

- Pending activation requests are loaded from and saved to `logs/pending_requests.json` in the configured GitHub repository. This prevents the Device ID / payment state from depending only on one Vercel serverless instance.
- Payment screenshot admin notification tries `sendPhoto` first and falls back to a text report if Telegram rejects photo delivery.
- If both admin notification attempts fail, the customer receives a visible support/error message and the Vercel function logs the Telegram error.
- Added admin-only `/testadmin` command to confirm the configured admin chat and GitHub persistence configuration.
- Payment screenshots are analyzed by OpenAI Vision (instead of local Tesseract OCR). The AI extracts visible receipt details and flags unclear images for manual review.
- AI analysis is screening only; it never approves a payment or proves that funds were received. Admin must verify the actual transaction in the receiving account before approving.
- If the OpenAI key is missing, the API times out, or the response is unclear, the request is sent to manual admin review.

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
- `OPENAI_API_KEY` — secret API key from your OpenAI Platform account. Keep it server-side in Vercel; never put it in `index.html` or expose it to the browser.
- `OPENAI_VISION_MODEL` — optional; defaults to `gpt-5.4-mini`.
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
- OpenAI Vision extraction is best-effort and may fail on compressed/cropped screenshots or misread details. Admin approval remains required. The AI cannot detect whether a screenshot has actually resulted in funds reaching your account.
- No live Telegram, Vercel, GitHub, or real-payment test was performed from this build environment. Run the deployment checks above before using it with customers.


## OpenAI Vision privacy and cost

When a customer submits a payment screenshot, the server sends that image to the OpenAI API for analysis. This uses your OpenAI API account and may incur image-input usage charges. Do not enable this feature unless your customer-facing payment flow informs customers that submitted screenshots are processed by an external AI service. The API key remains on the Vercel server and must never be exposed to the browser.
