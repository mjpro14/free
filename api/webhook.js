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
const AUTO_APPROVE_MAX_AGE_MINUTES = 2;
const fb = "https://m.me/mj.miba.37644";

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

function normalizeMaskedName(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[•·●◦*]+/g, "*")
    .replace(/\s+/g, " ")
    .trim();
}

function checkRecipientNameMatch(nameValue) {
  const norm = normalizeMaskedName(nameValue);
  if (!norm) return false;
  // Matches masked GCash name "MA*K JO*N M." / "MA•K JO•N M." or full "MARK JOHN M."
  if (norm === normalizeMaskedName(GCASH_NAME)) return true;
  return /^MA[*A-Z]K\s+JO[*A-Z]+N\s+M\.?$/.test(norm);
}

function parseTransactionTimestampPH(dateStr, visibleText = "") {
  const combined = `${dateStr || ""} ${visibleText || ""}`.trim();
  if (!combined) return null;

  const monthMap = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11,
  };

  // Current time in Philippine Time (UTC+8)
  const nowUtcMs = Date.now();
  const phOffsetMs = 8 * 60 * 60 * 1000;
  const nowPh = new Date(nowUtcMs + phOffsetMs);
  const currentPhYear = nowPh.getUTCFullYear();
  const currentPhMonth = nowPh.getUTCMonth();
  const currentPhDay = nowPh.getUTCDate();

  let year = null;
  let month = null;
  let day = null;

  // Format 1: "Dec 11, 2026" or "December 11, 2026" or "Dec 11"
  const mdyMatch = combined.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?\b/i
  );
  if (mdyMatch) {
    month = monthMap[mdyMatch[1].toLowerCase()];
    day = parseInt(mdyMatch[2], 10);
    year = mdyMatch[3] ? parseInt(mdyMatch[3], 10) : currentPhYear;
  } else {
    // Format 2: "11 Dec 2026"
    const dmyMatch = combined.match(
      /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?(?:,?\s*(\d{4}))?\b/i
    );
    if (dmyMatch) {
      day = parseInt(dmyMatch[1], 10);
      month = monthMap[dmyMatch[2].toLowerCase()];
      year = dmyMatch[3] ? parseInt(dmyMatch[3], 10) : currentPhYear;
    } else {
      // Format 3: ISO "2026-12-11" or "12/11/2026"
      const isoMatch = combined.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
      if (isoMatch) {
        year = parseInt(isoMatch[1], 10);
        month = parseInt(isoMatch[2], 10) - 1;
        day = parseInt(isoMatch[3], 10);
      } else {
        const slashMatch = combined.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
        if (slashMatch) {
          month = parseInt(slashMatch[1], 10) - 1;
          day = parseInt(slashMatch[2], 10);
          year = parseInt(slashMatch[3], 10);
        }
      }
    }
  }

  // Extract time like "7:40 PM", "07:40 pm", or "19:40"
  const timeMatch = combined.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\b/i);
  if (!timeMatch) return null;

  let hour = parseInt(timeMatch[1], 10);
  const minute = parseInt(timeMatch[2], 10);
  const second = timeMatch[3] ? parseInt(timeMatch[3], 10) : 0;
  const meridiem = timeMatch[4] ? timeMatch[4].toUpperCase() : null;

  if (meridiem) {
    if (hour < 1 || hour > 12 || minute > 59) return null;
    if (meridiem === "PM" && hour !== 12) hour += 12;
    if (meridiem === "AM" && hour === 12) hour = 0;
  } else if (hour > 23 || minute > 59) {
    return null;
  }

  // If no explicit date was extracted, default to today's PH date ONLY if "Today" is mentioned, otherwise fail date check
  if (year === null || month === null || day === null) {
    if (/\btoday\b/i.test(combined)) {
      year = currentPhYear;
      month = currentPhMonth;
      day = currentPhDay;
    } else {
      return null;
    }
  }

  const isTodayPH =
    year === currentPhYear &&
    month === currentPhMonth &&
    day === currentPhDay;

  // Convert parsed PH timestamp back to UTC epoch ms
  const parsedUtcMs = Date.UTC(year, month, day, hour, minute, second) - phOffsetMs;
  const ageMinutes = (nowUtcMs - parsedUtcMs) / 60000;

  return {
    parsedUtcMs,
    isTodayPH,
    ageMinutes,
    formattedPh: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} PHT`,
  };
}

function evaluateAutoApproval(analysis, duplicateRef) {
  const reasons = [];

  if (!analysis) {
    reasons.push("AI analysis unavailable");
    return { eligible: false, reasons, timeInfo: null };
  }

  if (analysis.readable !== true) {
    reasons.push("Receipt text is not sufficiently readable");
  }
  if (!analysis.looksLikeReceipt || analysis.assessment !== "clear_receipt") {
    reasons.push(`Receipt assessment is '${analysis.assessment || "unclear"}'`);
  }

  const paymentStatus = String(analysis.paymentStatus || "").toLowerCase();
  if (!/(sent|success|successful|completed)/i.test(paymentStatus)) {
    reasons.push(`Payment status is not clearly successful (${analysis.paymentStatus || "Not detected"})`);
  }

  // Check GCash provider
  const combinedReceiptText = `${analysis.receiptType || ""} ${analysis.visibleText || ""}`.toLowerCase();
  if (!combinedReceiptText.includes("gcash")) {
    reasons.push("Not confirmed as GCash receipt");
  }

  // Check recipient name: MA•K JO•N M. / MA*K JO*N M.
  if (!analysis.recipientNameMatches) {
    reasons.push(`Recipient name mismatch (${analysis.recipientName || "Not detected"})`);
  }

  // Check recipient mobile number: +63 927 061 3269 / 09270613269
  if (!analysis.recipientMatches) {
    reasons.push(`Recipient number mismatch (${analysis.recipientPhone || "Not detected"})`);
  }

  // Check Amount 40.00 / Total Amount Sent P 40.00
  const expectedAmount = parseFloat(PAYMENT_AMOUNT);
  const parsedAmount = analysis.amount != null ? parseFloat(analysis.amount) : NaN;
  const parsedTotalAmount = analysis.totalAmountSent != null ? parseFloat(analysis.totalAmountSent) : parsedAmount;
  const amountMatches =
    !Number.isNaN(parsedAmount) &&
    Math.abs(parsedAmount - expectedAmount) < 0.005 &&
    !Number.isNaN(parsedTotalAmount) &&
    Math.abs(parsedTotalAmount - expectedAmount) < 0.005;

  if (!amountMatches) {
    reasons.push(
      `Amount mismatch (Amount: ${analysis.amount || "N/A"}, Total: ${analysis.totalAmountSent || "N/A"}, Expected: ${PAYMENT_AMOUNT})`
    );
  }

  // Check Reference Number exists and not duplicate
  if (!analysis.refNo) {
    reasons.push("Reference number not detected");
  } else if (duplicateRef) {
    reasons.push(`Duplicate reference number (${analysis.refNo})`);
  }

  // Check AI concerns (e.g., edited/tampered/cropped)
  if (Array.isArray(analysis.concerns) && analysis.concerns.length > 0) {
    reasons.push(`AI flagged visual concerns: ${analysis.concerns.join(", ")}`);
  }
  if (analysis.visualRisk !== "low") {
    reasons.push(`Visual risk is ${analysis.visualRisk || "unknown"}; manual review required`);
  }
  if (Array.isArray(analysis.missingFields) && analysis.missingFields.length > 0) {
    reasons.push(`Required fields not clearly readable: ${analysis.missingFields.join(", ")}`);
  }
  if (analysis.totalAmountSent == null) {
    reasons.push("Total Amount Sent was not independently detected");
  }

  // Check date is TODAY (PHT) and within 2 minutes
  const timeInfo = parseTransactionTimestampPH(analysis.date, analysis.visibleText);
  if (!timeInfo) {
    reasons.push(`Could not parse receipt date/time (${analysis.date || "Not detected"})`);
  } else if (!timeInfo.isTodayPH) {
    reasons.push(`Receipt date is not today (${timeInfo.formattedPh})`);
  } else if (timeInfo.ageMinutes < -2) {
    // Allow 2-minute clock skew, block future-dated timestamps
    reasons.push(`Receipt timestamp is in the future (${timeInfo.formattedPh})`);
  } else if (timeInfo.ageMinutes > AUTO_APPROVE_MAX_AGE_MINUTES) {
    reasons.push(
      `Receipt is ${Math.floor(timeInfo.ageMinutes)} mins old (exceeded ${AUTO_APPROVE_MAX_AGE_MINUTES}-min auto-approve window)`
    );
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    timeInfo,
  };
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
    "You are a cautious payment-proof triage assistant. Inspect this customer-submitted image for visible inconsistencies; do not authenticate payment.",
    "Extract only text and details that are actually visible. Never infer hidden letters, missing digits, transaction success, or authenticity. Use null for unreadable or absent fields.",
    "Inspect the whole image and report observable warning signs: inconsistent font shape/weight, baseline or spacing, mismatched text sharpness/compression, pasted or blurred regions, unusual edges/halos, inconsistent background texture, duplicated elements, alignment/layout anomalies, suspicious cropping, overlays, or conflicting values.",
    "Do not call an image fake solely because it is compressed, resized, cropped, or lacks metadata. Do not claim that metadata proves authenticity. A clean-looking screenshot can still be fabricated.",
    "Check whether the receipt visibly shows GCash, a completed/sent status, amount, total amount sent, reference number, date/time, recipient name, and recipient phone. Keep amount and totalAmountSent separate; do not copy one into the other.",
    "Return one JSON object with these exact keys:",
    "readable (boolean), looksLikeReceipt (boolean), receiptType (string or null), paymentStatus (string or null), amount (string or null, digits and decimal only), totalAmountSent (string or null, digits and decimal only), refNo (string or null), date (string or null, exact visible date and time), recipientName (string or null, exact visible name), recipientPhone (string or null, exact visible phone), visibleText (string, concise transcription), concerns (array of concise observable warning signs; [] only when no visible warning sign is found), assessment (one of 'clear_receipt', 'unclear', 'not_a_receipt'), visualRisk (one of 'low', 'medium', 'high'), missingFields (array of required receipt fields not visibly readable).",
    "Use visualRisk='high' for obvious compositing/editing inconsistencies or contradictory values; 'medium' for ambiguous, blurry, cropped, or partially obscured evidence; 'low' only when the visible layout appears internally consistent.",
    "Set assessment='unclear' and looksLikeReceipt=false if important fields are unreadable, the image is suspicious, or the image is not clearly a payment receipt. 'clear_receipt' means only that it visually resembles a receipt, NOT that money was actually received."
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
          maxOutputTokens: 750,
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
  const totalText = parsed.totalAmountSent == null ? null : String(parsed.totalAmountSent).replace(/[^0-9.]/g, "");
  const totalAmountSent = totalText && /^\d+(\.\d{1,2})?$/.test(totalText) ? totalText : null;
  const refNo = parsed.refNo == null ? null : String(parsed.refNo).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const validRef = refNo && /^[A-Z0-9]{6,30}$/.test(refNo) ? refNo : null;
  const recipientPhone = parsed.recipientPhone == null ? null : normalizePhone(parsed.recipientPhone);
  const recipientName = parsed.recipientName == null ? null : String(parsed.recipientName).slice(0, 100);
  const assessment = ["clear_receipt", "unclear", "not_a_receipt"].includes(parsed.assessment)
    ? parsed.assessment
    : "unclear";
  const readable = parsed.readable === true;
  const looksLikeReceipt = parsed.looksLikeReceipt === true && assessment === "clear_receipt";
  const visibleText = String(parsed.visibleText || "").slice(0, 1800);
  const concerns = Array.isArray(parsed.concerns) ? parsed.concerns.map(String).filter(Boolean).slice(0, 12) : [];
  const missingFields = Array.isArray(parsed.missingFields)
    ? parsed.missingFields.map(String).filter(Boolean).slice(0, 12)
    : [];
  const visualRisk = ["low", "medium", "high"].includes(parsed.visualRisk)
    ? parsed.visualRisk
    : "medium";

  return {
    analysisMethod: `Gemini Vision (${GEMINI_VISION_MODEL})`,
    readable,
    amount,
    totalAmountSent,
    amounts: amount ? [amount] : [],
    refNo: validRef,
    date: parsed.date == null ? null : String(parsed.date).slice(0, 100),
    provider: parsed.receiptType == null ? null : String(parsed.receiptType).slice(0, 80),
    receiptType: parsed.receiptType == null ? "Unknown" : String(parsed.receiptType).slice(0, 80),
    paymentStatus: parsed.paymentStatus == null ? null : String(parsed.paymentStatus).slice(0, 80),
    recipientName,
    recipientNameMatches: checkRecipientNameMatch(recipientName),
    recipientPhone: recipientPhone && /^09\d{9}$/.test(recipientPhone) ? recipientPhone : null,
    recipientMatches: Boolean(recipientPhone && recipientPhone === normalizePhone(GCASH_NUMBER)),
    looksLikeReceipt,
    assessment,
    keywords: [],
    concerns,
    missingFields,
    visualRisk,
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

  return activationCode;
}

async function handleApproval(adminChatId, targetChatId, targetDeviceId, explicitRefNo = null) {
  const cleanDeviceId = String(targetDeviceId || "").toUpperCase();
  const existingReq = pendingRequests.get(String(targetChatId));
  const userLabel = existingReq?.userLabel || `ID: ${targetChatId}`;
  const refNo =
    explicitRefNo ||
    (existingReq && existingReq.deviceId === cleanDeviceId && existingReq.refNo
      ? existingReq.refNo
      : "N/A");

  if (await isReferenceAlreadyUsed(refNo, targetChatId)) {
    await sendMessage(adminChatId, `⚠️ Approval blocked: reference ${refNo} is already present in the activation log. Please verify the transaction manually.`);
    return false;
  }

  await deliverActivationCode(targetChatId, cleanDeviceId, refNo);
  await deletePendingRequest(String(targetChatId));

  await sendMessage(
    adminChatId,
    `✅ Approved and sent activation code for Device ID: ${cleanDeviceId} (Ref: ${refNo}) to User: ${userLabel}.`
  );
  return true;
}

async function handleRejection(adminChatId, targetChatId, targetDeviceId) {
  const cleanDeviceId = String(targetDeviceId || "").toUpperCase();
  const userKey = String(targetChatId);
  const existingReq = pendingRequests.get(userKey);
  const userLabel = existingReq?.userLabel || `ID: ${userKey}`;
  await deletePendingRequest(userKey);

  // Mag-generate ng chat token para pwedeng mag-usap user at admin
  const session = openUserChatSession(userKey, userLabel, cleanDeviceId);

  await sendMessage(
    targetChatId,
    `Sorry, your GCash payment proof/reference for Device ID ${cleanDeviceId} could not be verified or was rejected.\n\nA chat token (#${session.token}) is now open—you can reply directly here if you have questions or want to clarify your payment.\n\nYou can also double-check your ₱${PAYMENT_AMOUNT} payment to ${GCASH_NUMBER} (${GCASH_NAME}), then send /generate or enter your Device ID again.`
  );

  await sendMessage(
    adminChatId,
    `❌ Rejected payment request for Device ID: ${cleanDeviceId}\nUser: ${userLabel}\nChat Token: #${session.token}\n\nClick "Chat User" below to open the chat session and message the user directly.`,
    buildOpenChatKeyboard(session.token)
  );

  return session.token;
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
    await loadPendingRequests();

    // 1. Handle Inline Button Clicks (Approve / Reject / Open Chat / Close Chat)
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

      const parts = data.split(":");
      const action = parts[0];

      if (action === "openchat") {
        const token = parts[1];
        const session = getActiveSessionByToken(token);

        if (!session) {
          await answerCallbackQuery(cqId, "Chat token expired or closed.", true);
          return res.status(200).send("OK");
        }

        const userLabel = session.userLabel || `ID: ${session.userChatId}`;
        adminActiveTargets.set(fromChatId, {
          token: session.token,
          userChatId: session.userChatId,
          userLabel,
          deviceId: session.deviceId,
        });

        await answerCallbackQuery(cqId, `Chat opened (#${session.token})`);

        if (messageId) {
          await clearMessageButtons(
            fromChatId,
            messageId,
            "",
            buildCloseChatKeyboard(session.token)
          );
        }

        await sendMessage(
          fromChatId,
          `💬 Chat Token #${session.token} is now OPEN.\nUser: ${userLabel}\nDevice ID: ${session.deviceId}\n\nAny text or photo you send next will be relayed directly to this user. Replies from the user will also be forwarded here.\nSend /endchat or click "Close Chat" to end.`,
          buildCloseChatKeyboard(session.token)
        );

        await sendMessage(
          session.userChatId,
          `💬 Support has opened chat token #${session.token} for Device ID ${session.deviceId}. You may send your message here.`
        );

        return res.status(200).send("OK");
      }

      if (action === "closechat") {
        const token = parts[1];
        const session = getActiveSessionByToken(token);

        if (!session) {
          await answerCallbackQuery(cqId, "Chat is already closed.");
          return res.status(200).send("OK");
        }

        const userLabel = session.userLabel || `ID: ${session.userChatId}`;
        closeChatToken(session.userChatId, "closed_by_admin");
        await answerCallbackQuery(cqId, `Chat #${token} closed.`);

        if (messageId) {
          await clearMessageButtons(fromChatId, messageId, "");
        }

        await sendMessage(
          fromChatId,
          `🔒 Chat Token #${token} (${userLabel}) has been closed.`
        );

        await sendMessage(
          session.userChatId,
          `🔒 Chat session #${token} has been closed by support.`
        );

        return res.status(200).send("OK");
      }

      const [, targetChatId, targetDeviceId] = parts;

      if (!targetChatId || !targetDeviceId) {
        await answerCallbackQuery(cqId, "Invalid button data.", true);
        return res.status(200).send("OK");
      }

      if (action === "approve") {
        await answerCallbackQuery(cqId, "Approving...");
        const approved = await handleApproval(fromChatId, targetChatId, targetDeviceId);
        if (messageId) {
          await clearMessageButtons(
            fromChatId,
            messageId,
            approved ? `Status: APPROVED (${targetDeviceId})` : `Status: BLOCKED - duplicate reference (${targetDeviceId})`
          );
        }
      } else if (action === "reject") {
        await answerCallbackQuery(cqId, "Rejecting...");
        const chatToken = await handleRejection(fromChatId, targetChatId, targetDeviceId);
        if (messageId) {
          await clearMessageButtons(
            fromChatId,
            messageId,
            `Status: REJECTED (${targetDeviceId}) | Token: #${chatToken}`,
            buildOpenChatKeyboard(chatToken)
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
    const sender = message.from;
    const userLabel = getUserLabel(sender, chatKey);
    const text = typeof message.text === "string" ? message.text.trim() : "";
    const caption = typeof message.caption === "string" ? message.caption.trim() : "";
    const photos = Array.isArray(message.photo) ? message.photo : [];
    const highestResPhoto = photos.length > 0 ? photos[photos.length - 1] : null;

    // I-record ang user sa GitHub tuwing magme-message sila
    await registerUserChatId(chatKey, sender);

    // Handle /endchat command for Admin
    if (chatKey === String(ADMIN_CHAT_ID) && /^\/endchat(\s|$)/i.test(text)) {
      const currentTarget = adminActiveTargets.get(chatKey);
      if (!currentTarget) {
        await sendMessage(chatId, "No active chat token is currently open.");
      } else {
        closeChatToken(currentTarget.userChatId, "closed_by_admin");
        await sendMessage(
          chatId,
          `🔒 Closed Chat Token #${currentTarget.token} with ${currentTarget.userLabel || `User ${currentTarget.userChatId}`}.`
        );
        await sendMessage(
          currentTarget.userChatId,
          `🔒 Chat session #${currentTarget.token} has been closed by support.`
        );
      }
      return res.status(200).send("OK");
    }

    // Admin → User relay kapag naka-open ang chat token at hindi command ang text
    if (
      chatKey === String(ADMIN_CHAT_ID) &&
      !text.startsWith("/") &&
      adminActiveTargets.has(chatKey)
    ) {
      const target = adminActiveTargets.get(chatKey);
      const session = getActiveSessionByUser(target.userChatId);

      if (!session) {
        adminActiveTargets.delete(chatKey);
        await sendMessage(
          chatId,
          `Chat Token #${target.token} is no longer active.`
        );
        return res.status(200).send("OK");
      }

      const targetLabel = target.userLabel || session.userLabel || `User ${target.userChatId}`;

      if (highestResPhoto) {
        await sendPhoto(
          target.userChatId,
          highestResPhoto.file_id,
          `💬 Support [#${session.token}]:${caption ? `\n${caption}` : ""}`
        );
        await sendMessage(chatId, `📤 Sent photo to ${targetLabel} (#${session.token}).`);
      } else if (text) {
        await sendMessage(
          target.userChatId,
          `💬 Support [#${session.token}]:\n${text}`
        );
        await sendMessage(chatId, `📤 Sent to ${targetLabel} (#${session.token}).`);
      }

      return res.status(200).send("OK");
    }

    const currentState = pendingRequests.get(chatKey);
    if (currentState) {
      currentState.userLabel = userLabel;
    }

    // Analyze uploaded payment screenshot with Gemini Vision.
    // Auto-generates license key if recipient name, GCash number, ₱40.00 amount, ref no, and today's timestamp <= 2 mins all match.
    if (currentState?.step === "awaiting_ref_no" && highestResPhoto) {
      let analysis = null;
      let analysisError = null;
      try {
        analysis = await analyzeTelegramPhoto(highestResPhoto.file_id);
      } catch (err) {
        analysisError = err.message || "AI analysis failed";
        console.error("Payment screenshot AI analysis error:", err);
      }

      const captionRef = caption.replace(/\s+/g, "").toUpperCase();
      const refLabel = analysis?.refNo ||
        (/^[A-Z0-9-]{6,30}$/.test(captionRef) ? captionRef : "SCREENSHOT");
      let duplicateRef = false;
      let duplicateCheckFailed = false;
      try {
        duplicateRef = await isReferenceAlreadyUsed(refLabel, chatKey);
      } catch (err) {
        duplicateCheckFailed = true;
        console.error("Reference duplicate check failed:", err);
      }

      const autoEval = evaluateAutoApproval(analysis, duplicateRef);
      if (duplicateCheckFailed) {
        autoEval.eligible = false;
        autoEval.reasons.push("Duplicate-reference lookup failed; manual verification required");
      }

      if (autoEval.eligible) {
        const cleanDeviceId = String(currentState.deviceId || "").toUpperCase();
        const generatedCode = await deliverActivationCode(chatId, cleanDeviceId, refLabel);
        await deletePendingRequest(chatKey);

        if (ADMIN_CHAT_ID && ADMIN_CHAT_ID !== "YOUR_ADMIN_CHAT_ID") {
          const autoReport =
            `⚡ AUTO-APPROVED PAYMENT (GEMINI VISION)\n` +
            `User: ${userLabel}\n` +
            `Device ID: ${cleanDeviceId}\n` +
            `Activation Code: ${generatedCode}\n` +
            `Recipient: ${analysis.recipientName} (${analysis.recipientPhone})\n` +
            `Amount: ₱${analysis.amount} (Total: ₱${analysis.totalAmountSent})\n` +
            `Reference: ${refLabel}\n` +
            `Receipt Time: ${autoEval.timeInfo ? autoEval.timeInfo.formattedPh : analysis.date}\n` +
            `Delay: ${autoEval.timeInfo ? `${Math.max(0, Math.floor(autoEval.timeInfo.ageMinutes))} min(s)` : "Within 2 mins"}`;

          try {
            await sendPhoto(ADMIN_CHAT_ID, highestResPhoto.file_id, autoReport.slice(0, 1000));
          } catch (photoErr) {
            console.error("Admin auto-approve photo notification failed:", photoErr);
            await sendMessage(ADMIN_CHAT_ID, autoReport);
          }
        }

        return res.status(200).send("OK");
      }

      // Fallback to Manual Admin Approval
      currentState.step = "awaiting_admin_approval";
      currentState.refNo = refLabel;
      currentState.userLabel = userLabel;
      currentState.photoFileId = highestResPhoto.file_id;
      currentState.paymentAnalysis = analysis;
      currentState.duplicateRef = duplicateRef;
      await setPendingRequest(chatKey, currentState);

      const fallbackReasonSummary = autoEval.reasons.join("; ");

      await sendMessage(
        chatId,
        `Thank you. Your payment screenshot has been submitted for MANUAL admin verification.\n\n` +
        `Contact When Still Pending: ${fb}\n` + 
        `AI-detected amount: ${analysis?.amount ? `₱${analysis.amount}` : "Not detected"}\n` +
        `Reference: ${refLabel}\n` +
        `Recipient name match: ${analysis?.recipientNameMatches ? "MATCH" : "Not confirmed"}\n` +
        `Recipient number match: ${analysis?.recipientMatches ? "MATCH" : "Not confirmed"}\n` +
        `Receipt time: ${autoEval.timeInfo ? autoEval.timeInfo.formattedPh : (analysis?.date || "Not detected")}\n` +
        `${duplicateRef ? "⚠️ This reference appears in a previous activation record.\n" : ""}` +
        `\nNote: Your payment is unverified. Your request has been forwarded to the admin for manual review—please wait for confirmation.`
      );

      if (ADMIN_CHAT_ID && ADMIN_CHAT_ID !== "YOUR_ADMIN_CHAT_ID") {
        const keyboard = buildApprovalKeyboard(chatId, currentState.deviceId);
        const details =
          `PAYMENT SCREENSHOT - MANUAL APPROVAL REQUIRED\n` +
          `Reason: ${fallbackReasonSummary}\n\n` +
          `User: ${userLabel}\nDevice ID: ${currentState.deviceId}\n` +
          `AI-detected amount: ${analysis?.amount ? `₱${analysis.amount}` : "Not detected"} (Total: ${analysis?.totalAmountSent ? `₱${analysis.totalAmountSent}` : "N/A"})\n` +
          `Expected amount: ₱${PAYMENT_AMOUNT}\nReference: ${refLabel}\n` +
          `Transaction date: ${autoEval.timeInfo ? autoEval.timeInfo.formattedPh : (analysis?.date || "Not detected")}\n` +
          `Receipt type: ${analysis?.receiptType || "Unknown"}\n` +
          `Recipient name: ${analysis?.recipientName || "Not detected"} (${analysis?.recipientNameMatches ? "MATCH" : "NO MATCH"})\n` +
          `Recipient number: ${analysis?.recipientPhone || "Not detected"} (${analysis?.recipientMatches ? "MATCH" : "NO MATCH"})\n` +
          `AI assessment: ${analysis?.assessment || "manual_review"}\n` +
          `Visual risk: ${analysis?.visualRisk || "unknown"}\n` +
          `Visual concerns: ${(analysis?.concerns || []).join("; ") || "None detected"}\n` +
          `Missing fields: ${(analysis?.missingFields || []).join(", ") || "None reported"}\n` +
          `Duplicate reference: ${duplicateRef ? "YES - CHECK BEFORE APPROVAL" : "Not found in activation log"}\n` +
          `${analysisError ? `AI analysis error: ${analysisError}\n` : ""}` +
          `AI-visible text summary: ${(analysis?.ocrText || "No readable text extracted").slice(0, 700)}\n\n` +
          `Confirm the actual GCash transaction in your account before approving.`;
        try {
          try {
            await sendPhoto(ADMIN_CHAT_ID, highestResPhoto.file_id, details.slice(0, 1000), keyboard);
          } catch (photoErr) {
            console.error("Admin payment photo notification failed:", photoErr);
            await sendMessage(
              ADMIN_CHAT_ID,
              `⚠️ PHOTO DELIVERY FAILED; TEXT REPORT FOLLOWS\n\n${details.slice(0, 3500)}`,
              keyboard
            );
          }
          if (details.length > 1000) {
            await sendMessage(ADMIN_CHAT_ID, `Additional AI analysis details:\n${details.slice(1000, 3500)}`);
          }
        } catch (adminErr) {
          console.error("Could not notify configured admin chat:", adminErr);
          await sendMessage(
            chatId,
            `Your screenshot was analyzed, but the bot could not notify the admin. Please contact support. Admin notification error: ${String(adminErr.message || adminErr).slice(0, 250)}`
          );
        }
      }
      return res.status(200).send("OK");
    }

    // User → Admin relay kapag may active chat token ang user at hindi nagsisimula ng bagong command
    const isBotCommand = /^\/(start|generate|openchat|help)(\s|$)/i.test(text);
    const activeUserSession = getActiveSessionByUser(chatKey);
    if (
      chatKey !== String(ADMIN_CHAT_ID) &&
      activeUserSession &&
      !isBotCommand
    ) {
      activeUserSession.userLabel = userLabel;
      activeChatSessions.set(chatKey, activeUserSession);

      const relayHeader = `💬 User Reply [Token #${activeUserSession.token}]\nUser: ${userLabel}\nDevice ID: ${activeUserSession.deviceId}`;

      if (highestResPhoto) {
        await sendPhoto(
          ADMIN_CHAT_ID,
          highestResPhoto.file_id,
          `${relayHeader}${caption ? `\nMessage: ${caption}` : ""}`,
          buildCloseChatKeyboard(activeUserSession.token)
        );
      } else if (text) {
        await sendMessage(
          ADMIN_CHAT_ID,
          `${relayHeader}\nMessage:\n${text}`,
          buildCloseChatKeyboard(activeUserSession.token)
        );
      }

      await sendMessage(
        chatId,
        `✅ Sent to support (Token #${activeUserSession.token}).`
      );
      return res.status(200).send("OK");
    }

    if (!text) return res.status(200).send("OK");

    if (/^\/start(\s|$)/i.test(text)) {
      await deletePendingRequest(chatKey);
      await sendMessage(
        chatId,
        `Good day. Welcome to the GB Eraser License Activation Service.\n\nDownload App:\n${APP_DOWNLOAD_URL}\n\nPlease send /generate to initiate activation code generation, /openchat to message support directly, or /help to view available commands.`
      );
    } else if (/^\/openchat(\s|$)/i.test(text)) {
      const initialNote = text.replace(/^\/openchat\s*/i, "").trim();
      const deviceCtx = currentState?.deviceId || "GENERAL";
      const session = openUserChatSession(chatKey, userLabel, deviceCtx);

      await sendMessage(
        chatId,
        `💬 Direct chat request opened (Token #${session.token}).\n\nYou can type your message or send a screenshot here—it will be forwarded to support once connected.`
      );

      if (ADMIN_CHAT_ID && ADMIN_CHAT_ID !== "YOUR_ADMIN_CHAT_ID") {
        await sendMessage(
          ADMIN_CHAT_ID,
          `💬 User requested direct chat:\nUser: ${userLabel}\nDevice ID: ${session.deviceId}\nChat Token: #${session.token}${
            initialNote ? `\nInitial Message: ${initialNote}` : ""
          }\n\nClick "Chat User" below to open the chat session.`,
          buildOpenChatKeyboard(session.token)
        );
      }
    } else if (/^\/help(\s|$)/i.test(text)) {
      await sendMessage(
        chatId,
        "Available Commands:\n/start - Display the welcome message and app link\n/generate - Initiate activation code generation\n/openchat - Open a direct chat session with admin\n/log - View activated devices (Admin only)\n/msg - Send message to one user (Admin only)\n/broadcast - Send message to all users (Admin only)\n/endchat - Close active chat token (Admin only)\n/debugenv - Check GitHub env status (Admin only)\n/testadmin - Test admin bot configuration (Admin only)\n/help - Display this command list"
      );
    } else if (/^\/testadmin(\s|$)/i.test(text)) {
      if (chatKey !== String(ADMIN_CHAT_ID)) {
        await sendMessage(chatId, "This command is restricted to administrators only.");
      } else {
        await sendMessage(chatId, `✅ Admin bot test successful.\nConfigured ADMIN_CHAT_ID: ${ADMIN_CHAT_ID}\nGitHub persistence: ${hasGithubConfig() ? "CONFIGURED" : "NOT CONFIGURED"}\nPending request file: ${GITHUB_PENDING_PATH}`);
      }
    } else if (/^\/debugenv(\s|$)/i.test(text)) {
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
    } else if (/^\/generate(\s|$)/i.test(text)) {
      closeChatToken(chatKey, "restarted_generate");
      await setPendingRequest(chatKey, {
        step: "awaiting_device_id",
        deviceId: null,
        userLabel,
        refNo: null,
        photoFileId: null,
      });
      await sendMessage(
        chatId,
        "Kindly provide your Android Device ID (alphanumeric characters and hyphens only, 4 to 80 characters)."
      );
    } else if (/^\/approve(\s|$)/i.test(text)) {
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
    } else if (/^\/log(\s|$)/i.test(text)) {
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
    } else if (/^\/msg(\s|$)/i.test(text)) {
      if (chatKey !== String(ADMIN_CHAT_ID)) {
        await sendMessage(
          chatId,
          "This command is restricted to administrators only."
        );
      } else {
        const match = text.match(/^\/msg\s+(\S+)\s+([\s\S]+)$/i);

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
    } else if (/^\/broadcast(\s|$)/i.test(text)) {
      if (chatKey !== String(ADMIN_CHAT_ID)) {
        await sendMessage(
          chatId,
          "This command is restricted to administrators only."
        );
      } else {
        const broadcastMsg = text.replace(/^\/broadcast\s*/i, "").trim();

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
            .map((line) => line.split("|")[0].trim())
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
          if (await isReferenceAlreadyUsed(refNo)) {
            await sendMessage(chatId, `⚠️ Reference number ${refNo} is already in a previous activation record. Please contact support for manual checking.`);
            return res.status(200).send("OK");
          }
          currentState.step = "awaiting_admin_approval";
          currentState.refNo = refNo;
          currentState.userLabel = userLabel;
          await setPendingRequest(chatKey, currentState);

          await sendMessage(
            chatId,
            `Thank you. Your Reference Number (${refNo}) for Device ID ${currentState.deviceId} has been submitted for verification.\n\nPlease wait while the administrator confirms your ₱${PAYMENT_AMOUNT} GCash payment.`
          );

          if (ADMIN_CHAT_ID && ADMIN_CHAT_ID !== "YOUR_ADMIN_CHAT_ID") {
            const keyboard = buildApprovalKeyboard(chatId, currentState.deviceId);
            await sendMessage(
              ADMIN_CHAT_ID,
              `GCash Payment Reference Submitted:\nUser: ${userLabel}\nDevice ID: ${currentState.deviceId}\nReference No.: ${refNo}\nAmount: ₱${PAYMENT_AMOUNT}\nGCash: ${GCASH_NUMBER}`,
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
          await setPendingRequest(chatKey, {
            step: "awaiting_ref_no",
            deviceId,
            userLabel,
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
