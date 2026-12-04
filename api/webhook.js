const crypto = require("crypto");

const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || "8107143575";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LICENSE_SECRET = "GBP-Eraser-2026-LicSalt##9f83ka";
const GCASH_NUMBER = "09270613269";
const APP_DOWNLOAD_URL =
  "https://www.mediafire.com/file/f4x94zzu77glkwt/GB-Passcode-Eraser-v2.6.apk/file";

// In-memory store ng mga na-activate na device (para sa mabilis na testing/demo)
const activationLogs = [];

async function sendMessage(chatId, text) {
  await fetch(`${TELEGRAM_API}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
    }),
  });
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

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).send("Method Not Allowed");
  }

  if (!TELEGRAM_TOKEN) {
    return res.status(500).send("Bot token is not configured");
  }

  try {
    const message = req.body?.message;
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
        "Available Commands:\n/start - Display the welcome message and app link\n/generate - Initiate activation code generation\n/log - View all activated devices (Admin only)\n/help - Display this command list"
      );
    } else if (text === "/generate") {
      await sendMessage(
        chatId,
        "Kindly provide your Android Device ID (alphanumeric characters and hyphens only, 4 to 80 characters)."
      );
    } else if (text === "/log") {
      if (String(chatId) !== String(ADMIN_CHAT_ID)) {
        await sendMessage(
          chatId,
          "This command is restricted to administrators only."
        );
      } else if (activationLogs.length === 0) {
        await sendMessage(
          chatId,
          "No activated devices have been recorded yet."
        );
      } else {
        const formattedList = activationLogs
          .map(
            (entry, index) =>
              `${index + 1}. Device ID: ${entry.deviceId} | Code: ${entry.activationCode}`
          )
          .join("\n");

        await sendMessage(
          chatId,
          `Activated Devices Log (${activationLogs.length}):\n\n${formattedList}`
        );
      }
    } else {
      const deviceId = text.toUpperCase().replace(/ /g, "");

      if (!/^[A-Z0-9-]{4,80}$/.test(deviceId)) {
        await sendMessage(
          chatId,
          "The Device ID provided is invalid. Please ensure it contains 4 to 80 alphanumeric characters or hyphens, then try again."
        );
      } else {
        const activationCode = generateKey(deviceId);

        const alreadyLogged = activationLogs.some(
          (item) => item.deviceId === deviceId
        );
        if (!alreadyLogged) {
          activationLogs.push({
            deviceId,
            activationCode,
            date: new Date().toISOString(),
          });
        }

        await sendMessage(
          chatId,
          `Your activation code has been successfully generated.\n\nDevice ID:\n${deviceId}\n\nActivation Code:\n${activationCode}\n\nDownload App:\n${APP_DOWNLOAD_URL}\n\nThank you for using our service. For any donations, you may send through GCash: ${GCASH_NUMBER}`
        );
      }
    }

    return res.status(200).send("OK");
  } catch (error) {
    console.error(error);
    return res.status(500).send("Internal Server Error");
  }
};
