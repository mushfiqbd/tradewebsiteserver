import { nanoid } from "nanoid";
import { SYMBOLS, DEFAULT_BALANCE } from "./constants.js";
import { query, getClient } from "./db.js";
import { getAccountBalances, updateBalance } from "./accounts.js";
import { getAccountIdForApiKey } from "./auth.js";

// In-memory order books (for fast matching)
const books = {
  BTCBCRD: { bids: [], asks: [] },
  BNBBCRD: { bids: [], asks: [] }
};

// Cache balances per accountId (refresh from DB periodically)
const balanceCache = new Map();

const clampPrice = (symbol, price) => {
  const { tickSize } = SYMBOLS[symbol];
  return Math.round(price / tickSize) * tickSize;
};

const getBalanceForAccount = async (accountId) => {
  if (balanceCache.has(accountId)) {
    return balanceCache.get(accountId);
  }
  const bal = await getAccountBalances(accountId);
  balanceCache.set(accountId, bal);
  return bal;
};

const sortBook = (symbol) => {
  const book = books[symbol];
  book.bids.sort((a, b) => b.price - a.price || a.ts - b.ts);
  book.asks.sort((a, b) => a.price - b.price || a.ts - b.ts);
};

export const getState = () => ({ books, balances: balanceCache });

export const depth = (symbol, limit = 50) => {
  const book = books[symbol] || { bids: [], asks: [] };
  return {
    lastUpdateId: Date.now(),
    bids: book.bids.slice(0, limit).map(o => [o.price.toFixed(7), o.qty.toFixed(2)]),
    asks: book.asks.slice(0, limit).map(o => [o.price.toFixed(7), o.qty.toFixed(2)])
  };
};

export const tickerPrice = (symbol) => {
  const book = books[symbol];
  const bestBid = book?.bids[0]?.price;
  const bestAsk = book?.asks[0]?.price;
  const mid = bestBid && bestAsk ? (bestBid + bestAsk) / 2 : (bestBid || bestAsk || 0);
  return { symbol, price: mid.toFixed(7) };
};

const applyFee = async (accountId, notionalBCRD, feeRate, priceBNB) => {
  const notionalUSD = notionalBCRD * 1; // BCRD pegged $1
  const feeBNB = (notionalUSD * feeRate) / (priceBNB || 1);
  
  // Deduct fee from BNB balance
  await updateBalance(accountId, "BNB", -feeBNB, 0, "FEE");
  balanceCache.delete(accountId); // Invalidate cache
  
  return feeBNB;
};

const matchMarket = async (symbol, side, qty, feeRate, accountId) => {
  const book = books[symbol];
  const isBuy = side === "BUY";
  const levels = isBuy ? book.asks : book.bids;
  let remaining = qty;
  const fills = [];
  const client = await getClient();

  try {
    await client.query("BEGIN");

    // Create order record
    const orderRes = await client.query(`
      INSERT INTO orders (account_id, symbol, side, type, quantity, status, taker_fee)
      VALUES ($1, $2, $3, 'MARKET', $4, 'NEW', $5)
      RETURNING id
    `, [accountId, symbol, side, qty, feeRate]);
    const orderId = orderRes.rows[0].id;

    let totalFilled = 0;
    let avgPrice = 0;

    while (remaining > 0 && levels.length) {
      const level = levels[0];
      const takeQty = Math.min(remaining, level.qty);
      const fillPrice = level.price;
      
      fills.push({ price: fillPrice, qty: takeQty });
      totalFilled += takeQty;
      avgPrice = (avgPrice * (totalFilled - takeQty) + fillPrice * takeQty) / totalFilled;
      
      level.qty -= takeQty;
      remaining -= takeQty;
      if (level.qty <= 0) levels.shift();

      // Record trade
      await client.query(`
        INSERT INTO trades (order_id, account_id, symbol, price, quantity, side, fee_asset, fee_amount)
        VALUES ($1, $2, $3, $4, $5, $6, 'BNB', $7)
      `, [orderId, accountId, symbol, fillPrice, takeQty, side, (takeQty * fillPrice * feeRate) / (avgPrice || 1)]);
    }

    if (remaining > 0) {
      await client.query("ROLLBACK");
      throw new Error("INSUFFICIENT_LIQUIDITY");
    }

    // Update order status
    await client.query(`
      UPDATE orders SET status = 'FILLED', filled_quantity = $1 WHERE id = $2
    `, [totalFilled, orderId]);

    // Apply fee
    const feeBNB = await applyFee(accountId, qty, feeRate, avgPrice);

    // Update balances
    if (isBuy) {
      await updateBalance(accountId, "BCRD", qty, 0, "TRADE", orderId);
    } else {
      await updateBalance(accountId, "BCRD", -qty, 0, "TRADE", orderId);
    }

    await client.query("COMMIT");
    balanceCache.delete(accountId);
    
    return { fills, feeBNB, orderId, avgPrice };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

const addLimit = async (symbol, side, price, qty, accountId) => {
  const book = books[symbol];
  const orderId = nanoid();
  const order = { id: orderId, side, price, qty, ts: Date.now(), accountId };
  
  if (side === "BUY") {
    book.bids.push(order);
  } else {
    book.asks.push(order);
  }
  sortBook(symbol);

  // Persist to DB
  try {
    await query(`
      INSERT INTO orders (account_id, symbol, side, type, price, quantity, status, maker_fee)
      VALUES ($1, $2, $3, 'LIMIT', $4, $5, 'NEW', $6)
    `, [accountId, symbol, side, price, qty, 0.00025]);
  } catch (err) {
    console.error("Failed to persist limit order:", err);
  }

  return order;
};

export const placeOrder = async (params) => {
  const { symbol, side, type, price, quantity, apiKey } = params;
  if (!SYMBOLS[symbol]) throw new Error("BAD_SYMBOL");
  
  const accountId = await getAccountIdForApiKey(apiKey);
  if (!accountId) throw new Error("ACCOUNT_NOT_FOUND");

  const bal = await getBalanceForAccount(accountId);
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) throw new Error("BAD_QTY");
  const cfg = SYMBOLS[symbol];
  if (qty < cfg.lotSize || qty < cfg.minNotional) throw new Error("MIN_NOTIONAL");

  if (type === "MARKET") {
    const result = await matchMarket(symbol, side, qty, cfg.takerFee, accountId);
    return { 
      status: "FILLED", 
      orderId: result.orderId,
      fills: result.fills, 
      feeBNB: result.feeBNB 
    };
  }

  if (type === "LIMIT") {
    const px = clampPrice(symbol, Number(price));
    if (!Number.isFinite(px) || px <= 0) throw new Error("BAD_PRICE");
    
    // Check balance for limit order (lock collateral)
    if (side === "SELL" && bal.BCRD.available < qty) {
      throw new Error("INSUFFICIENT_BALANCE");
    }
    
    const order = await addLimit(symbol, side, px, qty, accountId);
    return { status: "NEW", orderId: order.id, price: px, qty };
  }

  throw new Error("UNSUPPORTED_TYPE");
};

export const getBalances = async (apiKey) => {
  const accountId = await getAccountIdForApiKey(apiKey);
  if (!accountId) {
    // Fallback to in-memory for demo
    return DEFAULT_BALANCE;
  }
  const bal = await getBalanceForAccount(accountId);
  return {
    BCRD: bal.BCRD.total,
    BNB: bal.BNB.total
  };
};

// Load open orders from DB on startup
export const loadOpenOrders = async () => {
  try {
    const res = await query(`
      SELECT id, account_id, symbol, side, price, quantity, filled_quantity
      FROM orders
      WHERE status IN ('NEW', 'PARTIALLY_FILLED')
      ORDER BY created_at
    `);

    for (const row of res.rows) {
      const symbol = row.symbol;
      const book = books[symbol];
      if (!book) continue;

      const remainingQty = parseFloat(row.quantity) - parseFloat(row.filled_quantity);
      if (remainingQty <= 0) continue;

      const order = {
        id: row.id.toString(),
        side: row.side,
        price: parseFloat(row.price),
        qty: remainingQty,
        ts: Date.now(),
        accountId: row.account_id
      };

      if (row.side === "BUY") {
        book.bids.push(order);
      } else {
        book.asks.push(order);
      }
    }

    // Sort all books
    Object.keys(books).forEach(symbol => sortBook(symbol));
    console.log(`✅ Loaded ${res.rows.length} open orders from DB`);
  } catch (err) {
    console.error("Failed to load open orders:", err.message);
  }
};
