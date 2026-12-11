const crypto = require("crypto");
// Keep external services from holding a Vercel invocation open indefinitely.
const EXTERNAL_TIMEOUT_MS = 10000;
const GEMINI_VISION_TIMEOUT_MS = 15000;

function fetchWithTimeout(url, options = {}, timeoutMs = EXTERNAL_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const GEMINI_VISION_MODEL = (process.env.GEMINI_VISION_MODEL || "gemini-3.5-flash-lite").trim();

const TELEGRAM_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;
const ADMIN_CHAT_ID = (process.env.ADMIN_CHAT_ID || "8107143575").trim();

const GITHUB_TOKEN = (process.env.GITHUB_TOKEN || "").trim();
const GITHUB_OWNER = (process.env.GITHUB_OWNER || "mjpro14").trim();
const GITHUB_REPO = (process.env.GITHUB_REPO || "").trim();
const GITHUB_LOG_PATH = (process.env.GITHUB_LOG_PATH || "logs/activated_devices.txt").trim();
const GITHUB_USERS_PATH = (process.env.GITHUB_USERS_PATH || "logs/users.txt").trim();
const GITHUB_PENDING_PATH = (process.env.GITHUB_PENDING_PATH || "logs/pending_requests.json").trim();
const GITHUB_BRANCH = (process.env.GITHUB_BRANCH || "main").trim();

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LICENSE_SECRET = (process.env.LICENSE_SECRET || "GBP-Eraser-2026-LicSalt##9f83ka").trim(); // Keep legacy value for existing license compatibility; rotate only with a matching app update.
const GCASH_NUMBER = "09270613269";
const GCASH_NAME = "MA*K JO*N M.";
const PAYMENT_AMOUNT = "40.00";
const GCASH_QR_IMAGE_URL = (process.env.GCASH_QR_IMAGE_URL || "").trim();

const APP_DOWNLOAD_URL =
  "https://www.mediafire.com/file/f4x94zzu77glkwt/GB-Passcode-Eraser-v2.6.apk/file";

// In-memory pending requests (chatId -> { step, deviceId, userLabel, refNo, photoFileId })
const pendingRequests = new Map();

// Active chat tokens / relay sessions:
// userChatId (string) -> { token, userChatId, userLabel, deviceId, active, openedAt }
const activeChatSessions = new Map();

// Admin currently selected chat target:
// adminChatId (string) -> { token, userChatId, userLabel, deviceId }
const adminActiveTargets = new Map();

function getUserLabel(fromObj, fallbackId = "") {
  const idStr = String(fromObj?.id || fallbackId || "");
  if (!fromObj) return idStr ? `ID: ${idStr}` : "Unknown User";

  const fullName = [fromObj.first_name, fromObj.last_name]
    .filter(Boolean)
    .join(" ")
    .trim();

  if (fromObj.username) {
    return fullName
      ? `@${fromObj.username} (${fullName}) | ID: ${idStr}`
      : `@${fromObj.username} | ID: ${idStr}`;
  }

  return fullName ? `${fullName} | ID: ${idStr}` : `ID: ${idStr}`;
}

function createChatToken() {
  return crypto.randomBytes(4).toString("hex").toUpperCase(); // e.g. 8-char token
}

function getActiveSessionByUser(userChatId) {
  const session = activeChatSessions.get(String(userChatId));
  if (session && session.active) return session;
  return null;
}

function getActiveSessionByToken(token) {
  if (!token) return null;
  for (const session of activeChatSessions.values()) {
    if (session.token === token && session.active) {
      return session;
    }
  }
  return null;
}

function closeChatToken(userChatId, reason = "closed") {
  const key = String(userChatId);
  const session = activeChatSessions.get(key);
  if (session) {
    session.active = false;
    session.closedReason = reason;
    activeChatSessions.set(key, session);
  }

  for (const [adminId, target] of adminActiveTargets.entries()) {
    if (String(target.userChatId) === key) {
      adminActiveTargets.delete(adminId);
    }
  }
}

function openUserChatSession(userChatId, userLabel, deviceId = "GENERAL") {
  const userKey = String(userChatId);
  closeChatToken(userKey, "replaced_by_new_session");

  const chatToken = createChatToken();
  const session = {
    token: chatToken,
    userChatId: userKey,
    userLabel: userLabel || `ID: ${userKey}`,
    deviceId: String(deviceId || "GENERAL").toUpperCase(),
    active: true,
    openedAt: new Date().toISOString(),
  };

  activeChatSessions.set(userKey, session);
  return session;
}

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

  const res = await fetchWithTimeout(url, {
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

  const res = await fetchWithTimeout(url, {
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

// Persist activation state because Vercel serverless instances do not share memory.
async function loadPendingRequests() {
  if (!hasGithubConfig()) return;
  try {
    const file = await fetchGithubFile(GITHUB_PENDING_PATH);
    if (file.missing || !file.content.trim()) return;
    const saved = JSON.parse(file.content);
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      for (const [chatId, request] of Object.entries(saved)) {
        if (request && typeof request === "object") pendingRequests.set(String(chatId), request);
      }
    }
  } catch (err) {
    console.error("Could not load persistent pending requests:", err);
  }
}

async function savePendingRequests() {
  if (!hasGithubConfig()) return;
  const file = await fetchGithubFile(GITHUB_PENDING_PATH);
  const snapshot = Object.fromEntries(pendingRequests.entries());
  await writeGithubFile(
    GITHUB_PENDING_PATH,
    JSON.stringify(snapshot, null, 2) + "\n",
    file.sha,
    "Update pending activation requests"
  );
}

async function setPendingRequest(chatId, request) {
  pendingRequests.set(String(chatId), request);
  await savePendingRequests();
}

async function deletePendingRequest(chatId) {
  pendingRequests.delete(String(chatId));
  await savePendingRequests();
}

// I-save ang bagong user Chat ID + info sa GitHub para sa Send All (/broadcast)
async function registerUserChatId(chatId, fromObj = null) {
  const idStr = String(chatId);
  if (idStr === String(ADMIN_CHAT_ID) || !hasGithubConfig()) return;

  try {
    const file = await fetchGithubFile(GITHUB_USERS_PATH);
    if (file.missing) return;

    const lines = file.content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const existingIds = lines
      .map((line) => line.split("|")[0].trim())
      .filter(Boolean);

    if (existingIds.includes(idStr)) return;

    const label = getUserLabel(fromObj, idStr);
    lines.push(`${idStr} | ${label}`);
    const updatedText = lines.join("\n") + "\n";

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

// Check previously activated references before allowing another approval.
async function isReferenceAlreadyUsed(refNo, ignoreChatId = null) {
  const normalized = String(refNo || "").replace(/\s+/g, "").toUpperCase();
  if (!normalized || ["N/A", "SCREENSHOT", "UNKNOWN"].includes(normalized)) return false;
  const file = await fetchGithubFile(GITHUB_LOG_PATH);
  if (file.missing) return false;
  const loggedDuplicate = file.content.split(/\r?\n/).some((line) => {
    const match = line.match(/\|\s*Ref:\s*([^|\s]+)/i);
    return match && match[1].replace(/\s+/g, "").toUpperCase() === normalized;
  });
  if (loggedDuplicate) return true;
  for (const [chatId, request] of pendingRequests.entries()) {
    if (ignoreChatId !== null && String(chatId) === String(ignoreChatId)) continue;
    if (String(request.refNo || "").replace(/\s+/g, "").toUpperCase() === normalized) return true;
  }
  return false;
}

function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("63") && digits.length === 12) return `0${digits.slice(2)}`;
  return digits;
}

async function analyzeTelegramPhoto(fileId) {
  if (!GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured; manual admin verification is required.");
  }

  const fileInfo = await telegramRequest("getFile", { file_id: fileId });
  const filePath = fileInfo?.result?.file_path;
  if (!filePath) throw new Error("Telegram did not return a photo file path.");

  const imageResponse = await fetchWithTimeout(
    `https://api.telegram.org/file/bot${TELEGRAM_TOKEN}/${filePath}`,
    {},
    EXTERNAL_TIMEOUT_MS
  );
  if (!imageResponse.ok) throw new Error(`Could not download Telegram photo (${imageResponse.status}).`);
  const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
  if (!imageBuffer.length) throw new Error("Downloaded screenshot is empty.");
  if (imageBuffer.length > 8 * 1024 * 1024) throw new Error("Screenshot is larger than the 8 MB analysis limit.");

  const extension = String(filePath).split(".").pop().toLowerCase();
  const mimeType = extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg";
  const base64Data = imageBuffer.toString("base64");

  const prompt = [
    "Analyze this customer-provided payment screenshot for an administrator. Extract only details visibly present in the image.",
    "Never claim that money was actually received. A screenshot can be edited or fabricated; this analysis is only preliminary screening and an admin must independently check the receiving payment account.",
    "Return one JSON object with these keys:",
    "readable (boolean), looksLikeReceipt (boolean), receiptType (string or null), paymentStatus (string or null), amount (string or null, digits and decimal only), refNo (string or null), date (string or null), recipientName (string or null), recipientPhone (string or null), visibleText (string, concise), concerns (array of strings), assessment (one of 'clear_receipt', 'unclear', 'not_a_receipt').",
    "Do not guess missing values. Use null when a field is not legible or not shown. Do not treat a success label as proof of funds received. If the image is cropped, blurry, suspicious, or not clearly a payment receipt, set assessment to 'unclear' or 'not_a_receipt' and looksLikeReceipt to false."
  ].join(" ");

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    GEMINI_VISION_MODEL
  )}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const response = await fetchWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens: 700,
        },
      }),
    },
    GEMINI_VISION_TIMEOUT_MS
  );

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `Gemini API returned HTTP ${response.status}`;
    throw new Error(`Gemini Vision analysis failed: ${message}`);
  }

  const content =
    payload?.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || "")
      .join("")
      .trim() || "";

  if (!content) throw new Error("Gemini Vision returned an empty analysis.");

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("Gemini Vision returned invalid JSON; manual admin verification is required.");
  }

  const amountText = parsed.amount == null ? null : String(parsed.amount).replace(/[^0-9.]/g, "");
  const amount = amountText && /^\d+(\.\d{1,2})?$/.test(amountText) ? amountText : null;
  const refNo = parsed.refNo == null ? null : String(parsed.refNo).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const validRef = refNo && /^[A-Z0-9]{6,30}$/.test(refNo) ? refNo : null;
  const recipientPhone = parsed.recipientPhone == null ? null : normalizePhone(parsed.recipientPhone);
  const assessment = ["clear_receipt", "unclear", "not_a_receipt"].includes(parsed.assessment)
    ? parsed.assessment
    : "unclear";
  const readable = parsed.readable === true;
  const looksLikeReceipt = parsed.looksLikeReceipt === true && assessment === "clear_receipt";
  const visibleText = String(parsed.visibleText || "").slice(0, 1800);
  const concerns = Array.isArray(parsed.concerns) ? parsed.concerns.map(String).slice(0, 8) : [];

  return {
    analysisMethod: `Gemini Vision (${GEMINI_VISION_MODEL})`,
    readable,
    amount,
    amounts: amount ? [amount] : [],
    refNo: validRef,
    date: parsed.date == null ? null : String(parsed.date).slice(0, 100),
    provider: parsed.receiptType == null ? null : String(parsed.receiptType).slice(0, 80),
    receiptType: parsed.receiptType == null ? "Unknown" : String(parsed.receiptType).slice(0, 80),
    paymentStatus: parsed.paymentStatus == null ? null : String(parsed.paymentStatus).slice(0, 80),
    recipientName: parsed.recipientName == null ? null : String(parsed.recipientName).slice(0, 100),
    recipientPhone: recipientPhone && /^09\d{9}$/.test(recipientPhone) ? recipientPhone : null,
    recipientMatches: Boolean(recipientPhone && recipientPhone === normalizePhone(GCASH_NUMBER)),
    looksLikeReceipt,
    assessment,
    keywords: [],
    concerns,
    ocrText: visibleText,
    visibleText,
  };
}

async function telegramRequest(method, payload) {
  const res = await fetchWithTimeout(`${TELEGRAM_API}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(`Telegram ${method} error (${res.status}): ${data.description || JSON.stringify(data)}`);
  }
  return data;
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

async function clearMessageButtons(chatId, messageId, statusSuffix = "", extraMarkup = null) {
  try {
    await telegramRequest("editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: extraMarkup || { inline_keyboard: [] },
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

function buildOpenChatKeyboard(token) {
  return {
    inline_keyboard: [
      [
        {
          text: "💬 Chat User",
          callback_data: `openchat:${token}`,
        },
      ],
    ],
  };
}

function buildCloseChatKeyboard(token) {
  return {
    inline_keyboard: [
      [
        {
          text: "🔒 Close Chat",
          callback_data: `closechat:${token}`,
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

  // Isara ang chat token kung sakaling naka-open
  closeChatToken(String(chatId), "approved");

  await sendMessage(
    chatId,
    `Payment verified. Your activation code has been successfully generated.\n\nDevice ID:\n${deviceId}\n\nActivation Code:\n${activationCode}\n\nDownload App:\n${APP_DOWNLOAD_URL}\n\nThank you for using our service. For any donations, you may send through GCash: ${GCASH_NUMBER}`
  );
}

async function handleApproval(adminChatId, targetChatId, targetDeviceId, explicitRefNo = null) {
  const cleanDeviceId = String(targetDeviceId || "").toUpperCase();
  const existingReq = pendingRequests.get(String(target
