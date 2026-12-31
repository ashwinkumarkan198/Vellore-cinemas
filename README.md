# Velvet Reel: full version

## Run in demo mode (Node 20.6 or newer, no installs)
1. Copy `.env.example` to `.env`
2. `node --env-file=.env server.js`
3. Open http://localhost:3000

## Switch on real SMS and payments
1. Twilio: create a Verify service. Put the account SID, auth token and service SID in `.env`.
2. Razorpay: put your **test** keys in `.env` first.
3. Set `DEMO=false` and restart.

Never put secret keys in `public/` or on GitHub.

## Read the code
`server.js`: OTP routes, then orders (price and seat hold), then payment signature check.
`public/script.js`: `api()` is how the page talks to the server.

## Before taking real money
- Replace `bookings.json` and in-memory logins with a database.
- Add Razorpay webhooks, so a payment still counts if the browser closes, and automatic refunds.
- Host with HTTPS on a server that keeps files (not GitHub Pages).
- Check SMS rules for India (DLT registration) with your provider.
- Add cancellation, privacy and refund policy pages.
- Behind a proxy, adjust the per-IP OTP limit.
