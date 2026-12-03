const { createAssistantStream } = require("../services/assistantService");
const AssistantSession = require("../models/AssistantSession");

const MAX_MESSAGES = 12;
const MAX_USER_MESSAGE_LENGTH = 2500;
const MAX_ASSISTANT_MESSAGE_LENGTH = 10000;
const MAX_TOTAL_INPUT_LENGTH = 30000;
const MAX_RESPONSES_PER_VISITOR = 10;
const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;
const SESSION_DOCUMENT_TTL_MS = 35 * 24 * 60 * 60 * 1000;

function isValidVisitorId(value) {
  return typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value);
}

/**
 * Reserve one response slot atomically.
 * The quota window begins on the first request and resets 24 hours later.
 * MongoDB remains the source of truth; the browser's local-storage count is UI only.
 */
async function reserveVisitorResponse(visitorId) {
  const now = new Date();
  const resetThreshold = new Date(now.getTime() - SESSION_WINDOW_MS);
  const documentExpiry = new Date(now.getTime() + SESSION_DOCUMENT_TTL_MS);

  try {
    await AssistantSession.updateOne(
      { visitorId },
      {
        $setOnInsert: {
          visitorId,
          responsesUsed: 0,
          windowStartedAt: now,
          expiresAt: documentExpiry,
        },
      },
      { upsert: true }
    );
  } catch (error) {
    // Another simultaneous request may have inserted the same unique visitorId.
    if (error?.code !== 11000) throw error;
  }

  // Exactly one concurrent request can roll an expired quota window forward.
  await AssistantSession.updateOne(
    {
      visitorId,
      $or: [
        { windowStartedAt: { $exists: false } },
        { windowStartedAt: { $lte: resetThreshold } },
      ],
    },
    {
      $set: {
        responsesUsed: 0,
        windowStartedAt: now,
        expiresAt: documentExpiry,
      },
    }
  );

  const reservation = await AssistantSession.findOneAndUpdate(
    { visitorId, responsesUsed: { $lt: MAX_RESPONSES_PER_VISITOR } },
    {
      $inc: { responsesUsed: 1 },
      $set: { expiresAt: documentExpiry },
    },
    { new: true }
  ).lean();

  return reservation || null;
}

async function releaseVisitorResponse(visitorId, windowStartedAt) {
  if (!visitorId) return;
  await AssistantSession.updateOne(
    { visitorId, windowStartedAt, responsesUsed: { $gt: 0 } },
    { $inc: { responsesUsed: -1 } }
  );
}

function normalizeMessages(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MESSAGES) return null;
  const messages = [];

  for (const message of value) {
    if (!message || !["user", "assistant"].includes(message.role)) return null;
    if (typeof message.content !== "string") return null;
    const content = message.content.trim();
    const messageLimit = message.role === "user"
      ? MAX_USER_MESSAGE_LENGTH
      : MAX_ASSISTANT_MESSAGE_LENGTH;
    if (!content || content.length > messageLimit) return null;
    messages.push({ role: message.role, content });
  }

  if (messages[messages.length - 1].role !== "user") return null;
  const totalLength = messages.reduce((sum, message) => sum + message.content.length, 0);
  if (totalLength > MAX_TOTAL_INPUT_LENGTH) return null;
  return messages;
}

function sendJsonError(res, message, status, extra = {}) {
  if (res.headersSent) {
    res.write(`event: error\ndata: ${JSON.stringify({ type: "error", message })}\n\n`);
    return res.end();
  }
  return res.status(status).json({ error: message, ...extra });
}

function publicErrorMessage(error) {
  const providerStatus = Number(error?.providerStatus || error?.status || 0);
  if (providerStatus === 401 || providerStatus === 403) {
    return "The AI service credentials were not accepted. Please check OPENAI_API_KEY in the backend .env file.";
  }
  if (providerStatus === 429) {
    return "The AI service is temporarily rate-limited or out of API quota. Please try again shortly.";
  }
  if (providerStatus === 400) {
    return "The AI request was rejected. Check OPENAI_MODEL and confirm that the API project has access to it.";
  }
  if (error?.message === "OPENAI_API_KEY is not configured on the backend server.") {
    return "The AI assistant is not configured yet. Please contact the website administrator.";
  }
  if (error?.message === "OPENAI_MODEL is not configured on the backend server.") {
    return "The AI model is not configured. Please check OPENAI_MODEL in the backend environment.";
  }
  return "The AI assistant could not complete this request. Please try again in a moment.";
}

function setQuotaHeaders(res, session) {
  const windowStartedAt = session?.windowStartedAt ? new Date(session.windowStartedAt) : new Date();
  const resetAt = new Date(windowStartedAt.getTime() + SESSION_WINDOW_MS);
  res.set({
    "X-Assistant-Responses-Used": String(session?.responsesUsed || 0),
    "X-Assistant-Window-Started-At": windowStartedAt.toISOString(),
    "X-Assistant-Responses-Reset-At": resetAt.toISOString(),
    "Access-Control-Expose-Headers": "X-Assistant-Responses-Used, X-Assistant-Window-Started-At, X-Assistant-Responses-Reset-At",
  });
}

async function chat(req, res) {
  const messages = normalizeMessages(req.body?.messages);
  const visitorId = req.body?.visitorId;

  if (!isValidVisitorId(visitorId)) {
    return res.status(400).json({ error: "A valid assistant visitor session is required." });
  }
  if (!messages) {
    return res.status(400).json({
      error: `Please send a valid conversation containing up to ${MAX_MESSAGES} messages. User messages must be at most ${MAX_USER_MESSAGE_LENGTH} characters and saved assistant replies at most ${MAX_ASSISTANT_MESSAGE_LENGTH} characters.`,
    });
  }

  let reservation;
  try {
    reservation = await reserveVisitorResponse(visitorId);
  } catch (error) {
    console.error("[Property Bouquet AI] Could not reserve visitor response:", error?.message || error);
    return res.status(503).json({ error: "The assistant usage check is temporarily unavailable. Please try again." });
  }

  if (!reservation) {
    const current = await AssistantSession.findOne({ visitorId }).lean().catch(() => null);
    const windowStartedAt = current?.windowStartedAt ? new Date(current.windowStartedAt) : new Date();
    const resetAt = new Date(windowStartedAt.getTime() + SESSION_WINDOW_MS);
    return res.status(429).json({
      code: "CHAT_LIMIT_REACHED",
      limit: MAX_RESPONSES_PER_VISITOR,
      responsesUsed: MAX_RESPONSES_PER_VISITOR,
      resetAt: resetAt.toISOString(),
      error: "The ten-response assistant limit has been reached for this 24-hour visitor window.",
    });
  }

  let reservationConsumed = false;
  const abortController = new AbortController();
  let clientDisconnected = false;
  const handleClose = () => {
    if (!res.writableEnded) {
      clientDisconnected = true;
      abortController.abort();
    }
  };
  res.on("close", handleClose);

  let timeout;
  try {
    timeout = setTimeout(() => abortController.abort(), 60000);
    if (typeof timeout.unref === "function") timeout.unref();

    const upstream = await createAssistantStream(messages, abortController.signal);
    reservationConsumed = true;
    if (clientDisconnected || res.destroyed) return;

    res.status(200);
    res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    setQuotaHeaders(res, reservation);
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (clientDisconnected || res.destroyed) {
          abortController.abort();
          break;
        }
        const chunk = decoder.decode(value, { stream: true });
        if (chunk) res.write(chunk);
      }
      const finalChunk = decoder.decode();
      if (finalChunk && !res.destroyed) res.write(finalChunk);
    } finally {
      try { reader.releaseLock(); } catch (_) { /* stream may already be closed */ }
    }

    if (!res.writableEnded && !res.destroyed) res.end();
  } catch (error) {
    if (!reservationConsumed) {
      try {
        await releaseVisitorResponse(visitorId, reservation.windowStartedAt);
      } catch (releaseError) {
        console.error("[Property Bouquet AI] Could not release response reservation:", releaseError?.message || releaseError);
      }
    }

    if (clientDisconnected || error?.name === "AbortError") {
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }

    console.error("[Property Bouquet AI] Chat request failed:", error?.message || error);
    const status = error?.status === 503 ? 503 : error?.status === 429 ? 429 : 502;
    return sendJsonError(res, publicErrorMessage(error), status);
  } finally {
    if (timeout) clearTimeout(timeout);
    res.removeListener("close", handleClose);
  }
}

module.exports = { chat };