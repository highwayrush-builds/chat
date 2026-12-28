// شات — offline-first chat. Local model (WASM) when offline, keyless free providers when online.
const WLLAMA_URL = "https://cdn.jsdelivr.net/npm/@wllama/wllama@4.1.0/esm/index.js";
const WLLAMA_WASM = "https://cdn.jsdelivr.net/npm/@wllama/wllama@4.1.0/esm/wasm/wllama.wasm";

const CPU_MODEL = { repo: "unsloth/Qwen3-0.6B-GGUF", file: "Qwen3-0.6B-Q4_K_M.gguf", size: "~400 ميجا" };
const CPU_URL = new URLSearchParams(location.search).get("murl") ||
  `https://huggingface.co/${CPU_MODEL.repo}/resolve/main/${CPU_MODEL.file}`;

// Free, keyless providers. Each must accept an anonymous browser POST with CORS open.
// Add or reorder here — the app tries them in order and falls through on a limit or an error.
const WORKER_URL = "https://chat-proxy.youyouigm12345.workers.dev/";
const MODELS = [
  { id: "cf-120b",      label: "جي بي تي ١٢٠ (كلودفلير)", hint: "@cf/openai/gpt-oss-120b", note: "أنضف إجابة في التلاتة، وأبطأ شوية" },
  { id: "groq-120b",    label: "جي بي تي ١٢٠",            hint: "openai/gpt-oss-120b", note: "أسرع واحد، ونفس الجودة تقريبًا" },
  { id: "groq-20b",     label: "جي بي تي ٢٠",             hint: "openai/gpt-oss-20b", note: "أصغر وأسرع، إجاباته صح" },
  { id: "groq-qwen",    label: "كوين ٢٧",                  hint: "qwen/qwen3.8-27b", note: "حلو بس بيسرّب كلمة إنجليزي" },
  { id: "cf-qwen",      label: "كوين ٢٧ (كلودفلير)",       hint: "@cf/qwen/qwen3.8-27b", note: "بطيء جدًا، لحد ١٩ ثانية" },
  { id: "cf-llama",     label: "لاما ٧٠",                  hint: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", note: "غلط في المعلومة" },
  { id: "pollinations", label: "بوليناشنز",                hint: "openai-fast · Pollinations", note: "ردوده بتيجي من جي بي تي ١٢٠ دلوقتي", hidden: true },
];
const PROVIDERS = [
  {
    id: "worker",
    url: WORKER_URL,
    body: (messages, model) => ({ model, messages }),
  },
  {
    id: "pollinations",
    url: "https://text.pollinations.ai/openai",
    body: (messages) => ({ model: "openai-fast", messages, max_tokens: 220, temperature: 0.7, stream: true }),
  },
];

const SYSTEM_BASE = [
  "انت مساعد مصري على تليفون المستخدم. اتكلم مصري بسيط. اكتب عربي بس، وماتكتبش أي كلمة إنجليزية.",
  "لو حد سألك انت مين، قول انك مساعد على تليفونه. ممنوع تذكر اسم أي موديل أو شركة أو تقول انك نموذج لغوي.",
  "ممنوع تبدأ ردك بتعريف بنفسك أو بترحيب، ادخل في الموضوع على طول.",
  "خليك قصير: أقصى رد ٣ جمل إلا لو طلب تفصيل.",
  "لو طلب منك تكتب رسالة، اكتب الرسالة بس، جاهزة للنسخ، من غير أي مقدمة ولا تعليق ولا شرح.",
  "مثال 1:",
  "المستخدم: اكتب رسالة لصاحبي أقوله هتأخر",
  "الرد: معلش يا صاحبي، هتأخر عليك نص ساعة. هحاول أوصل على طول.",
  "مثال 2:",
  "المستخدم: يعني ايه فيتامين د؟",
  "الرد: فيتامين د بيساعد الجسم يمتص الكالسيوم وبيبني العظام. أهم مصدر الشمس، وكمان السمك والبيض والحليب المدعم.",
];
// the voice instruction goes first and is repeated at the end, because the worked examples above
// otherwise win and every preset ends up sounding the same
function systemOnline() {
  const voice = personaLine();
  const sample = personaSample();
  return [
    "أسلوب كلامك: " + voice,
    "التزم بالأسلوب ده في كل رد، حتى لو الأمثلة اللي تحت مكتوبة بأسلوب تاني.",
    sample ? "مثال على أسلوبك: " + sample : "",
    SYSTEM_BASE.join("\n"),
    "افتكر: أسلوبك هو: " + voice,
    "الأسلوب ده ينطبق على كل حاجة بتكتبها، حتى لو المطلوب رسالة جاهزة للنسخ: الرسالة نفسها تتكتب بنفس الأسلوب.",
    "ممنوع تكتب أي حاجة بين قوسين مربعة زي [الاسم] أو [التاريخ]. لو محتاج اسم، استخدم كلمة عامة زي يا صاحبي.",
  ].filter(Boolean).join("\n");
}

const SYSTEM_OFFLINE = "انت مساعد على تليفون من غير نت. لو طلب منك تكتب أو تصيغ كلام، اكتبه جاهز من غير شرح. جاوب قصير بالمصري.";
const NO_LOOKUP = "أنا شغال أوفلاين ومعنديش نت ولا معلومات حديثة، فمش هقدر أجاوب على ده من غير ما أخترع. لو معاك نت حوّل على وضع أونلاين من فوق وأنا أسأل.";

const $ = (s) => document.querySelector(s);
const el = {
  thread: $("#thread"), main: $("#main"), input: $("#input"), send: $("#send"),
  stat: $("#stat"), dot: $("#dot"), sub: $("#sub"), replybar: $("#replybar"),
  replytext: $("#replytext"), editbar: $("#editbar"), segOn: $("#seg-online"), segOff: $("#seg-offline"),
};

let wllama = null, modelReady = false, busy = false;
let history = store("hist", []);
let online = store("online", null);
// first open on a phone with a connection starts online: offline mode is a choice, not the default
if (online === null) online = (typeof navigator === "undefined" || navigator.onLine !== false);
// capabilities belong to the app, not to the chosen model: these check the device, not the toggle
const hasNet = () => (typeof navigator === "undefined" || navigator.onLine !== false);
let replyTo = null;      // {index, text}
let modelId = store("model", "cf-120b");
if (!MODELS.some((m) => m.id === modelId)) modelId = "cf-120b";
let editIndex = null;    // index being edited

/* ---------- اجتماع (panel) ---------- */
let panel = store("panel", ["cf-120b", "groq-120b"]);
if (!Array.isArray(panel)) panel = ["cf-120b", "groq-120b"];
panel = panel.filter((id) => MODELS.some((m) => m.id === id && !m.hidden));
if (panel.length < 2) panel = ["cf-120b", "groq-120b"];
let panelOn = store("panelOn", false);
let lastRoundText = null;

/* ---------- attachments ---------- */
let pending = null;      // {kind:'image', dataUrl, name} | {kind:'text', text, name}

function store(k, d) { try { const v = localStorage.getItem("chat." + k); return v ? JSON.parse(v) : d; } catch { return d; } }
function save(k, v) { try { localStorage.setItem("chat." + k, JSON.stringify(v)); } catch {} }
function saveHist() {
  try {
    let j = JSON.stringify(history);
    while (j.length > 3200000 && history.some((m) => m.image || (m.file && m.file.dataUrl))) {
      for (const m of history) {
        if (m.image) { delete m.image; break; }
        if (m.file && m.file.dataUrl) { delete m.file.dataUrl; break; }
      }
      j = JSON.stringify(history);
    }
    localStorage.setItem("chat.hist", j);
  } catch {}
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = () => Math.random().toString(36).slice(2, 9);

/* ---------- small helpers ---------- */
function plain(t) {
  return (t || "").replace(/\*\*/g, "").replace(/^#{1,6}\s*/gm, "").replace(/^\s*[\*\-]\s+/gm, "• ");
}
function setDot(s) { el.dot.className = s || ""; }
function setStat(t) { el.stat.textContent = t || ""; }
function scrollDown() { el.main.scrollTop = el.main.scrollHeight; }
function canSend() { return !!el.input.value.trim() && (online || modelReady); }
function refreshComposer() {
  el.send.disabled = !canSendNow();
  el.segOn.setAttribute("aria-pressed", String(online));
  el.segOff.setAttribute("aria-pressed", String(!online));
  el.sub.textContent = online ? "أونلاين" : modelReady ? "أوفلاين" : "مساعدك على التليفون";
  if (!busy) setDot(online || modelReady ? "on" : "");
}

/* ---------- theme, accent, personality ---------- */
const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>';
const MOON = '<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8z"/>';

const ACCENTS = [
  { id: "terracotta", light: "#C2452D", dark: "#E4603F", softL: "#FBEDE8", softD: "#2A1613" },
  { id: "teal",       light: "#0F6E6E", dark: "#35B0AC", softL: "#E4F3F2", softD: "#102524" },
  { id: "indigo",     light: "#3B4FC4", dark: "#8E9BFF", softL: "#EBEEFC", softD: "#171A33" },
  { id: "olive",      light: "#5C6B1F", dark: "#B7CE5A", softL: "#F0F3E2", softD: "#20240F" },
  { id: "rose",       light: "#B03A6A", dark: "#F27AA8", softL: "#FCEBF2", softD: "#2C121D" },
];

const PERSONAS = [
  { id: "normal",  name: "عادي",   text: "اتكلم مصري بسيط ومحترم، من غير مبالغة.",
    sample: "معلش، القهوة بسيطة: بن محمص ومطحون مع مية سخنة." },
  { id: "happy",   name: "فرحان",  text: "اتكلم بحماس وروح حلوة، وبيّن إنك مبسوط، وحط إيموجي بسيط بين الجمل.",
    sample: "يا حبيبي القهوة دي حكاية! ☕️✨" },
  { id: "angry",   name: "عصبي",   text: "اتكلم بلهجة حادة ومباشرة ومتضايقة، جمل قصيرة، وبلاش تلف وتدور ولا مجاملات. من غير إهانة ولا شتيمة.",
    sample: "يا عم القهوة قهوة، بنشربها نصبح وخلاص. بلاش أسئلة كتير." },
  { id: "brief",   name: "مختصر",  text: "اختصر جدًا: أقصى حاجة سطرين، من غير مقدمات.",
    sample: "قهوة: بن مطحون + مية سخنة." },
  { id: "teacher", name: "مدرس",   text: "اشرح خطوة بخطوة بأسلوب مدرس صبور، ومع كل خطوة مثال بسيط.",
    sample: "تعالى نفهمها خطوة خطوة: الأول الحبوب بتتحمص، بعدها بتتطحن، وبعدها مية سخنة." },
];

let themePref = store("theme", "system");     // system | light | dark
let accentId = store("accent", "terracotta");
let personaId = store("persona", "normal");
let personaText = store("personaText", "");

const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function effectiveTheme() {
  if (themePref === "system") return mq && mq.matches ? "dark" : "light";
  return themePref;
}
function luminance(hex) {
  const n = hex.replace("#", "");
  const c = [0, 2, 4].map((i) => {
    const v = parseInt(n.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function applyAccent() {
  const p = ACCENTS.find((a) => a.id === accentId) || ACCENTS[0];
  const dark = effectiveTheme() === "dark";
  const bg = dark ? p.dark : p.light;
  const soft = dark ? p.softD : p.softL;
  const ink = luminance(bg) > 0.55 ? "#141210" : "#FFF6F2";   // keep the bubble text readable on any preset
  const root = document.documentElement.style;
  root.setProperty("--accent", bg);
  root.setProperty("--accent-soft", soft);
  root.setProperty("--accent-ink", ink);
}
function applyTheme() {
  const t = effectiveTheme();
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t === "dark" ? "#0B0B0C" : "#FBF9F4");
  const icon = document.getElementById("theme-icon");
  if (icon) icon.innerHTML = t === "dark" ? SUN : MOON;
  applyAccent();
  paintSettings();
  save("theme", themePref);
}
function personaLine() {
  const custom = (personaText || "").trim();
  if (custom) return custom;
  const p = PERSONAS.find((x) => x.id === personaId) || PERSONAS[0];
  return p.text;
}
function personaSample() {
  if ((personaText || "").trim()) return "";
  const p = PERSONAS.find((x) => x.id === personaId) || PERSONAS[0];
  return p.sample || "";
}

function modelLabel(id) {
  const m = MODELS.find((x) => x.id === id);
  return m ? m.label : id;
}

function paintModels() {
  const btn = document.getElementById("modelbtn");
  const name = document.getElementById("modelname");
  if (name) name.textContent = modelLabel(modelId);
  if (btn) btn.title = (MODELS.find((m) => m.id === modelId) || {}).hint || "";
  const list = document.getElementById("msheetlist");
  if (!list) return;
  list.innerHTML = "";
  MODELS.filter((m) => !m.hidden).forEach((m) => {
    const b = document.createElement("button");
    b.className = "mrow";
    b.type = "button";
    b.setAttribute("aria-pressed", String(m.id === modelId));
    const t = document.createElement("span");
    t.className = "t";
    const n = document.createElement("span");
    n.className = "n";
    n.textContent = m.label;
    const id = document.createElement("span");
    id.className = "id";
    id.textContent = m.hint + (m.note ? " · " + m.note : "");
    t.appendChild(n); t.appendChild(id);
    const tick = document.createElement("span");
    tick.className = "tick";
    tick.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px"><path d="M20 6L9 17l-5-5"/></svg>';
    b.appendChild(t); b.appendChild(tick);
    b.onclick = () => {
      closeModelSheet();
      if (m.id === modelId) return;
      modelId = m.id; save("model", modelId);
      history.push({ role: "note", content: "اتحوّلت لموديل: " + m.label });
      saveHist();
      paintModels(); render(); refreshComposer();
    };
    list.appendChild(b);
  });
}

function openModelSheet() {
  const box = document.getElementById("msheetlist");
  if (!box) return;
  paintModels();
  const panel = document.getElementById("msheet");
  if (panel) panel.classList.add("show");
  box.scrollIntoView({ block: "nearest" });
}
function closeModelSheet() {
  const panel = document.getElementById("msheet");
  if (panel) panel.classList.remove("show");
}

/* ---------- اجتماع: picker ---------- */
function panelMembers() {
  const ids = panel.filter((id) => MODELS.some((m) => m.id === id && !m.hidden));
  return ids.length >= 2 ? ids : ["cf-120b", "groq-120b"];
}
function paintPanel() {
  const list = document.getElementById("jsheetlist");
  const btn = document.getElementById("panelbtn");
  const lbl = document.getElementById("panellabel");
  if (lbl) lbl.textContent = panelOn ? "اجتماع · " + panelMembers().length : "اجتماع";
  if (btn) btn.classList.toggle("on", panelOn);
  const go = document.getElementById("jstart");
  if (go) { go.textContent = panelOn ? "اقفل الاجتماع" : "ابدأ الاجتماع"; go.classList.toggle("go", !panelOn); }
  if (!list) return;
  list.innerHTML = "";
  MODELS.filter((m) => !m.hidden).forEach((m) => {
    const b = document.createElement("button");
    b.className = "mrow"; b.type = "button";
    b.setAttribute("aria-pressed", String(panel.includes(m.id)));
    const box = document.createElement("span");
    box.className = "box";
    box.innerHTML = '<svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg>';
    const t = document.createElement("span"); t.className = "t";
    const n = document.createElement("span"); n.className = "n"; n.textContent = m.label;
    const id = document.createElement("span"); id.className = "id"; id.textContent = m.hint;
    t.appendChild(n); t.appendChild(id);
    b.appendChild(box); b.appendChild(t);
    b.onclick = () => {
      if (panel.includes(m.id)) {
        if (panel.length <= 2) { flash("لازم موديلين على الأقل"); return; }
        panel = panel.filter((x) => x !== m.id);
      } else panel = panel.concat(m.id);
      panel = MODELS.filter((x) => panel.includes(x.id) && !x.hidden).map((x) => x.id);
      save("panel", panel); paintPanel();
    };
    list.appendChild(b);
  });
}
function openPanelSheet() {
  paintPanel();
  const p = document.getElementById("jsheet");
  if (p) p.classList.add("show");
  const m = document.getElementById("msheet");
  if (m) m.classList.remove("show");
}
function closePanelSheet() {
  const p = document.getElementById("jsheet");
  if (p) p.classList.remove("show");
}

/* ---------- settings panel ---------- */
function paintSettings() {
  const seg = document.getElementById("theme-seg");
  if (seg) seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === themePref)));
  const sw = document.getElementById("swatches");
  if (sw) sw.querySelectorAll(".sw").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.a === accentId));
    const p = ACCENTS.find((x) => x.id === b.dataset.a);
    b.style.background = effectiveTheme() === "dark" ? p.dark : p.light;
  });
  const chips = document.getElementById("persona-chips");
  if (chips) chips.querySelectorAll(".chip").forEach((b) => {
    b.setAttribute("aria-pressed", String(!personaText && b.dataset.p === personaId));
  });
  const ta = document.getElementById("persona-text");
  if (ta && ta.value !== personaText) ta.value = personaText;
}
function initSettings() {
  applyTheme();

  const sheet = document.getElementById("sheet");
  const open = () => { sheet.classList.add("open"); sheet.setAttribute("aria-hidden", "false"); paintSettings(); };
  const close = () => { sheet.classList.remove("open"); sheet.setAttribute("aria-hidden", "true"); };
  document.getElementById("settings").onclick = open;
  document.getElementById("sheet-close").onclick = close;

  document.getElementById("theme-seg").querySelectorAll("button").forEach((b) => {
    b.onclick = () => { themePref = b.dataset.t; applyTheme(); };
  });
  const sw = document.getElementById("swatches");
  sw.innerHTML = "";
  ACCENTS.forEach((p) => {
    const b = document.createElement("button");
    b.className = "sw"; b.dataset.a = p.id; b.setAttribute("aria-label", p.id);
    b.onclick = () => { accentId = p.id; save("accent", accentId); applyAccent(); paintSettings(); };
    sw.appendChild(b);
  });
  const chips = document.getElementById("persona-chips");
  chips.innerHTML = "";
  PERSONAS.forEach((p) => {
    const b = document.createElement("button");
    b.className = "chip"; b.dataset.p = p.id; b.textContent = p.name;
    b.onclick = () => { personaId = p.id; personaText = ""; save("persona", personaId); save("personaText", ""); paintSettings(); };
    chips.appendChild(b);
  });
  const ta = document.getElementById("persona-text");
  ta.addEventListener("input", () => { personaText = ta.value; save("personaText", personaText); paintSettings(); });

  document.getElementById("theme").onclick = () => {
    themePref = effectiveTheme() === "dark" ? "light" : "dark";
    applyTheme();
  };
  if (mq && mq.addEventListener) mq.addEventListener("change", () => { if (themePref === "system") applyTheme(); });
}

/* ---------- speech ---------- */
let arVoice = null;
function pickVoice() {
  const vs = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  arVoice = vs.find((v) => /^ar/i.test(v.lang)) || null;
  document.querySelectorAll(".act[data-a=speak]").forEach((b) => { b.style.display = arVoice ? "" : "none"; });
}
if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

function speak(text) {
  if (!arVoice || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = arVoice; u.lang = arVoice.lang; u.rate = 0.98;
  speechSynthesis.speak(u);
}

/* ---------- rendering ---------- */
const ICON = {
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
  speak: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M16 9a4 4 0 0 1 0 6"/></svg>',
  again: '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/></svg>',
  reply: '<svg viewBox="0 0 24 24"><path d="M9 7 4 12l5 5"/><path d="M4 12h9a6 6 0 0 1 6 6v1"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4l10-10-4-4L4 16z"/></svg>',
};

function render() {
  el.thread.innerHTML = "";
  if (!history.length) { hello(); return; }
  history.forEach((m, i) => {
    if (m.role === "note") {
      const n = document.createElement("div");
      n.className = "note";
      n.textContent = m.content;
      el.thread.appendChild(n);
    } else el.thread.appendChild(bubbleEl(m, i));
  });
  const last = history[history.length - 1];
  if (last && last.model && last.round && !busy) {
    const r = document.createElement("button");
    r.className = "round2";
    r.textContent = "جولة تانية";
    r.onclick = () => { if (!busy) runPanel(last.qtext || "", true); };
    el.thread.appendChild(r);
  }
  scrollDown();
}

function bubbleEl(m, i) {
  const wrap = document.createElement("div");
  wrap.className = "msg " + (m.role === "user" ? "me" : "ai");
  wrap.dataset.i = i;

  if (m.model) {
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = modelLabel(m.model);
    wrap.appendChild(who);
  }

  const b = document.createElement("div");
  b.className = "bubble";
  if (m.file && m.file.kind === "text") {
    const fchip = document.createElement("div");
    fchip.className = "fchip";
    fchip.textContent = "ملف · " + (m.file.name || "");
    b.appendChild(fchip);
  }
  if (m.file && m.file.dataUrl) {
    const im = document.createElement("img");
    im.className = "thumb";
    im.src = m.file.dataUrl;
    im.alt = m.file.name || "";
    b.appendChild(im);
  }
  if (m.image) {
    const im = document.createElement("img");
    im.className = "gen";
    im.src = m.image;
    im.alt = "صورة";
    b.appendChild(im);
    const dl = document.createElement("a");
    dl.className = "dl";
    dl.href = m.image;
    dl.download = "chat-image.png";
    dl.textContent = "احفظ الصورة";
    b.appendChild(dl);
  }
  if (m.quote) {
    const q = document.createElement("div");
    q.className = "quote";
    q.textContent = m.quote;
    b.appendChild(q);
  }
  const t = document.createElement("span");
  t.className = "txt";
  t.textContent = plain(m.content);
  b.appendChild(t);
  wrap.appendChild(b);
  if (m.q) {
    const chip = document.createElement("div");
    chip.className = "queued";
    chip.textContent = "في الطابور";
    wrap.appendChild(chip);
  }

  const acts = document.createElement("div");
  acts.className = "acts";
  const add = (a, label, icon, fn) => {
    const btn = document.createElement("button");
    btn.className = "act"; btn.dataset.a = a;
    btn.innerHTML = icon + "<span>" + label + "</span>";
    btn.onclick = (e) => { e.stopPropagation(); fn(); };
    acts.appendChild(btn);
  };
  add("copy", "نسخ", ICON.copy, () => copy(m.content));
  if (m.role === "assistant") {
    add("speak", "اسمع", ICON.speak, () => speak(m.content));
    add("again", "تاني", ICON.again, () => regenerate(i));
    add("share", "شارك", ICON.share, () => share(m.content));
  } else {
    add("edit", "تعديل", ICON.edit, () => startEdit(i));
  }
  add("reply", "رد", ICON.reply, () => startReply(i));
  wrap.appendChild(acts);

  b.onclick = () => {
    const open = document.querySelector(".msg.show-acts");
    if (open && open !== wrap) open.classList.remove("show-acts");
    wrap.classList.toggle("show-acts");
  };
  return wrap;
}

function hello() {
  const d = document.createElement("div");
  d.id = "hello";
  d.innerHTML = `<div class="hi">إزيك 👋<br>أقدر أساعدك في ايه؟</div>
    <p class="sub">${online ? "على النت: أسأل وأجاوب وأكتب." : "من غير نت: بكتب وأصيغ، وبقول مش عارف لو مش متأكد."}</p>
    <div class="cards">
      <button class="card"><b>رسالة</b>اكتب لي رسالة قصيرة لصاحبي أقوله هتأخر</button>
      <button class="card"><b>صياغة</b>صيغ لي كلام بأدب لصاحب المحل</button>
      <button class="card"><b>سؤال</b>${online ? "يعني ايه فيتامين د وبيجي منين؟" : "لخص لي كلام في سطرين"}</button>
      <button class="card"><b>أفكار</b>اقترح ٣ أفكار لفيديو قصير</button>
    </div>`;
  d.querySelectorAll(".card").forEach((c) => (c.onclick = () => {
    const txt = c.textContent.replace(/^(رسالة|صياغة|سؤال|أفكار)/, "").trim();
    el.input.value = txt;
    el.input.dispatchEvent(new Event("input"));
    el.input.focus();
  }));
  el.thread.appendChild(d);
}

/* ---------- message actions ---------- */
async function copy(text) {
  try { await navigator.clipboard.writeText(text); flash("اتنسخت"); } catch { flash("مش عارف أنسخ"); }
}
async function share(text) {
  if (navigator.share) { try { await navigator.share({ text }); return; } catch {} }
  copy(text);
}
function flash(msg) {
  const t = document.createElement("div");
  t.className = "waiting";
  t.textContent = msg;
  el.main.appendChild(t);
  setTimeout(() => t.remove(), 1200);
}
function startReply(i) {
  replyTo = { index: i, text: history[i].content.slice(0, 120) };
  el.replytext.textContent = replyTo.text;
  el.replybar.classList.add("show");
  el.input.focus();
}
function cancelReply() { replyTo = null; el.replybar.classList.remove("show"); }
function startEdit(i) {
  editIndex = i;
  el.input.value = history[i].content;
  el.input.dispatchEvent(new Event("input"));
  el.editbar.classList.add("show");
  el.input.focus();
}
function cancelEdit() { editIndex = null; el.editbar.classList.remove("show"); el.input.value = ""; el.input.dispatchEvent(new Event("input")); }
async function regenerate(i) {
  if (busy) return;
  history = history.slice(0, i);            // drop this answer (and anything after)
  saveHist();
  render();
  const lastUser = [...history].reverse().find((m) => m.role === "user");
  if (lastUser) await generate(lastUser.content);
}

function badAnswer(t) {
  if (!t) return false;
  if (/\[[^\]]{1,25}\]/.test(t)) return true;
  if (/نيموترون|Nemotron|NVIDIA|نموذج لغوي|large language model/i.test(t)) return true;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  return latin > 24 && latin / t.length > 0.12;
}

// the local 0.6b file sometimes answers an Arabic question with English word salad (a bad download).
// that must not reach him as an answer.
function localGarbage(t) {
  const s = (t || "").trim();
  if (!s) return true;
  const latin = (s.match(/[A-Za-z]/g) || []).length;
  const arabic = (s.match(/[\u0600-\u06FF]/g) || []).length;
  return latin > 12 && arabic < latin * 0.3;
}

/* ---------- attachments ---------- */
function paintPending() {
  const bar = document.getElementById("pendbar");
  if (!bar) return;
  if (!pending) { bar.classList.remove("show"); return; }
  const th = document.getElementById("pendthumb");
  const nm = document.getElementById("pendname");
  if (pending.kind === "image") { th.src = pending.dataUrl; th.style.display = ""; }
  else { th.removeAttribute("src"); th.style.display = "none"; }
  nm.textContent = (pending.kind === "image" ? "صورة: " : "ملف: ") + (pending.name || "");
  bar.classList.add("show");
}
function clearPending() { pending = null; paintPending(); }

async function fileToImage(file) {
  const url = URL.createObjectURL(file);
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i); i.onerror = rej; i.src = url;
  });
  const max = 900;
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return c.toDataURL("image/jpeg", 0.82);
}

async function pdfText(file) {
  try {
    const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.6.82/build/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.6.82/build/pdf.worker.min.mjs";
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let out = "";
    for (let p = 1; p <= Math.min(doc.numPages, 4); p++) {
      const page = await doc.getPage(p);
      const c = await page.getTextContent();
      out += c.items.map((i) => i.str).join(" ") + "\n";
    }
    return out.trim().slice(0, 8000);
  } catch { return ""; }
}

async function takeFile(file) {
  if (!file) return;
  try {
    if (file.type.startsWith("image/")) {
      pending = { kind: "image", name: file.name, dataUrl: await fileToImage(file) };
    } else if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
      const t = await pdfText(file);
      if (!t) { flash(hasNet() ? "مش قادر أقرا الـPDF ده" : "مش قادر أقرا PDF من غير نت"); return; }
      pending = { kind: "text", name: file.name, text: t };
    } else {
      const t = (await file.text()).slice(0, 8000);
      if (!t.trim()) { flash("الملف فاضي"); return; }
      pending = { kind: "text", name: file.name, text: t };
    }
    paintPending();
    refreshComposer();
  } catch { flash("مش قادر أفتح الملف ده"); }
}

function canSendNow() {
  return (!!el.input.value.trim() || (pending && pending.kind === "text")) && (online || modelReady);
}

async function callWorkerJSON(payload) {
  const r = await fetch(WORKER_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  if (!r.ok) throw new Error("http " + r.status);
  return r.json();
}

async function visionAnswer(question, dataUrl) {
  const msgs = [{ role: "system", content: "انت مساعد مصري على تليفون المستخدم. شوف الصورة ورد بالمصري في ٢-٤ جمل. عربي بس، وممنوع أي كلمة من لغة تانية." }];
  for (const m of history.slice(-4)) { if (m.role === "note" || !m.content) continue; msgs.push({ role: m.role === "user" ? "user" : "assistant", content: m.content }); }
  msgs.push({ role: "user", content: [
    { type: "text", text: question || "قولي في الصورة دي ايه" },
    { type: "image_url", image_url: { url: dataUrl } },
  ] });
  const j = await callWorkerJSON({ model: "vis", messages: msgs });
  return (j && j.text) || "";
}

let lastImagePrompt = store("lastimg", "");

// people type صوره / صورة / صور interchangeably, with or without hamza, so normalise first
function norm(t) {
  return (t || "")
    .replace(/[\u064B-\u0652\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

function wantsImage(text) {
  const t = norm(text);
  if (!t) return false;
  // any way of asking for a picture, not one fixed sentence
  const gen = /(ارسم|رسم|صمم|تخيل|حطلي|حط|وريني|اعمل|اعملي|تعمل|تعملي|عايز|عاوز|محتاج|هات|جبلي)/;
  const pic = /(صور|رسم|لوجو|شعار|ايقونه|خلفيه)/;
  if (gen.test(t) && pic.test(t)) return true;
  // "فين الصورة" / "مفيش صورة" / "لسه مفيش" only counts as an image ask when a picture was just requested
  if (/(فين|مفيش|لسه|مش شايف|مش باين).{0,12}صور|صور.{0,12}(فين|مفيش|مش)/.test(t)) return Boolean(lastImagePrompt);
  return false;
}

// a text model that answers "I can't draw" instead of drawing is the bug we are fixing
function isImageRefusal(t) {
  const s = norm(t);
  return /(مش قادر|مش هقدر|معرفش|ماعرفش|لا استطيع|لا اقدر|مش ممكن|مابقدرش)/.test(s) && /(صور|ارسم|رسم)/.test(s);
}

async function makeImage(prompt) {
  const j = await callWorkerJSON({ model: "img", prompt, messages: [{ role: "user", content: prompt }] });
  if (!j || !j.image) throw new Error("no image");
  return "data:image/png;base64," + j.image;
}

/* ---------- providers ---------- */
async function streamOnline(messages, onDelta, model) {
  let lastErr = null;
  for (const p of PROVIDERS) {
    let res;
    try {
      res = await fetch(p.url, {
        method: "POST",
        headers: p.headers ? p.headers() : { "Content-Type": "application/json" },
        body: JSON.stringify(p.body(messages, model || modelId)),
      });
    } catch (e) { lastErr = e; continue; }

    if (res.status === 402 || res.status === 429) {
      let wait = 45;
      try {
        const j = await res.json();
        const m = (j && j.error && j.error.message) || "";
        const mm = m.match(/after (\d+)s/);
        if (mm) wait = parseInt(mm[1], 10);
      } catch {}
      lastErr = Object.assign(new Error("limit"), { wait });
      continue;
    }
    if (!res.ok) { lastErr = new Error("http " + res.status); continue; }

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "", got = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of chunk.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const j = JSON.parse(data);
            const d = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
            if (d) { got = true; onDelta(d); }
          } catch {}
        }
      }
    }
    if (got) return;
    lastErr = new Error("empty");
  }
  throw lastErr || new Error("no provider");
}

function onlineMessages(userText, quote) {
  const msgs = [{ role: "system", content: systemOnline() }];
  for (const m of history.slice(-8)) { if (m.role === "note") continue; msgs.push({ role: m.role === "user" ? "user" : "assistant", content: m.content }); }
  msgs.push({ role: "user", content: quote ? `(ردًا على: ${quote})\n${userText}` : userText });
  msgs.push({ role: "system", content: "افتكر: عربي مصري بس، ممنوع أي كلمة إنجليزية، وممنوع تعرّف بنفسك أو تذكر اسم موديل." });
  return msgs;
}
function localMessages(userText) {
  const msgs = [{ role: "system", content: SYSTEM_OFFLINE + " " + personaLine() }];
  for (const m of history.slice(-4)) msgs.push({ role: m.role === "user" ? "user" : "assistant", content: m.content });
  msgs.push({ role: "user", content: userText });
  return msgs;
}
function looksFactual(t) {
  const s = t.trim();
  const asks = /[؟?]\s*$/.test(s) || /^(ايه|إيه|يعني ايه|يعني إيه|مين|امتى|إمتى|فين|كام|ليه|ازاي|إزاي|هل)\b/.test(s);
  const writing = /(اكتب|اكتبلي|صيغ|صيغلي|رتب|لخص|ترجم|عدل|حول|اقترح|عايز رسالة)/.test(s);
  return asks && !writing;
}

/* ---------- generate ---------- */
async function generate(text, quote, useOnline) {
  busy = true; setDot("busy"); refreshComposer();

  const aiIndex = history.length;
  history.push({ role: "assistant", content: "", quote: null });
  const wrap = bubbleEl(history[aiIndex], aiIndex);
  wrap.classList.add("ai");
  el.thread.appendChild(wrap);
  const txt = wrap.querySelector(".txt");
  const typing = document.createElement("div");
  typing.className = "typing";
  typing.innerHTML = "<i></i><i></i><i></i>";
  txt.replaceChildren(typing);
  const wait = document.createElement("div");
  wait.className = "waiting";
  wait.textContent = useOnline ? "بيفكر…" : "";
  wrap.appendChild(wait);
  scrollDown();

  let out = "";
  const onDelta = (d) => {
    if (!d) return;
    // a server that re-sends the whole answer at the end must replace, not append
    if (d.length > 24 && out.endsWith(d)) return;
    if (out.length > 24 && d.length > out.length && d.startsWith(out)) out = d;
    else out += d;
    typing.remove();
    txt.textContent = plain(out);
    scrollDown();
  };

  try {
    if (useOnline) {
      let attempt = 0, retried = false;
      for (;;) {
        try { await streamOnline(onlineMessages(text, quote), onDelta); break; }
        catch (e) {
          attempt++;
          if (out) break;                                  // keep what we already streamed
          if (attempt > 8) throw e;
          const w = e && e.wait ? Math.min(e.wait + 1, 46) : Math.min(6 * attempt, 30);
          await countdown(wait, w);
        }
      }
      if (!retried && badAnswer(out)) {
        retried = true; out = ""; txt.textContent = "";
        try { await streamOnline(onlineMessages(text, quote), onDelta); } catch {}
      }
    } else if (looksFactual(text)) {
      await sleep(220);
      typing.remove();
      out = NO_LOOKUP;
      txt.textContent = out;
    } else if (modelReady) {
      await wllama.createChatCompletion({
        messages: localMessages(text), temperature: 0.7, top_k: 40, top_p: 0.9, max_tokens: 180,
        stream: true,
        onData: (ch) => {
          const d = ch.choices && ch.choices[0] && ch.choices[0].delta ? ch.choices[0].delta.content : "";
          if (d) onDelta(d);
        },
      });
      // a broken local file must not become his answer: answer over the network when there is one
      if (localGarbage(out)) {
        out = ""; txt.textContent = "";
        if (hasNet()) { try { await streamOnline(onlineMessages(text, quote), onDelta); } catch {} }
        if (!out) out = hasNet()
          ? "الموديل المحلي مش شغال كويس. جرّب تنزّله تاني من إعدادات الأوفلاين."
          : "الموديل المحلي مش شغال كويس ومعنديش نت. نزّله تاني من إعدادات الأوفلاين.";
      }
    } else {
      out = "الموديل مش متنزّل. نزّله من إعدادات الأوفلاين الأول.";
      typing.remove(); txt.textContent = out;
    }
  } catch (e) {
    typing.remove();
    if (!out) out = "مش قادر أوصل دلوقتي. جرّب تاني بعد شوية.";
  }

  wait.remove();
  const finalText = plain(out).trim();
  if (online && finalText && isImageRefusal(finalText)) {
    try {
      const pic = await makeImage(lastImagePrompt || text);
      history[aiIndex] = { role: "assistant", content: "", image: pic };
      saveHist();
      busy = false; setDot(online || modelReady ? "on" : "");
      refreshComposer(); render(); drainQueue();
      return;
    } catch (e) { /* fall through and keep the text */ }
  }
  history[aiIndex] = { role: "assistant", content: finalText };
  saveHist();
  busy = false; setDot(online || modelReady ? "on" : "");
  setStat(online ? "" : "");
  refreshComposer();
  render();
  drainQueue();
}

/* ---------- اجتماع: the round ---------- */
function panelMessages(k, isRound) {
  const msgs = [{ role: "system", content: systemOnline() }];
  for (const m of history.slice(-12)) {
    if (m.role === "note" || !m.content) continue;
    msgs.push({ role: m.role === "user" ? "user" : "assistant", content: m.content });
  }
  const role = k === 0
    ? (isRound
        ? "دي جولة تانية في اجتماع موديلات. انت أول واحد يرد دلوقتي: كمّل من غير ما تعيد اللي قلته، وضيف نقطة جديدة."
        : "انت أول واحد في اجتماع موديلات على تليفون المستخدم. جاوب على سؤاله اللي فوق في نقطتين بالكتير، بالمصري.")
    : (isRound
        ? "انت في جولة تانية من اجتماع موديلات. شوف ردود الجولة اللي فاتت وردود اللي قبلك دلوقتي، وعلّق: وافق أو اختلف أو ضيف حاجة جديدة. ماتعيدش كلام حد."
        : "انت في اجتماع موديلات على تليفون المستخدم. ردود اللي قبلك من موديلات تانية. علّق عليها: وافق أو اختلف أو ضيف حاجة جديدة، في نقطة أو اتنين. ماتعيدش اللي اتقال.");
  msgs.push({ role: "system", content: role });
  msgs.push({ role: "system", content: "عربي مصري بس، ممنوع أي كلمة إنجليزية، وماتقولش انت مين ولا اسم موديل." });
  return msgs;
}

async function panelStream(model, messages) {
  const i = history.length;
  history.push({ role: "assistant", content: "", model });
  const wrap = bubbleEl(history[i], i);
  el.thread.appendChild(wrap);
  const txt = wrap.querySelector(".txt");
  const typing = document.createElement("div");
  typing.className = "typing";
  typing.innerHTML = "<i></i><i></i><i></i>";
  txt.replaceChildren(typing);
  const wait = document.createElement("div");
  wait.className = "waiting";
  wait.textContent = "بيفكر…";
  wrap.appendChild(wait);
  scrollDown();

  let out = "";
  const onDelta = (d) => {
    if (!d) return;
    if (d.length > 24 && out.endsWith(d)) return;
    if (out.length > 24 && d.length > out.length && d.startsWith(out)) out = d;
    else out += d;
    typing.remove();
    txt.textContent = plain(out);
    scrollDown();
  };
  let attempt = 0;
  try {
    for (;;) {
      try { await streamOnline(messages, onDelta, model); break; }
      catch (e) {
        attempt++;
        if (out) break;
        if (attempt > 5) throw e;
        await countdown(wait, e && e.wait ? Math.min(e.wait + 1, 46) : Math.min(6 * attempt, 30));
      }
    }
  } catch { if (!out) out = "مش قادر أوصل دلوقتي."; }
  wait.remove();
  history[i] = { role: "assistant", content: plain(out).trim(), model };
  saveHist();
  render();
  return out;
}

async function runPanel(text, isRound) {
  if (busy) return;
  const members = panelMembers();
  if (!isRound) lastRoundText = text;
  busy = true; setDot("busy"); refreshComposer();
  if (isRound) history.push({ role: "note", content: "جولة تانية" });
  else history.push({ role: "user", content: text });
  saveHist(); render();
  for (let k = 0; k < members.length; k++) await panelStream(members[k], panelMessages(k, isRound));
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "assistant") { history[i].round = true; history[i].qtext = lastRoundText || ""; break; }
  }
  saveHist();
  busy = false; setDot(online || modelReady ? "on" : ""); refreshComposer();
  render();
}

async function sendAttachment(text) {
  const p = pending;
  if (!p) return;
  clearPending();
  el.input.value = ""; el.input.dispatchEvent(new Event("input"));

  if (p.kind === "text") {
    const combined = (text ? text + "\n\n" : "لخص الملف ده\n\n") + "[محتوى الملف " + (p.name || "") + "]\n" + p.text;
    history.push({ role: "user", content: text || "", file: { kind: "text", name: p.name } });
    saveHist(); render();
    inFlight = true;
    try { await generate(combined, null, online); } finally { inFlight = false; }
    return;
  }

  history.push({ role: "user", content: text, file: { kind: "image", dataUrl: p.dataUrl, name: p.name } });
  saveHist(); render();
  busy = true; setDot("busy"); refreshComposer();

  const i = history.length;
  history.push({ role: "assistant", content: "" });
  const wrap = bubbleEl(history[i], i);
  el.thread.appendChild(wrap);
  const txt = wrap.querySelector(".txt");
  const typing = document.createElement("div");
  typing.className = "typing"; typing.innerHTML = "<i></i><i></i><i></i>";
  txt.replaceChildren(typing);
  scrollDown();

  let out = "";
  if (hasNet()) { try { out = await visionAnswer(text, p.dataUrl); } catch { out = ""; } }
  if (!out) out = hasNet() ? "مش قادر أشوف الصورة دلوقتي. جرّب تاني." : "مش قادر أشوف الصورة من غير نت. لو النت رجع، ابعتلي الصورة تاني.";
  history[i] = { role: "assistant", content: plain(out).trim() };
  saveHist();
  busy = false; setDot(online || modelReady ? "on" : ""); refreshComposer();
  render();
}

async function sendImageRequest(prompt, shown) {
  lastImagePrompt = prompt; save("lastimg", prompt);
  history.push({ role: "user", content: shown || prompt });
  saveHist(); render();
  el.input.value = ""; el.input.dispatchEvent(new Event("input"));
  if (!hasNet()) {
    history.push({ role: "assistant", content: "مش قادر أعمل صورة من غير نت. لو النت رجع، اطلب الصورة تاني وأنا أعملها." });
    saveHist(); render();
    return;
  }
  busy = true; setDot("busy"); refreshComposer();

  const i = history.length;
  history.push({ role: "assistant", content: "" });
  const wrap = bubbleEl(history[i], i);
  el.thread.appendChild(wrap);
  const txt = wrap.querySelector(".txt");
  const typing = document.createElement("div");
  typing.className = "typing"; typing.innerHTML = "<i></i><i></i><i></i>";
  txt.replaceChildren(typing);
  const wait = document.createElement("div");
  wait.className = "waiting"; wait.textContent = "برسم…";
  wrap.appendChild(wait);
  scrollDown();

  let url = "";
  try { url = await makeImage(prompt); } catch {}
  wait.remove();
  if (url) history[i] = { role: "assistant", content: "", image: url };
  else history[i] = { role: "assistant", content: "مش قادر أعمل الصورة دلوقتي. جرّب تاني بعد شوية." };
  saveHist();
  busy = false; setDot(online || modelReady ? "on" : ""); refreshComposer();
  render();
}

/* ---------- queue + countdown ---------- */
const queue = [];
async function countdown(node, seconds) {
  let left = Math.max(1, Math.round(seconds));
  node.classList.add("count");
  while (left > 0) {
    node.textContent = "الخدمة مشغولة… فاضل " + left + " ث";
    await sleep(1000);
    left--;
  }
  node.classList.remove("count");
  node.textContent = "بيفكر…";
}
async function drainQueue() {
  if (inFlight || !queue.length) return;
  const i = queue.shift();
  const m = history[i];
  if (!m) { drainQueue(); return; }
  delete m.q; saveHist(); render();
  inFlight = true;
  try { await generate(m.content, m.quote, online); } finally { inFlight = false; }
  drainQueue();
}

/* ---------- send ---------- */
let inFlight = false;
async function submit() {
  const text = el.input.value.trim();
  if (pending && !inFlight) { await sendAttachment(text); return; }
  if (!text || !canSend()) return;
  const useOnline = online;
  if (wantsImage(text) && !inFlight) {
    const bare = !/(ارسم|اعمل|صمم|تخيل|حط|وريني|عايز|عاوز|محتاج)/.test(norm(text));
    let prompt = text;
    if (bare) {
      const prev = [...history].reverse().find((m) => m.role === "user" && m.content);
      prompt = lastImagePrompt || (prev && prev.content) || text;
    }
    await sendImageRequest(prompt, text);
    return;
  }

  if (inFlight) {
    const q = replyTo ? replyTo.text : null;
    cancelReply();
    history.push({ role: "user", content: text, quote: q, q: 1 });
    queue.push(history.length - 1);
    saveHist();
    el.input.value = ""; el.input.dispatchEvent(new Event("input"));
    const qw = bubbleEl(history[history.length - 1], history.length - 1);
    el.thread.appendChild(qw);
    scrollDown();
    return;
  }

  if (editIndex !== null) {
    history = history.slice(0, editIndex);
    history.push({ role: "user", content: text });
    saveHist();
    const idx = editIndex;
    editIndex = null; el.editbar.classList.remove("show");
    el.input.value = ""; el.input.dispatchEvent(new Event("input"));
    render();
    inFlight = true;
    try { await generate(text, history[idx] && history[idx].quote, useOnline); } finally { inFlight = false; }
    return;
  }

  if (panelOn && useOnline) {
    cancelReply();
    el.input.value = ""; el.input.dispatchEvent(new Event("input"));
    inFlight = true;
    try { await runPanel(text, false); } finally { inFlight = false; }
    return;
  }

  const quote = replyTo ? replyTo.text : null;
  cancelReply();
  history.push({ role: "user", content: text, quote });
  saveHist();
  el.input.value = ""; el.input.dispatchEvent(new Event("input"));
  render();
  inFlight = true;
  try { await generate(text, quote, useOnline); } finally { inFlight = false; }
}

async function submitText(text) {
  const quote = replyTo ? replyTo.text : null;
  cancelReply();
  history.push({ role: "user", content: text, quote });
  saveHist();
  render();
  await generate(text, quote, online);
}

/* ---------- offline model ---------- */
function modelFileName(url) {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) | 0;
  return "model-" + Math.abs(h).toString(36) + ".gguf";
}
async function findModelFile() {
  try {
    const root = await navigator.storage.getDirectory();
    for await (const [name, handle] of root.entries()) {
      if (!name.endsWith(".gguf")) continue;
      const f = await handle.getFile();
      if (f.size > 200 * 1048576) return f;
    }
  } catch {}
  return null;
}
async function dropModelFiles() {
  try {
    const root = await navigator.storage.getDirectory();
    for await (const [name, handle] of root.entries()) if (name.endsWith(".gguf")) await root.removeEntry(name).catch(() => {});
  } catch {}
}
async function keepAwake(on) {
  try {
    if (on && "wakeLock" in navigator) { window._wl = await navigator.wakeLock.request("screen"); }
    else if (!on && window._wl) { await window._wl.release(); window._wl = null; }
  } catch {}
}
async function resumableDownload(url, onProgress) {
  const root = await navigator.storage.getDirectory();
  const fh = await root.getFileHandle(modelFileName(url), { create: true });
  const wipe = async () => { const w = await fh.createWritable({ keepExistingData: true }); await w.truncate(0); await w.close(); };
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
  let got = have, last = Date.now();
  const watchdog = setInterval(() => { if (Date.now() - last > 45000) { try { reader.cancel(); } catch {} } }, 5000);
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
  if (total && got !== total) throw new Error("التنزيل وقف قبل الآخر");
  return fh.getFile();
}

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

  const disc = document.createElement("p");
  disc.className = "disc";
  disc.textContent = "لو اخترت أونلاين، كلامك بيتبعت لخدمة مجانية على النت (Groq أو Cloudflare) عشان تجيب الرد، والموديل اللي مختاره هو اللي بيجاوب. الأوفلاين مابيبعثش أي حاجة.";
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

async function loadModel(btn, note) {
  btn.disabled = true; btn.textContent = "بنزّل…";
  keepAwake(true);
  try {
    const mod = await import(WLLAMA_URL);
    wllama = new mod.Wllama({ default: WLLAMA_WASM }, { allowOffline: true, parallelDownloads: 4 });
    let blob = await findModelFile();
    if (blob) {
      try {
        await wllama.loadModel([blob], { n_ctx: 1536 });
        modelReady = true; save("loaded", true); keepAwake(false);
        render(); refreshComposer();
        return;
      } catch { blob = null; await dropModelFiles(); }
    }
    for (let attempt = 1; !blob; attempt++) {
      try {
        blob = await resumableDownload(CPU_URL, (f, got, total) =>
          progress(f, `${Math.round(got / 1048576)} / ${Math.round(total / 1048576)} ميجا`));
      } catch (e) {
        if (attempt >= 4) throw e;
        if (note) note.textContent = "النت قطع، بنكمل من مكان ما وقف…";
        await sleep(2000);
      }
    }
    try { await wllama.loadModel([blob], { n_ctx: 1536 }); }
    catch (e) { await dropModelFiles(); throw e; }
    modelReady = true; save("loaded", true); keepAwake(false);
    render(); refreshComposer();
  } catch (e) {
    keepAwake(false);
    btn.disabled = false; btn.textContent = "حاول تاني";
    if (note) note.textContent = "حصلت مشكلة: " + (e && e.message ? e.message : String(e));
    setDot("");
  }
}

/* ---------- wiring ---------- */
el.input.addEventListener("input", () => {
  el.input.style.height = "auto";
  el.input.style.height = Math.min(140, el.input.scrollHeight) + "px";
  refreshComposer();
});
el.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
});
const mb = document.getElementById("modelbtn");
if (mb) mb.onclick = openModelSheet;
const pb = document.getElementById("panelbtn");
if (pb) pb.onclick = openPanelSheet;
const jc = document.getElementById("jclose");
if (jc) jc.onclick = closePanelSheet;
const js = document.getElementById("jstart");
if (js) js.onclick = () => {
  if (!panelOn && panelMembers().length < 2) { flash("اختار موديلين على الأقل"); return; }
  panelOn = !panelOn; save("panelOn", panelOn);
  paintPanel(); closePanelSheet();
  if (panelOn) el.input.focus();
};
document.addEventListener("click", (e) => {
  const sh = document.getElementById("jsheet");
  const btn = document.getElementById("panelbtn");
  if (sh && sh.classList.contains("show") && !sh.contains(e.target) && btn && !btn.contains(e.target)) closePanelSheet();
});
const msh = document.getElementById("msheet");
if (msh) msh.addEventListener("click", (e) => { if (e.target === msh) closeModelSheet(); });
const jsh = document.getElementById("jsheet");
if (jsh) jsh.addEventListener("click", (e) => { if (e.target === jsh) closePanelSheet(); });
document.addEventListener("click", (e) => {
  const sh = document.getElementById("msheet");
  const btn = document.getElementById("modelbtn");
  if (sh && sh.classList.contains("show") && !sh.contains(e.target) && btn && !btn.contains(e.target)) closeModelSheet();
});
el.send.addEventListener("click", submit);
const atb = document.getElementById("attach");
const ash = document.getElementById("asheet");
if (atb) atb.onclick = () => {
  const open = ash.classList.contains("show");
  if (open) ash.classList.remove("show"); else ash.classList.add("show");
  document.getElementById("msheet").classList.remove("show");
  document.getElementById("jsheet").classList.remove("show");
};
document.getElementById("pickimg").onclick = () => { ash.classList.remove("show"); document.getElementById("fileimg").click(); };
document.getElementById("pickfile").onclick = () => { ash.classList.remove("show"); document.getElementById("fileany").click(); };
document.getElementById("fileimg").onchange = (e) => { takeFile(e.target.files[0]); e.target.value = ""; };
document.getElementById("fileany").onchange = (e) => { takeFile(e.target.files[0]); e.target.value = ""; };
document.getElementById("pendx").onclick = () => { clearPending(); refreshComposer(); };
$("#replycancel").onclick = cancelReply;
$("#editcancel").onclick = cancelEdit;
el.segOn.onclick = () => { online = true; save("online", true); render(); refreshComposer(); };
el.segOff.onclick = () => {
  online = false; save("online", false);
  if (!modelReady) showSetup(); else render();
  refreshComposer();
};

/* ---------- boot ---------- */
(async () => {
  initSettings();
  paintModels();
  paintPanel();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
  const stored = await findModelFile();
  if (stored) {
    try {
      const mod = await import(WLLAMA_URL);
      wllama = new mod.Wllama({ default: WLLAMA_WASM }, { allowOffline: true, parallelDownloads: 4 });
      await wllama.loadModel([stored], { n_ctx: 1536 });
      modelReady = true; save("loaded", true);
    } catch { save("loaded", false); }
  }
  render();
  refreshComposer();
})();
