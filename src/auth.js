import crypto from "crypto";
import { query } from "./db.js";

// In-memory cache for API keys (refresh periodically)
const API_KEYS_CACHE = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
let lastCacheUpdate = 0;

const loadApiKeys = async () => {
  const now = Date.now();
  if (now - lastCacheUpdate < CACHE_TTL && API_KEYS_CACHE.size > 0) {
    return; // Use cache
  }

  try {
    const res = await query(`
      SELECT ak.api_key, ak.api_secret, ak.label, ak.account_id, a.name
      FROM api_keys ak
      JOIN accounts a ON ak.account_id = a.id
      WHERE ak.is_active = TRUE
    `);
    
    API_KEYS_CACHE.clear();
    res.rows.forEach(row => {
      API_KEYS_CACHE.set(row.api_key, {
        secret: row.api_secret,
        label: row.label || row.name,
        accountId: row.account_id
      });
    });
    lastCacheUpdate = now;
  } catch (err) {
    // Fallback to demo key if DB not available
    if (API_KEYS_CACHE.size === 0) {
      API_KEYS_CACHE.set("demo-key", {
        secret: "demo-secret",
        label: "demo user",
        accountId: null
      });
    }
  }
};

// Get account_id for frontend-demo key (special case)
const getFrontendAccountId = async () => {
  try {
    const res = await query(`
      SELECT account_id FROM api_keys WHERE api_key = 'frontend-demo' LIMIT 1
    `);
    return res.rows[0]?.account_id || null;
  } catch {
    return null;
  }
};

export const verifySignature = async (req, reply) => {
  await loadApiKeys();
  
  const apiKey = req.headers["x-api-key"];
  const signature = req.headers["x-signature"];
  const timestamp = req.headers["x-timestamp"];
  const recvWindow = Number(req.headers["x-recv-window"] || 5000);

  if (!apiKey || !signature || !timestamp) {
    reply.code(401).send({ code: "UNAUTHORIZED", msg: "Missing auth headers" });
    return false;
  }

  const keyData = API_KEYS_CACHE.get(apiKey);
  if (!keyData) {
    reply.code(401).send({ code: "UNAUTHORIZED", msg: "Invalid API key" });
    return false;
  }

  const now = Date.now();
  if (Math.abs(now - Number(timestamp)) > recvWindow) {
    reply.code(400).send({ code: "BAD_TIMESTAMP", msg: "Timestamp outside recvWindow" });
    return false;
  }

  const body = req.rawBody || "";
  const payload = `${timestamp}${body}`;
  const expected = crypto.createHmac("sha256", keyData.secret).update(payload).digest("hex");

  if (expected !== signature) {
    reply.code(401).send({ code: "UNAUTHORIZED", msg: "Bad signature" });
    return false;
  }

  req.user = { 
    apiKey, 
    label: keyData.label,
    accountId: keyData.accountId
  };
  return true;
};

export const authHook = async (req, reply) => {
  const ok = await verifySignature(req, reply);
  if (!ok) return reply;
};

// Get account_id for frontend proxy (no HMAC, just apiKey lookup)
export const getAccountIdForApiKey = async (apiKey) => {
  if (apiKey === "frontend-demo") {
    return await getFrontendAccountId();
  }
  await loadApiKeys();
  return API_KEYS_CACHE.get(apiKey)?.accountId || null;
};
