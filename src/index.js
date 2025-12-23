import Fastify from "fastify";
import websocket from "@fastify/websocket";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { registerRoutes } from "./routes.js";
import { initDB } from "./db.js";
import { ensureFrontendAccount } from "./accounts.js";
import { loadOpenOrders } from "./engine.js";

const port = process.env.PORT || 4000;

const buildApp = () => {
  const app = Fastify({
    logger: true
  });

  // keep raw body for signature
  app.addContentTypeParser("*", { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body;
    try {
      const json = body ? JSON.parse(body) : {};
      done(null, json);
    } catch {
      done(null, body);
    }
  });

  // CORS - allow configured frontend origin (or all in dev)
  app.register(cors, {
    origin: process.env.FRONTEND_ORIGIN || true,
    credentials: true
  });

  // Basic rate limiting per IP
  app.register(rateLimit, {
    max: 100,
    timeWindow: "1 minute"
  });

  app.register(websocket);
  registerRoutes(app);

  // Simple WS ping (depth/ticker streams can be added later)
  app.get("/ws/ping", { websocket: true }, (connection) => {
    connection.socket.send(JSON.stringify({ msg: "hello" }));
    connection.socket.on("message", (raw) => {
      connection.socket.send(raw.toString());
    });
  });

  return app;
};

const start = async () => {
  // Initialize database
  const dbOk = await initDB();
  if (!dbOk) {
    console.log("⚠️  Running without database (in-memory mode)");
  } else {
    // Ensure frontend demo account exists
    await ensureFrontendAccount();
    // Load open orders into memory
    await loadOpenOrders();
  }

  const app = buildApp();
  try {
    await app.listen({ port, host: "0.0.0.0" });
    app.log.info(`API running on :${port}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();

