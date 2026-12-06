// 日本人の食事摂取基準（2025年版）成人（18歳以上）の値
// 出典: 厚生労働省「日本人の食事摂取基準（2025年版）」策定検討会報告書
//   https://www.mhlw.go.jp/stf/newpage_44138.html
// ※数値は報告書付録表を転記したもの。利用前に原典と照合してください。
//
// 指標の定義（総論より要約）
//   EAR 推定平均必要量: 集団の約半数が必要量を満たす量
//   RDA 推奨量        : 集団の約97〜98%が必要量を満たす量
//   AI  目安量        : EARが算定できない場合の、十分と推定される量
//   UL  耐容上限量    : 習慣的にこれ以上摂ると健康障害のリスクが高まる上限
//   DG  目標量        : 生活習慣病の発症予防のための目標

const AGE_GROUPS = ["18-29", "30-49", "50-64", "65-74", "75+"];

function ageGroupIndex(age) {
  if (age < 30) return 0;
  if (age < 50) return 1;
  if (age < 65) return 2;
  if (age < 75) return 3;
  return 4;
}

// 各配列は AGE_GROUPS の順。単一値は全年齢共通。
// ulScope: "total"=食事＋サプリ全体 / "supp"=サプリ・強化食品由来のみに適用
const NUTRIENTS = [
  // ---- エネルギー・三大栄養素 ----
  { key: "energy", name: "エネルギー", unit: "kcal", group: "エネルギー",
    m: { EER: [2600, 2750, 2650, 2350, 2250] },
    f: { EER: [1950, 2050, 1950, 1850, 1750] } },
  { key: "protein", name: "たんぱく質", unit: "g", group: "エネルギー産生栄養素",
    m: { EAR: [50, 50, 50, 50, 50], RDA: [65, 65, 65, 60, 60], DGpct: [[13,20],[13,20],[14,20],[15,20],[15,20]] },
    f: { EAR: [40, 40, 40, 40, 40], RDA: [50, 50, 50, 50, 50], DGpct: [[13,20],[13,20],[14,20],[15,20],[15,20]] },
    kcalPerG: 4 },
  { key: "fat", name: "脂質", unit: "g", group: "エネルギー産生栄養素",
    m: { DGpct: [20, 30] }, f: { DGpct: [20, 30] }, kcalPerG: 9 },
  { key: "sfa", name: "飽和脂肪酸", unit: "g", group: "エネルギー産生栄養素",
    m: { DGpctMax: 7 }, f: { DGpctMax: 7 }, kcalPerG: 9 },
  { key: "n6", name: "n-6系脂肪酸", unit: "g", group: "エネルギー産生栄養素",
    m: { AI: [12, 11, 11, 10, 9] }, f: { AI: [9, 9, 9, 9, 8] } },
  { key: "n3", name: "n-3系脂肪酸", unit: "g", group: "エネルギー産生栄養素",
    m: { AI: [2.2, 2.2, 2.3, 2.3, 2.3] }, f: { AI: [1.7, 1.7, 1.9, 2.0, 2.0] } },
  { key: "carb", name: "炭水化物", unit: "g", group: "エネルギー産生栄養素",
    m: { DGpct: [50, 65] }, f: { DGpct: [50, 65] }, kcalPerG: 4 },
  { key: "fiber", name: "食物繊維", unit: "g", group: "エネルギー産生栄養素",
    m: { DGmin: [20, 22, 22, 21, 20] }, f: { DGmin: [18, 18, 18, 18, 17] } },

  // ---- 脂溶性ビタミン ----
  { key: "vitA", name: "ビタミンA", unit: "μgRAE", group: "脂溶性ビタミン",
    m: { EAR: [600, 650, 650, 600, 550], RDA: [850, 900, 900, 850, 800], UL: 2700 },
    f: { EAR: [450, 500, 500, 500, 450], RDA: [650, 700, 700, 700, 650], UL: 2700 },
    ulScope: "total", ulNote: "ULはプロビタミンAカロテノイドを含まない" },
  { key: "vitD", name: "ビタミンD", unit: "μg", group: "脂溶性ビタミン",
    m: { AI: 9.0, UL: 100 }, f: { AI: 9.0, UL: 100 }, ulScope: "total" },
  { key: "vitE", name: "ビタミンE", unit: "mg", group: "脂溶性ビタミン",
    m: { AI: [6.5, 6.5, 6.5, 7.5, 7.0], UL: 800 },
    f: { AI: [5.0, 6.0, 6.0, 7.0, 6.0], UL: [650, 700, 700, 700, 650] }, ulScope: "total" },
  { key: "vitK", name: "ビタミンK", unit: "μg", group: "脂溶性ビタミン",
    m: { AI: 150 }, f: { AI: 150 } },

  // ---- 水溶性ビタミン ----
  { key: "b1", name: "ビタミンB1", unit: "mg", group: "水溶性ビタミン",
    m: { EAR: [0.8, 0.8, 0.8, 0.7, 0.7], RDA: [1.1, 1.2, 1.1, 1.0, 1.0] },
    f: { EAR: [0.6, 0.6, 0.6, 0.6, 0.5], RDA: [0.8, 0.9, 0.8, 0.8, 0.7] } },
  { key: "b2", name: "ビタミンB2", unit: "mg", group: "水溶性ビタミン",
    m: { EAR: [1.3, 1.4, 1.3, 1.2, 1.1], RDA: [1.6, 1.7, 1.6, 1.4, 1.4] },
    f: { EAR: [1.0, 1.0, 1.0, 0.9, 0.9], RDA: [1.2, 1.2, 1.2, 1.1, 1.1] } },
  { key: "niacin", name: "ナイアシン", unit: "mgNE", group: "水溶性ビタミン",
    m: { EAR: [13, 13, 13, 11, 11], RDA: [15, 16, 15, 14, 13], UL: [300, 350, 350, 300, 300] },
    f: { EAR: [9, 10, 9, 9, 8], RDA: [11, 12, 11, 11, 10], UL: [250, 250, 250, 250, 250] },
    ulScope: "supp", ulNote: "ULは強化食品・サプリ由来（ニコチンアミド）に適用" },
  { key: "b6", name: "ビタミンB6", unit: "mg", group: "水溶性ビタミン",
    m: { EAR: [1.2, 1.2, 1.2, 1.2, 1.2], RDA: [1.5, 1.5, 1.5, 1.4, 1.4], UL: [55, 60, 60, 55, 50] },
    f: { EAR: [1.0, 1.0, 1.0, 1.0, 1.0], RDA: [1.2, 1.2, 1.2, 1.2, 1.2], UL: [45, 45, 45, 45, 40] },
    ulScope: "supp", ulNote: "ULはピリドキシン（サプリ等）に適用" },
  { key: "b12", name: "ビタミンB12", unit: "μg", group: "水溶性ビタミン",
    m: { AI: 4.0 }, f: { AI: 4.0 } },
  { key: "folate", name: "葉酸", unit: "μg", group: "水溶性ビタミン",
    m: { EAR: 200, RDA: 240, UL: [900, 1000, 1000, 900, 900] },
    f: { EAR: 200, RDA: 240, UL: [900, 1000, 1000, 900, 900] },
    ulScope: "supp", ulNote: "ULはサプリ・強化食品由来の葉酸に適用" },
  { key: "panto", name: "パントテン酸", unit: "mg", group: "水溶性ビタミン",
    m: { AI: 6 }, f: { AI: 5 } },
  { key: "biotin", name: "ビオチン", unit: "μg", group: "水溶性ビタミン",
    m: { AI: 50 }, f: { AI: 50 } },
  { key: "vitC", name: "ビタミンC", unit: "mg", group: "水溶性ビタミン",
    m: { EAR: 80, RDA: 100 }, f: { EAR: 80, RDA: 100 } },

  // ---- 多量ミネラル ----
  { key: "salt", name: "食塩相当量", unit: "g", group: "多量ミネラル",
    m: { DGmax: 7.5 }, f: { DGmax: 6.5 } },
  { key: "K", name: "カリウム", unit: "mg", group: "多量ミネラル",
    m: { AI: 2500, DGmin: 3000 }, f: { AI: 2000, DGmin: 2600 } },
  { key: "Ca", name: "カルシウム", unit: "mg", group: "多量ミネラル",
    m: { EAR: [650, 650, 600, 600, 600], RDA: [800, 750, 750, 750, 700], UL: 2500 },
    f: { EAR: [550, 550, 550, 550, 500], RDA: [650, 650, 650, 650, 600], UL: 2500 }, ulScope: "total" },
  { key: "Mg", name: "マグネシウム", unit: "mg", group: "多量ミネラル",
    m: { EAR: [280, 320, 310, 290, 270], RDA: [340, 380, 370, 350, 330], UL: 350 },
    f: { EAR: [230, 240, 240, 240, 220], RDA: [280, 290, 290, 280, 270], UL: 350 },
    ulScope: "supp", ulNote: "ULは通常の食品以外（サプリ等）からの摂取に適用" },
  { key: "P", name: "リン", unit: "mg", group: "多量ミネラル",
    m: { AI: 1000, UL: 3000 }, f: { AI: 800, UL: 3000 }, ulScope: "total" },

  // ---- 微量ミネラル ----
  { key: "Fe", name: "鉄", unit: "mg", group: "微量ミネラル",
    m: { EAR: [5.5, 6.0, 6.0, 5.5, 5.5], RDA: [7.0, 7.5, 7.0, 7.0, 6.5] },
    f: { EAR: [5.0, 5.0, 5.0, 5.0, 4.5], RDA: [6.0, 6.0, 6.0, 6.0, 5.5] },
    fMenses: { EAR: [7.0, 7.5, 7.5, null, null], RDA: [10.0, 10.5, 10.5, null, null] } },
  { key: "Zn", name: "亜鉛", unit: "mg", group: "微量ミネラル",
    m: { EAR: [7.5, 8.0, 8.0, 7.5, 7.5], RDA: [9.0, 9.5, 9.5, 9.0, 9.0], UL: [40, 45, 45, 45, 40] },
    f: { EAR: [6.0, 6.5, 6.5, 6.5, 6.0], RDA: [7.5, 8.0, 8.0, 7.5, 7.0], UL: 35 }, ulScope: "total" },
  { key: "Cu", name: "銅", unit: "mg", group: "微量ミネラル",
    m: { EAR: [0.7, 0.8, 0.7, 0.7, 0.7], RDA: [0.8, 0.9, 0.9, 0.8, 0.8], UL: 7 },
    f: { EAR: 0.6, RDA: 0.7, UL: 7 }, ulScope: "total" },
  { key: "Mn", name: "マンガン", unit: "mg", group: "微量ミネラル",
    m: { AI: 3.5, UL: 11 }, f: { AI: 3.0, UL: 11 }, ulScope: "total" },
  { key: "I", name: "ヨウ素", unit: "μg", group: "微量ミネラル",
    m: { EAR: 100, RDA: 140, UL: 3000 }, f: { EAR: 100, RDA: 140, UL: 3000 }, ulScope: "total" },
  { key: "Se", name: "セレン", unit: "μg", group: "微量ミネラル",
    m: { EAR: 25, RDA: [30, 35, 30, 30, 30], UL: [400, 450, 450, 450, 400] },
    f: { EAR: 20, RDA: 25, UL: 350 }, ulScope: "total" },
  { key: "Cr", name: "クロム", unit: "μg", group: "微量ミネラル",
    m: { AI: 10, UL: 500 }, f: { AI: 10, UL: 500 }, ulScope: "total" },
  { key: "Mo", name: "モリブデン", unit: "μg", group: "微量ミネラル",
    m: { EAR: [20, 25, 25, 20, 20], RDA: [30, 30, 30, 30, 25], UL: 600 },
    f: { EAR: 20, RDA: 25, UL: 500 }, ulScope: "total" },
];

// 身体活動レベル（ふつう=表の値）に対する概算倍率
const PAL_FACTOR = { low: 0.86, normal: 1.0, high: 1.14 };

// プロフィールに応じた基準値を返す
function getRefs(profile) {
  const i = ageGroupIndex(profile.age);
  const sex = profile.sex === "f" ? "f" : "m";
  // 長さ5の配列＝年齢区分別、それ以外（[下限,上限]など）はそのまま
  const pick = (v) => (Array.isArray(v) && v.length === AGE_GROUPS.length) ? v[i] : v;
  const out = {};
  for (const n of NUTRIENTS) {
    let src = { ...n[sex] };
    if (n.key === "Fe" && sex === "f" && profile.menses && n.fMenses.RDA[i] != null) {
      src = { EAR: n.fMenses.EAR, RDA: n.fMenses.RDA };
    }
    const r = {};
    for (const k of Object.keys(src)) r[k] = pick(src[k]);
    if (n.key === "energy") r.EER = Math.round(r.EER * (PAL_FACTOR[profile.pal] || 1));
    out[n.key] = r;
  }
  return out;
}
