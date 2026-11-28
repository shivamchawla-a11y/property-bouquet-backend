const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
require("dotenv").config();
const cookieParser = require("cookie-parser");

// Routes
const propertyRoutes = require("./routes/propertyRoutes");
const navigationRoutes = require("./routes/navigationRoutes");
const authRoutes = require("./routes/authRoutes");
const locationRoutes = require("./routes/locationRoutes");
const builderRoutes = require("./routes/builderRoutes");
const propertyTypeRoutes = require("./routes/propertyTypeRoutes");
const uploadRoutes = require("./routes/uploadRoutes");
const leadRoutes = require("./routes/leadRoutes");
const developerRoutes = require("./routes/developerRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
const pageRoutes = require("./routes/pageRoutes");
const uploadDeveloperRoutes = require("./routes/uploadDeveloperRoutes");
const newsRoutes = require("./routes/newsRoutes");
const knowledgeRoutes = require("./routes/knowledgeRoutes");
const redirectRoutes = require("./routes/redirectRoutes");
const redirectMiddleware = require("./middleware/redirectMiddleware");
const landingPageRoutes = require("./routes/landingPageRoutes");
const contactRoutes = require("./routes/contactRoutes");
const newsLetterRoutes = require("./routes/newsLetterRoutes");
const assistantRoutes = require("./routes/assistantRoutes");

// 🔥 Import Models
// 🔥 Import Models
require("./models/Location");
require("./models/User");
require("./models/Property");
require("./models/Lead");
require("./models/Category");
require("./models/Redirect");

const app = express();

app.use(cors({
  origin: [
    "http://localhost:3000",
    "https://property-bouquet-frontend.vercel.app",
    "https://propertybouquet.com",
    "https://www.propertybouquet.com"
  ],
  credentials: true
}));

// ✅ 2. BODY PARSER
// Allow Knowledge Centre articles with rich HTML content,
// tables, links, formatting, etc.
app.use(
  express.json({
    limit: "25mb",
  })
);

app.use(
  express.urlencoded({
    extended: true,
    limit: "25mb",
  })
);

app.use(cookieParser());

app.use(redirectMiddleware);

// ✅ 3. ROUTES
app.use("/api/properties", propertyRoutes);
app.use("/api/navigation", navigationRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/locations", locationRoutes);
app.use("/api/builders", builderRoutes);
app.use("/api/property-types", propertyTypeRoutes);
app.use("/api/upload", uploadRoutes);
app.use("/api/upload-developer", uploadDeveloperRoutes);
app.use("/api/leads", leadRoutes);
app.use("/api/developers", developerRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/pages", pageRoutes);
app.use("/api/news", newsRoutes);
app.use("/api/knowledge", knowledgeRoutes);
app.use("/api/redirections", redirectRoutes);
app.use("/api/landing-pages", landingPageRoutes);
app.use("/api/contact", contactRoutes);
app.use(
  "/api/newsletter",
  newsLetterRoutes
);

app.use("/api/assistant", assistantRoutes);

console.log("AUTH ROUTES LOADED");
// Test Route
app.get("/", (req, res) => {
  res.send("Property Bouquet API running...");
});

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "OK" });
});

const PORT = process.env.PORT || 5000;

// MongoDB Connection
mongoose.connect(process.env.MONGO_URI)
  .then(() => {
    console.log("MongoDB Connected ✅");

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT} 🚀`);
    });
  })
  .catch((err) => {
    console.error("MongoDB Connection Error ❌:", err.message);
  });