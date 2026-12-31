// ---------- 1. DATA ----------
const films = [
  { title: "The Last Monsoon", info: "Drama, 2h 14m, U/A" },
  { title: "Orbit of Glass", info: "Sci-fi, 2h 02m, U/A" },
  { title: "Chai & Chaos", info: "Comedy, 1h 58m, U" },
  { title: "Night Ferry", info: "Thriller, 1h 49m, A" }
];
const times = ["10:30", "14:15", "18:00", "21:45"];

// The next 5 days, starting today
const days = [0, 1, 2, 3, 4].map(offset => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return {
    key: date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
    label: date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })
  };
});

// ---------- 2. STATE (what the user has chosen) ----------
let film = 0;
let day = 0;
let time = null;
let seats = [];
let bookings = [];
let booked = [];
let token = "";
let user = null;      // verified mobile number
let otp = null;       // code we "sent"
let method = "UPI";

// ---------- 3. HELPERS ----------
const $ = id => document.getElementById(id);

// Talk to our server
async function api(url, body) {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: token },
    body: body && JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) { $("msg").textContent = data.error; throw new Error(data.error); }
  return data;
}
async function loadSeats() {
  const show = showId();
  const data = await api("/api/seats?show=" + encodeURIComponent(show));
  if (show === showId()) { booked = data.taken; drawSeats(); }
}
function price(seat) {
  return "EF".includes(seat[0]) ? 300 : 180;   // rows E and F are recliners
}
function total(list) {
  return list.reduce((sum, seat) => sum + price(seat), 0);
}
function hasStarted(t) {
  const [h, m] = t.split(":");
  return day === 0 && new Date().setHours(h, m, 0, 0) < Date.now();
}
function showId() {
  return `${films[film].title}|${days[day].key}|${time}`;
}
function makeButton(text, selected, onClick) {
  const button = document.createElement("button");
  button.textContent = text;
  button.setAttribute("aria-pressed", selected);
  button.onclick = onClick;
  return button;
}
// Changing film, day or time clears the chosen seats
function changeShow(update) {
  update();
  seats = [];
  $("msg").textContent = "";
  booked = [];
  draw();
  loadSeats();
}

// ---------- 4. DRAWING THE PAGE ----------
// Show one step and hide the others
function go(page) {
  for (const id of ["home", "login", "seatsPage", "pay"]) $(id).hidden = id !== page;
  $("back").hidden = page === "home";
  $("msg").textContent = "";
  draw();
  window.scrollTo(0, 0);
}

function draw() {
  $("user").textContent = user ? "Logged in: +91 " + user : "";
  $("picked").textContent = films[film].title;
  if (time && hasStarted(time)) time = null;
  if (!time) time = times.find(t => !hasStarted(t)) || null;
  drawFilms();
  drawDaysAndTimes();
  drawSeats();
  drawSummary();
  drawTickets();
}

function drawFilms() {
  $("films").replaceChildren(...films.map((f, i) => {
    const button = makeButton("", i === film, () => {
      changeShow(() => film = i);
      go(user ? "seatsPage" : "login");
    });
    const title = document.createElement("b");
    const info = document.createElement("small");
    title.textContent = f.title;
    info.textContent = f.info;
    button.append(title, info);
    return button;
  }));
}

function drawDaysAndTimes() {
  $("days").replaceChildren(...days.map((d, i) =>
    makeButton(d.label, i === day, () => changeShow(() => { day = i; time = null; }))));
  $("times").replaceChildren(...times.map(t => {
    const button = makeButton(t, t === time, () => changeShow(() => time = t));
    button.disabled = hasStarted(t);
    return button;
  }));
}

function drawSeats() {
  $("seats").replaceChildren(..."ABCDEF".split("").map(letter => {
    const row = document.createElement("div");
    row.className = "sr";
    const label = document.createElement("span");
    label.textContent = letter;
    row.append(label);
    for (let n = 1; n <= 8; n++) {
      const seat = letter + n;
      const button = makeButton(n, seats.includes(seat), () => toggleSeat(seat));
      button.setAttribute("aria-label", "Seat " + seat);
      button.disabled = !time || booked.includes(seat);
      row.append(button);
    }
    return row;
  }));
}

function drawSummary() {
  let text = "Select at least one seat.";
  if (seats.length) text = `Seats ${seats.join(", ")}. Total ₹${total(seats)}`;
  if (!time) text = "No shows left today. Pick another day.";
  $("sum").textContent = text;
  $("book").disabled = seats.length === 0;
}

function drawTickets() {
  if (!bookings.some(b => b.paid)) {
    $("mine").textContent = "No tickets yet. Your bookings will appear here.";
    return;
  }
  $("mine").replaceChildren(...bookings.filter(b => b.paid).map(b => {
    const card = document.createElement("div");
    card.className = "stub";
    const [title, , showTime] = b.show.split("|");
    for (const [tag, text] of [
      ["b", title],
      ["div", `${b.show.split("|")[1]}, ${showTime}. Seats ${b.seats.join(", ")}`],
      ["div", `Paid ₹${b.total}. Booking ID ${b.id}`]
    ]) {
      const line = document.createElement(tag);
      line.textContent = text;   // textContent keeps user input safe
      card.append(line);
    }
    return card;
  }));
}

// ---------- 5. ACTIONS ----------
function toggleSeat(seat) {
  if (seats.includes(seat)) seats = seats.filter(s => s !== seat);
  else if (seats.length < 8) seats.push(seat);
  else $("msg").textContent = "You can book up to 8 seats at a time.";
  draw();
}

$("send").onclick = async () => {
  const data = await api("/api/otp/send", { phone: $("phone").value.trim() });
  $("demo").textContent = data.demoCode ? "Demo mode. Your OTP is " + data.demoCode : "OTP sent by SMS.";
  $("otpBox").hidden = false;
  $("msg").textContent = "";
};
$("phone").oninput = () => $("otpBox").hidden = true;

$("verify").onclick = async () => {
  const phone = $("phone").value.trim();
  token = (await api("/api/otp/verify", { phone, code: $("otp").value.trim() })).token;
  user = phone;
  bookings = await api("/api/bookings");
  go("seatsPage");
  loadSeats();
};

$("book").onclick = () => {
  $("order").textContent = `${films[film].title}, ${days[day].label}, ${time}. Seats ${seats.join(", ")}. Total ₹${total(seats)}`;
  go("pay");
};

async function finish(id, paymentId, signature) {
  await api("/api/pay/verify", { id, paymentId, signature });
  bookings = await api("/api/bookings");
  seats = [];
  go("home");
  $("msg").textContent = "Payment successful. Your ticket is under My tickets.";
}

$("payNow").onclick = async () => {
  $("payNow").disabled = true;
  try {
    const order = await api("/api/orders", { show: showId(), seats });
    if (order.demo) return await finish(order.id);
    new Razorpay({
      key: order.key,
      order_id: order.orderId,
      name: "Velvet Reel Cinemas",
      prefill: { contact: "+91" + user },
      handler: r => finish(order.id, r.razorpay_payment_id, r.razorpay_signature)
    }).open();
  } finally {
    $("payNow").disabled = false;
  }
};

$("back").onclick = () => { seats = []; go("home"); };

draw();
