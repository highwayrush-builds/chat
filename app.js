// شات — offline chat. Two backends: WebGPU (WebLLM) when the phone has it, WASM/CPU (wllama) otherwise.
const CDN = "https://cdn.jsdelivr.net/npm";
const WEBLLM_URL = `${CDN}/@mlc-ai/web-llm@0.2.89/lib/index.js`;
const WLLAMA_URL = `${CDN}/@wllama/wllama@4.1.0/esm/index.js`;
const WLLAMA_WASM = `${CDN}/@wllama/wllama@4.1.0/esm/wasm/wllama.wasm`;

const GPU_MODEL = { id: "gemma3-1b-it-q4f16_1-MLC", label: "Gemma 3 · 1B", size: "~700 ميجا" };
const CPU_MODEL = { repo: "unsloth/gemma-3-1b-it-GGUF", file: "gemma-3-1b-it-Q4_K_M.gguf", label: "Gemma 3 · 1B (معالج)", size: "~800 ميجا" };

const SYSTEM = [
  "انت مساعد شخصي شغال جوه تليفون المستخدم، من غير إنترنت.",
  "اتكلم مصري بسيط وواضح، واكتب عربي.",
  "جاوب في أقصر شكل مفيد: من غير مقدمات، ومن غير ما تعيد السؤال.",
  "لو السؤال محتاج معلومة حديثة من النت، قول له إنك شغال أوفلاين ومش عارفها.",
  "لو مش متأكد، قول إنك مش متأكد بدل ما تخترع.",
].join(" ");

const $ = (s) => document.querySelector(s);
const el = { thread: $("#thread"), main: $("#main"), input: $("#input"), send: $("#send"), stat: $("#stat"), dot: $("#dot") };

let backend = null;      // 'gpu' | 'cpu'
let engine = null;       // WebLLM engine
let wllama = null;       // wllama instance
let busy = false;
let history = [];
let totalTok = 0, totalSec = 0;

/* ---------- persistence ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem("chat." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("chat." + k, JSON.stringify(v)); } catch {} },
};
history = store.get("hist", []);
const loadedBefore = store.get("loaded", false);

/* ---------- ui helpers ---------- */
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

/* ---------- setup card ---------- */
function showSetup(reason) {
  const tpl = document.getElementById("tpl-setup").content.cloneNode(true);
  el.thread.innerHTML = "";
  el.thread.appendChild(tpl);
  const pick = $("#pick"), note = $("#note"), btn = document.createElement("button");
  btn.className = "btn";
  btn.textContent = "نزّل الموديل " + (reason.size || "");
  pick.appendChild(btn);
  if (reason.text) note.textContent = reason.text;
  btn.onclick = () => loadModel(btn, note);
  setDot("");
  setStat("");
  el.input.disabled = false;
}

function progress(frac, label) {
  const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
  const p = $("#prog"), t = $("#pct"), m = $("#mb");
  if (p) p.style.width = pct + "%";
  if (t) t.textContent = pct + "%";
  if (m && label) m.textContent = label;
}

/* ---------- backend detection ---------- */
async function hasWebGPU() {
  if (!("gpu" in navigator)) return false;
  try { const a = await navigator.gpu.requestAdapter(); return !!a; } catch { return false; }
}

/* ---------- model loading ---------- */
async function loadModel(btn, note) {
  btn.disabled = true;
  btn.textContent = "بنزّل…";
  const gpu = await hasWebGPU();
  try {
    if (gpu) {
      backend = "gpu";
      const mod = await import(WEBLLM_URL);
      engine = await mod.CreateMLCEngine(GPU_MODEL.id, {
        initProgressCallback: (p) => progress(p.progress || 0, p.text || ""),
      });
    } else {
      backend = "cpu";
      const mod = await import(WLLAMA_URL);
      wllama = new mod.Wllama({ default: WLLAMA_WASM }, { allowOffline: true, parallelDownloads: 4 });
      await wllama.loadModelFromHF(
        { repo: CPU_MODEL.repo, file: CPU_MODEL.file },
        {
          n_ctx: 2048,
          progressCallback: ({ loaded, total }) =>
            progress(total ? loaded / total : 0, `${Math.round(loaded / 1048576)} / ${Math.round(total / 1048576)} ميجا`),
        }
      );
    }
    store.set("loaded", true);
    store.set("backend", backend);
    ready();
  } catch (e) {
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
      <button class="chip">اكتب لي رسالة قصيرة لصاحب شغل</button>
      <button class="chip">فسّر لي حاجة بسيطة</button>
      <button class="chip">اقترح أفكار لفيديو</button>
    </div>`;
  d.querySelectorAll(".chip").forEach((c) => (c.onclick = () => { el.input.value = c.textContent; el.input.dispatchEvent(new Event("input")); el.input.focus(); }));
  el.thread.appendChild(d);
}

/* ---------- generation ---------- */
function promptMessages(userText) {
  const msgs = [{ role: "system", content: SYSTEM }];
  const tail = history.slice(-8);
  for (const m of tail) msgs.push({ role: m.role === "user" ? "user" : "assistant", content: m.content });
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
        messages: msgs, temperature: 0.7, top_p: 0.95, max_tokens: 260,
        stream: true, stream_options: { include_usage: true },
      });
      for await (const ch of stream) {
        const d = ch.choices && ch.choices[0] && ch.choices[0].delta ? ch.choices[0].delta.content : "";
        if (d) { out += d; bubble.textContent = out; bubble.appendChild(cursor); scrollDown(); }
        if (ch.usage) usage = ch.usage;
      }
    } else {
      await wllama.createChatCompletion({
        messages: msgs, temperature: 0.7, top_k: 40, top_p: 0.95, max_tokens: 260,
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

  // tokens/sec: exact when the backend reports usage, otherwise a marked estimate
  let tok = usage && usage.completion_tokens ? usage.completion_tokens : 0;
  let exact = tok > 0;
  if (!exact) { tok = Math.max(1, Math.round(out.trim().length / 3.2)); }
  totalTok += tok; totalSec += secs;
  const tps = (tok / secs).toFixed(1);
  setStat((exact ? "" : "~") + tps + " توكن/ث");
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
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  const gpu = await hasWebGPU();
  const wanted = gpu ? "gpu" : "cpu";
  if (loadedBefore) {
    // try to bring the cached model up without the setup card
    const note = { size: "", text: "" };
    const fake = document.createElement("button");
    fake.className = "btn";
    fake.textContent = "بجهّز الموديل…";
    el.thread.innerHTML = "";
    el.thread.appendChild(fake);
    await loadModel(fake, note);
    return;
  }
  showSetup({
    size: wanted === "gpu" ? GPU_MODEL.size : CPU_MODEL.size,
    text: wanted === "gpu"
      ? "هيشتغل على كرت الشاشة، يعني أسرع. التنزيل مرة واحدة بس."
      : "المتصفح ده مش بيشغّل WebGPU، فهيشتغل على المعالج وأبطأ شوية. التنزيل مرة واحدة بس.",
  });
})();
