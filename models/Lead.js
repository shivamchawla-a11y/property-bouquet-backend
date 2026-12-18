
const mongoose = require("mongoose");

const leadSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    phone: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },

    property: {
      type: String,
      default: "",
      trim: true,
    },

    /*
    ========================================================
    LEAD TYPE
    ========================================================
    */

    leadType: {
      type: String,
      enum: [
        "General",
        "Property Enquiry",
        "Website Enquiry",
        "Private Consultation",
        "ROI Calculator",
      ],
      default: "General",
    },

    /*
    ========================================================
    LEAD SOURCE
    ========================================================
    */

    source: {
      type: String,
      enum: [
        "Website",
        "Website - 4 Second Popup",
        "Website - Floating Contact Widget",
        "Property Preview",
        "Property Auto Popup",
        "Facebook",
        "Google",
        "Referral",
        "Private Consultation",
        "ROI Calculator",

        // Property card enquiry sources
        "Featured Projects",
        "Recommended Projects",
        "Trending Projects",
      ],
      default: "Website",
    },

    /*
    ========================================================
    PAGE CONTEXT
    ========================================================
    Stores the exact website page from which the enquiry
    was submitted.
    ========================================================
    */

    pageUrl: {
      type: String,
      default: "",
      trim: true,
    },

    pagePath: {
      type: String,
      default: "",
      trim: true,
    },

    pageTitle: {
      type: String,
      default: "",
      trim: true,
    },

    /*
    ========================================================
    PROPERTY ENQUIRY DETAILS
    ========================================================
    Optional fields: older website forms and existing leads
    continue to work without supplying any of these.
    */

    buyerType: {
      type: String,
      enum: ["", "buyer", "channel_partner"],
      default: "",
      trim: true,
    },

    enquiryIntent: {
      type: String,
      enum: [
        "",
        "auto",
        "consultation",
        "price",
        "brochure",
        "floorplan",
        "masterplan",
        "visit",
      ],
      default: "",
      trim: true,
    },

    countryCode: {
      type: String,
      default: "+91",
      enum: ["+91"],
    },

    // Null means that an older form did not supply a consent record.
    // Do not silently mark historic enquiries as having consented.
    consent: {
      type: Boolean,
      default: null,
    },

    consentMethod: {
      type: String,
      enum: ["", "form_submission", "checkbox"],
      default: "",
    },

    consentAt: {
      type: Date,
      default: null,
    },

    /*
    ========================================================
    CAMPAIGN ATTRIBUTION
    ========================================================
    Match the website's UTM query parameter names.
    */

    utm_source: { type: String, trim: true, maxlength: 200, default: "" },
    utm_medium: { type: String, trim: true, maxlength: 200, default: "" },
    utm_campaign: { type: String, trim: true, maxlength: 200, default: "" },
    utm_content: { type: String, trim: true, maxlength: 200, default: "" },
    utm_term: { type: String, trim: true, maxlength: 200, default: "" },

    /*
    ========================================================
    LEAD STATUS
    ========================================================
    */

    status: {
      type: String,
      enum: [
        "New",
        "Interested",
        "Not Interested",
        "Visit",
        "Closed",
      ],
      default: "New",
    },

    /*
    ========================================================
    PRIORITY
    ========================================================
    */

    priority: {
      type: String,
      enum: ["Hot", "Warm", "Cold"],
      default: "Warm",
    },

    /*
    ========================================================
    ASSIGNED AGENT
    ========================================================
    */

    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    /*
    ========================================================
    ROI CALCULATOR DETAILS
    ========================================================
    */

    roiDetails: {
      propertyType: {
        type: String,
        default: "",
      },

      location: {
        type: String,
        default: "",
      },

      propertyValue: {
        type: Number,
        default: 0,
      },

      carpetArea: {
        type: Number,
        default: 0,
      },

      purchaseDate: {
        type: String,
        default: "",
      },

      holdingPeriod: {
        type: Number,
        default: 0,
      },

      downPayment: {
        type: Number,
        default: 0,
      },

      downPaymentPercent: {
        type: Number,
        default: 0,
      },

      loanAmount: {
        type: Number,
        default: 0,
      },

      loanPercent: {
        type: Number,
        default: 0,
      },

      interestRate: {
        type: Number,
        default: 0,
      },

      loanTenure: {
        type: Number,
        default: 0,
      },

      monthlyRent: {
        type: Number,
        default: 0,
      },

      rentEscalation: {
        type: Number,
        default: 0,
      },

      maintenance: {
        type: Number,
        default: 0,
      },

      propertyTax: {
        type: Number,
        default: 0,
      },

      insurance: {
        type: Number,
        default: 0,
      },

      otherExpenses: {
        type: Number,
        default: 0,
      },

      /*
      ========================================================
      OPTIONAL CALCULATED RESULTS
      ========================================================
      */

      totalInvestment: {
        type: Number,
        default: 0,
      },

      totalProfit: {
        type: Number,
        default: 0,
      },

      totalAppreciation: {
        type: Number,
        default: 0,
      },

      grossReturns: {
        type: Number,
        default: 0,
      },

      roi: {
        type: Number,
        default: 0,
      },
    },

    /*
    ========================================================
    LEADRAT CRM REVIEW / PUSH STATUS
    ========================================================
    New leads stay on the website until SuperAdmin pushes them.
    */

    leadratSyncStatus: {
      type: String,
      enum: [
        "Pending Review",
        "Sending",
        "Sent",
        "Rejected",
        "Failed",
        "Needs Verification",
      ],
      default: "Pending Review",
      index: true,
    },

    leadratSyncedAt: {
      type: Date,
      default: null,
    },

    leadratLastError: {
      type: String,
      default: "",
      trim: true,
    },

    leadratAttempts: {
      type: Number,
      default: 0,
    },

    leadratLastResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    /*
    ========================================================
    NOTES
    ========================================================
    */

    notes: [
      {
        text: String,

        addedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },

        createdAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
  },

  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Lead", leadSchema);
