const express = require("express");
const router = express.Router();

const {
  createLead,
  getLeads,
  updateLead,
  deleteLead,
  pushLeadToLeadrat,
  rejectLeadFromLeadrat,
  undoLeadRejectionFromLeadrat,
} = require("../controllers/leadController");

const { protect, authorize } = require("../middleware/authMiddleware");

// PUBLIC: Website enquiry form. This only saves to our database; it does NOT
// automatically send the enquiry to Leadrat.
router.post("/", createLead);

// SUPERADMIN ONLY: Explicitly approve/push or reject an enquiry for Leadrat.
router.post("/:id/push-to-leadrat", protect, authorize("SuperAdmin"), pushLeadToLeadrat);
router.post("/:id/reject-from-leadrat", protect, authorize("SuperAdmin"), rejectLeadFromLeadrat);
router.post("/:id/undo-rejection", protect, authorize("SuperAdmin"), undoLeadRejectionFromLeadrat);

// SUPERADMIN ONLY: Existing lead-management endpoints.
router.get("/", protect, authorize("SuperAdmin"), getLeads);
router.patch("/:id", protect, authorize("SuperAdmin"), updateLead);
router.delete("/:id", protect, authorize("SuperAdmin"), deleteLead);

module.exports = router;
