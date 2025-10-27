// nfc-reader.js
import express from "express";
import { NFC } from "nfc-pcsc";
import { createRequire } from "module";
import cors from "cors";

const require = createRequire(import.meta.url);
const ndef = require("ndef");

const app = express();
app.use(express.json());

// ✅ Enable CORS for Laravel / React
app.use(
  cors({
    origin: [
      "http://web.reloop.test",
      "https://web.reloop.test",
      "https://web.reloopapp.com",
      "https://admin.reloopapp.com",
    ],
    methods: ["GET", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-Requested-With"],
    credentials: true,
    optionsSuccessStatus: 200,
  })
);

const nfc = new NFC();
let pendingRead = null; // holds { resolve, reject }

// ----------------------
// NFC Reader Logic
// ----------------------
nfc.on("reader", (reader) => {
  console.log(`✅ NFC Reader connected: ${reader.reader.name}`);
  reader.aid = "F222222222";

  reader.on("card", async (card) => {
    console.log(`\n🪪 Tag detected (UID: ${card.uid})`);

    try {
      // Read memory pages (NTAG typical range)
      const data = [];
      for (let i = 4; i <= 39; i++) {
        const bytes = await reader.read(i, 4);
        data.push(...bytes);
      }

      const buffer = Buffer.from(data);
      const tlvIndex = buffer.indexOf(0x03);
      let url = null;

      if (tlvIndex !== -1) {
        const length = buffer[tlvIndex + 1];
        const ndefMessage = buffer.slice(tlvIndex + 2, tlvIndex + 2 + length);
        const records = ndef.decodeMessage(ndefMessage);
        const uriRecord = records.find((r) => r.type.toString() === "U");
        if (uriRecord) {
          url = ndef.uri.decodePayload(uriRecord.payload);
        }
      }

      if (url) {
        console.log(`🌐 URL: ${url}`);
      } else {
        console.log("⚠️ No valid NDEF message found on tag.");
      }

      // ✅ Always print "no pending" message AFTER showing value
      if (!pendingRead) {
        console.log("⚠️ No pending read request. Waiting for /read-tag call.");
      }

      // ✅ If /read-tag is waiting, send result
      if (pendingRead) {
        pendingRead.resolve({
          success: !!url,
          uid: card.uid,
          url: url || null,
          message: url ? "URL read successfully" : "No NDEF URL found on tag",
        });
        pendingRead = null;
      }
    } catch (err) {
      console.error("❌ Failed to read tag:", err);
      if (pendingRead) {
        pendingRead.reject({ success: false, message: err.message });
        pendingRead = null;
      }
    }
  });

  reader.on("error", (err) => console.error("Reader error:", err));
});

nfc.on("error", (err) => console.error("NFC error:", err));

// ----------------------
// API Endpoint: /read-tag
// ----------------------
app.get("/read-tag", async (req, res) => {
  if (pendingRead) {
    return res
      .status(409)
      .json({ error: "Another read in progress. Please wait." });
  }

  console.log("\n🔄 API waiting for NFC tag tap...");

  // Wait for tag or timeout after 30 seconds
  const result = await Promise.race([
    new Promise((resolve, reject) => {
      pendingRead = { resolve, reject };
    }),
    new Promise((resolve) =>
      setTimeout(
        () => resolve({ success: false, message: "Timeout waiting for card" }),
        30000
      )
    ),
  ]);

  pendingRead = null;
  res.json(result);
});

// ----------------------
// Start Server
// ----------------------
const PORT = 4001;
app.listen(PORT, () => {
  console.log(`\n🚀 NFC Reader API running at http://localhost:${PORT}`);
  console.log("Now you can call GET /read-tag to read tag data.");
});
