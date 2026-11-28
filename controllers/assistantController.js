const { createAssistantStream } = require("../services/assistantService");

const MAX_MESSAGES = 12;
const MAX_MESSAGE_LENGTH = 1600;
const MAX_TOTAL_INPUT_LENGTH = 10000;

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
  if (!messages) {
    return res.status(400).json({
      error: `Please send a valid conversation containing up to ${MAX_MESSAGES} messages. Each message must be at most ${MAX_MESSAGE_LENGTH} characters.`,
    });
  }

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
    if (clientDisconnected || res.destroyed) return;

    res.status(200);
    res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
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
