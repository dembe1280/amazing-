"use strict";

/* =========================================================
   MASTERCOMMERCE MANAGER
   Separate web app. Talks to the SAME Supabase project as
   Mastercommerce, so a change made here is used by the live
   app straight away.

   The owner passphrase is only ever kept in memory (never
   saved on the device) and is checked on the server for every
   change. The app locks itself after a few minutes idle.
========================================================= */

/* Same project and public key as Mastercommerce (this key is meant to be public). */
const CLOUD = {
    url: "https://rxqxkwqyozwiilqgkclo.supabase.co",
    key: "sb_publishable_550b8A26U_FuaqjzF-ONhQ_BVgTq7SR"
};

const IDLE_LOCK_MS = 10 * 60 * 1000;
const CHUNK = 700 * 1024;        /* must match Mastercommerce */
const PAGE = 4;
const MAX_BYTES = 25 * 1024 * 1024;

const SUBJECTS = ["Accounting", "Economics", "Mathematics", "Business Studies", "Financial Management", "Other"];
const GRADES = ["Grade 8", "Grade 9", "Grade 10", "Grade 11", "Grade 12", "Other"];
const TYPES = ["Question paper", "Memorandum"];
const LANGUAGES = ["Auto-detect", "English", "Tshivenda", "Sepedi", "Setswana", "isiZulu", "isiXhosa", "Sesotho", "siSwati", "itsonga", "Afrikaans"];
const MODES = ["Normal tutoring", "Simple explanation", "University level", "Step-by-step", "Exam preparation", "Practice questions"];

const PROVIDERS = {
    gemini: { name: "Google Gemini", base: "", models: [
        ["gemini-3.8-flash", "Gemini 3.8 Flash (recommended)"],
        ["gemini-3.6-flash", "Gemini 3.6 Flash"],
        ["gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite (highest free limits)"],
        ["gemini-3.1-flash-lite", "Gemini 3.1 Flash-Lite"],
        ["gemini-3.1-pro-preview", "Gemini 3.1 Pro (Preview)"] ] },
    groq: { name: "Groq", base: "https://api.groq.com/openai/v1", models: [
        ["llama-3.3-70b-versatile", "Llama 3.3 70B (recommended)"],
        ["openai/gpt-oss-120b", "GPT-OSS 120B"],
        ["openai/gpt-oss-20b", "GPT-OSS 20B (fastest)"],
        ["llama-3.1-8b-instant", "Llama 3.1 8B (instant)"],
        ["qwen/qwen3.8-27b", "Qwen 3.8 27B (preview)"] ] },
    openrouter: { name: "OpenRouter", base: "https://openrouter.ai/api/v1", models: [["openrouter/auto", "Auto (OpenRouter picks)"]] },
    mistral: { name: "Mistral", base: "https://api.mistral.ai/v1", models: [["mistral-small-latest", "Mistral Small"], ["mistral-large-latest", "Mistral Large"]] },
    openai: { name: "OpenAI", base: "https://api.openai.com/v1", models: [] },
    custom: { name: "Other (OpenAI-style API)", base: "", models: [] }
};

const $ = id => document.getElementById(id);
const esc = v => String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
const num = n => Number(n || 0).toLocaleString("en-ZA");

/* ---------------------------------------------------------
   Server calls
--------------------------------------------------------- */

function headers(extra) {
    const h = { apikey: CLOUD.key };
    if (/^eyJ/.test(CLOUD.key)) h.Authorization = "Bearer " + CLOUD.key;
    return Object.assign(h, extra || {});
}

async function call(path, opts, timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs || 30000);
    let res;
    try {
        res = await fetch(CLOUD.url + "/rest/v1/" + path,
            Object.assign({}, opts, { headers: headers(opts && opts.headers), signal: ctl.signal }));
    } catch (e) {
        const err = new Error(e && e.name === "AbortError" ? "The server took too long to answer." : "Could not reach the server. Check the internet connection.");
        err.network = true;
        throw err;
    } finally { clearTimeout(timer); }
    if (!res.ok) {
        let msg = "";
        try { const j = await res.json(); msg = String(j.message || j.hint || ""); } catch (e) { /* ignore */ }
        const err = new Error(msg || ("Server error " + res.status));
        err.badCode = /bad code/i.test(msg);
        err.missing = res.status === 404 || /does not exist|schema cache/i.test(msg);
        throw err;
    }
    return res;
}

async function rpc(name, args, timeoutMs) {
    const res = await call("rpc/" + name, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(args || {})
    }, timeoutMs);
    return res.json();
}

function friendly(e) {
    if (!e) return "Something went wrong.";
    if (e.network) return e.message;
    if (e.badCode) return "The server rejected the passphrase. Lock and unlock again.";
    if (e.missing) return "A server function or table was not found. Run the setup SQL files in Supabase once.";
    return e.message || "Something went wrong.";
}

function setStatus(el, msg, kind) {
    el.textContent = msg || "";
    el.className = "status" + (kind ? " " + kind : "");
}

/* ---------------------------------------------------------
   Session: passphrase lives in memory only
--------------------------------------------------------- */

let code = null;
let lastActive = 0;
let idleTimer = null;

function needCode() {
    if (!code) throw new Error("Locked. Unlock again.");
    return code;
}

function startSession(pass) {
    code = pass;
    lastActive = Date.now();
    $("loginView").hidden = true;
    $("appView").hidden = false;
    clearInterval(idleTimer);
    idleTimer = setInterval(tickIdle, 1000);
    showTab("usage");
}

function endSession(message) {
    code = null;
    clearInterval(idleTimer);
    $("appView").hidden = true;
    $("loginView").hidden = false;
    $("passInput").value = "";
    $("aiKey").value = "";
    $("paperList").textContent = "";
    $("usageBody").textContent = "";
    setStatus($("loginStatus"), message || "", message ? "err" : "");
    $("passInput").focus();
}

function tickIdle() {
    if (!code) return;
    const left = IDLE_LOCK_MS - (Date.now() - lastActive);
    if (left <= 0) { endSession("Locked because you were away for a while."); return; }
    const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
    $("lockTimer").textContent = left < 120000 ? `Locks in ${m}:${String(s).padStart(2, "0")}` : "";
}

["click", "keydown", "touchstart", "input"].forEach(ev =>
    document.addEventListener(ev, () => { if (code) lastActive = Date.now(); }, { passive: true }));

document.addEventListener("visibilitychange", () => {
    if (code && !document.hidden && Date.now() - lastActive > IDLE_LOCK_MS) endSession("Locked because you were away for a while.");
});

$("loginForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const pass = $("passInput").value;
    if (!pass) return;
    const btn = $("loginBtn");
    btn.disabled = true;
    setStatus($("loginStatus"), "Checking…");
    try {
        const r = await rpc("mc_api_check", { p_code: pass }, 15000);
        if (r === "ok") { setStatus($("loginStatus"), ""); startSession(pass); }
        else if (r === "locked") setStatus($("loginStatus"), "Too many wrong attempts. Try again in 15 minutes.", "err");
        else setStatus($("loginStatus"), "That passphrase was not accepted.", "err");
    } catch (e) {
        setStatus($("loginStatus"), friendly(e), "err");
    } finally {
        btn.disabled = false;
        $("passInput").value = "";
    }
});

$("lockBtn").addEventListener("click", () => endSession(""));

/* ---------------------------------------------------------
   Tabs
--------------------------------------------------------- */

const loaded = {};

function showTab(name) {
    document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
    ["usage", "ai", "papers"].forEach(t => { $("tab-" + t).hidden = t !== name; });
    if (name === "usage") loadUsage(currentDays);
    if (name === "ai") loadAI();
    if (name === "papers") loadPapers();
}

document.querySelector(".tabs").addEventListener("click", ev => {
    const b = ev.target.closest(".tab");
    if (b) showTab(b.dataset.tab);
});

/* ---------------------------------------------------------
   USAGE
--------------------------------------------------------- */

let currentDays = 30;

$("rangeSeg").addEventListener("click", ev => {
    const b = ev.target.closest("button[data-days]");
    if (!b) return;
    currentDays = Number(b.dataset.days);
    $("rangeSeg").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
    loadUsage(currentDays);
});

function srcName(k) {
    return k === "built-in" ? "Built-in notes" : k === "ai" ? "AI" : ((PROVIDERS[k] || {}).name || k);
}

function renderUsage(d) {
    const body = $("usageBody");
    const t = d.totals || {};
    if (!t.questions) { body.innerHTML = `<p class="muted">No questions recorded in this period yet.</p>`; return; }

    const byDay = {};
    (d.daily || []).forEach(x => { byDay[x.day] = x; });
    const days = [];
    const base = Date.now() + 2 * 3600 * 1000;      /* South Africa time (UTC+2) */
    for (let i = d.days - 1; i >= 0; i--) days.push(new Date(base - i * 86400000).toISOString().slice(0, 10));
    const max = Math.max(1, ...days.map(k => (byDay[k] ? byDay[k].questions : 0)));
    const bars = days.map(k => {
        const v = byDay[k] || { questions: 0, devices: 0 };
        const h = Math.max(v.questions ? 4 : 1, Math.round(v.questions / max * 100));
        return `<span class="bar" title="${esc(k)}: ${num(v.questions)} question(s), ${num(v.devices)} learner(s)"><i style="height:${h}%"></i></span>`;
    }).join("");

    const hours = (d.hours || []).slice().sort((a, b) => b.n - a.n);
    const peak = hours[0];
    const pad = h => String(h).padStart(2, "0");

    const subjMax = Math.max(1, ...(d.subjects || []).map(x => x.n));
    const subjects = (d.subjects || []).map(x =>
        `<div class="mrow"><span>${esc(x.subject)}</span><span class="meter"><i style="width:${Math.round(x.n / subjMax * 100)}%"></i></span><b>${num(x.n)}</b></div>`).join("");
    const topics = (d.topics || []).map(x =>
        `<li><span>${esc(x.topic)} <span class="muted small">· ${esc(x.subject)}</span></span><b>${num(x.n)}</b></li>`).join("");

    const srcTotal = (d.sources || []).reduce((a, x) => a + x.n, 0) || 1;
    const sources = (d.sources || []).map(x => `${esc(srcName(x.source))} ${Math.round(x.n / srcTotal * 100)}%`).join(" · ");
    const errors = (d.errors || []).map(x => `<li><span>${esc(x.err || "error")}</span><b>${num(x.n)}</b></li>`).join("");
    const errPct = Math.round((t.errors || 0) / t.questions * 100);
    const avg = t.avg_ms >= 1000 ? (t.avg_ms / 1000).toFixed(1) + " s" : Math.round(t.avg_ms || 0) + " ms";

    body.innerHTML =
        `<div class="tiles">` +
        `<div class="tile"><b>${num(t.questions)}</b><span>Questions</span></div>` +
        `<div class="tile"><b>${num((d.today || {}).questions)}</b><span>Today</span></div>` +
        `<div class="tile"><b>${num(t.devices)}</b><span>Learners</span></div>` +
        `<div class="tile"><b>${esc(avg)}</b><span>Average speed</span></div>` +
        `<div class="tile${t.errors ? " warn" : ""}"><b>${num(t.errors)}</b><span>Errors (${errPct}%)</span></div>` +
        `<div class="tile"><b>${Math.round(t.questions / d.days * 10) / 10}</b><span>Per day</span></div>` +
        `</div>` +
        `<div class="usage-h">Questions per day</div><div class="bars">${bars}</div>` +
        `<div class="axis"><span>${esc(days[0])}</span><span>${esc(days[days.length - 1])}</span></div>` +
        (peak ? `<p style="margin-top:12px">Busiest time: <b>${pad(peak.hour)}:00 to ${pad((peak.hour + 1) % 24)}:00</b> <span class="muted">(South African time)</span></p>` : "") +
        `<div class="usage-h">Subjects</div>${subjects || `<p class="muted">None yet.</p>`}` +
        `<div class="usage-h">Most asked topics</div>${topics ? `<ul class="olist">${topics}</ul>` : `<p class="muted">Topics appear once learners ask about stored topics.</p>`}` +
        `<div class="usage-h">Answered by</div><p>${sources || "-"}</p>` +
        (errors ? `<div class="usage-h">Errors</div><ul class="olist">${errors}</ul>` : "") +
        `<p class="muted small" style="margin-top:18px">Learners are counted by a random device ID. Question text is never saved.</p>`;
}

async function loadUsage(days) {
    const body = $("usageBody");
    body.textContent = "Loading…";
    try {
        const d = await rpc("mc_usage_report", { p_code: needCode(), p_days: days }, 20000);
        if (d.status === "locked") throw new Error("Too many wrong attempts. Try again in 15 minutes.");
        if (d.status !== "ok") throw new Error("The server rejected the passphrase. Lock and unlock again.");
        renderUsage(d);
    } catch (e) {
        body.innerHTML = `<p class="muted">${esc(e.missing ? "The usage tables were not found. Run mc-usage-setup.sql in Supabase once." : friendly(e))}</p>`;
    }
}

/* ---------------------------------------------------------
   AI SETTINGS
--------------------------------------------------------- */

let aiCfg = { provider: "gemini", model: "", baseUrl: "", saved: [], language: "Auto-detect", mode: "Normal tutoring" };

const provId = () => (PROVIDERS[$("aiProvider").value] ? $("aiProvider").value : "gemini");

function fillSelect(sel, items) {
    sel.innerHTML = items.map(x => Array.isArray(x)
        ? `<option value="${esc(x[0])}">${esc(x[1])}</option>`
        : `<option>${esc(x)}</option>`).join("");
}

function fillModels(selected) {
    const info = PROVIDERS[provId()];
    const sel = $("aiModel");
    fillSelect(sel, info.models);
    sel.hidden = !info.models.length;
    const known = info.models.some(([v]) => v === selected);
    if (known) sel.value = selected;
    $("aiModelCustom").value = known ? "" : (selected || "");
    $("aiModelCustom").placeholder = info.models.length ? "Or type a model name" : "Type the model name (from the provider's website)";
    $("aiBaseRow").hidden = provId() !== "custom";
    $("aiKeyLabel").textContent = info.name + " API key";
    $("aiKey").value = "";
    $("aiKeyHint").textContent = aiCfg.saved.includes(provId())
        ? "A key is saved for " + info.name + ". Leave blank to keep it. You cannot view it again here."
        : "No key saved for " + info.name + " yet.";
}

function renderNow() {
    const p = PROVIDERS[aiCfg.provider] || PROVIDERS.gemini;
    const saved = aiCfg.saved.length
        ? `<div class="chips">${aiCfg.saved.map(k => `<span class="chip">${esc((PROVIDERS[k] || {}).name || k)} key saved</span>`).join("")}</div>`
        : `<div class="muted" style="margin-top:6px">No keys saved yet. Learners get the built-in notes until you add one.</div>`;
    $("aiNow").innerHTML = `<strong>In use now:</strong> ${esc(p.name)}${aiCfg.model ? " · " + esc(aiCfg.model) : ""}` + saved;
}

async function loadAI() {
    setStatus($("aiStatus"), "Loading…");
    try {
        const row = await rpc("mc_api_get", {}, 8000);
        /* only the non-secret fields are used; the key itself is never read or shown */
        aiCfg = {
            provider: PROVIDERS[row && row.provider] ? row.provider : "gemini",
            model: String((row && row.model) || "").trim(),
            baseUrl: String((row && row.base_url) || "").trim(),
            saved: Array.isArray(row && row.saved_providers) ? row.saved_providers : [],
            language: (row && row.language) || "Auto-detect",
            mode: (row && row.mode) || "Normal tutoring"
        };
        $("aiProvider").value = aiCfg.provider;
        $("aiBase").value = aiCfg.baseUrl;
        fillModels(aiCfg.model || (PROVIDERS[aiCfg.provider].models[0] || [""])[0]);
        $("aiLang").value = aiCfg.language;
        $("aiMode").value = aiCfg.mode;
        renderNow();
        setStatus($("aiStatus"), "");
    } catch (e) {
        setStatus($("aiStatus"), "Could not load settings: " + friendly(e), "err");
    }
}

$("aiProvider").addEventListener("change", () => {
    const first = (PROVIDERS[provId()].models[0] || [""])[0];
    fillModels(provId() === aiCfg.provider ? aiCfg.model : first);
});

function explain(r) {
    return r === "locked" ? "Too many wrong attempts. Try again in 15 minutes."
        : r === "bad_code" ? "The server rejected the passphrase. Lock and unlock again."
        : r === "bad_url" ? "The API address must start with https://"
        : "Could not save.";
}

$("aiForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const id = provId(), info = PROVIDERS[id];
    const key = $("aiKey").value.trim();
    const model = ($("aiModelCustom").value.trim() || ($("aiModel").hidden ? "" : $("aiModel").value)).trim();
    const base = $("aiBase").value.trim();
    const st = $("aiStatus");
    if (!key && !aiCfg.saved.includes(id)) { setStatus(st, "Please enter your " + info.name + " API key.", "err"); return; }
    if (!model) { setStatus(st, "Please choose or type a model name.", "err"); return; }
    if (id === "custom" && !/^https:\/\/\S+$/.test(base)) { setStatus(st, "Please enter the API address, starting with https://", "err"); return; }
    $("aiSave").disabled = true;
    setStatus(st, "Saving…");
    try {
        const r = await rpc("mc_api_set", {
            p_code: needCode(), p_api_key: key, p_model: model, p_language: $("aiLang").value,
            p_mode: $("aiMode").value, p_provider: id, p_base_url: base
        }, 15000);
        if (r !== "ok") throw new Error(explain(r));
        $("aiKey").value = "";
        await loadAI();
        setStatus(st, "Saved. Mastercommerce now uses " + info.name + ".", "ok");
    } catch (e) {
        setStatus(st, "Save failed: " + friendly(e), "err");
    } finally { $("aiSave").disabled = false; }
});

$("aiClear").addEventListener("click", async () => {
    const id = provId(), info = PROVIDERS[id], st = $("aiStatus");
    if (!aiCfg.saved.includes(id)) { setStatus(st, "No key is saved for " + info.name + ".", "err"); return; }
    if (!confirm("Remove the saved " + info.name + " API key? Learners get the built-in notes if " + info.name + " is the provider in use.")) return;
    try {
        const r = await rpc("mc_api_clear", { p_code: needCode(), p_provider: id }, 15000);
        if (r !== "ok") throw new Error(explain(r));
        await loadAI();
        setStatus(st, "The " + info.name + " API key was removed.", "ok");
    } catch (e) { setStatus(st, "Failed: " + friendly(e), "err"); }
});

/* ---------------------------------------------------------
   QUESTION PAPERS
--------------------------------------------------------- */

let papers = [];

function fmtSize(n) {
    return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
}

function renderPapers() {
    const q = $("paperSearch").value.trim().toLowerCase();
    const subj = $("paperSubject").value;
    const list = papers.filter(p =>
        (subj === "All" || p.subject === subj) &&
        (!q || [p.title, p.subject, p.grade, p.year, p.type, p.name].join(" ").toLowerCase().includes(q)));
    $("paperCount").textContent = papers.length ? `(${list.length} of ${papers.length})` : "";
    if (!list.length) {
        $("paperList").innerHTML = `<p class="muted">${papers.length ? "No papers match." : "No papers uploaded yet."}</p>`;
        return;
    }
    $("paperList").innerHTML = list.map(p => {
        const meta = [p.subject, p.grade, p.year, p.type].filter(Boolean).join(" · ");
        const when = p.added ? new Date(Number(p.added)).toLocaleDateString("en-ZA") : "";
        return `<div class="paper"><div class="paper-info"><strong>${esc(p.title || p.name)}</strong><span>${esc(meta)}${meta ? " · " : ""}${esc(fmtSize(p.size || 0))}${when ? " · " + esc(when) : ""}</span></div>` +
            `<button class="btn" data-open="${esc(p.id)}" type="button">Open</button>` +
            `<button class="btn danger" data-del="${esc(p.id)}" type="button">Delete</button></div>`;
    }).join("");
}

async function loadPapers() {
    $("paperList").textContent = "Loading…";
    try {
        const res = await call("papers?select=id,title,subject,type,grade,year,name,mime,size,chunks,added&order=added.desc", {}, 20000);
        papers = (await res.json()).filter(m => String(m.id).indexOf("__taught__") !== 0);
        renderPapers();
    } catch (e) {
        $("paperList").innerHTML = `<p class="muted">${esc(friendly(e))}</p>`;
    }
}

$("paperSearch").addEventListener("input", renderPapers);
$("paperSubject").addEventListener("change", renderPapers);

function toBase64(blob) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(",") + 1));
        r.onerror = () => reject(r.error || new Error("Could not read the file"));
        r.readAsDataURL(blob);
    });
}

function fromBase64(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

async function uploadOne(meta, data, onProgress) {
    const c = needCode();
    const total = Math.max(1, Math.ceil(data.byteLength / CHUNK));
    try {
        await rpc("paper_add", {
            p_code: c, p_id: meta.id, p_title: meta.title, p_subject: meta.subject, p_type: meta.type,
            p_grade: meta.grade, p_year: meta.year, p_name: meta.name, p_mime: meta.mime,
            p_size: meta.size, p_added: meta.added
        }, 30000);
        for (let i = 0; i < total; i++) {
            const b64 = await toBase64(new Blob([data.slice(i * CHUNK, (i + 1) * CHUNK)]));
            let tries = 0;
            for (;;) {
                try { await rpc("paper_chunk", { p_code: c, p_id: meta.id, p_idx: i, p_data: b64 }, 60000); break; }
                catch (e) { if (e.badCode || ++tries >= 3) throw e; await new Promise(r => setTimeout(r, 800 * tries)); }
            }
            onProgress((i + 1) / total);
        }
        await rpc("paper_finish", { p_code: c, p_id: meta.id, p_chunks: total }, 30000);
    } catch (e) {
        try { await rpc("paper_delete", { p_code: c, p_id: meta.id }, 15000); } catch (x) { /* tidy-up only */ }
        throw e;
    }
}

$("upForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const files = Array.from($("upFiles").files || []);
    const st = $("upStatus"), bar = $("upProgress");
    if (!files.length) { setStatus(st, "Choose at least one file.", "err"); return; }
    const year = $("upYear").value.trim();
    if (year && !/^\d{4}$/.test(year)) { setStatus(st, "Year must be 4 digits, for example 2025.", "err"); return; }
    const subject = $("upSubject").value, grade = $("upGrade").value, type = $("upType").value;
    const customTitle = $("upTitle").value.trim();

    $("upBtn").disabled = true;
    bar.hidden = false;
    let ok = 0;
    const problems = [];
    for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const label = `Uploading ${i + 1} of ${files.length}: ${f.name}`;
        setStatus(st, label + "…");
        bar.firstElementChild.style.width = "0%";
        const lower = f.name.toLowerCase();
        const allowed = f.type === "application/pdf" || /^image\//.test(f.type) || f.type === "text/plain" || /\.(pdf|png|jpe?g|gif|webp|bmp|txt)$/.test(lower);
        if (!allowed) { problems.push(`${f.name}: only PDF, image or text files`); continue; }
        if (f.size > MAX_BYTES) { problems.push(`${f.name}: bigger than 25 MB`); continue; }
        if (f.size === 0) { problems.push(`${f.name}: the file is empty`); continue; }
        try {
            const data = await f.arrayBuffer();
            const base = f.name.replace(/\.[^.]+$/, "");
            const meta = {
                id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
                title: (files.length === 1 && customTitle) ? customTitle : (customTitle ? `${customTitle} - ${base}` : base),
                subject, type, grade, year,
                name: f.name,
                mime: f.type || (/\.pdf$/.test(lower) ? "application/pdf" : /\.txt$/.test(lower) ? "text/plain" : ""),
                size: f.size,
                added: Date.now()
            };
            await uploadOne(meta, data, frac => {
                bar.firstElementChild.style.width = Math.round(frac * 100) + "%";
                setStatus(st, `${label} (${Math.round(frac * 100)}%)`);
            });
            ok++;
        } catch (e) {
            problems.push(`${f.name}: ${friendly(e)}`);
            if (e && (e.badCode || e.missing)) break;
        }
    }
    bar.hidden = true;
    $("upBtn").disabled = false;
    if (ok) { $("upFiles").value = ""; $("upTitle").value = ""; }
    if (problems.length) setStatus(st, (ok ? `Uploaded ${ok}. ` : "") + "Problems: " + problems.join("; "), "err");
    else setStatus(st, `Uploaded ${ok} file${ok === 1 ? "" : "s"}. Learners can see ${ok === 1 ? "it" : "them"} now.`, "ok");
    if (ok) loadPapers();
});

$("paperList").addEventListener("click", async ev => {
    const del = ev.target.closest("[data-del]");
    const open = ev.target.closest("[data-open]");
    if (del) {
        const p = papers.find(x => x.id === del.dataset.del);
        if (!p || !confirm(`Delete "${p.title || p.name}"? Learners will no longer see it.`)) return;
        del.disabled = true;
        try {
            await rpc("paper_delete", { p_code: needCode(), p_id: p.id }, 20000);
            papers = papers.filter(x => x.id !== p.id);
            renderPapers();
        } catch (e) { alert("Could not delete: " + friendly(e)); del.disabled = false; }
    }
    if (open) {
        const p = papers.find(x => x.id === open.dataset.open);
        if (!p) return;
        const w = window.open("", "_blank");
        open.disabled = true;
        const label = open.textContent;
        try {
            const parts = [];
            for (let offset = 0; ; offset += PAGE) {
                open.textContent = parts.length + "/" + (p.chunks || "?");
                const res = await call(`paper_chunks?paper_id=eq.${encodeURIComponent(p.id)}&select=idx,data&order=idx.asc&limit=${PAGE}&offset=${offset}`, {}, 90000);
                const rows = await res.json();
                rows.forEach(r => parts.push(fromBase64(r.data)));
                if (rows.length < PAGE) break;
            }
            if (!parts.length) throw new Error("This paper has no content.");
            const blob = new Blob(parts, { type: p.mime || "application/octet-stream" });
            const url = URL.createObjectURL(blob);
            if (w) w.location = url; else location.href = url;
            setTimeout(() => URL.revokeObjectURL(url), 120000);
        } catch (e) {
            if (w) w.close();
            alert("Could not open: " + friendly(e));
        } finally { open.disabled = false; open.textContent = label; }
    }
});

/* ---------------------------------------------------------
   Start
--------------------------------------------------------- */

(function init() {
    fillSelect($("aiProvider"), Object.keys(PROVIDERS).map(k => [k, PROVIDERS[k].name]));
    fillSelect($("aiLang"), LANGUAGES);
    fillSelect($("aiMode"), MODES);
    fillSelect($("upSubject"), SUBJECTS);
    fillSelect($("upGrade"), GRADES);
    fillSelect($("upType"), TYPES);
    fillSelect($("paperSubject"), ["All"].concat(SUBJECTS));
    $("upGrade").value = "Grade 12";
    $("upYear").value = String(new Date().getFullYear());
    fillModels(PROVIDERS.gemini.models[0][0]);
    $("passInput").focus();
})();
