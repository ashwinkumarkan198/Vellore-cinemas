const http = require("http"), fs = require("fs"), crypto = require("crypto"), path = require("path");
const E = process.env;
const DEMO = E.DEMO === "true";   // never true on a real site
const DB = E.DB_FILE || "bookings.json";
if (!DEMO) for (const k of ["TWILIO_SID", "TWILIO_TOKEN", "TWILIO_VERIFY_SID", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"])
  if (!E[k]) throw new Error("Missing " + k + " in .env");

const FILMS = ["The Last Monsoon", "Orbit of Glass", "Chai & Chaos", "Night Ferry"];
const TIMES = ["10:30", "14:15", "18:00", "21:45"];
const HOLD = 10 * 60 * 1000;      // seats are held 10 minutes while paying
let bookings = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : [];
const save = () => fs.writeFileSync(DB, JSON.stringify(bookings, null, 2));
const sessions = new Map(), otps = new Map(), limits = new Map();

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function limit(key, max) {
  const now = Date.now(), list = (limits.get(key) || []).filter(t => now - t < 10 * 60 * 1000);
  if (list.length >= max) fail("Too many attempts. Try again in 10 minutes.", 429);
  limits.set(key, [...list, now]);
}
async function call(url, user, pass, body, json) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(user + ":" + pass).toString("base64"),
      "Content-Type": json ? "application/json" : "application/x-www-form-urlencoded"
    },
    body: json ? JSON.stringify(body) : new URLSearchParams(body)
  });
  if (!res.ok) { console.error(await res.text()); fail("Service error. Try again.", 502); }
  return res.json();
}
const twilio = (what, body) => call(`https://verify.twilio.com/v2/Services/${E.TWILIO_VERIFY_SID}/${what}`, E.TWILIO_SID, E.TWILIO_TOKEN, body);
const active = b => b.paid || b.expires > Date.now();
const taken = show => bookings.filter(b => b.show === show && active(b)).flatMap(b => b.seats);
function checkShow(show) {
  const [film, date, time] = String(show).split("|");
  const start = new Date(`${date}T${time}:00+05:30`);
  if (!FILMS.includes(film) || !TIMES.includes(time) || !(start > Date.now() && start < Date.now() + 6 * 864e5))
    fail("That show is not available.");
}
function auth(req) {
  return sessions.get(req.headers.authorization) || fail("Please log in again.", 401);
}

const api = {
  async "POST /api/otp/send"(req, { phone }) {
    if (!/^[6-9]\d{9}$/.test(phone)) fail("Enter a valid mobile number.");
    limit("send" + phone, 3);
    limit("ip" + req.socket.remoteAddress, 10);
    if (DEMO) {
      const code = String(crypto.randomInt(100000, 1000000));
      otps.set(phone, { code, expires: Date.now() + 5 * 60 * 1000 });
      return { demoCode: code };
    }
    await twilio("Verifications", { To: "+91" + phone, Channel: "sms" });
    return {};
  },
  async "POST /api/otp/verify"(req, { phone, code }) {
    limit("check" + phone, 5);
    if (DEMO) {
      const o = otps.get(phone);
      if (!o || o.code !== code || o.expires < Date.now()) fail("Wrong or expired OTP.");
      otps.delete(phone);
    } else {
      const r = await twilio("VerificationCheck", { To: "+91" + phone, Code: code });
      if (r.status !== "approved") fail("Wrong or expired OTP.");
    }
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, phone);
    return { token };
  },
  async "GET /api/seats"(req, body, query) { return { taken: taken(query.get("show")) }; },
  async "GET /api/bookings"(req) {
    const phone = auth(req);
    return bookings.filter(b => b.paid && b.phone === phone);
  },
  async "POST /api/orders"(req, { show, seats }) {
    const phone = auth(req);
    checkShow(show);
    if (!Array.isArray(seats) || !seats.length || seats.length > 8 || new Set(seats).size !== seats.length ||
        !seats.every(s => /^[A-F][1-8]$/.test(s))) fail("Choose 1 to 8 seats.");
    bookings = bookings.filter(b => b.paid || (active(b) && b.phone !== phone));
    if (seats.some(s => taken(show).includes(s))) fail("A seat was just taken. Pick again.", 409);
    // The SERVER decides the price, never the browser
    const total = seats.reduce((sum, s) => sum + ("EF".includes(s[0]) ? 300 : 180), 0);
    const booking = { id: "VR" + crypto.randomBytes(5).toString("hex"), phone, show, seats, total, paid: false, expires: Date.now() + HOLD };
    bookings.push(booking);   // hold first, so nobody else can grab the seats
    save();
    if (DEMO) return { id: booking.id, total, demo: true };
    const order = await call("https://api.razorpay.com/v1/orders", E.RAZORPAY_KEY_ID, E.RAZORPAY_KEY_SECRET,
      { amount: total * 100, currency: "INR", receipt: booking.id }, true);
    booking.orderId = order.id;
    save();
    return { id: booking.id, total, orderId: order.id, key: E.RAZORPAY_KEY_ID };
  },
  async "POST /api/pay/verify"(req, { id, paymentId, signature }) {
    const phone = auth(req);
    const b = bookings.find(x => x.id === id && x.phone === phone) || fail("Booking not found.", 404);
    if (b.paid) return b;
    if (!DEMO) {
      const expected = crypto.createHmac("sha256", E.RAZORPAY_KEY_SECRET).update(b.orderId + "|" + paymentId).digest("hex");
      const given = Buffer.from(String(signature));
      if (given.length !== expected.length || !crypto.timingSafeEqual(given, Buffer.from(expected))) fail("Payment could not be verified.");
    }
    if (b.seats.some(s => taken(b.show).includes(s) && !active(b))) fail("Hold expired. Contact the theatre for a refund.", 409);
    Object.assign(b, { paid: true, paymentId });
    save();
    return b;
  }
};

const TYPES = { "/index.html": "text/html; charset=utf-8", "/style.css": "text/css", "/script.js": "text/javascript" };
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const send = (status, type, data) => { res.writeHead(status, { "Content-Type": type }); res.end(data); };
  try {
    const route = api[`${req.method} ${url.pathname}`];
    if (!route) {
      const file = url.pathname === "/" ? "/index.html" : url.pathname;
      if (!Object.hasOwn(TYPES, file)) return send(404, "text/plain", "Not found");
      return send(200, TYPES[file], fs.readFileSync(path.join(__dirname, "public", file)));
    }
    let raw = "";
    for await (const chunk of req) { raw += chunk; if (raw.length > 10000) fail("Too large.", 413); }
    send(200, "application/json", JSON.stringify(await route(req, JSON.parse(raw || "{}"), url.searchParams)));
  } catch (err) {
    if (!err.status) console.error(err);
    send(err.status || 500, "application/json", JSON.stringify({ error: err.status ? err.message : "Something went wrong." }));
  }
}).listen(E.PORT || 3000, () => console.log("Open http://localhost:" + (E.PORT || 3000)));
