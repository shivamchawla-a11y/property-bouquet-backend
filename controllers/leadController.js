const Lead = require("../models/Lead");
const { Resend } = require("resend");

const resend = new Resend(process.env.RESEND_API_KEY);

// =========================================================
// PROPERTY BOUQUET BRAND CONFIGURATION
// =========================================================

const BRAND = {
  name: "Property Bouquet",
  logo: "https://propertybouquet.com/logowhole.webp",
  website: "https://propertybouquet.com",
  phone: "+919090106101",
  displayPhone: "+91 90901 06101",
  email: "info@propertybouquet.com",
  notificationEmail: [
  "kushank.pal@amethystlandbase.com",
  "shivam.chawla@amethystlandbase.com",
],
  green: "#0f3b2e",
  darkGreen: "#081f19",
  gold: "#c89d58",
  ivory: "#f7f3ee",
  white: "#ffffff",
  text: "#26342d",
  muted: "#73786f",
  border: "#e9e2d7",
  whatsapp: "#25D366",
};

// =========================================================
// SHARED HELPERS
// =========================================================

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const cleanString = (value, maxLength = 500) =>
  typeof value === "string"
    ? value.trim().slice(0, maxLength)
    : "";

// =========================================================
// PROPERTY POPUP METADATA — compatible with older website forms
// =========================================================

const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
];

const BUYER_TYPE_LABELS = Object.freeze({
  buyer: "Buyer / Investor",
  channel_partner: "Channel Partner",
});

const ENQUIRY_INTENT_LABELS = Object.freeze({
  auto: "Property Details",
  consultation: "Property Consultation",
  price: "Price Details",
  brochure: "Download Brochure",
  floorplan: "Floor Plans",
  masterplan: "Master Plan",
  visit: "Site Visit",
});

const CONSENT_METHOD_LABELS = Object.freeze({
  form_submission: "Form submission",
  checkbox: "Checkbox",
});

const UTM_LABELS = Object.freeze({
  utm_source: "UTM Source",
  utm_medium: "UTM Medium",
  utm_campaign: "UTM Campaign",
  utm_content: "UTM Content",
  utm_term: "UTM Term",
});

const isAllowedLeadEnum = (field, value) => {
  const allowed = Lead.schema.path(field)?.enumValues;
  return Array.isArray(allowed) && allowed.includes(value);
};

const normalizeOptionalLeadEnum = (field, value) => {
  const normalized = cleanString(value, 100);
  return normalized && isAllowedLeadEnum(field, normalized)
    ? normalized
    : "";
};

const resolveLeadPageContext = (body, property) => {
  // The property modal sends propertyUrl. Existing forms use pageUrl.
  // Keep pageUrl as the canonical MongoDB field used by the admin UI.
  const pageUrl = cleanString(body.pageUrl, 2000) ||
    cleanString(body.propertyUrl, 2000);

  let parsed = null;
  if (pageUrl) {
    try {
      const candidate = new URL(
        pageUrl,
        pageUrl.startsWith("/") && !pageUrl.startsWith("//")
          ? BRAND.website
          : undefined
      );
      if (candidate.protocol === "http:" || candidate.protocol === "https:") {
        parsed = candidate;
      }
    } catch {
      // Retain the original sanitized page URL for older forms.
    }
  }

  return {
    pageUrl,
    pagePath: cleanString(body.pagePath, 1000) ||
      cleanString(parsed?.pathname, 1000),
    pageTitle: cleanString(body.pageTitle, 500) ||
      (body.propertyUrl ? cleanString(property, 500) : ""),
    parsed,
  };
};

const normalizeLeadMetadata = (body, parsedPageUrl) => {
  // Do not infer consent for other forms; only retain an explicit boolean
  // supplied by the form. New modal submissions send form_submission.
  const consent = typeof body.consent === "boolean" ? body.consent : null;
  const consentMethod = consent === true
    ? normalizeOptionalLeadEnum("consentMethod", body.consentMethod)
    : "";

  const campaign = {};
  for (const key of UTM_KEYS) {
    campaign[key] = cleanString(body[key], 200) ||
      cleanString(parsedPageUrl?.searchParams.get(key), 200);
  }

  return {
    buyerType: normalizeOptionalLeadEnum("buyerType", body.buyerType),
    enquiryIntent: normalizeOptionalLeadEnum("enquiryIntent", body.enquiryIntent),
    countryCode: "+91",
    consent,
    consentMethod,
    consentAt: consent === true ? new Date() : null,
    ...campaign,
  };
};

const formatCurrency = (value) => {
  if (value === undefined || value === null || value === "") {
    return "—";
  }

  const number = Number(value);

  if (!Number.isFinite(number)) {
    return "—";
  }

  return `₹${number.toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  })}`;
};

const formatPercent = (value) => {
  if (value === undefined || value === null || value === "") {
    return "—";
  }

  const number = Number(value);

  if (!Number.isFinite(number)) {
    return "—";
  }

  return `${number.toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  })}%`;
};

const formatDate = (date = new Date()) => {
  const validDate = new Date(date);

  if (Number.isNaN(validDate.getTime())) {
    return "Not available";
  }

  return (
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }).format(validDate) + " IST"
  );
};

// Only allow HTTP and HTTPS links in emails.
const safeExternalUrl = (value) => {
  const raw = String(value ?? "").trim();

  try {
    const url = new URL(raw);

    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.href;
    }
  } catch {
    // Invalid URLs are intentionally omitted.
  }

  return "";
};

// Normalize Indian phone numbers before using them in contact links.
const normalizeIndianPhone = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");

  if (/^[6-9]\d{9}$/.test(digits)) {
    return digits;
  }

  if (/^91[6-9]\d{9}$/.test(digits)) {
    return digits.slice(2);
  }

  if (/^0[6-9]\d{9}$/.test(digits)) {
    return digits.slice(1);
  }

  return "";
};

const createWhatsAppUrl = (phone, message) => {
  const mobile = normalizeIndianPhone(phone);

  if (!mobile) {
    return "";
  }

  return `https://wa.me/91${mobile}?text=${encodeURIComponent(message)}`;
};

const createMailtoUrl = (email) => {
  const value = cleanString(email, 254);

  if (!value || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return "";
  }

  return `mailto:${value}`;
};

const emailLink = (url, label, color = BRAND.gold) => {
  const safeUrl = safeExternalUrl(url);

  if (!safeUrl) {
    return escapeHtml(label);
  }

  return `
    <a
      href="${escapeHtml(safeUrl)}"
      target="_blank"
      style="color:${color};text-decoration:underline;overflow-wrap:anywhere;"
    >${escapeHtml(label)}</a>
  `;
};

// =========================================================
// REUSABLE EMAIL COMPONENTS
// =========================================================

const actionButton = (
  url,
  label,
  background = BRAND.green,
  color = BRAND.white
) => {
  const rawUrl = String(url ?? "").trim();

  // Permit only the URL schemes required by these email buttons.
  const validUrl =
    /^(https?:\/\/|tel:)/i.test(rawUrl) &&
    (rawUrl.startsWith("https://") ||
      rawUrl.startsWith("http://") ||
      /^tel:\+?[0-9]+$/i.test(rawUrl));

  if (!validUrl) {
    return "";
  }

  return `
    <a
      href="${escapeHtml(rawUrl)}"
      target="_blank"
      style="
        display:inline-block;
        margin:5px 3px;
        padding:13px 19px;
        background:${background};
        color:${color};
        font-family:Arial,Helvetica,sans-serif;
        font-size:12px;
        font-weight:bold;
        line-height:18px;
        text-align:center;
        text-decoration:none;
        border-radius:5px;
      "
    >${escapeHtml(label)}</a>
  `;
};

const emailRow = (label, value, alternate = false) => `
  <tr style="background:${alternate ? "#f8f6f1" : "#ffffff"};">
    <td
      width="38%"
      valign="top"
      style="
        padding:12px 10px;
        color:#72766f;
        font-size:12px;
        line-height:19px;
        border-bottom:1px solid #eeeae2;
      "
    >
      ${escapeHtml(label)}
    </td>

    <td
      valign="top"
      style="
        padding:12px 10px;
        color:#24372d;
        font-size:12px;
        line-height:19px;
        overflow-wrap:anywhere;
        word-break:break-word;
        border-bottom:1px solid #eeeae2;
      "
    >
      ${value}
    </td>
  </tr>
`;

const emailSectionTitle = (title) => `
  <tr>
    <td
      colspan="2"
      style="
        padding:23px 0 10px;
        color:${BRAND.green};
        font-size:12px;
        font-weight:bold;
        letter-spacing:1.4px;
      "
    >
      ${escapeHtml(title)}
    </td>
  </tr>
`;

// =========================================================
// MASTER EMAIL LAYOUT
// =========================================================

const emailShell = ({
  title,
  preheader,
  content,
  footer = true,
}) => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">

  <meta
    name="viewport"
    content="width=device-width, initial-scale=1.0"
  >

  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">

  <title>${escapeHtml(title)}</title>
</head>

<body
  style="
    margin:0;
    padding:0;
    background:#f0eee8;
    font-family:Arial,Helvetica,sans-serif;
    color:${BRAND.text};
    -webkit-text-size-adjust:100%;
  "
>

  <div
    style="
      display:none!important;
      visibility:hidden;
      opacity:0;
      color:transparent;
      height:0;
      width:0;
      overflow:hidden;
      mso-hide:all;
    "
  >${escapeHtml(preheader)}</div>

  <table
    role="presentation"
    width="100%"
    cellpadding="0"
    cellspacing="0"
    border="0"
    style="width:100%;background:#f0eee8;"
  >
    <tr>
      <td align="center" style="padding:24px 10px;">

        <table
          role="presentation"
          width="640"
          cellpadding="0"
          cellspacing="0"
          border="0"
          style="
            width:100%;
            max-width:640px;
            background:#ffffff;
            border-radius:10px;
            overflow:hidden;
          "
        >

          <!-- BRAND HEADER -->

          <tr>
            <td
              align="center"
              style="
                padding:24px 20px 20px;
                background:${BRAND.ivory};
                border-bottom:3px solid ${BRAND.gold};
              "
            >

              <a
                href="${BRAND.website}"
                target="_blank"
                style="text-decoration:none;"
              >
                <img
                  src="${BRAND.logo}"
                  width="280"
                  alt="Property Bouquet — Luxury Real Estate Advisory"
                  style="
                    display:block;
                    width:280px;
                    max-width:100%;
                    height:auto;
                    margin:0 auto;
                    border:0;
                    outline:none;
                    text-decoration:none;
                  "
                >
              </a>

              <p
                style="
                  margin:12px 0 0;
                  color:${BRAND.green};
                  font-size:10px;
                  line-height:17px;
                  letter-spacing:2px;
                  text-transform:uppercase;
                "
              >
                Luxury Real Estate Advisory
              </p>

            </td>
          </tr>

          <!-- EMAIL CONTENT -->

          ${content}

          ${
            footer
              ? `
          <!-- FOOTER -->

          <tr>
            <td
              align="center"
              style="
                padding:24px 18px;
                background:${BRAND.ivory};
                border-top:1px solid ${BRAND.border};
              "
            >

              <p
                style="
                  margin:0 0 8px;
                  color:${BRAND.green};
                  font-size:12px;
                  font-weight:bold;
                  letter-spacing:2px;
                "
              >
                PROPERTY BOUQUET
              </p>

              <p
                style="
                  margin:0 0 10px;
                  color:#777d76;
                  font-size:11px;
                  line-height:19px;
                "
              >
                Luxury Properties &bull; Gurgaon &bull; Delhi NCR
              </p>

              <p
                style="
                  margin:0;
                  font-size:11px;
                  line-height:21px;
                "
              >
                <a
                  href="${BRAND.website}"
                  target="_blank"
                  style="
                    color:#84642f;
                    text-decoration:none;
                  "
                >propertybouquet.com</a>

                &nbsp;&bull;&nbsp;

                <a
                  href="mailto:${BRAND.email}"
                  style="
                    color:#84642f;
                    text-decoration:none;
                  "
                >${BRAND.email}</a>
              </p>

              <p
                style="
                  margin:14px 0 0;
                  color:#92938d;
                  font-size:10px;
                  line-height:17px;
                "
              >
                This email relates to a Property Bouquet enquiry.
              </p>

            </td>
          </tr>
          `
              : ""
          }

        </table>

      </td>
    </tr>
  </table>

</body>
</html>
`;

// =========================================================
// ADMIN LEAD NOTIFICATION EMAIL
// =========================================================

const buildAdminEmail = ({
  name,
  phone,
  email,
  property,
  source,
  leadType,
  pageUrl,
  pagePath,
  pageTitle,
  leadMetadata = {},
  roiDetails,
  createdAt,
}) => {
  const isROI = leadType === "ROI Calculator";
  const roi = roiDetails || {};

  const safeName = escapeHtml(name);
  const safePhone = escapeHtml(phone);
  const safeProperty = escapeHtml(property || "General Enquiry");
  const safeSource = escapeHtml(source);
  const safeLeadType = escapeHtml(leadType);

  const normalizedPhone = normalizeIndianPhone(phone);

  const leadInformation = [
    ["Customer Name", safeName],

    [
      "Phone Number",
      normalizedPhone
        ? `<a href="tel:+91${normalizedPhone}" style="color:${BRAND.green};font-weight:bold;text-decoration:none;">${safePhone}</a>`
        : safePhone,
    ],

    [
      "Email Address",
      email
        ? emailLink(createMailtoUrl(email), email)
        : "Not provided",
    ],

    ["Enquiry Type", safeLeadType],
    ["Property / Requirement", safeProperty],
    ["Lead Source", safeSource],
    ["Lead Priority", "Warm"],
    ["Lead Status", "New"],
    ["Received On", escapeHtml(formatDate(createdAt))],
  ];

  if (pageUrl) {
    const safeUrl = safeExternalUrl(pageUrl);

    leadInformation.push([
      "Page URL",
      safeUrl
        ? emailLink(safeUrl, pageUrl)
        : escapeHtml(pageUrl),
    ]);
  }

  if (pagePath) {
    leadInformation.push([
      "Page Path",
      escapeHtml(pagePath),
    ]);
  }

  if (pageTitle) {
    leadInformation.push([
      "Page Title",
      escapeHtml(pageTitle),
    ]);
  }

  if (leadMetadata.buyerType) {
    leadInformation.push([
      "Buyer Type",
      escapeHtml(BUYER_TYPE_LABELS[leadMetadata.buyerType] || leadMetadata.buyerType),
    ]);
  }

  if (leadMetadata.enquiryIntent) {
    leadInformation.push([
      "Requested Information",
      escapeHtml(ENQUIRY_INTENT_LABELS[leadMetadata.enquiryIntent] || leadMetadata.enquiryIntent),
    ]);
  }

  if (typeof leadMetadata.consent === "boolean") {
    const method = CONSENT_METHOD_LABELS[leadMetadata.consentMethod] || "";
    leadInformation.push([
      "Contact Consent",
      escapeHtml(leadMetadata.consent
        ? "Yes" + (method ? " — " + method : "")
        : "No"),
    ]);
  }

  for (const key of UTM_KEYS) {
    if (leadMetadata[key]) {
      leadInformation.push([UTM_LABELS[key], escapeHtml(leadMetadata[key])]);
    }
  }

  const leadRows = leadInformation
    .map(([label, value], index) =>
      emailRow(label, value, index % 2 === 0)
    )
    .join("");

  // -------------------------------------------------------
  // ROI CALCULATOR DETAILS
  // -------------------------------------------------------

  let roiSection = "";

  if (isROI) {
    const investmentRows = [
      ["Property Value", formatCurrency(roi.propertyValue)],

      [
        "Down Payment",
        `${formatCurrency(roi.downPayment)}${
          roi.downPaymentPercent !== undefined &&
          roi.downPaymentPercent !== null &&
          roi.downPaymentPercent !== ""
            ? ` (${formatPercent(roi.downPaymentPercent)})`
            : ""
        }`,
      ],

      [
        "Loan Amount",
        `${formatCurrency(roi.loanAmount)}${
          roi.loanPercent !== undefined &&
          roi.loanPercent !== null &&
          roi.loanPercent !== ""
            ? ` (${formatPercent(roi.loanPercent)})`
            : ""
        }`,
      ],

      ["Interest Rate", formatPercent(roi.interestRate)],

      [
        "Loan Tenure",
        roi.loanTenure !== undefined &&
        roi.loanTenure !== null &&
        roi.loanTenure !== ""
          ? `${escapeHtml(roi.loanTenure)} Years`
          : "—",
      ],

      ["Monthly Rent", formatCurrency(roi.monthlyRent)],

      ["Rent Escalation", formatPercent(roi.rentEscalation)],

      [
        "Holding Period",
        roi.holdingPeriod !== undefined &&
        roi.holdingPeriod !== null &&
        roi.holdingPeriod !== ""
          ? `${escapeHtml(roi.holdingPeriod)} Years`
          : "—",
      ],
    ];

    const returnRows = [
      ["Total Appreciation", formatCurrency(roi.totalAppreciation)],
      ["Gross Returns", formatCurrency(roi.grossReturns)],
      ["Total Profit", formatCurrency(roi.totalProfit)],
      ["Return on Investment", formatPercent(roi.roi)],
    ];

    roiSection = `
      <tr>
        <td style="padding:0 25px 25px;">

          <table
            role="presentation"
            width="100%"
            cellpadding="0"
            cellspacing="0"
            border="0"
          >
            ${emailSectionTitle("INVESTMENT ASSUMPTIONS")}

            ${investmentRows
              .map(([label, value], index) =>
                emailRow(label, value, index % 2 === 0)
              )
              .join("")}
          </table>

          <table
            role="presentation"
            width="100%"
            cellpadding="0"
            cellspacing="0"
            border="0"
          >
            ${emailSectionTitle("ESTIMATED INVESTMENT RETURNS")}

            ${returnRows
              .map(([label, value], index) => {
                const highlighted =
                  label === "Total Profit" ||
                  label === "Return on Investment";

                return `
                  <tr
                    style="
                      background:${
                        highlighted
                          ? "#eef4ef"
                          : index % 2 === 0
                            ? "#f8f6f1"
                            : "#ffffff"
                      };
                    "
                  >
                    <td
                      width="55%"
                      style="
                        padding:13px 10px;
                        color:#59665d;
                        font-size:12px;
                        line-height:19px;
                        border-bottom:1px solid #e4e9e2;
                      "
                    >
                      ${escapeHtml(label)}
                    </td>

                    <td
                      align="right"
                      style="
                        padding:13px 10px;
                        color:${highlighted ? BRAND.green : BRAND.text};
                        font-size:${highlighted ? "15px" : "12px"};
                        font-weight:${highlighted ? "bold" : "normal"};
                        line-height:19px;
                        overflow-wrap:anywhere;
                        border-bottom:1px solid #e4e9e2;
                      "
                    >
                      ${value}
                    </td>
                  </tr>
                `;
              })
              .join("")}
          </table>

          <p
            style="
              margin:12px 0 0;
              color:#888b84;
              font-size:10px;
              line-height:17px;
            "
          >
            Figures are estimates supplied by the calculator and do not
            guarantee investment performance or future returns.
          </p>

        </td>
      </tr>
    `;
  }

  const heading = isROI
    ? "New Investment Enquiry"
    : "You've Received a New Lead";

  const description = isROI
    ? "A visitor has completed the Property Bouquet investment ROI calculator and submitted their contact details."
    : "A new enquiry has been received through the Property Bouquet website. Review the details below and follow up with the customer.";

  const whatsappUrl = createWhatsAppUrl(
    phone,
    `Hello ${name}, thank you for your enquiry with Property Bouquet.`
  );

  const content = `
    <!-- INTRODUCTION -->

    <tr>
      <td style="padding:30px 25px 15px;">

        <p
          style="
            margin:0 0 10px;
            color:#a07a3d;
            font-size:10px;
            font-weight:bold;
            letter-spacing:2px;
            text-transform:uppercase;
          "
        >
          ${isROI ? "INVESTMENT ENQUIRY" : "NEW WEBSITE ENQUIRY"}
        </p>

        <h1
          style="
            margin:0;
            color:${BRAND.green};
            font-size:24px;
            line-height:33px;
            font-weight:bold;
          "
        >
          ${heading}
        </h1>

        <p
          style="
            margin:13px 0 0;
            color:#6e756f;
            font-size:13px;
            line-height:23px;
          "
        >
          ${description}
        </p>

      </td>
    </tr>

    <!-- CUSTOMER SUMMARY -->

    <tr>
      <td style="padding:10px 25px 25px;">

        <table
          role="presentation"
          width="100%"
          cellpadding="0"
          cellspacing="0"
          border="0"
          style="
            border:1px solid ${BRAND.border};
            border-radius:6px;
            overflow:hidden;
          "
        >

          <tr>
            <td
              style="
                padding:16px;
                background:${BRAND.ivory};
                border-bottom:1px solid ${BRAND.border};
              "
            >

              <p
                style="
                  margin:0 0 6px;
                  color:#88877e;
                  font-size:10px;
                  letter-spacing:1.5px;
                  text-transform:uppercase;
                "
              >
                CUSTOMER
              </p>

              <p
                style="
                  margin:0;
                  color:${BRAND.green};
                  font-size:19px;
                  font-weight:bold;
                  line-height:27px;
                  overflow-wrap:anywhere;
                "
              >
                ${safeName}
              </p>

            </td>
          </tr>

          <tr>
            <td style="padding:5px 10px;">

              <table
                role="presentation"
                width="100%"
                cellpadding="0"
                cellspacing="0"
                border="0"
              >
                ${leadRows}
              </table>

            </td>
          </tr>

        </table>

      </td>
    </tr>

    ${roiSection}

    <!-- FOLLOW-UP ACTIONS -->

    <tr>
      <td
        align="center"
        style="padding:0 20px 30px;"
      >

        <p
          style="
            margin:0 0 12px;
            color:#59665d;
            font-size:12px;
            line-height:20px;
          "
        >
          Review the lead in your dashboard or contact the customer directly.
</p>

<div style="margin-bottom:12px;">
  ${actionButton(
    `${BRAND.website}/admin/leads`,
    "VIEW LEADS IN DASHBOARD",
    BRAND.green,
    BRAND.white
  )}
</div>

${
  normalizedPhone
    ? actionButton(
        `tel:+91${normalizedPhone}`,
        "CALL CUSTOMER",
        BRAND.gold,
        "#17251f"
      )
    : ""
}

        ${
          whatsappUrl
            ? actionButton(
                whatsappUrl,
                "WHATSAPP CUSTOMER",
                BRAND.whatsapp,
                "#ffffff"
              )
            : ""
        }

      </td>
    </tr>
  `;

  return emailShell({
    title: `${heading} | Property Bouquet`,
    preheader: `${heading}: ${name} — ${property || "General Enquiry"}`,
    content,
  });
};

// =========================================================
// CUSTOMER CONFIRMATION EMAIL
// =========================================================

const buildCustomerEmail = ({
  name,
  phone,
  property,
  leadType,
}) => {
  const safeName = escapeHtml(name);
  const safePhone = escapeHtml(phone);
  const safeProperty = escapeHtml(property || "General Enquiry");
  const safeLeadType = escapeHtml(leadType);

  const whatsappUrl = createWhatsAppUrl(
    BRAND.phone,
    "Hello Property Bouquet, I would like to know more about your properties."
  );

  const content = `
    <!-- THANK YOU MESSAGE -->

    <tr>
      <td style="padding:35px 25px 15px;">

        <p
          style="
            margin:0 0 12px;
            color:#a07a3d;
            font-size:10px;
            font-weight:bold;
            letter-spacing:2px;
            text-transform:uppercase;
          "
        >
          THANK YOU FOR CONNECTING WITH US
        </p>

        <h1
          style="
            margin:0;
            color:${BRAND.green};
            font-size:26px;
            line-height:36px;
            font-weight:bold;
          "
        >
          Thank you, ${safeName}.
        </h1>

        <p
          style="
            margin:17px 0 0;
            color:#616b63;
            font-size:14px;
            line-height:25px;
          "
        >
          We've successfully received your enquiry. Thank you for
          considering Property Bouquet for your real estate requirements.
        </p>

        <p
          style="
            margin:10px 0 0;
            color:#616b63;
            font-size:14px;
            line-height:25px;
          "
        >
          Our team will review your requirements and get in touch with you
          to assist you with the next steps.
        </p>

      </td>
    </tr>

    <!-- ENQUIRY SUMMARY -->

    <tr>
      <td style="padding:15px 25px 25px;">

        <table
          role="presentation"
          width="100%"
          cellpadding="0"
          cellspacing="0"
          border="0"
          style="
            background:${BRAND.ivory};
            border:1px solid ${BRAND.border};
            border-radius:7px;
          "
        >

          <tr>
            <td style="padding:19px 18px 12px;">

              <p
                style="
                  margin:0;
                  color:#9b7944;
                  font-size:10px;
                  font-weight:bold;
                  letter-spacing:1.5px;
                "
              >
                YOUR ENQUIRY SUMMARY
              </p>

            </td>
          </tr>

          <tr>
            <td
              style="
                padding:10px 18px;
                border-bottom:1px solid #e5ded2;
              "
            >

              <p
                style="
                  margin:0 0 5px;
                  color:#85857b;
                  font-size:11px;
                "
              >
                Enquiry Type
              </p>

              <p
                style="
                  margin:0;
                  color:${BRAND.green};
                  font-size:13px;
                  line-height:20px;
                  font-weight:bold;
                "
              >
                ${safeLeadType}
              </p>

            </td>
          </tr>

          <tr>
            <td
              style="
                padding:12px 18px;
                border-bottom:1px solid #e5ded2;
              "
            >

              <p
                style="
                  margin:0 0 5px;
                  color:#85857b;
                  font-size:11px;
                "
              >
                Property / Requirement
              </p>

              <p
                style="
                  margin:0;
                  color:${BRAND.green};
                  font-size:13px;
                  line-height:21px;
                  overflow-wrap:anywhere;
                "
              >
                ${safeProperty}
              </p>

            </td>
          </tr>

          <tr>
            <td style="padding:12px 18px 17px;">

              <p
                style="
                  margin:0 0 5px;
                  color:#85857b;
                  font-size:11px;
                "
              >
                Contact Number
              </p>

              <p
                style="
                  margin:0;
                  color:${BRAND.green};
                  font-size:13px;
                  line-height:20px;
                "
              >
                ${safePhone}
              </p>

            </td>
          </tr>

        </table>

      </td>
    </tr>

    <!-- CONTACT BUTTONS -->

    <tr>
      <td
        align="center"
        style="padding:0 20px 30px;"
      >

        <p
          style="
            margin:0 0 13px;
            color:#616b63;
            font-size:13px;
            line-height:22px;
          "
        >
          Need assistance? Our team is just a call or message away.
        </p>

        ${actionButton(
          `tel:${BRAND.phone}`,
          "CALL OUR TEAM",
          BRAND.green
        )}

        ${
          whatsappUrl
            ? actionButton(
                whatsappUrl,
                "WHATSAPP US",
                BRAND.whatsapp
              )
            : ""
        }

        <p
          style="
            margin:20px 0 0;
            color:#616b63;
            font-size:13px;
            line-height:23px;
          "
        >
          Warm regards,<br>
          <strong style="color:${BRAND.green};">
            Team Property Bouquet
          </strong>
        </p>

      </td>
    </tr>
  `;

  return emailShell({
    title: "We've Received Your Enquiry | Property Bouquet",
    preheader:
      "Thank you for contacting Property Bouquet. Your enquiry has been received.",
    content,
  });
};

// =========================================================
// EMAIL DELIVERY HELPER
// =========================================================

const sendEmailSafely = async ({
  to,
  subject,
  html,
  label,
}) => {
  if (!process.env.RESEND_API_KEY) {
    console.error(
      `${label}: RESEND_API_KEY is not configured.`
    );

    return false;
  }

  try {
    const result = await resend.emails.send({
      from: `Property Bouquet <${BRAND.email}>`,
      to,
      subject,
      html,
    });

    if (result?.error) {
      console.error(`${label}:`, result.error);
      return false;
    }

    return true;
  } catch (error) {
    console.error(
      `${label}:`,
      error?.message || error
    );

    return false;
  }
};

// =========================================================
// CREATE LEAD
// =========================================================

exports.createLead = async (req, res) => {
  try {
    const body = req.body || {};
    const {
      name,
      phone,
      email,
      property,
      source,
      leadType,
      roiDetails,
    } = body;

    // -----------------------------------------------------
    // BASIC VALIDATION
    // -----------------------------------------------------

    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Name is required",
      });
    }

    if (typeof phone !== "string" || !phone.trim()) {
      return res.status(400).json({
        success: false,
        message: "Phone number is required",
      });
    }

    const cleanName = name.trim();

    if (cleanName.length > 150) {
      return res.status(400).json({
        success: false,
        message: "Name must not exceed 150 characters",
      });
    }

    // Accept an Indian mobile number with an optional +91 or 91 prefix.
    const cleanPhone = normalizeIndianPhone(phone);

    if (!cleanPhone) {
      return res.status(400).json({
        success: false,
        message: "Invalid Indian mobile number",
      });
    }

    // -----------------------------------------------------
    // EMAIL VALIDATION
    // -----------------------------------------------------

    const cleanEmail =
      typeof email === "string"
        ? email.trim().toLowerCase()
        : "";

    if (cleanEmail.length > 254) {
      return res.status(400).json({
        success: false,
        message: "Email address is too long",
      });
    }

    if (
      cleanEmail &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid email address",
      });
    }

    // -----------------------------------------------------
    // NORMALIZE INPUT VALUES
    // -----------------------------------------------------

    const cleanProperty = cleanString(property, 500);

    const cleanSource =
      cleanString(source, 200) || "Website";

    const cleanLeadType =
      cleanString(leadType, 100) || "General";

    // Return a useful client error rather than a Mongoose enum failure.
    if (!isAllowedLeadEnum("source", cleanSource)) {
      return res.status(400).json({ success: false, message: "Invalid lead source" });
    }

    if (!isAllowedLeadEnum("leadType", cleanLeadType)) {
      return res.status(400).json({ success: false, message: "Invalid lead type" });
    }

    const pageContext = resolveLeadPageContext(body, cleanProperty);
    const cleanPageUrl = pageContext.pageUrl;
    const cleanPagePath = pageContext.pagePath;
    const cleanPageTitle = pageContext.pageTitle;
    const leadMetadata = normalizeLeadMetadata(body, pageContext.parsed);

    const cleanRoiDetails =
      roiDetails &&
      typeof roiDetails === "object" &&
      !Array.isArray(roiDetails)
        ? roiDetails
        : {};

    // -----------------------------------------------------
    // DUPLICATE CHECK
    // Same phone, property and lead type within 10 minutes.
    // -----------------------------------------------------

    const existing = await Lead.findOne({
      phone: cleanPhone,
      property: cleanProperty,
      leadType: cleanLeadType,
      createdAt: {
        $gte: new Date(Date.now() - 10 * 60 * 1000),
      },
    });

    if (existing) {
      return res.status(200).json({
        success: true,
        duplicate: true,
        message: "Lead already submitted recently",
      });
    }

    // -----------------------------------------------------
    // SAVE LEAD BEFORE ATTEMPTING EMAIL DELIVERY
    // -----------------------------------------------------

    const lead = await Lead.create({
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      property: cleanProperty,
      source: cleanSource,
      leadType: cleanLeadType,
      pageUrl: cleanPageUrl,
      pagePath: cleanPagePath,
      pageTitle: cleanPageTitle,
      priority: "Warm",
      roiDetails: cleanRoiDetails,
      ...leadMetadata,
    });

    // -----------------------------------------------------
    // ADMIN NOTIFICATION EMAIL
    // -----------------------------------------------------

    const isROI = cleanLeadType === "ROI Calculator";

    await sendEmailSafely({
      to: BRAND.notificationEmail,

      subject: isROI
        ? `New Investment Enquiry | ${cleanName}`
        : `New Website Lead | ${cleanProperty || "General Enquiry"}`,

      html: buildAdminEmail({
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        property: cleanProperty,
        source: cleanSource,
        leadType: cleanLeadType,
        pageUrl: cleanPageUrl,
        pagePath: cleanPagePath,
        pageTitle: cleanPageTitle,
        leadMetadata,
        roiDetails: cleanRoiDetails,
        createdAt: lead.createdAt || new Date(),
      }),

      label: "Admin notification email failed",
    });

    // -----------------------------------------------------
    // CUSTOMER CONFIRMATION EMAIL
    // Sent only when a valid email address is supplied.
    // -----------------------------------------------------

    if (cleanEmail) {
      await sendEmailSafely({
        to: cleanEmail,

        subject: "We've Received Your Enquiry | Property Bouquet",

        html: buildCustomerEmail({
          name: cleanName,
          phone: cleanPhone,
          property: cleanProperty,
          leadType: cleanLeadType,
        }),

        label: "Customer confirmation email failed",
      });
    }

    // -----------------------------------------------------
    // SUCCESS RESPONSE
    // -----------------------------------------------------

    return res.status(201).json({
      success: true,
      data: lead,
    });
  } catch (error) {
    console.error(
      "CREATE LEAD ERROR:",
      error?.message || error
    );

    return res.status(500).json({
      success: false,
      message: "Failed to create lead",
    });
  }
};

// =========================================================
// GET LEADS
// =========================================================

exports.getLeads = async (req, res) => {
  try {
    const leads = await Lead.find()
      .populate("assignedTo", "name email")
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      data: leads,
    });
  } catch (error) {
    console.error(
      "GET LEADS ERROR:",
      error?.message || error
    );

    return res.status(500).json({
      success: false,
      message: "Failed to fetch leads",
    });
  }
};

// =========================================================
// UPDATE LEAD
// =========================================================

exports.updateLead = async (req, res) => {
  try {
    const body = req.body || {};
    const { notes } = body;

    const lead = await Lead.findById(req.params.id);

    if (!lead) {
      return res.status(404).json({
        success: false,
        message: "Lead not found",
      });
    }

    // Only allow intended, editable lead fields.
    // Do not allow the request to overwrite arbitrary
    // internal fields such as _id or createdAt.

    const allowedFields = [
      "name",
      "phone",
      "email",
      "property",
      "source",
      "leadType",
      "status",
      "priority",
      "assignedTo",
      "pageUrl",
      "pagePath",
      "pageTitle",
      "roiDetails",
      "buyerType",
      "enquiryIntent",
      ...UTM_KEYS,
    ];

    const updates = {};

    for (const field of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(body, field)) {
        updates[field] = body[field];
      }
    }

    // -----------------------------------------------------
    // NORMALIZE BASIC EDITABLE FIELDS
    // -----------------------------------------------------

    if (Object.prototype.hasOwnProperty.call(updates, "name")) {
      if (
        typeof updates.name !== "string" ||
        !updates.name.trim() ||
        updates.name.trim().length > 150
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid name",
        });
      }

      updates.name = updates.name.trim();
    }

    if (Object.prototype.hasOwnProperty.call(updates, "phone")) {
      const normalizedPhone = normalizeIndianPhone(
        updates.phone
      );

      if (!normalizedPhone) {
        return res.status(400).json({
          success: false,
          message: "Invalid Indian mobile number",
        });
      }

      updates.phone = normalizedPhone;
    }

    if (Object.prototype.hasOwnProperty.call(updates, "email")) {
      const updatedEmail =
        typeof updates.email === "string"
          ? updates.email.trim().toLowerCase()
          : "";

      if (
        updatedEmail.length > 254 ||
        (updatedEmail &&
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updatedEmail))
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid email address",
        });
      }

      updates.email = updatedEmail;
    }

    for (const field of [
      "property",
      "source",
      "leadType",
      "pageUrl",
      "pagePath",
      "pageTitle",
      "buyerType",
      "enquiryIntent",
      ...UTM_KEYS,
    ]) {
      if (Object.prototype.hasOwnProperty.call(updates, field)) {
        if (typeof updates[field] !== "string") {
          return res.status(400).json({
            success: false,
            message: `Invalid ${field}`,
          });
        }

        const limits = {
          property: 500,
          source: 200,
          leadType: 100,
          pageUrl: 2000,
          pagePath: 1000,
          pageTitle: 500,
          buyerType: 100,
          enquiryIntent: 100,
          ...Object.fromEntries(UTM_KEYS.map((key) => [key, 200])),
        };

        updates[field] = updates[field]
          .trim()
          .slice(0, limits[field]);

        if (["source", "leadType", "buyerType", "enquiryIntent"].includes(field) &&
            !isAllowedLeadEnum(field, updates[field])) {
          return res.status(400).json({ success: false, message: `Invalid ${field}` });
        }
      }
    }

    // -----------------------------------------------------
    // AUTOMATIC PRIORITY
    // -----------------------------------------------------

    if (updates.status) {
      switch (updates.status) {
        case "Interested":
        case "Visit":
        case "Closed":
          updates.priority = "Hot";
          break;

        case "Not Interested":
          updates.priority = "Cold";
          break;

        case "New":
          updates.priority = "Warm";
          break;

        default:
          // Do not infer a priority for an unknown status.
          break;
      }
    }

    Object.assign(lead, updates);

    // -----------------------------------------------------
    // NOTES
    // -----------------------------------------------------

    if (notes !== undefined) {
      if (typeof notes !== "string") {
        return res.status(400).json({
          success: false,
          message: "Notes must be text",
        });
      }

      const cleanNotes = notes.trim();

      if (cleanNotes.length > 5000) {
        return res.status(400).json({
          success: false,
          message: "Notes must not exceed 5000 characters",
        });
      }

      if (!cleanNotes) {
        lead.notes = [];
      } else {
        lead.notes.push({
          text: cleanNotes,
          addedBy: req.user?._id || null,
        });
      }
    }

    await lead.save();

    return res.json({
      success: true,
      data: lead,
    });
  } catch (error) {
    console.error(
      "UPDATE LEAD ERROR:",
      error?.message || error
    );

    return res.status(500).json({
      success: false,
      message: "Failed to update lead",
    });
  }
};

// =========================================================
// DELETE LEAD
// =========================================================

exports.deleteLead = async (req, res) => {
  try {
    const lead = await Lead.findByIdAndDelete(req.params.id);

    if (!lead) {
      return res.status(404).json({
        success: false,
        message: "Lead not found",
      });
    }

    return res.json({
      success: true,
      message: "Lead deleted",
    });
  } catch (error) {
    console.error(
      "DELETE LEAD ERROR:",
      error?.message || error
    );

    return res.status(500).json({
      success: false,
      message: "Delete failed",
    });
  }
};

// =========================================================
// LEADRAT CRM: BUILD WEBSITE INTEGRATION PAYLOAD
// =========================================================

const getIndiaSubmissionParts = (dateValue) => {
  const date = new Date(dateValue || Date.now());
  const dateParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  }).formatToParts(date);
  const timeParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const getPart = (parts, type) => parts.find((part) => part.type === type)?.value || "";

  return {
    submittedDate: `${getPart(dateParts, "day")}-${getPart(dateParts, "month")}-${getPart(dateParts, "year")}`,
    submittedTime: `${getPart(timeParts, "hour")}:${getPart(timeParts, "minute")}:${getPart(timeParts, "second")}`,
  };
};

const buildLeadratWebsitePayload = (lead) => {
  const roi = lead.roiDetails || {};
  const latestNote = Array.isArray(lead.notes) && lead.notes.length
    ? cleanString(lead.notes[lead.notes.length - 1]?.text, 2000)
    : "";
  const { submittedDate, submittedTime } = getIndiaSubmissionParts(lead.createdAt || new Date());

  const popupMetadata = {};
  for (const key of ["buyerType", "enquiryIntent", "consentMethod", ...UTM_KEYS]) {
    const value = cleanString(lead[key], 200);
    if (value) popupMetadata[key] = value;
  }
  if (typeof lead.consent === "boolean") {
    popupMetadata.consent = String(lead.consent);
  }

  return {
    name: cleanString(lead.name, 150),
    state: "",
    city: "",
    location: cleanString(roi.location, 250),
    budget: "",
    notes: latestNote,
    email: cleanString(lead.email, 254),
    countryCode: "91",
    mobile: normalizeIndianPhone(lead.phone),
    project: cleanString(lead.property, 500),
    property: cleanString(lead.property, 500),
    leadExpectedBudget: "",
    propertyType: cleanString(roi.propertyType, 100),
    submittedDate,
    submittedTime,
    LeadId: "",
    subsource: cleanString(lead.source, 200) || "Website",
    leadStatus: cleanString(lead.status, 100) || "New",
    callRecordingUrl: "",
    scheduledDate: "",
    additionalProperties: {
      websiteLeadId: String(lead._id),
      leadType: cleanString(lead.leadType, 100) || "General",
      source: cleanString(lead.source, 200) || "Website",
      pageUrl: cleanString(lead.pageUrl, 2000),
      pagePath: cleanString(lead.pagePath, 1000),
      pageTitle: cleanString(lead.pageTitle, 500),
      roiDetails: JSON.stringify(roi),
      ...popupMetadata,
    },
  };
};

// =========================================================
// SUPERADMIN: PUSH ONE APPROVED LEAD TO LEADRAT
// =========================================================
// This endpoint is intentionally manual. Website enquiries are NEVER
// pushed to Leadrat automatically when they are created.
// =========================================================

exports.pushLeadToLeadrat = async (req, res) => {
  const leadId = req.params.id;
  const apiKey = process.env.LEADRAT_API_KEY;
  const endpoint = process.env.LEADRAT_API_URL || "https://connect.leadrat.com/api/v1/integration/Website";

  if (!apiKey) {
    return res.status(503).json({
      success: false,
      message: "Leadrat is not configured. Add LEADRAT_API_KEY to the backend environment and restart the server.",
    });
  }

  if (typeof fetch !== "function") {
    return res.status(500).json({
      success: false,
      message: "This server needs Node.js 18 or later for the built-in fetch API.",
    });
  }

  try {
    // Atomic claim prevents two admin clicks/requests from pushing the same
    // lead at the same time. Failed requests can be retried; uncertain ones cannot.
    const lead = await Lead.findOneAndUpdate(
      {
        _id: leadId,
        $or: [
          { leadratSyncStatus: { $exists: false } },
          { leadratSyncStatus: { $in: ["Pending Review", "Failed"] } },
        ],
      },
      {
        $set: {
          leadratSyncStatus: "Sending",
          leadratLastError: "",
          leadratLastResponse: null,
        },
        $inc: { leadratAttempts: 1 },
      },
      { new: true }
    );

    if (!lead) {
      const current = await Lead.findById(leadId).select("leadratSyncStatus");
      if (!current) {
        return res.status(404).json({ success: false, message: "Lead not found." });
      }

      return res.status(409).json({
        success: false,
        message: current.leadratSyncStatus === "Needs Verification"
          ? "Leadrat's response was uncertain. Verify the lead inside Leadrat before attempting another push."
          : `This lead cannot be pushed while its CRM status is ${current.leadratSyncStatus || "unknown"}.`,
        data: { leadratSyncStatus: current.leadratSyncStatus || "Pending Review" },
      });
    }

    const payload = buildLeadratWebsitePayload(lead);

    // Match the API-Key header specified in the forwarded Leadrat email.
    // The API key is read only from the server environment, never the browser.
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "API-Key": apiKey,
      },
      body: JSON.stringify([payload]),
      signal: AbortSignal.timeout(20000),
    });

    let responseBody = null;
    let responseText = "";

    try {
      responseText = await response.text();
      responseBody = responseText ? JSON.parse(responseText) : null;
    } catch {
      responseBody = null;
    }

    const responseSummary = {
      httpStatus: response.status,
      body: responseText.slice(0, 3000),
    };

    // The supplied Postman video shows HTTP 200 with
    // { succeeded: true, data: true }. Accept either explicit success flag.
    const confirmedSuccess = response.ok && (
      responseBody?.succeeded === true || responseBody?.data === true
    );

    if (confirmedSuccess) {
      const updatedLead = await Lead.findByIdAndUpdate(
        lead._id,
        {
          $set: {
            leadratSyncStatus: "Sent",
            leadratSyncedAt: new Date(),
            leadratLastError: "",
            leadratLastResponse: responseSummary,
          },
        },
        { new: true }
      );

      return res.json({
        success: true,
        message: "Lead was accepted by the Leadrat integration endpoint.",
        data: updatedLead,
      });
    }

    // A 4xx or an explicit succeeded:false is a definite rejection.
    // A 5xx may occur after CRM creation, so its outcome must be verified.
    const explicitClientFailure =
      (response.status >= 400 && response.status < 500) ||
      responseBody?.succeeded === false;
    const needsVerification = !explicitClientFailure;
    const errorMessage =
      cleanString(responseBody?.message, 1000) ||
      cleanString(responseBody?.errors, 1000) ||
      (needsVerification
        ? "Leadrat returned an unexpected response. Verify the lead in Leadrat before retrying."
        : `Leadrat returned HTTP ${response.status}.`);

    await Lead.findByIdAndUpdate(lead._id, {
      $set: {
        leadratSyncStatus: needsVerification ? "Needs Verification" : "Failed",
        leadratLastError: errorMessage,
        leadratLastResponse: responseSummary,
      },
    });

    return res.status(explicitClientFailure ? 502 : 202).json({
      success: false,
      message: errorMessage,
      data: {
        leadratSyncStatus: needsVerification ? "Needs Verification" : "Failed",
      },
    });
  } catch (error) {
    console.error("LEADRAT PUSH ERROR:", error?.message || error);

    // A timeout/network error may happen after Leadrat has already created
    // the lead. Do not offer a blind retry that could create a duplicate.
    try {
      await Lead.findByIdAndUpdate(leadId, {
        $set: {
          leadratSyncStatus: "Needs Verification",
          leadratLastError: "The request did not return a definitive result. Check Leadrat before retrying.",
        },
      });
    } catch (saveError) {
      console.error("LEADRAT STATUS SAVE ERROR:", saveError?.message || saveError);
    }

    return res.status(202).json({
      success: false,
      message: "The Leadrat request outcome is uncertain. Check Leadrat before trying again to avoid a duplicate lead.",
      data: { leadratSyncStatus: "Needs Verification" },
    });
  }
};

// =========================================================
// SUPERADMIN: REJECT A LEAD SO IT IS NOT SENT TO LEADRAT
// =========================================================

exports.rejectLeadFromLeadrat = async (req, res) => {
  try {
    const lead = await Lead.findOneAndUpdate(
      {
        _id: req.params.id,
        $or: [
          { leadratSyncStatus: { $exists: false } },
          { leadratSyncStatus: { $in: ["Pending Review", "Failed"] } },
        ],
      },
      {
        $set: {
          leadratSyncStatus: "Rejected",
          leadratLastError: "",
        },
      },
      { new: true }
    );

    if (lead) {
      return res.json({ success: true, message: "Lead rejected. It will not be sent to Leadrat.", data: lead });
    }

    const existing = await Lead.findById(req.params.id).select("leadratSyncStatus");
    if (!existing) {
      return res.status(404).json({ success: false, message: "Lead not found." });
    }

    return res.status(409).json({
      success: false,
      message: `This lead cannot be rejected while its CRM status is ${existing.leadratSyncStatus || "unknown"}.`,
    });
  } catch (error) {
    console.error("REJECT LEAD ERROR:", error?.message || error);
    return res.status(500).json({ success: false, message: "Could not reject this lead." });
  }
};

// =========================================================
// SUPERADMIN: UNDO A LEADRAT REJECTION
// =========================================================
// Restores a rejected lead to Pending Review.
// This endpoint NEVER sends the lead to Leadrat.
// The admin must separately click "Push to Leadrat".
// =========================================================

exports.undoLeadRejectionFromLeadrat = async (req, res) => {
  try {
    const lead = await Lead.findOneAndUpdate(
      {
        _id: req.params.id,
        leadratSyncStatus: "Rejected",
      },
      {
        $set: {
          leadratSyncStatus: "Pending Review",
          leadratLastError: "",
        },
      },
      { new: true }
    );

    if (lead) {
      return res.json({
        success: true,
        message:
          "Rejection undone. Lead returned to Pending Review. It has not been sent to Leadrat.",
        data: lead,
      });
    }

    const existing = await Lead.findById(req.params.id).select(
      "leadratSyncStatus"
    );

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Lead not found.",
      });
    }

    return res.status(409).json({
      success: false,
      message:
        existing.leadratSyncStatus === "Pending Review"
          ? "This lead is already in Pending Review."
          : `Rejection can only be undone for a Rejected lead. Current status: ${
              existing.leadratSyncStatus || "unknown"
            }.`,
      data: {
        leadratSyncStatus: existing.leadratSyncStatus || "Pending Review",
      },
    });
  } catch (error) {
    console.error(
      "UNDO LEADRAT REJECTION ERROR:",
      error?.message || error
    );

    return res.status(500).json({
      success: false,
      message: "Could not undo this lead rejection.",
    });
  }
};

