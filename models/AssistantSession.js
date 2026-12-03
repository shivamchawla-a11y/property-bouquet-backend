const mongoose = require("mongoose");

const assistantSessionSchema = new mongoose.Schema(
  {
    visitorId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    responsesUsed: {
      type: Number,
      default: 0,
      min: 0,
      max: 10,
    },
    // The quota window starts on the visitor's first AI request and resets after 24 hours.
    windowStartedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    // TTL cleanup is only for old session documents. The quota reset is enforced separately.
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("AssistantSession", assistantSessionSchema);