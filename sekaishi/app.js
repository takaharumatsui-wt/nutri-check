"use strict";
// 共テ世界史 演習 — ビルド不要・localStorageのみで動作

const DAILY_N = 20;        // 今日の問題数
const WEAK_N = 10;         // 苦手単元演習の問題数
const TARGET_SEC = 40;     // 1問あたりの目安
const REVIEW_MAX = 10;     // 今日の20問に入れる復習問題の上限（新規があるとき）
const INTERVALS = [0, 1, 3, 7, 14, 30]; // 正解を重ねるごとに次の復習までの日数

const LS = {
  qstate: "sk_qstate_v1",   // 問題ごとの記録
  stats: "sk_stats_v1",     // 単元・時代・地域・形式ごとの正答数
  session: "sk_session_v1", // 解いている途中のセット
  history: "sk_history_v1", // 終えたセットの記録
  reports: "sk_reports_v1", // 誤り報告
};

let Q = [];
let byId = {};
let session = null;
let timer = { start: 0, acc: 0, raf: 0, running: false };

// ---------- ユーティリティ ----------
const $ = (id) => document.getElementById(id);
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (c, n) => (n ? Math.round((c / n) * 100) : 0);
const NUMS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧"];

function dayStr(d = new Date()) {
  const z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function addDays(ds, n) {
  const [y, m, d] = ds.split("-").map(Number);
  return dayStr(new Date(y, m - 1, d + n));
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// 重み付きで重複なしに k 個選ぶ
function weightedPick(items, weightFn, k) {
  const pool = items.map((it) => ({ it, w: Math.max(0.0001, weightFn(it)) }));
  const out = [];
  while (out.length < k && pool.length) {
    const total = pool.reduce((s, p) => s + p.w, 0);
    let r = Math.random() * total, i = 0;
    for (; i < pool.length - 1; i++) { r -= pool[i].w; if (r <= 0) break; }
    out.push(pool.splice(i, 1)[0].it);
  }
  return out;
}
function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2200);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("コピーしました"); return; } catch {}
  const ta = document.createElement("textarea");
  ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
  const ok = document.execCommand("copy"); ta.remove();
  toast(ok ? "コピーしました" : "コピーできませんでした");
}

// ---------- 単元・成績 ----------
const unitOf = (q) => `${q.region}・${q.era}`;

function emptyStats() { return { unit: {}, era: {}, region: {}, format: {} }; }
function bump(map, key, ok, sec) {
  const s = (map[key] ||= { n: 0, c: 0, t: 0 });
  s.n++; if (ok) s.c++; s.t += sec;
}
// 正答率（データが少ないときは50%に寄せる）
function smoothAcc(s) { return s ? (s.c + 1) / (s.n + 2) : 0.5; }
// 単元の弱さ：単元60%＋時代20%＋地域20%で混ぜ、記録の少ない単元も推定できるようにする
function weakness(q, st) {
  const acc = 0.6 * smoothAcc(st.unit[unitOf(q)]) + 0.2 * smoothAcc(st.era[q.era]) + 0.2 * smoothAcc(st.region[q.region]);
  return 1 - acc;
}

function recordAnswer(q, ok, sec) {
  const st = load(LS.stats, emptyStats());
  bump(st.unit, unitOf(q), ok, sec);
  bump(st.era, q.era, ok, sec);
  bump(st.region, q.region, ok, sec);
  bump(st.format, q.format, ok, sec);
  save(LS.stats, st);

  const qs = load(LS.qstate, {});
  const s = (qs[q.id] ||= { n: 0, c: 0, box: 0, due: null, last: null, lastOk: null });
  const today = dayStr();
  s.n++; if (ok) s.c++;
  if (!ok) s.box = 0;
  else if (sec <= TARGET_SEC) s.box = Math.min(s.box + 1, INTERVALS.length - 1);
  else s.box = Math.max(s.box, 1); // 正解でも時間超過なら間隔を伸ばさない
  s.due = addDays(today, ok ? INTERVALS[s.box] : 1);
  s.last = today; s.lastOk = ok;
  save(LS.qstate, qs);
}

// ---------- 出題セットの作成 ----------
function buildDaily(n = DAILY_N) {
  const st = load(LS.stats, emptyStats());
  const qs = load(LS.qstate, {});
  const today = dayStr();
  const qAcc = (q) => smoothAcc(qs[q.id]);

  const due = Q.filter((q) => qs[q.id] && qs[q.id].due <= today);
  const fresh = Q.filter((q) => !qs[q.id]);
  const rest = Q.filter((q) => qs[q.id] && qs[q.id].due > today);

  // 復習：期限が来た問題。間違えた問題・苦手単元ほど優先
  const reviewN = Math.min(due.length, fresh.length ? Math.min(REVIEW_MAX, n) : n);
  const review = weightedPick(due, (q) => 0.2 + (1 - qAcc(q)) + weakness(q, st) + (qs[q.id].lastOk ? 0 : 1), reviewN);
  // 新規：苦手単元ほど優先
  const newer = weightedPick(fresh, (q) => 0.15 + weakness(q, st) * 2, n - review.length);
  let picked = [...review, ...newer];
  // 足りなければ、まだ期限前の問題から弱いものを補充
  if (picked.length < n) {
    const left = [...due.filter((q) => !picked.includes(q)), ...rest];
    picked = picked.concat(weightedPick(left, (q) => 0.1 + (1 - qAcc(q)) + weakness(q, st), n - picked.length));
  }
  const reviewIds = new Set(review.map((q) => q.id));
  return shuffle(picked).map((q) => ({ id: q.id, review: reviewIds.has(q.id) || !!qs[q.id], order: choiceOrder(q) }));
}

function weakUnits(k = 3) {
  const st = load(LS.stats, emptyStats());
  return Object.entries(st.unit)
    .filter(([u]) => Q.some((q) => unitOf(q) === u))
    .sort((a, b) => smoothAcc(a[1]) - smoothAcc(b[1]))
    .slice(0, k)
    .map(([u, s]) => ({ unit: u, ...s }));
}
function buildWeak(n = WEAK_N) {
  const st = load(LS.stats, emptyStats());
  const qs = load(LS.qstate, {});
  const units = weakUnits(3).map((w) => w.unit);
  let pool = units.length ? Q.filter((q) => units.includes(unitOf(q))) : [];
  let picked = weightedPick(pool, (q) => 0.2 + (1 - smoothAcc(qs[q.id])) + weakness(q, st), n);
  if (picked.length < n) {
    const others = Q.filter((q) => !picked.includes(q));
    picked = picked.concat(weightedPick(others, (q) => 0.1 + weakness(q, st) * 2 + (1 - smoothAcc(qs[q.id])), n - picked.length));
  }
  return shuffle(picked).map((q) => ({ id: q.id, review: !!qs[q.id], order: choiceOrder(q) }));
}

// 選択肢の並び（並べ替え・正誤組合せなど順序に意味がある問題は固定）
function choiceOrder(q) {
  const idx = q.choices.map((_, i) => i);
  const fixed = q.fixedOrder || q.format === "年代並べ替え" || q.format === "正誤組合せ";
  return fixed ? idx : shuffle(idx);
}

function newSession(kind) {
  const items = kind === "weak" ? buildWeak() : buildDaily();
  session = { kind, date: dayStr(), items, idx: 0, answers: [] };
  save(LS.session, session);
}

// ---------- 画面遷移 ----------
function show(view) {
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  const quiz = view === "quiz";
  document.body.classList.toggle("quizzing", quiz);
  $("quitBtn").classList.toggle("hidden", !quiz);
  if (view === "home") renderHome();
  if (view === "stats") renderStats();
  if (view === "reports") renderReports();
  window.scrollTo(0, 0);
}

function todayRuns() {
  const today = dayStr();
  return load(LS.history, []).filter((h) => h.date === today && h.kind === "today");
}

function studyStreak() {
  const days = new Set(load(LS.history, []).map((h) => h.date));
  let d = dayStr(), n = 0;
  if (!days.has(d)) d = addDays(d, -1); // 今日まだなら昨日から数える
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

function renderHome() {
  const today = dayStr();
  const [y, m, d] = today.split("-");
  $("todayLabel").textContent = `${y}年${+m}月${+d}日`;
  const runs = todayRuns();
  const active = session && session.idx < session.items.length ? session : null;
  const btn = $("startToday"), extra = $("extraToday");
  btn.disabled = !Q.length;
  extra.classList.add("hidden");

  if (active && active.kind === "today" && active.date === today) {
    $("todayInfo").textContent = `${active.idx} / ${active.items.length} 問 解答済み`;
    $("todayBar").style.width = `${(active.idx / active.items.length) * 100}%`;
    btn.textContent = "続きから";
  } else if (runs.length) {
    const last = runs[runs.length - 1];
    $("todayInfo").textContent = `完了！ ${last.correct} / ${last.total} 問正解（${pct(last.correct, last.total)}%）` + (runs.length > 1 ? `　今日${runs.length}セット目` : "");
    $("todayBar").style.width = "100%";
    btn.textContent = "結果を見る";
    extra.classList.remove("hidden");
  } else {
    const qs = load(LS.qstate, {});
    const dueN = Q.filter((q) => qs[q.id] && qs[q.id].due <= today).length;
    const freshN = Q.filter((q) => !qs[q.id]).length;
    $("todayInfo").textContent = `復習 ${Math.min(dueN, freshN ? REVIEW_MAX : DAILY_N)}問 ＋ 新規中心に出題（未出題 ${freshN}問）`;
    $("todayBar").style.width = "0";
    btn.textContent = "はじめる";
  }
  if (active && active.kind === "weak") {
    $("startWeak").textContent = `苦手単元演習の続き（${active.idx}/${active.items.length}）`;
  } else {
    $("startWeak").textContent = `苦手単元から${WEAK_N}問`;
  }

  const w = weakUnits(3);
  $("weakInfo").textContent = w.length
    ? "優先する単元：" + w.map((u) => `${u.unit} ${pct(u.c, u.n)}%`).join("、")
    : "まだ記録がありません。まずは今日の20問から。";

  const qs = load(LS.qstate, {});
  let n = 0, c = 0;
  Object.values(qs).forEach((s) => { n += s.n; c += s.c; });
  $("kTotal").textContent = n;
  $("kAcc").textContent = n ? `${pct(c, n)}%` : "–";
  $("kStreak").textContent = studyStreak();
}

// ---------- 出題 ----------
function currentQ() { return byId[session.items[session.idx].id]; }

function renderQuestion() {
  const item = session.items[session.idx];
  const q = byId[item.id];
  if (!q) { session.idx++; save(LS.session, session); return nextOrFinish(); } // 削除された問題はとばす
  $("qCount").textContent = `${session.idx + 1} / ${session.items.length}`;
  $("qTags").innerHTML =
    `<span class="tag fmt">${esc(q.format)}</span><span class="tag">${esc(q.era)}</span><span class="tag">${esc(q.region)}</span>` +
    (item.review ? `<span class="tag review">復習</span>` : "");
  $("qText").textContent = q.question;
  const src = $("qSource");
  if (q.source) { src.textContent = q.source; src.classList.remove("hidden"); } else src.classList.add("hidden");

  const box = $("choices");
  box.innerHTML = "";
  box.classList.toggle("grid6", q.format === "年代並べ替え");
  item.order.forEach((orig, pos) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "choice"; b.dataset.orig = orig;
    b.innerHTML = `<span class="no">${pos + 1}</span><span>${esc(q.choices[orig])}</span>`;
    b.addEventListener("click", () => answer(orig));
    box.appendChild(b);
  });
  $("feedback").classList.add("hidden");
  $("nextBtn").classList.add("hidden");
  startTimer();
}

function answer(orig) {
  if ($("nextBtn").classList.contains("hidden") === false) return; // 解答済み
  const q = currentQ();
  const sec = Math.round(stopTimer() / 100) / 10;
  const ok = orig === q.answer;
  recordAnswer(q, ok, sec);
  session.answers.push({ id: q.id, choice: orig, ok, sec });

  document.querySelectorAll("#choices .choice").forEach((b) => {
    const o = +b.dataset.orig;
    b.disabled = true;
    if (o === q.answer) b.classList.add("correct");
    else if (o === orig) b.classList.add("wrong");
    else b.classList.add("dim");
  });
  const pos = session.items[session.idx].order.indexOf(q.answer) + 1;
  const v = $("verdict");
  v.className = `verdict ${ok ? "ok" : "ng"}`;
  v.textContent = (ok ? "◯ 正解" : `✕ 不正解（正解は ${pos}）`) + `　${sec}秒` + (sec > TARGET_SEC ? "（目安超過）" : "");
  $("explain").textContent = q.explanation;
  $("feedback").classList.remove("hidden");
  const next = $("nextBtn");
  next.textContent = session.idx + 1 >= session.items.length ? "結果を見る" : "次へ";
  next.classList.remove("hidden");

  session.idx++;
  save(LS.session, session);
  $("feedback").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function nextOrFinish() {
  if (session.idx >= session.items.length) return finishSession();
  renderQuestion();
  window.scrollTo(0, 0);
}

function finishSession() {
  stopTimer();
  const a = session.answers;
  const run = {
    kind: session.kind, date: session.date, at: Date.now(),
    total: a.length, correct: a.filter((x) => x.ok).length,
    sec: Math.round(a.reduce((s, x) => s + x.sec, 0)),
    over: a.filter((x) => x.sec > TARGET_SEC).length,
    answers: a,
  };
  const hist = load(LS.history, []);
  hist.push(run);
  save(LS.history, hist.slice(-200));
  localStorage.removeItem(LS.session);
  session = null;
  renderResult(run);
}

function renderResult(run) {
  $("rTitle").textContent = run.kind === "weak" ? "苦手単元演習の結果" : "今日の20問の結果";
  $("rScore").textContent = run.correct;
  $("rOf").textContent = `/${run.total}`;
  const avg = run.total ? Math.round(run.sec / run.total) : 0;
  $("rSub").textContent = `正答率 ${pct(run.correct, run.total)}%　平均 ${avg}秒/問　目安超過 ${run.over}問`;
  $("rList").innerHTML = run.answers.map((x) => {
    const q = byId[x.id];
    if (!q) return "";
    return `<li><details><summary><span class="mark ${x.ok ? "ok" : "ng"}">${x.ok ? "◯" : "✕"}</span>` +
      `<span class="stem">${esc(q.question.split("\n")[0])}</span><span class="sec">${x.sec}秒</span></summary>` +
      `<div class="ex">正解：${esc(q.choices[q.answer])}\n\n${esc(q.explanation)}</div></details></li>`;
  }).join("");
  $("rCopy").onclick = () => copyText(reportText(run));
  show("result");
}

// ---------- タイマー（40秒目安、超過も計測。画面を離れている間は止める） ----------
function startTimer() {
  cancelAnimationFrame(timer.raf);
  timer = { start: performance.now(), acc: 0, raf: 0, running: true };
  tick();
}
function elapsed() { return timer.acc + (timer.running ? performance.now() - timer.start : 0); }
function stopTimer() {
  const e = elapsed();
  timer.acc = e; timer.running = false;
  cancelAnimationFrame(timer.raf);
  return e;
}
function tick() {
  const s = elapsed() / 1000;
  const left = TARGET_SEC - s;
  const wrap = document.querySelector(".timer");
  wrap.classList.toggle("warn", left <= 10 && left > 0);
  wrap.classList.toggle("over", left <= 0);
  $("timerBar").style.transform = `scaleX(${Math.max(0, left / TARGET_SEC)})`;
  $("timerText").textContent = left > 0 ? `${Math.ceil(left)}秒` : `+${Math.floor(-left)}秒`;
  if (timer.running) timer.raf = requestAnimationFrame(tick);
}
document.addEventListener("visibilitychange", () => {
  if (!session || !$("view-quiz").classList.contains("active") || !$("nextBtn").classList.contains("hidden")) return;
  if (document.hidden && timer.running) { stopTimer(); }
  else if (!document.hidden && !timer.running) { timer.start = performance.now(); timer.running = true; tick(); }
});

// ---------- 成績画面 ----------
function barsHTML(map, order) {
  let rows = Object.entries(map);
  if (!rows.length) return `<p class="empty">まだ記録がありません</p>`;
  rows = order ? rows.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])) : rows.sort((a, b) => smoothAcc(a[1]) - smoothAcc(b[1]));
  return rows.map(([k, s]) => {
    const p = pct(s.c, s.n);
    const cls = p < 50 ? "low" : p < 75 ? "mid" : "";
    return `<div class="b ${cls}"><span class="nm">${esc(k)}</span><span class="vl">${p}%（${s.c}/${s.n}）平均${Math.round(s.t / s.n)}秒</span><span class="tr"><i style="width:${p}%"></i></span></div>`;
  }).join("");
}
const ERA_ORDER = ["古代", "中世", "近世", "近代", "現代"];
function renderStats() {
  const st = load(LS.stats, emptyStats());
  $("unitTable").innerHTML = barsHTML(st.unit);
  $("eraTable").innerHTML = barsHTML(st.era, ERA_ORDER);
  $("regionTable").innerHTML = barsHTML(st.region);
  $("formatTable").innerHTML = barsHTML(st.format, ["4択", "年代並べ替え", "正誤組合せ", "史料読解"]);
  const hist = load(LS.history, []).slice(-10).reverse();
  $("historyList").innerHTML = hist.length
    ? hist.map((h) => `<li><span>${esc(h.date)} ${h.kind === "weak" ? "苦手演習" : "今日の20問"}</span><b>${h.correct}/${h.total}（${pct(h.correct, h.total)}%）</b></li>`).join("")
    : `<li class="muted">まだ記録がありません</li>`;
}

function reportText(run) {
  const st = load(LS.stats, emptyStats());
  const qs = load(LS.qstate, {});
  let n = 0, c = 0;
  Object.values(qs).forEach((s) => { n += s.n; c += s.c; });
  const lines = [`【共テ世界史 演習記録】${dayStr()}`];
  if (run) {
    const label = run.kind === "weak" ? "苦手単元演習" : "今日の20問";
    lines.push(`${label}：${run.correct}/${run.total}問正解（${pct(run.correct, run.total)}%）平均${run.total ? Math.round(run.sec / run.total) : 0}秒/問・目安超過${run.over}問`);
    const miss = run.answers.filter((x) => !x.ok).map((x) => x.id);
    if (miss.length) lines.push(`間違えた問題：${miss.join(", ")}`);
  }
  lines.push(`累計：${n}問　正答率${n ? pct(c, n) : 0}%　連続学習${studyStreak()}日`);
  const units = Object.entries(st.unit).sort((a, b) => smoothAcc(a[1]) - smoothAcc(b[1]));
  if (units.length) {
    lines.push("単元別正答率（低い順）：");
    units.forEach(([u, s]) => lines.push(`・${u} ${pct(s.c, s.n)}%（${s.c}/${s.n}）`));
  }
  const fm = Object.entries(st.format);
  if (fm.length) lines.push("形式別：" + fm.map(([f, s]) => `${f}${pct(s.c, s.n)}%`).join("／"));
  return lines.join("\n");
}

// ---------- 誤り報告 ----------
let reportTarget = null;
function openReport() {
  if (!session) return;
  // 解答後は session.idx が進んでいるので直前の問題を対象にする
  const answered = !$("nextBtn").classList.contains("hidden");
  const item = session.items[answered ? session.idx - 1 : session.idx];
  reportTarget = item && byId[item.id];
  if (!reportTarget) return;
  $("repTarget").textContent = `${reportTarget.id}（${reportTarget.format}・${unitOf(reportTarget)}）${reportTarget.question.split("\n")[0].slice(0, 40)}…`;
  $("repKind").selectedIndex = 0;
  $("repText").value = "";
  pauseForDialog(true);
  $("reportDlg").showModal();
}
function pauseForDialog(on) {
  if (!$("nextBtn").classList.contains("hidden")) return; // 解答後はタイマー停止済み
  if (on && timer.running) stopTimer();
  if (!on && !timer.running) { timer.start = performance.now(); timer.running = true; tick(); }
}
$("reportDlg").addEventListener("close", () => {
  if ($("reportDlg").returnValue === "ok" && reportTarget) {
    const reps = load(LS.reports, []);
    reps.push({ id: reportTarget.id, kind: $("repKind").value, text: $("repText").value.trim(), at: new Date().toISOString(), question: reportTarget.question.split("\n")[0].slice(0, 60) });
    save(LS.reports, reps);
    toast("報告を端末内に記録しました");
    updateBadge();
  }
  pauseForDialog(false);
});

function renderReports() {
  const reps = load(LS.reports, []);
  $("reportList").innerHTML = reps.length
    ? reps.map((r, i) => `<li><div><b>${esc(r.id)}</b>　${esc(r.kind)}</div>` +
        (r.text ? `<div>${esc(r.text)}</div>` : "") +
        `<div class="meta">${esc(new Date(r.at).toLocaleString("ja-JP"))}　${esc(r.question)}</div>` +
        `<button class="ghost del" data-i="${i}" type="button">削除</button></li>`).join("")
    : `<li class="muted">報告はまだありません。問題画面の「⚑ 問題の誤りを報告」から記録できます。</li>`;
  $("reportList").querySelectorAll(".del").forEach((b) => b.addEventListener("click", () => {
    const r = load(LS.reports, []); r.splice(+b.dataset.i, 1); save(LS.reports, r); renderReports(); updateBadge();
  }));
}
function reportsText() {
  const reps = load(LS.reports, []);
  if (!reps.length) return "";
  return [`【共テ世界史 問題の誤り報告】${dayStr()}（${reps.length}件）`,
    ...reps.map((r) => `・${r.id}［${r.kind}］${r.text || "（コメントなし）"}　／${r.question}　(${r.at.slice(0, 10)})`)].join("\n");
}
function updateBadge() {
  const n = load(LS.reports, []).length;
  const b = $("repBadge");
  b.textContent = n; b.classList.toggle("hidden", !n);
}

// ---------- イベント ----------
$("startToday").addEventListener("click", () => {
  const today = dayStr();
  if (session && session.kind === "today" && session.date === today && session.idx < session.items.length) return resume();
  const runs = todayRuns();
  if (runs.length && !(session && session.kind === "today")) return renderResult(runs[runs.length - 1]);
  newSession("today"); resume();
});
$("extraToday").addEventListener("click", () => { newSession("today"); resume(); });
$("startWeak").addEventListener("click", () => {
  if (session && session.kind === "weak" && session.idx < session.items.length) return resume();
  newSession("weak"); resume();
});
function resume() {
  show("quiz");
  if (session.idx >= session.items.length) return finishSession();
  renderQuestion();
}
$("nextBtn").addEventListener("click", nextOrFinish);
$("reportBtn").addEventListener("click", openReport);
$("quitBtn").addEventListener("click", () => {
  // 解答前の問題は次回もう一度出る。途中経過は保存済み
  stopTimer();
  show("home");
  toast("途中経過を保存しました");
});
$("rHome").addEventListener("click", () => show("home"));
$("sCopy").addEventListener("click", () => {
  const last = load(LS.history, []).slice(-1)[0];
  copyText(reportText(last && last.date === dayStr() ? last : null));
});
$("sReset").addEventListener("click", () => {
  if (!confirm("正答率・復習予定・履歴をすべて消去します。よろしいですか？（誤り報告は残ります）")) return;
  [LS.qstate, LS.stats, LS.session, LS.history].forEach((k) => localStorage.removeItem(k));
  session = null; renderStats(); toast("リセットしました");
});
$("repCopy").addEventListener("click", () => {
  const t = reportsText();
  if (!t) return toast("報告はまだありません");
  copyText(t);
});
$("repClear").addEventListener("click", () => {
  if (!load(LS.reports, []).length) return;
  if (!confirm("誤り報告をすべて削除します。よろしいですか？")) return;
  localStorage.removeItem(LS.reports); renderReports(); updateBadge();
});
document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));

// ---------- 起動 ----------
function validate(list) {
  const formats = ["4択", "年代並べ替え", "正誤組合せ", "史料読解"];
  const ids = new Set();
  return list.filter((q) => {
    const bad = !q.id || ids.has(q.id) || !q.era || !q.region || !formats.includes(q.format) || !q.question ||
      !Array.isArray(q.choices) || q.choices.length < 2 || !Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.choices.length || !q.explanation;
    if (bad) console.warn("questions.json の形式に誤りがある問題をスキップ:", q.id || q);
    else ids.add(q.id);
    return !bad;
  });
}

(async function init() {
  try {
    const res = await fetch("questions.json", { cache: "no-cache" });
    const data = await res.json();
    Q = validate(Array.isArray(data) ? data : data.questions);
    byId = Object.fromEntries(Q.map((q) => [q.id, q]));
  } catch (e) {
    $("todayInfo").textContent = "問題を読み込めませんでした。通信状況を確認して再読み込みしてください。";
    console.error(e);
    return;
  }
  session = load(LS.session, null);
  if (session && (!Array.isArray(session.items) || session.idx >= session.items.length)) session = null;
  updateBadge();
  show("home");
})();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
