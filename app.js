// ===== 栄養チェック PWA =====
const $ = (s) => document.querySelector(s);
const LS = { meals: "nc_meals", settings: "nc_settings" };
const NUTRIENT_KEYS = NUTRIENTS.map((n) => n.key);

// ---------- 保存 ----------
function load(key, def) { try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch { return def; } }
function save(key, v) { localStorage.setItem(key, JSON.stringify(v)); }
let meals = load(LS.meals, []);
let settings = Object.assign({ sex: "m", age: 40, pal: "normal", menses: false, apiKey: "", model: "claude-sonnet-5-5" }, load(LS.settings, {}));

function todayStr(d = new Date()) {
  const z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
$("#date").value = todayStr();

// ---------- タブ ----------
document.querySelectorAll("nav.bottom button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll("nav.bottom button").forEach((x) => x.classList.toggle("active", x === b));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + b.dataset.tab));
  if (b.dataset.tab === "summary") renderSummary();
  window.scrollTo(0, 0);
}));
$("#date").addEventListener("change", () => { renderMeals(); renderSummary(); });

// ---------- 画像の縮小 ----------
async function resizeImage(file, max = 1280, quality = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", quality);
  } finally { URL.revokeObjectURL(url); }
}

let pending = []; // { full, thumb }
$("#photo").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  pending = [];
  $("#previews").innerHTML = "";
  for (const f of files.slice(0, 4)) {
    const full = await resizeImage(f, 1280, 0.85);
    const thumb = await resizeImage(f, 200, 0.7);
    pending.push({ full, thumb });
    const im = document.createElement("img"); im.src = thumb; $("#previews").appendChild(im);
  }
  $("#analyze").disabled = pending.length === 0;
  e.target.value = "";
});

// ---------- Claude API ----------
const NUTRIENT_SCHEMA = Object.fromEntries(NUTRIENTS.map((n) => [n.key, { type: "number", description: `${n.name}（${n.unit}）` }]));

// 構造化出力（output_config.format）で返させるJSONの形。オブジェクトには additionalProperties: false が必須
const MEAL_SCHEMA = {
  type: "object",
  properties: {
    dishes: {
      type: "array",
      description: "写っている料理",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "料理名" },
          grams: { type: "number", description: "推定重量(g)" },
          ingredients: { type: "string", description: "主な食材" },
          confidence: { type: "number", description: "推定の確からしさ 0〜1" },
        },
        required: ["name", "grams", "ingredients", "confidence"],
        additionalProperties: false,
      },
    },
    nutrients: { type: "object", properties: NUTRIENT_SCHEMA, required: NUTRIENT_KEYS, additionalProperties: false, description: "この食事全体（全料理の合計）の栄養素量" },
    comment: { type: "string", description: "推定の前提や不確かな点（短く）" },
  },
  required: ["dishes", "nutrients", "comment"],
  additionalProperties: false,
};

async function callClaude(body) {
  if (!settings.apiKey) throw new Error("設定タブでAPIキーを入力してください");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": settings.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({ model: settings.model, ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `APIエラー (${r.status})`);
  return j;
}

async function analyzeMeal(images, memo) {
  const content = images.map((d) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: d.split(",")[1] } }));
  content.push({
    type: "text",
    text:
`あなたは管理栄養士です。写真の食事（1食分）に写っている料理を特定し、量を推定してください。
日本食品標準成分表（八訂）の値を目安に、この食事全体で摂取する栄養素量を推定し、指定のJSON形式で答えてください。
- 栄養素の区分と単位は「日本人の食事摂取基準（2025年版）」に合わせる（ビタミンAはμgRAE、ナイアシンはmgNE、ビタミンEはα-トコフェロールmg、食塩はナトリウムではなく食塩相当量g）
- 調味料・油・ドレッシング・汁物の汁も含めて推定する
- 食べ残しが写っていれば差し引く
- 不明な栄養素も0ではなく、料理から妥当な推定値を入れる
${memo ? "利用者からの補足: " + memo : ""}`,
  });
  const res = await callClaude({
    max_tokens: 16000,
    output_config: { format: { type: "json_schema", schema: MEAL_SCHEMA } },
    messages: [{ role: "user", content }],
  });
  if (res.stop_reason === "refusal") throw new Error("AIがこの画像の推定を断りました。別の写真で試してください");
  if (res.stop_reason === "max_tokens") throw new Error("応答が途中で切れました。もう一度試してください");
  const text = (res.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
  let out;
  try { out = JSON.parse(text); } catch { throw new Error("推定結果を取得できませんでした"); }
  out.nutrients = out.nutrients || {};
  for (const k of NUTRIENT_KEYS) out.nutrients[k] = Math.max(0, Number(out.nutrients?.[k]) || 0);
  return out;
}

$("#analyze").addEventListener("click", async () => {
  const btn = $("#analyze");
  btn.disabled = true; $("#status").textContent = "推定中…（10〜30秒）";
  try {
    const r = await analyzeMeal(pending.map((p) => p.full), $("#memo").value.trim());
    meals.push({
      id: Date.now().toString(36),
      date: $("#date").value,
      type: $("#mealType").value,
      thumb: pending[0]?.thumb || "",
      dishes: r.dishes || [],
      nutrients: r.nutrients,
      comment: r.comment || "",
      factor: 1,
    });
    save(LS.meals, meals);
    pending = []; $("#previews").innerHTML = ""; $("#memo").value = "";
    $("#status").textContent = "記録しました";
    renderMeals();
  } catch (e) {
    $("#status").textContent = "エラー: " + e.message;
    btn.disabled = false;
  }
});

// ---------- 食事一覧 ----------
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

function renderMeals() {
  const d = $("#date").value;
  const list = meals.filter((m) => m.date === d);
  const order = { 朝食: 0, 昼食: 1, 夕食: 2, 間食: 3 };
  list.sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9));
  if (!list.length) { $("#mealList").innerHTML = `<p class="muted">まだ記録がありません</p>`; return; }
  $("#mealList").innerHTML = list.map((m) => `
    <div class="card meal" data-id="${m.id}">
      ${m.thumb ? `<img src="${m.thumb}" alt="">` : ""}
      <div class="body">
        <div class="title">${esc(m.type)}　${Math.round(m.nutrients.energy * m.factor)} kcal</div>
        <div class="dishes">${m.dishes.map((x) => `${esc(x.name)}${x.grams ? `(${Math.round(x.grams)}g)` : ""}`).join("、")}</div>
        ${m.comment ? `<div class="dishes">💬 ${esc(m.comment)}</div>` : ""}
        <div class="ctrl">
          <select class="factor">
            ${[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((f) => `<option value="${f}" ${f === m.factor ? "selected" : ""}>量 ×${f}</option>`).join("")}
          </select>
          <button class="btn del">削除</button>
        </div>
      </div>
    </div>`).join("");
}
$("#mealList").addEventListener("change", (e) => {
  if (!e.target.classList.contains("factor")) return;
  const m = meals.find((x) => x.id === e.target.closest(".meal").dataset.id);
  m.factor = Number(e.target.value); save(LS.meals, meals); renderMeals();
});
$("#mealList").addEventListener("click", (e) => {
  if (!e.target.classList.contains("del")) return;
  if (!confirm("この食事を削除しますか？")) return;
  const id = e.target.closest(".meal").dataset.id;
  meals = meals.filter((x) => x.id !== id); save(LS.meals, meals); renderMeals();
});

// ---------- 集計 ----------
let period = 1;
document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("active", x === b));
  period = Number(b.dataset.period); renderSummary();
}));

function aggregate(endDate, days) {
  const end = new Date(endDate + "T00:00:00");
  const dates = [];
  for (let i = 0; i < days; i++) { const d = new Date(end); d.setDate(d.getDate() - i); dates.push(todayStr(d)); }
  const recordedDays = new Set(meals.filter((m) => dates.includes(m.date)).map((m) => m.date));
  const totals = Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, 0]));
  for (const m of meals) if (dates.includes(m.date)) for (const k of NUTRIENT_KEYS) totals[k] += (m.nutrients[k] || 0) * m.factor;
  const n = Math.max(1, recordedDays.size);
  if (days > 1) for (const k of NUTRIENT_KEYS) totals[k] /= n;
  return { totals, recordedDays: recordedDays.size };
}

let lastEval = null;
function renderSummary() {
  const { totals, recordedDays } = aggregate($("#date").value, period);
  $("#periodNote").textContent = period === 1
    ? "1日分の評価です。食事摂取基準は習慣的な摂取量が対象なので、7日平均もあわせて確認してください。"
    : `記録のある${recordedDays}日分の平均（記録のない日は除外）`;
  if (!recordedDays) { $("#table").innerHTML = ""; $("#recos").innerHTML = `<div class="card muted">この期間の記録がありません</div>`; lastEval = null; return; }

  const refs = getRefs(settings);
  const evals = NUTRIENTS.map((n) => ({ n, e: evaluate(n, totals[n.key], refs[n.key], totals) }));
  lastEval = { evals, totals, recordedDays };

  // 推奨
  const rank = (s) => (s === STATUS.LOW_HIGH ? 0 : s === STATUS.LOW ? 1 : 2);
  const lows = evals.filter((x) => x.e.status.kind === "low").sort((a, b) => rank(a.e.status) - rank(b.e.status));
  const highs = evals.filter((x) => x.e.status.kind === "high");
  const noSupp = (a) => !a.supp || /^(サプリ不要|通常|サプリは推奨しない)/.test(a.supp);
  const suppLows = lows.filter(({ n }) => !noSupp(SUPPLEMENT_ADVICE[n.key] || {}));
  const foodLows = lows.filter(({ n }) => noSupp(SUPPLEMENT_ADVICE[n.key] || {}));
  let html = "";

  // 1日表示で食事数が少ないときの注意
  if (period === 1) {
    const cnt = meals.filter((m) => m.date === $("#date").value && m.type !== "間食").length;
    if (cnt < 3) html += `<div class="card small">⚠ この日の記録は主食事${cnt}回分です。未記録の食事があると「不足」に偏って判定されます。</div>`;
  }

  html += `<div class="card reco"><h3>💊 不足している栄養素とサプリ推奨（${suppLows.length}）</h3>`;
  html += suppLows.length ? suppLows.map(({ n, e }) => {
    const a = SUPPLEMENT_ADVICE[n.key] || {};
    return `<div class="item"><div class="name">${n.name} <span class="badge ${e.status.cls}">${e.status.label}</span> <span class="muted small">${fmt(e.intake)}/${fmt(e.target)}${n.unit}</span></div>
      <div class="line">💊 ${esc(a.supp)}</div>
      <div class="line">🍽 ${esc(a.food || "-")}</div>
      ${a.caution ? `<div class="caution">⚠ ${esc(a.caution)}</div>` : ""}</div>`;
  }).join("") : `<p class="muted">サプリで補う必要がありそうな栄養素はありません</p>`;
  if (foodLows.length) {
    html += `<div class="item"><div class="name">🍽 食事で補う（サプリ不要）</div><ul>` +
      foodLows.map(({ n, e }) => {
        const a = SUPPLEMENT_ADVICE[n.key] || {};
        return `<li>${n.name}（${e.status.label}）：${esc(a.food || "-")}${a.caution ? `<div class="caution">⚠ ${esc(a.caution)}</div>` : ""}</li>`;
      }).join("") + `</ul></div>`;
  }
  html += `</div>`;
  html += `<div class="card reco"><h3>⚠️ 過剰な栄養素と対策（${highs.length}）</h3>`;
  html += highs.length ? highs.map(({ n, e }) => {
    const tips = EXCESS_ADVICE[n.key] || ["摂取源（食品・サプリ）を見直す"];
    const lim = e.status === STATUS.OVER_UL ? `${fmt(e.intake)}/上限${fmt(e.ul)}${n.unit}` : e.pct != null ? `${e.pct.toFixed(1)}%E` : `${fmt(e.intake)}/${fmt(e.target)}${n.unit}`;
    return `<div class="item"><div class="name">${n.name} <span class="badge ${e.status.cls}">${e.status.label}</span> <span class="muted small">${lim}</span></div>
      <ul>${tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>`;
  }).join("") : `<p class="muted">過剰と判定された栄養素はありません</p>`;
  html += `</div>`;
  $("#recos").innerHTML = html;

  // 一覧
  let group = "", t = "";
  for (const { n, e } of evals) {
    if (n.group !== group) { group = n.group; t += `<div class="grp">${group}</div>`; }
    const ratio = e.target ? e.intake / e.target : 0;
    const w = Math.min(100, ratio * 100);
    const pct = e.pct != null ? `（${e.pct.toFixed(1)}%E）` : "";
    t += `<div class="nrow">
      <div class="top"><span>${n.name}</span><span class="badge ${e.status.cls}">${e.status.label}</span></div>
      <div class="bar"><i class="${e.status.cls}" style="width:${w}%"></i></div>
      <div class="sub"><span class="val">${fmt(e.intake)} ${n.unit}${pct}</span><span>${e.targetLabel}${e.ul != null ? ` / 上限 ${fmt(e.ul)}` : ""}</span></div>
      ${e.note ? `<div class="sub"><span>${esc(e.note)}</span></div>` : ""}
    </div>`;
  }
  $("#table").innerHTML = t;
  $("#aiAdviceOut").classList.add("hidden");
}

// ---------- AIアドバイス ----------
$("#aiAdvice").addEventListener("click", async () => {
  if (!lastEval) return;
  const out = $("#aiAdviceOut");
  out.classList.remove("hidden"); out.textContent = "考え中…";
  const lines = lastEval.evals.map(({ n, e }) => `${n.name}: ${fmt(e.intake)}${n.unit}${e.pct != null ? `(${e.pct.toFixed(1)}%E)` : ""} / ${e.targetLabel}${e.ul != null ? ` / UL ${fmt(e.ul)}` : ""} → ${e.status.label}`).join("\n");
  const dishes = meals.filter((m) => m.date === $("#date").value).map((m) => `${m.type}: ${m.dishes.map((d) => d.name).join("、")}`).join("\n");
  try {
    const res = await callClaude({
      max_tokens: 8000,
      messages: [{ role: "user", content:
`あなたは管理栄養士です。${settings.sex === "f" ? "女性" : "男性"}・${settings.age}歳の${period === 1 ? "1日" : "直近" + lastEval.recordedDays + "日平均"}の栄養摂取の推定結果（日本人の食事摂取基準2025年版との比較）です。

${lines}

この日の食事:
${dishes}

不足している栄養素について①食事での補い方 ②必要ならサプリの種類と目安量、過剰な栄養素について具体的な対策を、優先度の高い順に5項目以内で簡潔に日本語で。写真推定であり誤差がある点と、サプリは耐容上限量を超えないこと、持病や服薬がある場合は医師・薬剤師に相談することを最後に一言添えて。見出し記号（#）は使わない。` }],
    });
    out.textContent = (res.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  } catch (e) { out.textContent = "エラー: " + e.message; }
});

// ---------- 設定 ----------
function fillSettings() {
  $("#sex").value = settings.sex; $("#age").value = settings.age; $("#pal").value = settings.pal;
  $("#menses").checked = !!settings.menses; $("#apiKey").value = settings.apiKey; $("#model").value = settings.model;
  $("#mensesRow").style.display = settings.sex === "f" && settings.age < 65 ? "flex" : "none";
}
$("#sex").addEventListener("change", () => { $("#mensesRow").style.display = $("#sex").value === "f" ? "flex" : "none"; });
$("#saveSettings").addEventListener("click", () => {
  const age = Math.max(18, Math.min(110, Number($("#age").value) || 40));
  settings = { sex: $("#sex").value, age, pal: $("#pal").value, menses: $("#menses").checked, apiKey: $("#apiKey").value.trim(), model: $("#model").value };
  save(LS.settings, settings); fillSettings(); alert("保存しました");
});
$("#exportBtn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ meals, settings: { ...settings, apiKey: "" } }, null, 1)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `nutri-backup-${todayStr()}.json`; a.click();
});
$("#importFile").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (!Array.isArray(j.meals)) throw new Error("形式が違います");
    const ids = new Set(meals.map((m) => m.id));
    meals = meals.concat(j.meals.filter((m) => !ids.has(m.id))); save(LS.meals, meals);
    renderMeals(); alert(`${j.meals.length}件を読み込みました`);
  } catch (err) { alert("読み込み失敗: " + err.message); }
  e.target.value = "";
});

// ---------- 起動 ----------
fillSettings();
renderMeals();
if (!settings.apiKey) $("#status").textContent = "最初に「設定」でプロフィールとAPIキーを登録してください";
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
