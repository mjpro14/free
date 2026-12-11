# GB Passcode Eraser Telegram Bot — V2

## What's new

- Uses Tesseract.js OCR to read English text from Telegram payment screenshots.
- Recognizes common GCash and MariBank/InstaPay receipt layouts, and attempts to extract amount, reference number, date, provider, and recipient mobile number.
- Checks whether the extracted recipient number matches the configured payment number.
- Checks references against the existing activation log and other pending requests.
- Sends the screenshot and OCR findings to the administrator with the existing Approve/Reject buttons.
- Keeps the existing license-generation flow, Telegram commands, chat relay, and GitHub logging.

## Important payment-security limitation

OCR only reads visible text. It cannot prove that money was actually received, and it cannot reliably detect a forged or edited screenshot. This V2 therefore **does not auto-approve a payment based only on an image**. A license is generated after the administrator confirms the transaction in the actual GCash account and presses Approve (or uses the existing admin approval command). True unattended auto-issuance requires a supported payment-gateway transaction webhook/API that confirms a settled payment; a personal GCash screenshot is not such a confirmation.

## Deploy to Vercel

1. Upload/push the contents of this project to the connected Git repository.
2. In Vercel, open Project Settings → Environment Variables.
3. Set the variables below for Production (and Preview if needed).
4. Redeploy after adding/changing environment variables.
5. Set your Telegram bot webhook to `https://YOUR-PROJECT.vercel.app/api/webhook` using Telegram's `setWebhook` method.

## Environment variables

Required for the bot:

- `TELEGRAM_BOT_TOKEN` — Telegram BotFather token.
- `ADMIN_CHAT_ID` — your Telegram numeric chat ID.
- `GITHUB_TOKEN` — GitHub token with Contents read/write access to the repository.
- `GITHUB_OWNER` — GitHub account/organization.
- `GITHUB_REPO` — repository name.

Optional (defaults are retained from the original project):

- `GITHUB_BRANCH` — defaults to `main`.
- `GITHUB_LOG_PATH` — defaults to `logs/activated_devices.txt`.
- `GITHUB_USERS_PATH` — defaults to `logs/users.txt`.
- `GCASH_QR_IMAGE_URL` — public QR image URL.

`LICENSE_SECRET` is supported as an environment variable. **Do not change it unless the app-side license validator is updated to use the exact same secret and algorithm.** The legacy secret fallback is retained in this V2 to avoid unexpectedly invalidating the current app's activation-code compatibility. The old source exposed that value, so plan a coordinated secret rotation in a future app+bot release.

## Local installation

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

`npm start` is provided for local testing; the deployed Vercel endpoint is the serverless handler at `api/webhook.js`.

## OCR behavior

- Supported sample layouts: GCash transfer receipt and MariBank transaction receipt sent to GCash via InstaPay.
- Reference extraction handles references printed with spaces (for example, grouped digits) and MariBank layouts where OCR reads table labels separately from their values.
- Recipient-number matching is only an OCR heuristic and must be checked against the original screenshot/transaction record.

- OCR language: English (`eng`).
- Maximum downloaded screenshot size for OCR: 8 MB.
- If OCR fails or cannot read the reference number, the request is still forwarded to the administrator for manual checking.
- A duplicate reference already in the activation log is blocked from approval.
- OCR-detected amount is displayed to the administrator; it is not treated as proof of payment.

## Existing files retained

- `index.html`
- `api/webhook.js`
- `logs/activated_devices.txt`
- `logs/users.txt`
- `vercel.json`
