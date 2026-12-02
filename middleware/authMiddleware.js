const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const User = require("../models/User");
const mongoose = require("mongoose");

// ============================================================
// 🔐 PROTECT
// ============================================================
// Used for routes that REQUIRE authentication.
// If no valid token exists → 401
// ============================================================

exports.protect = (req, res, next) => {
  console.log("🔥 PROTECT MIDDLEWARE HIT");

  try {
    let token;

    // ----------------------------------------------------------
    // Bearer token
    // ----------------------------------------------------------
    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith("Bearer")
    ) {
      token = req.headers.authorization.split(" ")[1];
    }

    // ----------------------------------------------------------
    // Cookie token
    // ----------------------------------------------------------
    else if (req.cookies?.token) {
      token = req.cookies.token;
    }

    // ----------------------------------------------------------
    // No token
    // ----------------------------------------------------------
    if (!token) {
      return res.status(401).json({
        message: "Not authorized",
      });
    }

    // ----------------------------------------------------------
    // Verify JWT
    // ----------------------------------------------------------
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET
    );

    req.user = decoded;

    console.log("✅ AUTHENTICATED USER:", {
      id: decoded.id,
      role: decoded.role,
    });

    next();
  } catch (err) {
    console.error("AUTH ERROR:", err);

    return res.status(401).json({
      message: "Invalid token",
    });
  }
};


// ============================================================
// 🔓 OPTIONAL PROTECT
// ============================================================
// Used for routes that are:
//   • Public for normal visitors
//   • Role-aware for logged-in users
//
// IMPORTANT:
// This middleware NEVER blocks the request.
// ============================================================

exports.optionalProtect = (req, res, next) => {
  console.log("🔎 OPTIONAL PROTECT MIDDLEWARE HIT");

  try {
    let token;

    // ----------------------------------------------------------
    // Bearer token
    // ----------------------------------------------------------
    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith("Bearer")
    ) {
      token = req.headers.authorization.split(" ")[1];
    }

    // ----------------------------------------------------------
    // Cookie token
    // ----------------------------------------------------------
    else if (req.cookies?.token) {
      token = req.cookies.token;
    }

    // ----------------------------------------------------------
    // No token = public visitor
    // ----------------------------------------------------------
    if (!token) {
      req.user = null;

      console.log("👤 PUBLIC REQUEST");

      return next();
    }

    // ----------------------------------------------------------
    // Verify token
    // ----------------------------------------------------------
    try {
      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET
      );

      req.user = decoded;

      console.log("✅ OPTIONAL AUTH USER:", {
        id: decoded.id,
        role: decoded.role,
      });
    } catch (err) {
      // --------------------------------------------------------
      // Invalid / expired token
      // --------------------------------------------------------
      console.warn(
        "⚠️ OPTIONAL AUTH TOKEN INVALID/EXPIRED"
      );

      req.user = null;
    }

    next();
  } catch (err) {
    console.error(
      "OPTIONAL AUTH ERROR:",
      err
    );

    req.user = null;

    next();
  }
};


// ============================================================
// 🤖 AI AUTOMATION AUTHENTICATION
// ============================================================
// Used ONLY by:
// POST /api/properties/ai-create
//
// n8n authenticates using:
// X-AI-Automation-Key
//
// The key is stored privately in the backend .env file.
//
// The automation is mapped to an existing active user using:
// AI_AUTOMATION_USER_EMAIL
//
// This avoids storing a personal JWT inside n8n.
// ============================================================


exports.aiAutomationAuth = async (req, res, next) => {
  console.log("AI AUTOMATION AUTH: request received");

  try {
    // 1. Verify the private n8n automation key.
    const providedKey = req.headers["x-ai-automation-key"];
    const configuredKey = process.env.AI_AUTOMATION_KEY;

    if (!configuredKey) {
      console.error("AI AUTOMATION AUTH: AI_AUTOMATION_KEY is not configured");
      return res.status(500).json({
        success: false,
        message: "AI automation authentication is not configured on the server.",
      });
    }

    if (!providedKey) {
      return res.status(401).json({
        success: false,
        message: "AI automation authentication required.",
      });
    }

    const providedBuffer = Buffer.from(String(providedKey));
    const configuredBuffer = Buffer.from(String(configuredKey));

    const keyIsValid =
      providedBuffer.length === configuredBuffer.length &&
      crypto.timingSafeEqual(providedBuffer, configuredBuffer);

    if (!keyIsValid) {
      return res.status(401).json({
        success: false,
        message: "Invalid AI automation key.",
      });
    }

    // 2. Read the initiating user's Bearer token.
    const authorization = String(req.headers.authorization || "");
    const tokenMatch = authorization.match(/^Bearer\s+([^\s]+)$/i);

    if (!tokenMatch) {
      return res.status(401).json({
        success: false,
        message: "Agent authentication token missing.",
      });
    }

    if (!process.env.JWT_SECRET) {
      console.error("AI AUTOMATION AUTH: JWT_SECRET is not configured");
      return res.status(500).json({
        success: false,
        message: "User authentication is not configured on the server.",
      });
    }

    // 3. Verify the JWT.
    let decoded;
    try {
      decoded = jwt.verify(tokenMatch[1], process.env.JWT_SECRET);
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: "Your login session is invalid or expired. Please log in again.",
      });
    }

    // Login currently signs { id, role }. The other fields support older tokens.
    const userId = decoded.id || decoded._id || decoded.userId || decoded.sub;

    if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) {
      return res.status(401).json({
        success: false,
        message: "The login token does not contain a valid user ID. Please log in again.",
      });
    }

    // 4. Load the user by ID, then check status separately.
    // Do not include isActive:true in the MongoDB query: older User documents
    // may predate this field even though the User schema defaults it to true.
    const user = await User.findById(userId)
      .select("_id name email role isActive");

    if (!user) {
      console.error("AI AUTOMATION AUTH: no database user for JWT ID", {
        userId: String(userId),
        database: mongoose.connection.name,
      });

      return res.status(401).json({
        success: false,
        message: "The account linked to this login session no longer exists. Please log out and log in again.",
      });
    }

    // The User schema defaults isActive to true. Treat a missing legacy value
    // as that default; an explicit false still revokes access immediately.
    if (user.isActive === false) {
      console.warn("AI AUTOMATION AUTH: inactive user attempted access", {
        userId: String(user._id),
        email: user.email,
      });

      return res.status(403).json({
        success: false,
        message: "Your account is inactive. Contact an administrator.",
      });
    }

    // 5. Supply the actual database user to authorize() and the controller.
    req.user = {
      id: user._id.toString(),
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
    };

    console.log("AI AUTOMATION AUTH: authenticated", {
      userId: req.user.id,
      role: req.user.role,
      database: mongoose.connection.name,
    });

    return next();
  } catch (error) {
    console.error("AI AUTOMATION AUTH ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "AI automation authentication failed.",
    });
  }
};


// ============================================================
// 🔐 AUTHORIZE
// ============================================================
// Usage:
//
// authorize("SuperAdmin")
// authorize("SuperAdmin", "Agent")
//
// Only the supplied roles are allowed.
// ============================================================

exports.authorize = (...roles) => {
  return (req, res, next) => {
    console.log(
      "🔥 AUTHORIZE HIT",
      req.user
    );

    // ----------------------------------------------------------
    // User must already be authenticated
    // ----------------------------------------------------------
    if (!req.user) {
      return res.status(401).json({
        message: "Not authenticated",
      });
    }

    // ----------------------------------------------------------
    // Check role
    // ----------------------------------------------------------
    if (!roles.includes(req.user.role)) {
      console.warn(
        `⛔ ACCESS DENIED — ROLE: ${req.user.role}`
      );

      return res.status(403).json({
        message: "Forbidden",
      });
    }

    // ----------------------------------------------------------
    // Authorized
    // ----------------------------------------------------------
    console.log(
      `✅ ACCESS GRANTED — ROLE: ${req.user.role}`
    );

    next();
  };
};