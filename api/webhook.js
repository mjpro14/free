const crypto = require("crypto");

const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || "8107143575"; //[span_0](start_span)[span_0](end_span)

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_OWNER = process.env.GITHUB_OWNER;
const GITHUB_REPO = process.env.GITHUB_REPO;
const GITHUB_LOG_PATH = process.env.GITHUB_LOG_PATH || "logs/activated_devices.txt";
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || "main";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LICENSE_SECRET = "GBP-Eraser-2026-LicSalt##9f83ka";
const GCASH_NUMBER = "09270613269";
const GCASH_NAME = "MA*K JO*N M."; //[span_1](start_span)[span_1](end_span)
const PAYMENT_AMOUNT = "40.00"; //[span_2](start_span)[span_2](end_span)
const GCASH_QR_IMAGE_URL = process.env.GCASH_QR_IMAGE_URL || "";

const APP_DOWNLOAD_URL =
  "https://www.mediafire.com/file/f4x94zzu77glkwt/GB-Passcode-Eraser-v2.6.apk/file";

function hasGithubConfig() {
  return Boolean(GITHUB_TOKEN && GITHUB_OWNER && GITHUB_REPO);
}

async function fetchGithubLogFile() {
  if (!hasGithubConfig()) {
    return { content: "", sha: null, missing: true };
  }

  const encodedPath = encodeURIComponent(GITHUB_LOG_PATH).replace(/%2F/g, "/");
  const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodedPath}?ref=${encodeURIComponent(
    GITHUB_BRANCH
  )}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });

  if (res.status === 404) {
    return { content: "", sha: null, missing: false };
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub GET error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const decoded = data.content
    ? Buffer.from(data.content, "base64").toString("utf8")
    : "";

  return {
    content: decoded,
    sha: data.sha || null,
    missing: false,
  };
}

async function writeGithubLogFile(newContent, sha, commitMessage) {
  if (!hasGithubConfig()) return;

  const encodedPath = encodeURIComponent(GITHUB_LOG_PATH).replace(/%2F/g, "/");
  const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodedPath}`;

  const body = {
    message: commitMessage,
    content: Buffer.from(newContent, "utf8").toString("base64"),
    branch: GITHUB_BRANCH,
  };

  if (sha) {
    body.sha = sha;
  }

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub PUT error (${res.status}): ${errText}`);
  }
}

async function appendDeviceToGithubTxt(deviceId, activationCode) {
  const file = await fetchGithubLogFile();
  if (file.missing) return;

  const existingLines = file.content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const alreadyExists = existingLines.some((line) =>
    line.includes(`Device ID: ${deviceId} |`)
  );

  if (alreadyExists) return;

  const timestamp = new Date().toISOString();
  const nextNumber = existingLines.length + 1;
  const newEntry = `${nextNumber}. Device ID: ${deviceId} | Code: ${activationCode} | Date: ${timestamp}`;

  existingLines.push(newEntry);
  const updatedText = existingLines.join("\n") + "\n";

  await writeGithubLogFile(
    updatedText,
    file.sha,
    `Log activated device ${deviceId}`
  );
}

async function sendMessage(chatId, text) {
  const res = await fetch(`${TELEGRAM_API}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Telegram sendMessage error (${res.status}): ${errText}`);
  }
}

async function sendPhoto(chatId, photoUrl, caption = "") {
  const res = await fetch(`${TELEGRAM_API}/sendPhoto`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      photo: photoUrl,
      caption,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Telegram sendPhoto error (${res.status}): ${errText}`);
  }
}

function generateKey(deviceId) {
  const input = `${LICENSE_SECRET}|${deviceId}`;
  const hash = crypto.createHash("sha256").update(input).digest();

  let checkCode = "";

  for (let i = 0; i < 6; i++) {
    let a = hash[i];
    let b = hash[i + 16];
    let value = (a << 8) | b;

    value += i * 0x83;

    checkCode += ALPHABET[value % ALPHABET.length];
  }

  return `GB-${deviceId}-${checkCode}`;
}

async function deliverActivationCode(chatId, deviceId) {
  const activationCode = generateKey(deviceId);

  try {
    await appendDeviceToGithubTxt(deviceId, activationCode);
  } catch (err) {
    console.error("Failed to write GitHub .txt log:", err);
  }

  await sendMessage(
    chatId,
    `Payment verified. Your activation code has been successfully generated.\n\nDevice ID:\n${deviceId}\n\nActivation Code:\n${activationCode}\n\nDownload App:\n${APP_DOWNLOAD_URL}\n\nThank you for using our service. For any donations, you may send through GCash: ${GCASH_NUMBER}`
  );
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).send("Method Not Allowed");
  }

  if (!TELEGRAM_TOKEN) {
    return res.status(500).send("Bot token is not configured");
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const message = body?.message;
    if (!message?.text) return res.status(200).send("OK");

    const chatId = message.chat.id;
    const text = message.text.trim();

    if (text === "/start") {
      await sendMessage(
        chatId,
        `Good day. Welcome to the GB Eraser License Activation Service.\n\nDownload App:\n${APP_DOWNLOAD_URL}\n\nPlease send /generate to initiate activation code generation, or /help to view available commands.`
      );
    } else if (text === "/help") {
      await sendMessage(
        chatId,
        "Available Commands:\n/start - Display the welcome message and app link\n/generate - Initiate activation code generation\n/log - View activated devices from GitHub .txt (Admin only)\n/help - Display this command list"
      );
    } else if (text === "/generate") {
      await sendMessage(
        chatId,
        "Kindly provide your Android Device ID (alphanumeric characters and hyphens only, 4 to 80 characters)."
      );
    } else if (text.startsWith("/approve")) {
      if (String(chatId) !== String(ADMIN_CHAT_ID)) {
        await sendMessage(
          chatId,
          "This command is restricted to administrators only."
        );
      } else {
        const parts = text.split(/\s+/);
        const targetChatId = parts[1];
        const targetDeviceId = parts[2]?.toUpperCase();

        if (!targetChatId || !targetDeviceId) {
          await sendMessage(
            chatId,
            "Usage: /approve <ChatID> <DeviceID>\nExample: /approve 123456789 9A8B7C6D5E4F"
          );
        } else {
          await deliverActivationCode(targetChatId, targetDeviceId);
          await sendMessage(
            chatId,
            `Approved and sent activation code for Device ID: ${targetDeviceId} to Chat ID: ${targetChatId}.`
          );
        }
      }
    } else if (text === "/log") {
      if (String(chatId) !== String(ADMIN_CHAT_ID)) {
        await sendMessage(
          chatId,
          "This command is restricted to administrators only."
        );
      } else if (!hasGithubConfig()) {
        await sendMessage(
          chatId,
          "GitHub storage is not configured yet. Please set GITHUB_TOKEN, GITHUB_OWNER, and GITHUB_REPO."
        );
      } else {
        const file = await fetchGithubLogFile();
        const trimmed = file.content.trim();

        if (!trimmed) {
          await sendMessage(
            chatId,
            "No activated devices have been recorded yet in the GitHub .txt file."
          );
        } else {
          await sendMessage(
            chatId,
            `Activated Devices (${GITHUB_LOG_PATH}):\n\n${trimmed}`
          );
        }
      }
    } else {
      const deviceId = text.toUpperCase().replace(/ /g, "");

      if (!/^[A-Z0-9-]{4,80}$/.test(deviceId)) {
        await sendMessage(
          chatId,
          "The Device ID provided is invalid. Please ensure it contains 4 to 80 alphanumeric characters or hyphens, then try again."
        );
      } else {
        const paymentInstructions =
          `Device ID received: ${deviceId}\n\n` +
          `To proceed with activation, please pay ₱${PAYMENT_AMOUNT} via GCash (QR or Manual Send):\n` +
          `GCash Number: ${GCASH_NUMBER}\n` +
          `Account Name: ${GCASH_NAME}\n` +
          `Amount: ₱${PAYMENT_AMOUNT}\n\n` +
          `After sending payment, please send your Reference Number or payment proof to the administrator along with your Chat ID (${chatId}) and Device ID (${deviceId}).`; //[span_3](start_span)[span_3](end_span)

        if (GCASH_QR_IMAGE_URL) {
          await sendPhoto(chatId, GCASH_QR_IMAGE_URL, paymentInstructions);
        } else {
          await sendMessage(chatId, paymentInstructions);
        }

        if (ADMIN_CHAT_ID && ADMIN_CHAT_ID !== "YOUR_ADMIN_CHAT_ID") {
          await sendMessage(
            ADMIN_CHAT_ID,
            `New Activation Request:\nUser Chat ID: ${chatId}\nDevice ID: ${deviceId}\n\nOnce payment is verified on GCash (${GCASH_NUMBER}), send:\n/approve ${chatId} ${deviceId}`
          );
        }
      }
    }

    return res.status(200).send("OK");
  } catch (error) {
    console.error("Webhook error:", error);
    return res.status(500).send("Internal Server Error");
  }
};
