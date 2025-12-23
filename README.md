# BCRD Trading Engine - Production API Server

Binance-style REST API for BTC/BCRD and BNB/BCRD perpetual trading.

## Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Setup PostgreSQL database:**
   ```bash
   # Create database
   createdb bcrd_trading
   
   # Run schema
   psql -d bcrd_trading -f schema.sql
   ```

3. **Configure environment:**
   ```bash
   cp .env.example .env
   # Edit .env with your DATABASE_URL
   ```

4. **Start server:**
   ```bash
   npm start
   ```

## API Endpoints

### Public (No Auth)
- `GET /api/v1/ping` - Health check
- `GET /api/v1/time` - Server time
- `GET /api/v1/exchangeInfo` - Exchange info
- `GET /api/v1/depth?symbol=BTCBCRD` - Order book depth
- `GET /api/v1/ticker/price?symbol=BTCBCRD` - Ticker price

### Authenticated (HMAC Required)
- `POST /api/v1/order` - Place order (LIMIT/MARKET)
- `GET /api/v1/account` - Get balances

### Frontend Proxy (No HMAC, shared demo account)
- `GET /frontend/depth?symbol=BTCBCRD`
- `GET /frontend/ticker?symbol=BTCBCRD`
- `GET /frontend/account`
- `POST /frontend/order`

### Admin
- `POST /admin/create-account` - Create new account with API key

## Authentication

For authenticated endpoints, include headers:
- `x-api-key`: Your API key
- `x-timestamp`: Current timestamp (ms)
- `x-recv-window`: 5000 (ms)
- `x-signature`: HMAC-SHA256(secret, timestamp + rawBody)

## Production Deployment

1. Set `NODE_ENV=production`
2. Configure `DATABASE_URL` for production DB
3. Set `FRONTEND_ORIGIN` to your frontend domain
4. Use reverse proxy (nginx) with HTTPS
5. Enable rate limiting and monitoring

