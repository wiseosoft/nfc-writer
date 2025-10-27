// nfc-writer.js
import express from "express";
import { NFC } from "nfc-pcsc";
import { createRequire } from "module";
import cors from "cors"; // ✅ added
const require = createRequire(import.meta.url);
const ndef = require("ndef");

const app = express();
app.use(express.json());

// ✅ enable CORS
app.use(cors({
  origin: ["http://web.reloop.test", "https://web.reloop.test"],
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "X-Requested-With"], // ✅ added this
  credentials: true,
  optionsSuccessStatus: 200
}));

const nfc = new NFC();

let pendingWrite = null; // holds { url, resolve, reject }

nfc.on("reader", (reader) => {
  console.log(`✅ NFC Reader connected: ${reader.reader.name}`);
  reader.aid = "F222222222";

  reader.on("card", async (card) => {
    console.log(`🪪 Tag detected (UID: ${card.uid})`);

    // If there is no queued request, ignore
    if (!pendingWrite) {
      console.log("⚠️ No URL queued to write yet. Waiting for /write-tag call.");
      return;
    }

    const { url, resolve, reject } = pendingWrite;

    try {
      // 1️⃣ Format for NDEF
      console.log("🧹 Formatting tag for NDEF use...");
      await reader.write(3, Buffer.from([0xE1, 0x10, 0x12, 0x00]));
      const empty = Buffer.from([0x00, 0x00, 0x00, 0x00]);
      for (let p = 4; p <= 39; p++) {
        await reader.write(p, empty).catch(() => {});
      }
      console.log("✅ Tag formatted successfully");

      // 2️⃣ Build proper NDEF TLV message
      const uriRecord = ndef.uriRecord(url);
      const payload = Buffer.from(ndef.encodeMessage([uriRecord]));
      const tlv = Buffer.concat([
        Buffer.from([0x03, payload.length]), // TLV header
        payload,
        Buffer.from([0xFE]) // Terminator
      ]);
      const pad = 4 - (tlv.length % 4 || 4);
      const data = Buffer.concat([tlv, Buffer.alloc(pad, 0x00)]);

      // 3️⃣ Write data page-by-page
      for (let i = 0; i < data.length; i += 4) {
        const page = 4 + i / 4;
        await reader.write(page, data.slice(i, i + 4));
      }

      console.log(`✅ Successfully wrote URL: ${url}`);

      // ✅ Send success back to Laravel
      resolve({
        success: true,
        message: "Tag written successfully",
        uid: card.uid,
        url
      });
    } catch (err) {
      console.error("❌ Failed to write tag:", err);

      // ❌ Send error back to Laravel
      reject({
        success: false,
        message: err.message || "Failed to write tag",
        code: err.code || "unknown_error"
      });
    } finally {
      pendingWrite = null;
    }
  });

  reader.on("error", (err) => console.error("Reader error:", err));
});

nfc.on("error", (err) => console.error("NFC error:", err));

// ---------------------------
//  Laravel/React API endpoint
// ---------------------------
app.post("/write-tag", async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: "Missing URL" });

  if (pendingWrite) {
    return res.status(409).json({ error: "Another write in progress. Please wait." });
  }

  console.log(`🔄 Ready to write URL on next tag tap: ${url}`);

  // Wait until the NFC write resolves
  const result = await new Promise((resolve, reject) => {
    pendingWrite = { url, resolve, reject };
  }).catch((err) => err);

  res.json(result);
});

const PORT = 4000;
app.listen(PORT, () => {
  console.log(`🚀 NFC Writer API running at http://localhost:${PORT}`);
  console.log("Now you can call POST /write-tag with {url} to write tags.");
});
