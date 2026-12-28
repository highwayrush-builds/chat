// شات — offline-first chat. Local model (WASM/llama.cpp) when offline, keyless free endpoint when online.
const WLLAMA_URL = `https://cdn.jsdelivr.net/npm/@wllama/wllama@4.1.0/esm/index.js`;
const WLLAMA_WASM = `https://cdn.jsdelivr.net/npm/@wllama/wllama@4.1.0/esm/wasm/wllama.wasm`;
const ONLINE_URL = "https://text.pollinations.ai/openai";

const CPU_MODEL = { repo: "unsloth/Qwen3-0.6B-GGUF", file: "Qwen3-0.6B-Q4_K_M.gguf", size: "~400 ميجا" };
const CPU_URL = new URLSearchParams(location.search).get("murl") ||
  `https://huggingface.co/${CPU_MODEL.repo}/resolve/main/${CPU_MODEL.file}`;

// The local model is too small to hold a long instruction, so this stays short.
const SYSTEM_OFFLINE = "انت مساعد على تليفون من غير نت. لو طلب منك تكتب أو تصيغ كلام، اكتبه جاهز من غير شرح. جاوب قصير بالمصري.";

const SYSTEM_ONLINE = [
  "انت مساعد مصري على تليفون المستخدم. اتكلم مصري بسيط وقصير. اكتب عربي بس، وماتكتبش أي كلمة إنجليزية.",
  "لو طلب منك تكتب رسالة، اكتب الرسالة بس، جاهزة للنسخ، من غير أي مقدمة ولا تعليق ولا شرح.",
  "مثال 1:",
  "المستخدم: اكتب رسالة لصاحبي أقوله هتأخر",
  "الرد: معلش يا صاحبي، هتأخر عليك نص ساعة. هحاول أوصل على طول.",
  "مثال 2:",
  "المستخدم: يعني ايه فيتامين د؟",
  "الرد: فيتامين د بيساعد الجسم يمتص الكالسيوم وبيبني العظام. أهم مصدر الشمس، وكمان السمك والبيض والحليب المدعم.",
].join("\n");

const NO_LOOKUP = "أنا شغال أوفلاين ومعنديش نت ولا معلومات حديثة، فمش هقدر أجاوب على ده من غير ما أخترع. لو معاك نت شغّل الوضع الأونلاين من فوق وأنا أسأل.";

const $ = (s) => document.querySelector(s);
const el = { thread: $("#thread"), main: $("#main"), input: $("#input"), send: $("#send"), stat: $("#stat"), dot: $("#dot") };

const params = new URLSearchParams(location.search);

let wllama = null;
let modelReady = false;
let busy = false;
let history = [];

const store = {
  get(k, d) { try { const v = localStorage.getItem("chat." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("chat." + k, JSON.stringify(v)); } catch {} },
};
history = store.get("hist", []);
let online = store.get("online", false);

/* ---------- ui ---------- */
function setDot(state) { el.dot.className = state || ""; }
function setStat(t) { el.stat.textContent = t || ""; }
function plain(t) {
  return (t || "").replace(/\*\*/g, "").replace(/^#{1,6}\s*/gm, "").replace(/^\s*[\*\-]\s+/gm, "• ");
}
function scrollDown() { el.main.scrollTop = el.main.scrollHeight; }
function canSend() { return !busy && el.input.value.trim() && (online || modelReady); }
function refreshComposer() {
  el.send.disabled = !canSend();
  const pill = $("#mode");
  if (pill) {
    pill.textContent = online ? "أونلاين" : "أوفلاين";
    pill.classList.toggle("on", online);
  }
  if (!busy) setDot(online ? "on" : modelReady ? "on" : "");
  if (!busy) setStat(online ? "نت" : modelReady ? "" : "");
}
function setBusy(b) { busy = b; setDot(b ? "busy" : online || modelReady ? "on" : ""); refreshComposer(); }

function addRow(who, text) {
  const row = document.createElement("div");
  row.className = "row " + (who === "user" ? "me" : "ai");
  const b = document.createElement("div");
  b.className = "bubble";
  b.textContent = text;
  row.appendChild(b);
  el.thread.appendChild(row);
  scrollDown();
  return b;
}
function renderHistory() {
  el.thread.innerHTML = "";
  for (const m of history) addRow(m.role === "user" ? "user" : "ai", m.content);
}

/* ---------- mode pill ---------- */
function mountPill() {
  if ($("#mode")) return;
  const pill = document.createElement("button");
  pill.id = "mode";
  pill.onclick = () => {
    online = !online;
    store.set("online", online);
    refreshComposer();
    if (online && !navigator.onLine) {
      addRow("ai", "التليفون مش على النت دلوقتي، فالوضع الأونلاين مش هيشتغل.");
    }
    if (!online && !modelReady) showSetup();
  };
  el.stat.parentNode.insertBefore(pill, el.stat);
}

/* ---------- setup ---------- */
function showSetup() {
  const tpl = document.getElementById("tpl-setup").content.cloneNode(true);
  el.thread.innerHTML = "";
  el.thread.appendChild(tpl);
  const pick = $("#pick"), note = $("#note");
  const btn = document.createElement("button");
  btn.className = "btn";
  btn.textContent = "نزّل الموديل " + CPU_MODEL.size;
  pick.appendChild(btn);
  note.textContent = "مرة واحدة بس، وبعدها يشتغل من غير نت. بيجاوب لما يكون متأكد، وبيقول مش عارف بدل ما يخترع.";
  btn.onclick = () => loadModel(btn, note);

  const alt = document.createElement("button");
  alt.className = "btn ghost";
  alt.style.marginTop = "8px";
  alt.textContent = "أو كلّمه على النت من غير تنزيل (مجاني، رد كل 45 ثانية)";
  alt.onclick = () => {
    online = true; store.set("online", true);
    el.thread.innerHTML = "";
    hello(); refreshComposer(); el.input.focus();
  };
  pick.appendChild(alt);
  const disc = document.createElement("p");
  disc.className = "disc";
  disc.textContent = "الأونلاين بيبعت كلامك لخدمة مجانية على النت (Pollinations) عشان تجيب الرد. الأوفلاين مابيبعتش أي حاجة.";
  pick.appendChild(disc);
  refreshComposer();
}

function progress(frac, label) {
  const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
  const p = $("#prog"), t = $("#pct"), m = $("#mb");
  if (p) p.style.width = pct + "%";
  if (t) t.textContent = pct + "%";
  if (m && label) m.textContent = label;
}

/* ---------- resumable download (OPFS + HTTP Range) ---------- */
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && "wakeLock" in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
function modelFileName(url) {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) | 0;
  return "model-" + Math.abs(h).toString(36) + ".gguf";
}
async function dropModelFiles() {
  try {
    const root = await navigator.storage.getDirectory();
    for await (const [name, handle] of root.entries()) {
      if (name.endsWith(".gguf")) await root.removeEntry(name).catch(() => {});
    }
  } catch {}
}
async function resumableDownload(url, onProgress) {
  const root = await navigator.storage.getDirectory();
  const fh = await root.getFileHandle(modelFileName(url), { create: true });
  const wipe = async () => {
    const w = await fh.createWritable({ keepExistingData: true });
    await w.truncate(0); await w.close();
  };
  const get = (from) => fetch(url, { headers: from ? { Range: `bytes=${from}-` } : {} });

  let have = (await fh.getFile()).size;
  let res = await get(have);
  if (res.status === 416) { await wipe(); have = 0; res = await get(0); }
  if (have && res.status !== 206) { await wipe(); have = 0; res = await get(0); }
  if (!res.ok && res.status !== 206) throw new Error("تنزيل الموديل فشل (" + res.status + ")");

  const cr = res.headers.get("content-range");
  const total = cr ? parseInt(cr.split("/")[1], 10) : have + parseInt(res.headers.get("content-length") || "0", 10);
  if (total && have >= total) { await wipe(); have = 0; res = await get(0); }

  const w = await fh.createWritable({ keepExistingData: true });
  await w.seek(have);
  const reader = res.body.getReader();
  let got = have;
  let last = Date.now();
  const watchdog = setInterval(() => {
    if (Date.now() - last > 45000) { try { reader.cancel(); } catch {} }
  }, 5000);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      last = Date.now();
      await w.write(value);
      got += value.length;
      onProgress(total ? got / total : 0, got, total);
    }
  } finally { clearInterval(watchdog); await w.close().catch(() => {}); }
  if (total && got !== total) throw new Error("التنزيل وقف قبل الآخر، جرّب تاني وهيكمل من مكانه");
  return fh.getFile();
}

/* ---------- load local model ---------- */
async function loadModel(btn, note) {
  btn.disabled = true;
  btn.textContent = "بنزّل…";
  keepAwake(true);
  try {
    const mod = await import(WLLAMA_URL);
    wllama = new mod.Wllama({ default: WLLAMA_WASM }, { allowOffline: true, parallelDownloads: 4 });
    let blob = null;
    for (let attempt = 1; !blob; attempt++) {
      try {
        blob = await resumableDownload(CPU_URL, (frac, got, total) =>
          progress(frac, `${Math.round(got / 1048576)} / ${Math.round(total / 1048576)} ميجا`));
      } catch (e) {
        if (attempt >= 4) throw e;                       // resumes from the stored byte on each retry
        if (note) note.textContent = "النت قطع، بنكمل من مكان ما وقف…";
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    try {
      await wllama.loadModel([blob], { n_ctx: 1536 });
    } catch (e) { await dropModelFiles(); throw e; }
    modelReady = true;
    store.set("loaded", true);
    keepAwake(false);
    ready();
  } catch (e) {
    keepAwake(false);
    btn.disabled = false;
    btn.textContent = "حاول تاني";
    if (note) note.textContent = "حصلت مشكلة: " + (e && e.message ? e.message : String(e));
    setDot("");
  }
}

function ready() {
  el.thread.innerHTML = "";
  renderHistory();
  if (!history.length) hello();
  refreshComposer();
  el.input.focus();
}

function hello() {
  const d = document.createElement("div");
  d.id = "hello";
  d.innerHTML = `<h2>أهلاً. أنا شات.</h2>
    <p>${online ? "على النت، أقدر أسأل وأجاوب." : "من غير نت، أقدر أساعدك في الكتابة والصياغة."}</p>
    <div class="chips">
      <button class="chip">اكتب لي رسالة قصيرة لصاحبي</button>
      <button class="chip">صيغ لي كلام بأدب لصاحب المحل</button>
      <button class="chip">لخص لي كلام في سطرين</button>
    </div>`;
  d.querySelectorAll(".chip").forEach((c) => (c.onclick = () => {
    el.input.value = c.textContent;
    el.input.dispatchEvent(new Event("input"));
    el.input.focus();
  }));
  el.thread.appendChild(d);
}

/* ---------- the light check: no facts offline ---------- */
function looksFactual(t) {
  const s = t.trim();
  const asks = /[؟?]\s*$/.test(s) || /^(ايه|إيه|يعني ايه|يعني إيه|مين|امتى|إمتى|فين|كام|ليه|ازاي|إزاي|هل|امتى)\b/.test(s);
  const writing = /(اكتب|اكتبلي|صيغ|صيغلي|رتب|لخص|ترجم|عدل|حول|اقترح|عايز رسالة|قول لي ازاي اكتب)/.test(s);
  return asks && !writing;
}

/* ---------- generation ---------- */
function localMessages(userText) {
  const msgs = [{ role: "system", content: SYSTEM_OFFLINE }];
  for (const m of history.slice(-4)) msgs.push({ role: m.role === "user" ? "user" : "assistant", content: m.content });
  msgs.push({ role: "user", content: userText });
  return msgs;
}
function onlineMessages(userText) {
  const msgs = [{ role: "system", content: SYSTEM_ONLINE }];
  for (const m of history.slice(-8)) msgs.push({ role: m.role === "user" ? "user" : "assistant", content: m.content });
  msgs.push({ role: "user", content: userText });
  return msgs;
}

async function ask(text) {
  if (busy || !(online || modelReady)) return;
  const h = document.getElementById("hello");
  if (h) h.remove();
  history.push({ role: "user", content: text });
  store.set("hist", history);
  addRow("user", text);

  const bubble = addRow("ai", "");
  const cursor = document.createElement("span");
  cursor.className = "cursor";
  bubble.appendChild(cursor);
  setBusy(true);

  let out = "";
  const paint = (t) => { bubble.textContent = plain(t); bubble.appendChild(cursor); scrollDown(); };

  try {
    if (online) {
      const res = await fetch(ONLINE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "openai", messages: onlineMessages(text), max_tokens: 500, temperature: 0.5 }),
      });
      if (res.status === 402) {
        let wait = 45;
        try {
          const j = await res.json();
          const m = (j && j.error && j.error.message) || "";
          const mm = m.match(/after (\d+)s/);
          if (mm) wait = parseInt(mm[1], 10);
        } catch {}
        throw new Error("الخدمة المجانية بتسمح برد واحد كل 45 ثانية. استنى " + wait + " ثانية وجرّب تاني.");
      }
      if (!res.ok) throw new Error("النت رجّع خطأ " + res.status);
      const d = await res.json();
      out = (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || "";
      paint(out);
      setStat("نت");
    } else if (looksFactual(text)) {
      out = NO_LOOKUP;
      paint(out);
    } else {
      const t0 = performance.now();
      let usage = null;
      await wllama.createChatCompletion({
        messages: localMessages(text), temperature: 0.5, top_k: 40, top_p: 0.9, max_tokens: 180,
        stream: true,
        onData: (ch) => {
          const d = ch.choices && ch.choices[0] && ch.choices[0].delta ? ch.choices[0].delta.content : "";
          if (d) {
            out += d;
            paint(out.replace(/<\/think>/g, "").replace(/^\s*think\s*/i, "").trim());
          }
          if (ch.usage) usage = ch.usage;
        },
      });
      const secs = (performance.now() - t0) / 1000;
      let tok = usage && usage.completion_tokens ? usage.completion_tokens : 0;
      const exact = tok > 0;
      if (!exact) tok = Math.max(1, Math.round(out.length / 3.2));
      setStat((exact ? "" : "~") + (tok / secs).toFixed(1) + " توكن/ث");
    }
  } catch (e) {
    out = (out ? out + "\n\n" : "") + "حصلت مشكلة: " + (e && e.message ? e.message : String(e));
  }

  bubble.textContent = plain(out.trim());
  history.push({ role: "assistant", content: out.trim() });
  store.set("hist", history);
  scrollDown();
  setBusy(false);
}

/* ---------- input ---------- */
el.input.addEventListener("input", () => {
  el.input.style.height = "auto";
  el.input.style.height = Math.min(132, el.input.scrollHeight) + "px";
  refreshComposer();
});
el.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
});
el.send.addEventListener("click", submit);
function submit() {
  const t = el.input.value.trim();
  if (!t || !canSend()) return;
  el.input.value = "";
  el.input.style.height = "auto";
  el.send.disabled = true;
  ask(t);
}

/* ---------- boot ---------- */
(async () => {
  mountPill();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
  if (online) {
    renderHistory();
    if (!history.length) hello();
    refreshComposer();
    return;
  }
  if (store.get("loaded", false)) {
    el.thread.innerHTML = "";
    const fake = document.createElement("button");
    fake.className = "btn";
    fake.textContent = "بجهّز الموديل…";
    el.thread.appendChild(fake);
    await loadModel(fake, null);
    return;
  }
  showSetup();
})();
