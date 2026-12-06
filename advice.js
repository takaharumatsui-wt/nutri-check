// 摂取量の判定と、不足時のサプリ推奨・過剰時の対策
// 判定は食事摂取基準（2025年版）総論の「個人の食事改善を目的とした評価」の考え方に沿った簡易版。
// 食事摂取基準は「習慣的な摂取量」を対象とするため、1日分ではなく7日平均での判断を推奨。

const STATUS = {
  LOW_HIGH: { label: "不足の可能性 高", cls: "bad", kind: "low" },
  LOW: { label: "不足の可能性", cls: "warn", kind: "low" },
  BELOW_AI: { label: "目安量未満", cls: "warn", kind: "low" },
  BELOW_DG: { label: "目標量未達", cls: "warn", kind: "low" },
  OK: { label: "充足", cls: "ok", kind: "ok" },
  OVER_UL: { label: "耐容上限量超え", cls: "bad", kind: "high" },
  OVER_DG: { label: "目標量超え", cls: "warn", kind: "high" },
  HIGH: { label: "多め", cls: "warn", kind: "high" },
  INFO: { label: "参考", cls: "info", kind: "ok" },
};

// 1栄養素の判定。 totals: 全栄養素の摂取量（%エネルギー計算用）
function evaluate(n, intake, ref, totals) {
  const res = { key: n.key, intake, status: STATUS.OK, target: null, targetLabel: "", pct: null, note: "" };
  const energy = totals.energy || 0;

  if (n.key === "energy") {
    res.target = ref.EER; res.targetLabel = `推定必要量 ${fmt(ref.EER)}`;
    const r = intake / ref.EER;
    if (r < 0.9) res.status = STATUS.LOW;
    else if (r > 1.1) res.status = STATUS.HIGH;
    res.note = "体重の増減で過不足を判断するのが基本です";
    return res;
  }

  // %エネルギーで評価する栄養素
  if (ref.DGpct || ref.DGpctMax) {
    const pctE = energy > 0 ? (intake * n.kcalPerG / energy) * 100 : 0;
    res.pct = pctE;
    if (ref.DGpctMax) {
      res.targetLabel = `目標量 ${ref.DGpctMax}%E以下`;
      res.target = energy * ref.DGpctMax / 100 / n.kcalPerG;
      if (pctE > ref.DGpctMax) res.status = STATUS.OVER_DG;
    } else {
      const [lo, hi] = ref.DGpct;
      res.targetLabel = `目標量 ${lo}〜${hi}%E`;
      res.target = energy * lo / 100 / n.kcalPerG;
      if (pctE < lo) res.status = STATUS.BELOW_DG;
      if (pctE > hi) res.status = STATUS.OVER_DG;
    }
  }

  if (ref.RDA != null) {
    res.target = ref.RDA; res.targetLabel = `推奨量 ${fmt(ref.RDA)}`;
    // 推奨量での不足判定を%エネルギー判定より優先（充足なら%E判定の結果を残す）
    if (intake < ref.EAR) res.status = STATUS.LOW_HIGH;
    else if (intake < ref.RDA) res.status = STATUS.LOW;
  } else if (ref.AI != null) {
    res.target = ref.AI; res.targetLabel = `目安量 ${fmt(ref.AI)}`;
    if (intake < ref.AI) res.status = STATUS.BELOW_AI;
  }

  if (ref.DGmin != null) {
    // カリウムなど：AIを満たしていても目標量未満なら表示
    if (intake < ref.DGmin && res.status.kind !== "low") res.status = STATUS.BELOW_DG;
    if (ref.AI == null) { res.target = ref.DGmin; res.targetLabel = `目標量 ${fmt(ref.DGmin)}以上`; }
    else res.targetLabel += ` / 目標量 ${fmt(ref.DGmin)}以上`;
  }
  if (ref.DGmax != null) {
    res.target = ref.DGmax; res.targetLabel = `目標量 ${fmt(ref.DGmax)}未満`;
    if (intake >= ref.DGmax) res.status = STATUS.OVER_DG;
  }

  if (ref.UL != null) {
    res.ul = ref.UL;
    if (intake > ref.UL) {
      if (n.ulScope === "total") res.status = STATUS.OVER_UL;
      else res.note = `${n.ulNote}。食事由来のみの推定値なので上限超えとは判定しません`;
    }
  }
  return res;
}

function fmt(v) {
  if (v == null || isNaN(v)) return "-";
  if (v >= 100) return Math.round(v).toLocaleString();
  if (v >= 10) return (Math.round(v * 10) / 10).toString();
  return (Math.round(v * 100) / 100).toString();
}

// ---- 不足時：サプリと食品の提案 ----
const SUPPLEMENT_ADVICE = {
  energy: { supp: "サプリ不要。食事量（主食・主菜）を増やす", food: "ご飯・パン・麺、肉・魚・卵" },
  protein: { supp: "プロテインパウダー（ホエイ/ソイ）1回15〜20g程度", food: "肉・魚・卵・大豆製品・乳製品", caution: "腎機能に不安がある場合は医師に相談" },
  fat: { supp: "サプリ不要", food: "植物油・ナッツ・魚" },
  carb: { supp: "サプリ不要", food: "主食（ご飯・パン・麺）・芋類・果物" },
  n6: { supp: "通常サプリ不要", food: "大豆油・ごま・ナッツ" },
  n3: { supp: "EPA/DHA（フィッシュオイル）、えごま油・あまに油", food: "青魚（さば・いわし・さんま・鮭）", caution: "抗血栓薬を服用中は医師・薬剤師に相談" },
  fiber: { supp: "難消化性デキストリン、サイリウム（オオバコ）", food: "野菜・きのこ・海藻・豆・全粒穀物", caution: "サプリは水分と一緒に。少量から" },
  vitA: { supp: "β-カロテン型のマルチビタミン（レチノール型の高用量は避ける）", food: "にんじん・かぼちゃ・ほうれん草・卵", caution: "妊娠中・妊娠希望時はレチノール型サプリを避ける" },
  vitD: { supp: "ビタミンD3 1日10〜25μg程度", food: "鮭・さば・いわし・きのこ類、適度な日光浴", caution: "耐容上限量100μg/日を超えない" },
  vitE: { supp: "ビタミンE（天然型d-α-トコフェロール）", food: "ナッツ・植物油・かぼちゃ・アボカド" },
  vitK: { supp: "通常は食事で十分（サプリは原則不要）", food: "納豆・緑黄色野菜", caution: "ワルファリン服用中はサプリ・納豆を避け医師に相談" },
  b1: { supp: "ビタミンB群（Bコンプレックス）", food: "豚肉・玄米・大豆・うなぎ" },
  b2: { supp: "ビタミンB群（Bコンプレックス）", food: "レバー・卵・納豆・乳製品" },
  niacin: { supp: "ビタミンB群（Bコンプレックス）", food: "魚（かつお・まぐろ）・鶏むね肉・きのこ" },
  b6: { supp: "ビタミンB群（Bコンプレックス）", food: "魚・鶏肉・バナナ・じゃがいも" },
  b12: { supp: "ビタミンB12（メチルコバラミン）またはB群", food: "貝類・魚・レバー・卵・乳製品", caution: "菜食中心・高齢者・胃薬常用者は不足しやすい" },
  folate: { supp: "葉酸サプリ（1日240〜400μg程度）", food: "ほうれん草・ブロッコリー・枝豆・納豆", caution: "妊娠を計画中の女性は食事に加えサプリで400μg/日が推奨されている" },
  panto: { supp: "ビタミンB群（Bコンプレックス）", food: "レバー・鶏肉・納豆・きのこ" },
  biotin: { supp: "ビタミンB群（Bコンプレックス）", food: "卵・ナッツ・レバー・大豆" },
  vitC: { supp: "ビタミンC 1日100〜500mg程度", food: "果物（柑橘・キウイ）・ブロッコリー・ピーマン" },
  K: { supp: "サプリは推奨しない（食事で補う）", food: "野菜・果物・芋類・海藻・豆", caution: "腎機能低下時は摂取制限が必要な場合あり。医師に相談" },
  Ca: { supp: "カルシウム（またはCa/Mg）1回500mg以下に分けて", food: "牛乳・ヨーグルト・小魚・小松菜・豆腐", caution: "食事とサプリ合計で2,500mg/日を超えない" },
  Mg: { supp: "マグネシウム（サプリ由来は350mg/日まで）", food: "海藻・ナッツ・大豆・玄米", caution: "下痢が出たら減量。腎機能低下時は医師に相談" },
  P: { supp: "通常サプリ不要", food: "（不足はまれ）" },
  Fe: { supp: "鉄（ヘム鉄など）1日5〜10mg程度", food: "赤身肉・レバー・あさり・小松菜（ビタミンCと一緒に）", caution: "貧血症状がある場合は自己判断せず受診を。過剰摂取に注意" },
  Zn: { supp: "亜鉛 1日5〜15mg程度", food: "牡蠣・牛肉・豚レバー・卵", caution: "長期の高用量は銅欠乏を招くため注意" },
  Cu: { supp: "通常はマルチミネラルで十分", food: "ナッツ・ココア・えび・レバー" },
  Mn: { supp: "通常サプリ不要", food: "玄米・お茶・ナッツ・大豆" },
  I: { supp: "通常サプリ不要", food: "海藻（わかめ・のり）", caution: "日本の食事では過剰の方が多い" },
  Se: { supp: "通常はマルチミネラルで十分", food: "魚介類・卵" },
  Cr: { supp: "通常サプリ不要", food: "（不足はまれ）" },
  Mo: { supp: "通常サプリ不要", food: "大豆・穀類" },
};

// ---- 過剰時：対策 ----
const EXCESS_ADVICE = {
  energy: ["主食を一口減らす・おかわりしない", "揚げ物や甘い飲料の頻度を見直す", "体重を週1回記録して増減を確認"],
  protein: ["主菜の量を見直し、野菜・主食とのバランスを取る", "プロテインを併用中なら量を減らす", "腎機能に不安がある場合は医師に相談"],
  fat: ["揚げ物→焼く・蒸す・煮る調理に", "ドレッシング・マヨネーズの量を控える"],
  sfa: ["肉の脂身・バラ肉・ベーコンを減らし、鶏むね・魚・大豆製品へ", "バター・生クリーム・洋菓子を控える", "加工肉（ソーセージ等）の頻度を下げる"],
  carb: ["主食を小盛りに、菜（おかず）を先に食べる", "清涼飲料・菓子パン・スイーツを控える"],
  salt: ["麺類・汁物のスープは残す", "醤油・ソースは「かける」より「つける」", "減塩調味料、酸味・香辛料・だしを活用", "漬物・加工食品・外食の頻度を減らす", "カリウムの多い野菜・果物を増やす"],
  vitA: ["レバー・うなぎの頻度を下げる", "レチノール型ビタミンAサプリをやめる", "妊娠中・妊娠希望時は特に注意"],
  vitD: ["ビタミンDサプリの量を見直す（食事のみで超えることはまれ）"],
  vitE: ["ビタミンEサプリの量を見直す"],
  Ca: ["カルシウムサプリ・強化食品を減らす", "マルチミネラルとの重複を確認"],
  P: ["加工食品・インスタント食品・清涼飲料（リン酸塩）を減らす", "腎機能に不安がある場合は医師に相談"],
  Zn: ["亜鉛サプリの量を見直す（銅欠乏のリスク）"],
  Cu: ["サプリの重複を確認"],
  Mn: ["サプリの重複を確認"],
  I: ["昆布（だし・とろろ昆布・昆布佃煮）の頻度・量を減らす", "昆布だしを鰹・煮干しだしに置き換える", "ヨウ素を含むうがい薬の常用に注意"],
  Se: ["セレンサプリの量を見直す"],
  Cr: ["クロムサプリの量を見直す"],
  Mo: ["サプリの重複を確認"],
};
