import { query, getClient } from "./db.js";
import crypto from "crypto";

// Create or get frontend demo account
export const ensureFrontendAccount = async () => {
  try {
    // Check if frontend-demo API key exists
    const keyCheck = await query(`
      SELECT account_id FROM api_keys WHERE api_key = 'frontend-demo' LIMIT 1
    `);
    
    if (keyCheck.rows.length > 0) {
      return keyCheck.rows[0].account_id;
    }

    // Create account
    const accountRes = await query(`
      INSERT INTO accounts (name) VALUES ('Frontend Demo User') RETURNING id
    `);
    const accountId = accountRes.rows[0].id;

    // Create API key
    const apiKey = "frontend-demo";
    const apiSecret = crypto.randomBytes(32).toString("hex");
    
    await query(`
      INSERT INTO api_keys (account_id, api_key, api_secret, label)
      VALUES ($1, $2, $3, 'Frontend Demo')
    `, [accountId, apiKey, apiSecret]);

    // Initialize balances
    await query(`
      INSERT INTO balances (account_id, asset, available, locked)
      VALUES ($1, 'BCRD', 5000.00, 0), ($1, 'BNB', 100.00, 0)
      ON CONFLICT (account_id, asset) DO NOTHING
    `, [accountId]);

    console.log(`✅ Created frontend demo account (ID: ${accountId})`);
    return accountId;
  } catch (err) {
    console.error("Failed to create frontend account:", err.message);
    return null;
  }
};

// Create new user account with API key
export const createAccount = async (name, label = null) => {
  try {
    const accountRes = await query(`
      INSERT INTO accounts (name) VALUES ($1) RETURNING id
    `, [name]);
    const accountId = accountRes.rows[0].id;

    // Generate API key/secret
    const apiKey = `key_${crypto.randomBytes(16).toString("hex")}`;
    const apiSecret = crypto.randomBytes(32).toString("hex");

    await query(`
      INSERT INTO api_keys (account_id, api_key, api_secret, label)
      VALUES ($1, $2, $3, $4)
    `, [accountId, apiKey, apiSecret, label || name]);

    // Initialize balances
    await query(`
      INSERT INTO balances (account_id, asset, available, locked)
      VALUES ($1, 'BCRD', 5000.00, 0), ($1, 'BNB', 100.00, 0)
    `, [accountId]);

    return { accountId, apiKey, apiSecret };
  } catch (err) {
    throw new Error(`Failed to create account: ${err.message}`);
  }
};

// Get account balances from DB
export const getAccountBalances = async (accountId) => {
  try {
    const res = await query(`
      SELECT asset, available, locked
      FROM balances
      WHERE account_id = $1
    `, [accountId]);

    const balances = {};
    res.rows.forEach(row => {
      balances[row.asset] = {
        available: parseFloat(row.available),
        locked: parseFloat(row.locked),
        total: parseFloat(row.available) + parseFloat(row.locked)
      };
    });

    return {
      BCRD: balances.BCRD || { available: 0, locked: 0, total: 0 },
      BNB: balances.BNB || { available: 0, locked: 0, total: 0 }
    };
  } catch (err) {
    console.error("Failed to get balances:", err.message);
    return { BCRD: { available: 0, locked: 0, total: 0 }, BNB: { available: 0, locked: 0, total: 0 } };
  }
};

// Update balance (atomic)
export const updateBalance = async (accountId, asset, deltaAvailable, deltaLocked = 0, refType = "TRADE", refId = null) => {
  const client = await getClient();
  try {
    await client.query("BEGIN");

    // Update balance
    await client.query(`
      INSERT INTO balances (account_id, asset, available, locked)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (account_id, asset)
      DO UPDATE SET
        available = balances.available + $3,
        locked = balances.locked + $4
    `, [accountId, asset, deltaAvailable, deltaLocked]);

    // Log to ledger
    if (deltaAvailable !== 0 || deltaLocked !== 0) {
      await client.query(`
        INSERT INTO ledger_entries (account_id, asset, delta, ref_type, ref_id)
        VALUES ($1, $2, $3, $4, $5)
      `, [accountId, asset, deltaAvailable + deltaLocked, refType, refId]);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

