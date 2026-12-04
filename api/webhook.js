const crypto = require("crypto");

const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || "8107143575";[span_5](start_span)[span_5](end_span)

const UPSTASH_REDIS_REST_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_REDIS_REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const LOGS_KEY = "gb_eraser:activation_logs";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LICENSE_SECRET = "GBP-Eraser-2026-LicSalt##9f83ka";
const GCASH_NUMBER = "09270613269";
const GCASH_NAME = "MA*K JO*N M.";[span_6](start_span)[span_6](end_span)
const PAYMENT_AMOUNT = "40.00";[span_7](start_span)[span_7](end_span)

// Opsyonal: ilagay dito ang public URL ng na-crop na QR image kung gusto mong i-send din ng bot ang photo
const GCASH_QR_IMAGE_URL = process.env.GCASH_QR_IMAGE_URL || "https://github.com/mjpro14/free/blob/main/IMG_20261205_010859.png";

const APP_DOWNLOAD_URL =
  "https://www.mediafire.com/file/f4x94zzu77glkwt/GB-Passcode-Eraser-v2.6.apk/file";

const memoryLogs = [];

async function redisCommand(command) {
  if (!UPSTASH_REDIS_REST_URL || !UPSTASH_REDIS_REST_TOKEN) return null;

  const response = await fetch(UPSTASH_REDIS_REST_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
  });

  if (!response.ok) {
    throw new Error(`Upstash Redis error: ${response.status}`);
  }

  const data = await response.json();
  return data.result;
}

async function getActivationLogs() {
  if (UPSTASH_REDIS_REST_URL && UPSTASH_REDIS_REST_TOKEN) {
    const raw = await redisCommand(["GET", LOGS_KEY]);
    if (!raw) return [];
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  }
  return memoryLogs;
}

async function saveActivationLogs(logs) {
  if (UPSTASH_REDIS_REST_URL && UPSTASH_REDIS_REST_TOKEN) {
    await redisCommand(["SET", LOGS_KEY, JSON.stringify(logs)]);
  } else {
    memoryLogs.length = 0;
    memoryLogs.push(...logs);
  }
}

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

async function sendPhoto(chatId, photoUrl, caption = "") {
  await fetch(`${TELEGRAM_API}/sendPhoto`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      photo: photoUrl,
      caption,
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

async function deliverActivationCode(chatId, deviceId) {
  const activationCode = generateKey(deviceId);
  const activationLogs = await getActivationLogs();

  const alreadyLogged = activationLogs.some(
    (item) => item.deviceId === deviceId
  );

  if (!alreadyLogged) {
    activationLogs.push({
      deviceId,
      activationCode,
      date: new Date().toISOString(),
    });
    await saveActivationLogs(activationLogs);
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
      } else {
        const activationLogs = await getActivationLogs();

        if (activationLogs.length === 0) {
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
          `After sending payment, please send your Reference Number or payment proof to the administrator along with your Chat ID (${chatId}) and Device ID (${deviceId}).`;[span_8](start_span)[span_8](end_span)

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
    console.error(error);
    return res.status(500).send("Internal Server Error");
  }
};
