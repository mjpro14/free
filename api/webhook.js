const crypto = require("crypto");

const TELEGRAM_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;
const ADMIN_CHAT_ID = (process.env.ADMIN_CHAT_ID || "8107143575").trim();

const GITHUB_TOKEN = (process.env.GITHUB_TOKEN || "").trim();
const GITHUB_OWNER = (process.env.GITHUB_OWNER || "mjpro14").trim();
const GITHUB_REPO = (process.env.GITHUB_REPO || "").trim();
const GITHUB_LOG_PATH = (process.env.GITHUB_LOG_PATH || "logs/activated_devices.txt").trim();
const GITHUB_USERS_PATH = (process.env.GITHUB_USERS_PATH || "logs/users.txt").trim();
const GITHUB_BRANCH = (process.env.GITHUB_BRANCH || "main").trim();

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LICENSE_SECRET = "GBP-Eraser-2026-LicSalt##9f83ka";
const GCASH_NUMBER = "09270613269";
const GCASH_NAME = "MA*K JO*N M.";
const PAYMENT_AMOUNT = "40.00";
const GCASH_QR_IMAGE_URL = (process.env.GCASH_QR_IMAGE_URL || "").trim();

const APP_DOWNLOAD_URL =
  "https://www.mediafire.com/file/f4x94zzu77glkwt/GB-Passcode-Eraser-v2.6.apk/file";

// In-memory pending requests (chatId -> { step, deviceId, refNo, photoFileId })
const pendingRequests = new Map();

function hasGithubConfig() {
  return Boolean(
    GITHUB_TOKEN.length > 0 &&
      GITHUB_OWNER.length > 0 &&
      GITHUB_REPO.length > 0
  );
}

// Generic GitHub file fetcher
async function fetchGithubFile(filePath) {
  if (!hasGithubConfig()) {
    return { content: "", sha: null, missing: true };
  }

  const encodedPath = encodeURIComponent(filePath).replace(/%2F/g, "/");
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

// Generic GitHub file writer
async function writeGithubFile(filePath, newContent, sha, commitMessage) {
  if (!hasGithubConfig()) return;

  const encodedPath = encodeURIComponent(filePath).replace(/%2F/g, "/");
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

// I-save ang bagong user Chat ID sa GitHub para sa Send All (/broadcast)
async function registerUserChatId(chatId) {
  const idStr = String(chatId);
  if (idStr === String(ADMIN_CHAT_ID) || !hasGithubConfig()) return;

  try {
    const file = await fetchGithubFile(GITHUB_USERS_PATH);
    if (file.missing) return;

    const existingIds = file.content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (existingIds.includes(idStr)) return;

    existingIds.push(idStr);
    const updatedText = existingIds.join("\n") + "\n";

    await writeGithubFile(
      GITHUB_USERS_PATH,
      updatedText,
      file.sha,
      `Register user ${idStr}`
    );
  } catch (err) {
    console.error("Failed to register user Chat ID:", err);
  }
}

async function appendDeviceToGithubTxt(deviceId, activationCode, refNo = "N/A") {
  const file = await fetchGithubFile(GITHUB_LOG_PATH);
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
  const newEntry = `${nextNumber}. Device ID: ${deviceId} | Code: ${activationCode} | Ref: ${refNo} | Date: ${timestamp}`;

  existingLines.push(newEntry);
  const updatedText = existingLines.join("\n") + "\n";

  await writeGithubFile(
    GITHUB_LOG_PATH,
    updatedText,
    file.sha,
    `Log activated device ${deviceId}`
  );
}

async function telegramRequest(method, payload) {
  const res = await fetch(`${TELEGRAM_API}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Telegram ${method} error (${res.status}): ${errText}`);
  }

  return res.json();
}

async function sendMessage(chatId, text, replyMarkup = null) {
  const payload = { chat_id: chatId, text };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return telegramRequest("sendMessage", payload);
}

async function sendPhoto(chatId, photo, caption = "", replyMarkup = null) {
  const payload = { chat_id: chatId, photo, caption };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return telegramRequest("sendPhoto", payload);
}

async function answerCallbackQuery(callbackQueryId, text = "", showAlert = false) {
  return telegramRequest("answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text,
    show_alert: showAlert,
  });
}

async function clearMessageButtons(chatId, messageId, statusSuffix = "") {
  try {
    await telegramRequest("editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    });

    if (statusSuffix) {
      await sendMessage(chatId, statusSuffix);
    }
  } catch (err) {
    console.error("Failed to update admin message buttons:", err);
  }
}

function buildApprovalKeyboard(targetChatId, targetDeviceId) {
  // Telegram callback_data max length is 64 bytes
  const safeDeviceId = String(targetDeviceId).slice(0, 35);
  return {
    inline_keyboard: [
      [
        {
          text: "✅ Approve",
          callback_data: `approve:${targetChatId}:${safeDeviceId}`,
        },
        {
          text: "❌ Reject",
          callback_data: `reject:${targetChatId}:${safeDeviceId}`,
        },
      ],
    ],
  };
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

async function deliverActivationCode(chatId, deviceId, refNo = "N/A") {
  const activationCode = generateKey(deviceId);

  try {
    await appendDeviceToGithubTxt(deviceId, activationCode, refNo);
  } catch (err) {
    console.error("Failed to write GitHub .txt log:", err);
  }

  await sendMessage(
    chatId,
    `Payment verified. Your activation code has been successfully generated.\n\nDevice ID:\n${deviceId}\n\nActivation Code:\n${activationCode}\n\nDownload App:\n${APP_DOWNLOAD_URL}\n\nThank you for using our service. For any donations, you may send through GCash: ${GCASH_NUMBER}`
  );
}

async function handleApproval(adminChatId, targetChatId, targetDeviceId, explicitRefNo = null) {
  const cleanDeviceId = String(targetDeviceId || "").toUpperCase();
  const existingReq = pendingRequests.get(String(targetChatId));
  const refNo =
    explicitRefNo ||
    (existingReq && existingReq.deviceId === cleanDeviceId && existingReq.refNo
      ? existingReq.refNo
      : "N/A");

  await deliverActivationCode(targetChatId, cleanDeviceId, refNo);
  pendingRequests.delete(String(targetChatId));

  await sendMessage(
    adminChatId,
    `✅ Approved and sent activation code for Device ID: ${cleanDeviceId} (Ref: ${refNo}) to Chat ID: ${targetChatId}.`
  );
}

async function handleRejection(adminChatId, targetChatId, targetDeviceId) {
  const cleanDeviceId = String(targetDeviceId || "").toUpperCase();
  pendingRequests.delete(String(targetChatId));

  await sendMessage(
    targetChatId,
    `Sorry, your GCash payment proof/reference for Device ID ${cleanDeviceId} could not be verified or was rejected.\n\nPlease double-check your ₱${PAYMENT_AMOUNT} payment to ${GCASH_NUMBER} (${GCASH_NAME}), then send /generate or enter your Device ID again to submit a valid reference number or screenshot.`
  );

  await sendMessage(
    adminChatId,
    `❌ Rejected payment request for Device ID: ${cleanDeviceId} (User Chat ID: ${targetChatId}).`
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

    // 1. Handle Inline Button Clicks (Approve / Reject)
    if (body?.callback_query) {
      const cq = body.callback_query;
      const cqId = cq.id;
      const fromChatId = String(cq.message?.chat?.id || cq.from?.id || "");
      const messageId = cq.message?.message_id;
      const data = String(cq.data || "");

      if (fromChatId !== String(ADMIN_CHAT_ID)) {
        await answerCallbackQuery(cqId, "Admin only.", true);
        return res.status(200).send("OK");
      }

      const [action, targetChatId, targetDeviceId] = data.split(":");

      if (!targetChatId || !targetDeviceId) {
        await answerCallbackQuery(cqId, "Invalid button data.", true);
        return res.status(200).send("OK");
      }

      if (action === "approve") {
        await answerCallbackQuery(cqId, "Approving...");
        await handleApproval(fromChatId, targetChatId, targetDeviceId);
        if (messageId) {
          await clearMessageButtons(
            fromChatId,
            messageId,
            `Status: APPROVED (${targetDeviceId})`
          );
        }
      } else if (action === "reject") {
        await answerCallbackQuery(cqId, "Rejecting...");
        await handleRejection(fromChatId, targetChatId, targetDeviceId);
        if (messageId) {
          await clearMessageButtons(
            fromChatId,
            messageId,
            `Status: REJECTED (${targetDeviceId})`
          );
        }
      } else {
        await answerCallbackQuery(cqId, "Unknown action.");
      }

      return res.status(200).send("OK");
    }

    // 2. Handle Regular Messages (Text or Photo)
    const message = body?.message;
    if (!message) return res.status(200).send("OK");

    const chatId = message.chat.id;
    const chatKey = String(chatId);
    const text = typeof message.text === "string" ? message.text.trim() : "";
    const caption = typeof message.caption === "string" ? message.caption.trim() : "";
    const photos = Array.isArray(message.photo) ? message.photo : [];
    const highestResPhoto = photos.length > 0 ? photos[photos.length - 1] : null;

    // I-record ang user sa GitHub tuwing magme-message sila
    await registerUserChatId(chatKey);

    const currentState = pendingRequests.get(chatKey);

    // Kapag nag-upload ng photo ang user habang naghihintay ng payment reference/screenshot
    if (currentState?.step === "awaiting_ref_no" && highestResPhoto) {
      const refLabel = caption
        ? caption.replace(/\s+/g, "").toUpperCase()
        : "SCREENSHOT";

      currentState.step = "awaiting_admin_approval";
      currentState.refNo = refLabel;
      currentState.photoFileId = highestResPhoto.file_id;
      pendingRequests.set(chatKey, currentState);

      await sendMessage(
        chatId,
        `Thank you. Your GCash payment screenshot for Device ID ${currentState.deviceId} has been submitted for verification.\n\nPlease wait while the administrator confirms your ₱${PAYMENT_AMOUNT} GCash payment.`
      );

      if (ADMIN_CHAT_ID && ADMIN_CHAT_ID !== "YOUR_ADMIN_CHAT_ID") {
        const keyboard = buildApprovalKeyboard(chatId, currentState.deviceId);
        await sendPhoto(
          ADMIN_CHAT_ID,
          highestResPhoto.file_id,
          `GCash Payment Screenshot Submitted:\nUser Chat ID: ${chatId}\nDevice ID: ${currentState.deviceId}\nNote/Ref: ${refLabel}\nAmount: ₱${PAYMENT_AMOUNT}\nGCash: ${GCASH_NUMBER}`,
          keyboard
        );
      }

      return res.status(200).send("OK");
    }

    if (!text) return res.status(200).send("OK");

    if (text === "/start") {
      pendingRequests.delete(chatKey);
      await sendMessage(
        chatId,
        `Good day. Welcome to the GB Eraser License Activation Service.\n\nDownload App:\n${APP_DOWNLOAD_URL}\n\nPlease send /generate to initiate activation code generation, or /help to view available commands.`
      );
    } else if (text === "/help") {
      await sendMessage(
        chatId,
        "Available Commands:\n/start - Display the welcome message and app link\n/generate - Initiate activation code generation\n/log - View activated devices (Admin only)\n/msg - Send message to one user (Admin only)\n/broadcast - Send message to all users (Admin only)\n/debugenv - Check GitHub env status (Admin only)\n/help - Display this command list"
      );
    } else if (text === "/debugenv") {
      if (chatKey !== String(ADMIN_CHAT_ID)) {
        await sendMessage(
          chatId,
          "This command is restricted to administrators only."
        );
      } else {
        await sendMessage(
          chatId,
          `GitHub Config Status:\n` +
            `hasGithubConfig: ${hasGithubConfig()}\n` +
            `GITHUB_TOKEN set: ${GITHUB_TOKEN.length > 0} (len: ${GITHUB_TOKEN.length})\n` +
            `GITHUB_OWNER: ${GITHUB_OWNER || "(empty)"}\n` +
            `GITHUB_REPO: ${GITHUB_REPO || "(empty)"}\n` +
            `GITHUB_BRANCH: ${GITHUB_BRANCH}\n` +
            `GITHUB_LOG_PATH: ${GITHUB_LOG_PATH}\n` +
            `GITHUB_USERS_PATH: ${GITHUB_USERS_PATH}`
        );
      }
    } else if (text === "/generate") {
      pendingRequests.set(chatKey, {
        step: "awaiting_device_id",
        deviceId: null,
        refNo: null,
        photoFileId: null,
      });
      await sendMessage(
        chatId,
        "Kindly provide your Android Device ID (alphanumeric characters and hyphens only, 4 to 80 characters)."
      );
    } else if (text.startsWith("/approve")) {
      if (chatKey !== String(ADMIN_CHAT_ID)) {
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
          await handleApproval(chatId, targetChatId, targetDeviceId, parts[3] || null);
        }
      }
    } else if (text === "/log") {
      if (chatKey !== String(ADMIN_CHAT_ID)) {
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
        const file = await fetchGithubFile(GITHUB_LOG_PATH);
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
    } else if (text.startsWith("/msg")) {
      if (chatKey !== String(ADMIN_CHAT_ID)) {
        await sendMessage(
          chatId,
          "This command is restricted to administrators only."
        );
      } else {
        const match = text.match(/^\/msg\s+(\S+)\s+([\s\S]+)$/);

        if (!match) {
          await sendMessage(
            chatId,
            "Usage: /msg <ChatID> <Message>\nExample: /msg 123456789 Invalid reference number po."
          );
        } else {
          const targetChatId = match[1];
          const customMessage = match[2];

          try {
            await sendMessage(
              targetChatId,
              `Message from Admin:\n\n${customMessage}`
            );
            await sendMessage(
              chatId,
              `Message sent to Chat ID: ${targetChatId}.`
            );
          } catch (err) {
            await sendMessage(
              chatId,
              `Failed to send to ${targetChatId}: ${err.message}`
            );
          }
        }
      }
    } else if (text.startsWith("/broadcast")) {
      if (chatKey !== String(ADMIN_CHAT_ID)) {
        await sendMessage(
          chatId,
          "This command is restricted to administrators only."
        );
      } else {
        const broadcastMsg = text.replace(/^\/broadcast\s*/, "").trim();

        if (!broadcastMsg) {
          await sendMessage(
            chatId,
            "Usage: /broadcast <Message>\nExample: /broadcast May bagong update na po ang app!"
          );
        } else if (!hasGithubConfig()) {
          await sendMessage(
            chatId,
            "GitHub storage is not configured. Cannot load user list."
          );
        } else {
          const file = await fetchGithubFile(GITHUB_USERS_PATH);
          const userIds = file.content
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);

          if (userIds.length === 0) {
            await sendMessage(chatId, "No registered users found yet.");
          } else {
            await sendMessage(
              chatId,
              `Sending broadcast to ${userIds.length} user(s)...`
            );

            let successCount = 0;
            let failCount = 0;

            for (const targetId of userIds) {
              try {
                await sendMessage(
                  targetId,
                  `Announcement:\n\n${broadcastMsg}`
                );
                successCount++;
              } catch (err) {
                failCount++;
              }
              await new Promise((r) => setTimeout(r, 50));
            }

            await sendMessage(
              chatId,
              `Broadcast finished!\n✅ Sent: ${successCount}\n❌ Failed/Blocked: ${failCount}`
            );
          }
        }
      }
    } else {
      if (currentState?.step === "awaiting_ref_no") {
        const refNo = text.replace(/\s+/g, "").toUpperCase();

        if (!/^[A-Z0-9-]{6,30}$/.test(refNo)) {
          await sendMessage(
            chatId,
            "The GCash Reference Number provided appears invalid. Please enter a valid reference number (6 to 30 alphanumeric characters) or upload a screenshot of your GCash receipt."
          );
        } else {
          currentState.step = "awaiting_admin_approval";
          currentState.refNo = refNo;
          pendingRequests.set(chatKey, currentState);

          await sendMessage(
            chatId,
            `Thank you. Your Reference Number (${refNo}) for Device ID ${currentState.deviceId} has been submitted for verification.\n\nPlease wait while the administrator confirms your ₱${PAYMENT_AMOUNT} GCash payment.`
          );

          if (ADMIN_CHAT_ID && ADMIN_CHAT_ID !== "YOUR_ADMIN_CHAT_ID") {
            const keyboard = buildApprovalKeyboard(chatId, currentState.deviceId);
            await sendMessage(
              ADMIN_CHAT_ID,
              `GCash Payment Reference Submitted:\nUser Chat ID: ${chatId}\nDevice ID: ${currentState.deviceId}\nReference No.: ${refNo}\nAmount: ₱${PAYMENT_AMOUNT}\nGCash: ${GCASH_NUMBER}`,
              keyboard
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
          pendingRequests.set(chatKey, {
            step: "awaiting_ref_no",
            deviceId,
            refNo: null,
            photoFileId: null,
          });

          const paymentInstructions =
            `Device ID received: ${deviceId}\n\n` +
            `To proceed with activation, please pay ₱${PAYMENT_AMOUNT} via GCash (QR or Manual Send):\n` +
            `GCash Number: ${GCASH_NUMBER}\n` +
            `Account Name: ${GCASH_NAME}\n` +
            `Amount: ₱${PAYMENT_AMOUNT}\n\n` +
            `After sending payment, please reply here with your GCash Reference Number or upload a screenshot of your GCash receipt.`;

          if (GCASH_QR_IMAGE_URL) {
            await sendPhoto(chatId, GCASH_QR_IMAGE_URL, paymentInstructions);
          } else {
            await sendMessage(chatId, paymentInstructions);
          }
        }
      }
    }

    return res.status(200).send("OK");
  } catch (error) {
    console.error("Webhook error:", error);
    return res.status(500).send("Internal Server Error");
  }
};
