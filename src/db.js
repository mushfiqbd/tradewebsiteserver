import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://localhost:5432/bcrd_trading',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

// Test connection
pool.on('error', (err) => {
  console.error('Unexpected error on idle client', err);
  process.exit(-1);
});

export const query = async (text, params) => {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    if (process.env.NODE_ENV === 'development') {
      console.log('Executed query', { text, duration, rows: res.rowCount });
    }
    return res;
  } catch (err) {
    console.error('Query error', { text, params, error: err.message });
    throw err;
  }
};

export const getClient = async () => {
  const client = await pool.connect();
  const query = client.query.bind(client);
  const release = client.release.bind(client);
  // Override client.query to log
  client.query = (...args) => {
    return query(...args);
  };
  return client;
};

export const initDB = async () => {
  try {
    // Test connection
    await query('SELECT NOW()');
    console.log('✅ Database connected');
    
    // Check if tables exist, if not run schema
    const tableCheck = await query(`
      SELECT table_name FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_name = 'accounts'
    `);
    
    if (tableCheck.rows.length === 0) {
      console.log('⚠️  Tables not found. Please run schema.sql manually:');
      console.log('   psql -d bcrd_trading -f schema.sql');
    }
    
    return true;
  } catch (err) {
    console.error('❌ Database connection failed:', err.message);
    console.log('💡 Make sure PostgreSQL is running and DATABASE_URL is set');
    return false;
  }
};

export default pool;

