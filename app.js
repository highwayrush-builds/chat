// شات — offline chat. CPU (WASM/llama.cpp) is the default; WebGPU is opt-in with ?gpu=1.
const CDN = "https://cdn.jsdelivr.net/npm";
const WEBLLM_URL = `${CDN}/@mlc-ai/web-llm@0.2.89/lib/index.js`;
const WLLAMA_URL = `${CDN}/@wllama/wllama@4.1.0/esm/index.js`;
const WLLAMA_WASM = `${CDN}/@wllama/wllama@4.1.0/esm/wasm/wllama.wasm`;

const GPU_MODEL = { id: "gemma3-1b-it-q4f16_1-MLC", label: "Gemma 3 · 1B", size: "~700 ميجا" };
const CPU_MODEL = { repo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: "qwen2.5-0.5b-instruct-q4_k_m.gguf", label: "Qwen 2.5 · 0.5B", size: "~470 ميجا" };
const CPU_URL = new URLSearchParams(location.search).get("murl") ||
  `https://huggingface.co/${CPU_MODEL.repo}/resolve/main/${CPU_MODEL.file}`;

const SYSTEM = [
  "انت مساعد شخصي على تليفون المستخدم، شغال من غير إنترنت.",
  "اتكلم مصري بسيط، وجاوب في سطرين أو تلاتة.",
  "لو طلب منك تكتب رسالة، اكتب الرسالة جاهزة للنسخ من غير أي شرح.",
  "مثال:\nالمستخدم: اكتب رسالة لصاحبي أقوله هتأخر\nالرد: معلش يا صاحبي، هتأخر عليك نص ساعة. هحاول أوصل على طول.",
  "لو السؤال محتاج معلومة من النت، قول إنك شغال أوفلاين.",
].join(" ");

const $ = (s) => document.querySelector(s);
const el = { thread: $("#thread"), main: $("#main"), input: $("#input"), send: $("#send"), stat: $("#stat"), dot: $("#dot") };

const params = new URLSearchParams(location.search);
const wantGPU = params.has("gpu");

let backend = null;      // 'gpu' | 'cpu'
let engine = null;       // WebLLM engine
let wllama = null;       // wllama instance
let busy = false;
let history = [];

const store = {
  get(k, d) { try { const v = localStorage.getItem("chat." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("chat." + k, JSON.stringify(v)); } catch {} },
};
history = store.get("hist", []);

/* ---------- ui ---------- */
function setDot(state) { el.dot.className = state || ""; }
function scrollDown() { el.main.scrollTop = el.main.scrollHeight; }
function setStat(text) { el.stat.textContent = text || ""; }
function setBusy(b) {
  busy = b;
  setDot(b ? "busy" : backend ? "on" : "");
  el.send.disabled = b || !backend || !el.input.value.trim();
}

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

function hasWebGPU() {
  // never let a wedged GPU process hold up the UI
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    setTimeout(() => finish(false), 2500);
    if (!("gpu" in navigator)) return finish(false);
    try { navigator.gpu.requestAdapter().then((a) => finish(!!a)).catch(() => finish(false)); }
    catch { finish(false); }
  });
}

/* ---------- setup ---------- */
async function showSetup() {
  const useGpu = false;
  const tpl = document.getElementById("tpl-setup").content.cloneNode(true);
  el.thread.innerHTML = "";
  el.thread.appendChild(tpl);
  const pick = $("#pick"), note = $("#note");
  const btn = document.createElement("button");
  btn.className = "btn";
  btn.textContent = "نزّل الموديل " + (useGpu ? GPU_MODEL.size : CPU_MODEL.size);
  pick.appendChild(btn);
  note.textContent = useGpu
    ? "هيشتغل على كرت الشاشة (تجريبي)."
    : "التنزيل مرة واحدة بس، وبعد كده الشات يشتغل من غير نت.";
  if (!wantGPU) {
    hasWebGPU().then((ok) => {
      if (!ok || !document.getElementById("pick")) return;
      const alt = document.createElement("button");
      alt.className = "btn ghost";
      alt.style.marginTop = "8px";
      alt.textContent = "جرّب كرت الشاشة بدل المعالج (تجريبي)";
      alt.onclick = () => { location.search = "?gpu=1"; };
      document.getElementById("pick").appendChild(alt);
    });
  }
  btn.onclick = () => loadModel(useGpu ? "gpu" : "cpu", btn, note);
  setDot(""); setStat("");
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
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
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

async function resumableDownload(url, name, onProgress) {
  const root = await navigator.storage.getDirectory();
  const fh = await root.getFileHandle(modelFileName(url), { create: true });
  const size = async () => (await fh.getFile()).size;
  const wipe = async () => {
    const w = await fh.createWritable({ keepExistingData: true });
    await w.truncate(0);
    await w.close();
  };
  const get = (from) => fetch(url, { headers: from ? { Range: `bytes=${from}-` } : {} });

  let have = await size();
  let res = await get(have);

  // the stored file is not a prefix of this model (server rejects the range): start clean
  if (res.status === 416) { await wipe(); have = 0; res = await get(0); }
  // server ignored the range and sent everything: start clean
  if (have && res.status !== 206) { await wipe(); have = 0; res = await get(0); }
  if (!res.ok && res.status !== 206) throw new Error("تنزيل الموديل فشل (" + res.status + ")");

  const cr = res.headers.get("content-range");
  const total = cr ? parseInt(cr.split("/")[1], 10)
                   : have + parseInt(res.headers.get("content-length") || "0", 10);

  // stored file is longer than the model: it is not this model
  if (total && have >= total) { await wipe(); have = 0; res = await get(0); }

  const w = await fh.createWritable({ keepExistingData: true });
  await w.seek(have);
  const reader = res.body.getReader();
  let got = have;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      await w.write(value);
      got += value.length;
      onProgress(total ? got / total : 0, got, total);
    }
  } finally {
    await w.close().catch(() => {});
  }
  if (total && got !== total) throw new Error("التنزيل وقف قبل الآخر، جرّب تاني وهيكمل من مكانه");
  return fh.getFile();
}

/* ---------- load ---------- */
async function loadModel(kind, btn, note) {
  btn.disabled = true;
  btn.textContent = "بنزّل…";
  backend = kind;
  keepAwake(true);
  try {
    if (kind === "gpu") {
      const mod = await import(WEBLLM_URL);
      engine = await mod.CreateMLCEngine(GPU_MODEL.id, {
        initProgressCallback: (p) => progress(p.progress || 0, (p.text || "").slice(0, 60)),
      });
    } else {
      const mod = await import(WLLAMA_URL);
      wllama = new mod.Wllama({ default: WLLAMA_WASM }, { allowOffline: true, parallelDownloads: 4 });
      const blob = await resumableDownload(CPU_URL, "model", (frac, got, total) =>
        progress(frac, `${Math.round(got / 1048576)} / ${Math.round(total / 1048576)} ميجا`)
      );
      try {
        await wllama.loadModel([blob], { n_ctx: 1536 });
      } catch (loadErr) {
        await dropModelFiles();          // a half-written or wrong file: clear it so a retry starts clean
        throw loadErr;
      }
    }
    store.set("loaded." + kind, true);
    keepAwake(false);
    ready();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = "حاول تاني";
    if (note) note.textContent = "حصلت مشكلة: " + (e && e.message ? e.message : String(e));
    keepAwake(false);
    backend = null;
    setDot("");
  }
}

function ready() {
  el.thread.innerHTML = "";
  renderHistory();
  if (!history.length) hello();
  el.input.disabled = false;
  el.send.disabled = !el.input.value.trim();
  setDot("on");
  setStat(backend === "gpu" ? "كرت الشاشة" : "المعالج");
  el.input.focus();
}

function hello() {
  const d = document.createElement("div");
  d.id = "hello";
  d.innerHTML = `<h2>أهلاً. أنا شات، شغال من غير نت.</h2>
    <p>اكتب اللي في دماغك.</p>
    <div class="chips">
      <button class="chip">اكتب لي رسالة قصيرة لصاحبي</button>
      <button class="chip">فسّر لي حاجة بسيطة</button>
      <button class="chip">اقترح ٣ أفكار لفيديو</button>
    </div>`;
  d.querySelectorAll(".chip").forEach((c) => (c.onclick = () => { el.input.value = c.textContent; el.input.dispatchEvent(new Event("input")); el.input.focus(); }));
  el.thread.appendChild(d);
}

/* ---------- generate ---------- */
function promptMessages(userText) {
  const msgs = [{ role: "system", content: SYSTEM }];
  for (const m of history.slice(-6)) msgs.push({ role: m.role === "user" ? "user" : "assistant", content: m.content });
  msgs.push({ role: "user", content: userText });
  return msgs;
}

async function ask(text) {
  if (!backend || busy) return;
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
  const msgs = promptMessages(text);
  const t0 = performance.now();
  let out = "", usage = null;

  try {
    if (backend === "gpu") {
      const stream = await engine.chat.completions.create({
        messages: msgs, temperature: 0.6, top_p: 0.95, max_tokens: 200, stream: true,
      });
      for await (const ch of stream) {
        const d = ch.choices && ch.choices[0] && ch.choices[0].delta ? ch.choices[0].delta.content : "";
        if (d) { out += d; bubble.textContent = out; bubble.appendChild(cursor); scrollDown(); }
        if (ch.usage) usage = ch.usage;
      }
    } else {
      await wllama.createChatCompletion({
        messages: msgs, temperature: 0.6, top_k: 40, top_p: 0.9, max_tokens: 200,
        stream: true,
        onData: (ch) => {
          const d = ch.choices && ch.choices[0] && ch.choices[0].delta ? ch.choices[0].delta.content : "";
          if (d) { out += d; bubble.textContent = out; bubble.appendChild(cursor); scrollDown(); }
          if (ch.usage) usage = ch.usage;
        },
      });
    }
  } catch (e) {
    out += (out ? "\n\n" : "") + "حصلت مشكلة: " + (e && e.message ? e.message : String(e));
  }

  const secs = (performance.now() - t0) / 1000;
  bubble.textContent = out.trim();
  history.push({ role: "assistant", content: out.trim() });
  store.set("hist", history);
  scrollDown();
  setBusy(false);

  let tok = usage && usage.completion_tokens ? usage.completion_tokens : 0;
  const exact = tok > 0;
  if (!exact) tok = Math.max(1, Math.round(out.trim().length / 3.2));
  setStat((exact ? "" : "~") + (tok / secs).toFixed(1) + " توكن/ث");
  store.set("lastspeed", (exact ? "" : "~") + (tok / secs).toFixed(1));
}

/* ---------- input ---------- */
el.input.addEventListener("input", () => {
  el.input.style.height = "auto";
  el.input.style.height = Math.min(132, el.input.scrollHeight) + "px";
  el.send.disabled = busy || !backend || !el.input.value.trim();
});
el.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
});
el.send.addEventListener("click", submit);
function submit() {
  const t = el.input.value.trim();
  if (!t || busy || !backend) return;
  el.input.value = "";
  el.input.style.height = "auto";
  el.send.disabled = true;
  ask(t);
}

/* ---------- boot ---------- */
(async () => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
  const kind = wantGPU ? "gpu" : "cpu";
  if (store.get("loaded." + kind, false)) {
    el.thread.innerHTML = "";
    const fake = document.createElement("button");
    fake.className = "btn";
    fake.textContent = "بجهّز الموديل…";
    el.thread.appendChild(fake);
    await loadModel(kind, fake, null);
    return;
  }
  await showSetup();
})();
