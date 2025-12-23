import { SYMBOLS } from "./constants.js";
import { authHook } from "./auth.js";
import { depth, tickerPrice, placeOrder, getBalances } from "./engine.js";

export const registerRoutes = (app) => {
  // Root route – simple status/info
  app.get("/", async () => ({
    name: "BCRD Matching Engine API",
    status: "ok",
    docs: [
      "/api/v1/ping",
      "/api/v1/time",
      "/api/v1/exchangeInfo",
      "/api/v1/depth?symbol=BTCBCRD",
      "/api/v1/ticker/price?symbol=BTCBCRD"
    ]
  }));

  app.get("/api/v1/ping", async () => ({ msg: "pong" }));

  app.get("/api/v1/time", async () => ({ serverTime: Date.now() }));

  app.get("/api/v1/exchangeInfo", async () => ({
    timezone: "UTC",
    serverTime: Date.now(),
    symbols: Object.entries(SYMBOLS).map(([symbol, cfg]) => ({
      symbol,
      status: "TRADING",
      baseAsset: cfg.base,
      quoteAsset: cfg.quote,
      tickSize: cfg.tickSize,
      lotSize: cfg.lotSize,
      minNotional: cfg.minNotional
    }))
  }));

  app.get("/api/v1/depth", async (req, reply) => {
    const { symbol, limit = 50 } = req.query;
    if (!symbol || !SYMBOLS[symbol]) return reply.code(400).send({ code: "BAD_SYMBOL" });
    return depth(symbol, Number(limit));
  });

  app.get("/api/v1/ticker/price", async (req, reply) => {
    const { symbol } = req.query;
    if (!symbol || !SYMBOLS[symbol]) return reply.code(400).send({ code: "BAD_SYMBOL" });
    return tickerPrice(symbol);
  });

  // ----- Frontend proxy endpoints (no HMAC, single shared demo account) -----
  const FRONTEND_API_KEY = "frontend-demo";

  app.get("/frontend/depth", async (req, reply) => {
    const { symbol = "BTCBCRD", limit = 50 } = req.query;
    if (!SYMBOLS[symbol]) return reply.code(400).send({ code: "BAD_SYMBOL" });
    return depth(symbol, Number(limit));
  });

  app.get("/frontend/ticker", async (req, reply) => {
    const { symbol = "BTCBCRD" } = req.query;
    if (!SYMBOLS[symbol]) return reply.code(400).send({ code: "BAD_SYMBOL" });
    return tickerPrice(symbol);
  });

  app.get("/frontend/account", async () => {
    const bal = await getBalances(FRONTEND_API_KEY);
    return { balances: bal };
  });

  app.post("/frontend/order", async (req, reply) => {
    try {
      const { symbol, side, type, quantity, price } = req.body || {};
      const result = placeOrder({
        symbol,
        side,
        type,
        quantity,
        price,
        apiKey: FRONTEND_API_KEY
      });
      return result;
    } catch (err) {
      const code = err.message || "ORDER_ERROR";
      return reply.code(400).send({ code, msg: err.message });
    }
  });

  app.post("/api/v1/order", { preHandler: authHook }, async (req, reply) => {
    try {
      const { symbol, side, type, quantity, price } = req.body || {};
      const result = placeOrder({
        symbol,
        side,
        type,
        quantity,
        price,
        apiKey: req.user.apiKey
      });
      return result;
    } catch (err) {
      const code = err.message || "ORDER_ERROR";
      return reply.code(400).send({ code, msg: err.message });
    }
  });

  app.get("/api/v1/account", { preHandler: authHook }, async (req) => {
    const bal = await getBalances(req.user.apiKey);
    return { balances: bal };
  });

  // Admin: Create new account (for testing/demo)
  app.post("/admin/create-account", async (req, reply) => {
    try {
      const { name, label } = req.body || {};
      if (!name) return reply.code(400).send({ code: "BAD_REQUEST", msg: "name required" });
      
      const { createAccount } = await import("./accounts.js");
      const result = await createAccount(name, label);
      return { accountId: result.accountId, apiKey: result.apiKey, apiSecret: result.apiSecret };
    } catch (err) {
      return reply.code(400).send({ code: "ERROR", msg: err.message });
    }
  });
};

