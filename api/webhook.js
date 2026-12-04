
const crypto = require("crypto");

const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LICENSE_SECRET = "GBP-Eraser-2026-LicSalt##9f83ka";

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
        "Welcome to GB Eraser Bot Activator!\n\nSend /generate to begin."
      );
    } else if (text === "/help") {
      await sendMessage(
        chatId,
        "Commands:\n/start - Start bot\n/generate - Generate license\n/help - Help"
      );
    } else if (text === "/generate") {
      await sendMessage(chatId, "Please send your Android Device ID.");
    } else {
      const deviceId = text.toUpperCase().replace(/ /g, "");

      if (!/^[A-Z0-9-]{4,80}$/.test(deviceId)) {
        await sendMessage(chatId, "Invalid Device ID. Please try again.");
      } else {
        const licenseKey = generateKey(deviceId);

        await sendMessage(
          chatId,
          `Device ID:\n${deviceId}\n\nLicense Key:\n${licenseKey}`
        );
      }
    }

    return res.status(200).send("OK");
  } catch (error) {
    console.error(error);
    return res.status(500).send("Internal Server Error");
  }
};
