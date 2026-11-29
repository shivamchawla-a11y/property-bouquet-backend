const express = require("express");
const { chat } = require("../controllers/assistantController");

const router = express.Router();

const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 20;
const requestCounts = new Map();

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function rateLimit(req, res, next) {
  const now = Date.now();
  const ip = getClientIp(req);
  let entry = requestCounts.get(ip);

  if (!entry || now - entry.startedAt >= WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    requestCounts.set(ip, entry);
  }

  if (entry.count >= MAX_REQUESTS_PER_WINDOW) {
    return res.status(429).json({
      error: "You've sent several messages in a short time. Please try again in a few minutes.",
    });
  }
 
  entry.count += 1;

  if (requestCounts.size > 2000) {
    for (const [key, value] of requestCounts.entries()) {
      if (now - value.startedAt >= WINDOW_MS) requestCounts.delete(key);
    }
  }

  return next();
}

router.get("/health", (_req, res) => {
  res.json({ success: true, service: "property-bouquet-assistant" });
});

router.post("/chat", rateLimit, chat);

module.exports = router;
