const { createAssistantStream } = require("../services/assistantService");
const AssistantSession = require("../models/AssistantSession");

const MAX_MESSAGES = 12;
const MAX_MESSAGE_LENGTH = 1600;
const MAX_TOTAL_INPUT_LENGTH = 10000;
const MAX_RESPONSES_PER_VISITOR = 5;
const SESSION_TTL_DAYS = 30;

function isValidVisitorId(value) {
  return typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value);
}

async function reserveVisitorResponse(visitorId) {
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  // The counter increment is atomic in MongoDB, so simultaneous requests
  // cannot reserve more than five response slots for one visitor ID.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = await AssistantSession.findOne({ visitorId }).lean();

    if (!existing) {
      try {
        const created = await AssistantSession.create({
          visitorId,
          responsesUsed: 1,
          expiresAt,
        });
        return created;
      } catch (error) {
        if (error?.code === 11000) continue;
        throw error;
      }
    }

    const updated = await AssistantSession.findOneAndUpdate(
      { visitorId, responsesUsed: { $lt: MAX_RESPONSES_PER_VISITOR } },
      { $inc: { responsesUsed: 1 }, $set: { expiresAt } },
      { new: true }
    ).lean();

    if (updated) return updated;
    return null;
  }

  const updated = await AssistantSession.findOneAndUpdate(
    { visitorId, responsesUsed: { $lt: MAX_RESPONSES_PER_VISITOR } },
    { $inc: { responsesUsed: 1 }, $set: { expiresAt } },
    { new: true }
  ).lean();
  return updated || null;
}

async function releaseVisitorResponse(visitorId) {
  if (!visitorId) return;
  await AssistantSession.updateOne(
    { visitorId, responsesUsed: { $gt: 0 } },
    { $inc: { responsesUsed: -1 } }
  );
}

function normalizeMessages(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MESSAGES) {
    return null;
  }

  const messages = [];
  for (const message of value) {
    if (!message || !["user", "assistant"].includes(message.role)) return null;
    if (typeof message.content !== "string") return null;
    const content = message.content.trim();
    if (!content || content.length > MAX_MESSAGE_LENGTH) return null;
    messages.push({ role: message.role, content });
  }

  if (messages[messages.length - 1].role !== "user") return null;
  const totalLength = messages.reduce((sum, message) => sum + message.content.length, 0);
  if (totalLength > MAX_TOTAL_INPUT_LENGTH) return null;
  return messages;
}

function sendJsonError(res, message, status) {
  if (res.headersSent) {
    res.write(`event: error\ndata: ${JSON.stringify({ type: "error", message })}\n\n`);
    return res.end();
  }
  return res.status(status).json({ error: message });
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
    return "The AI request was rejected. Please check the configured OPENAI_MODEL and project access.";
  }
  if (error?.message === "OPENAI_API_KEY is not configured on the backend server.") {
    return "The AI assistant is not configured yet. Please contact the website administrator.";
  }
  return "The AI assistant could not complete this request. Please try again in a moment.";
}

async function chat(req, res) {
  const messages = normalizeMessages(req.body?.messages);
  const visitorId = req.body?.visitorId;
  if (!isValidVisitorId(visitorId)) {
    return res.status(400).json({ error: "A valid assistant visitor session is required." });
  }
  if (!messages) {
    return res.status(400).json({
      error: `Please send a valid conversation containing up to ${MAX_MESSAGES} messages. Each message must be at most ${MAX_MESSAGE_LENGTH} characters.`,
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
    return res.status(429).json({
      code: "CHAT_LIMIT_REACHED",
      limit: MAX_RESPONSES_PER_VISITOR,
      error: "The five-response assistant limit has been reached for this visitor session.",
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

  let upstream;
  let timeout;
  try {
    timeout = setTimeout(() => abortController.abort(), 60000);
    if (typeof timeout.unref === "function") timeout.unref();

    upstream = await createAssistantStream(messages, abortController.signal);
    reservationConsumed = true; // This request reached the AI provider.
    if (clientDisconnected || res.destroyed) return;

    res.status(200);
    res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Assistant-Responses-Used": String(reservation.responsesUsed),
      "Access-Control-Expose-Headers": "X-Assistant-Responses-Used",
    });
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
      try {
        reader.releaseLock();
      } catch (_) {
        // Stream may have been closed by the provider.
      }
    }

    if (!res.writableEnded && !res.destroyed) res.end();
  } catch (error) {
    if (!reservationConsumed) {
      try {
        await releaseVisitorResponse(visitorId);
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
