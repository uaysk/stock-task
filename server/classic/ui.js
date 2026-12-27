const KEY = "hj2_edits_v1";
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s == null ? "" : s).replace(
    /[&<>"']/g,
    (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m],
  );
const uid = () => "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = (n) => String(n).padStart(2, "0");
let marketToday = "",
  quoteDate = "";
const todayStr = () => marketToday || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const sd = (s) => (s && s.length >= 10 ? s.slice(2) : s || "");
const normMk = (m) => {
  m = String(m || "").trim();
  return /kospi|유가증권|코스피/i.test(m)
    ? "코스피"
    : /kosdaq|코스닥/i.test(m)
      ? "코스닥"
      : /konex|코넥스/i.test(m)
        ? "코넥스"
        : m;
};
const num = (v) => (v === null || v === undefined || v === "" || isNaN(v) ? null : Number(v));
const fmt = (n) => (n == null ? "-" : Number(n).toLocaleString("ko-KR"));
const OPS = [
  { id: "상", hex: "#2FD98A" },
  { id: "중", hex: "#F0A94E" },
  { id: "하", hex: "#FF5C72" },
];
const FLAGS = ["상장폐지", "거래중지", "감사부적격", "감사의견중지"];

let state = { companies: [] };
let edit = null,
  editIsNew = false,
  divEditing = null;
let tabOp = "전체",
  query = "",
  finMode = {},
  pending = [],
  limit = 100;

function toast(m) {
  const t = $("toast");
  t.textContent = m;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2200);
}
function openOv(id) {
  $(id).classList.add("open");
}
function closeOv(id) {
  if (id === "finOverlay") $("apiKey").value = "";
  $(id).classList.remove("open");
}
function askConfirm(msg) {
  return new Promise((res) => {
    $("cfMsg").textContent = msg;
    openOv("cfOverlay");
    $("cfOk").onclick = () => {
      closeOv("cfOverlay");
      res(true);
    };
    $("cfNo").onclick = () => {
      closeOv("cfOverlay");
      res(false);
    };
  });
}

/* ---------- 계산 ---------- */
function sortedFin(c) {
  return (c.financials || []).slice().sort((a, b) => a.year * 4 + a.quarter - (b.year * 4 + b.quarter));
}
function metrics(c) {
  if (c.summary && !c.customFinance)
    return { ...c.summary, latest: c.financials.at(-1) || c.summary.latest };
  const m = { per: null, pbr: null, roe: null, annDiv: null, niRatio: null, latest: null };
  const f = sortedFin(c);
  if (c.waiting) return m;
  if (!f.length) return m;
  m.latest = f[f.length - 1];
  const ttm = f.slice(-4).reduce((s, x) => s + x.net, 0);
  let shares = null;
  for (let i = f.length - 1; i >= 0; i--) {
    if (num(f[i].shares) > 0) {
      shares = f[i].shares;
      break;
    }
  }
  const ys = Object.keys(c.equityByYear || {})
    .map(Number)
    .sort((a, b) => a - b);
  const eq = ys.length ? num(c.equityByYear[ys[ys.length - 1]]) : null;
  const price = num(c.price);
  if (shares && price > 0) {
    const eps = (ttm * 1e8) / shares;
    if (eps > 0) m.per = price / eps;
    if (eq) {
      const b = (eq * 1e8) / shares;
      if (b > 0) m.pbr = price / b;
    }
  }
  if (eq) m.roe = (ttm / eq) * 100;
  const cy = new Date().getFullYear(),
    py = cy - 1;
  const pq = f.filter((x) => x.year === py),
    cq = f.filter((x) => x.year === cy);
  const dv = pq.filter((x) => num(x.div) !== null);
  if (dv.length) m.annDiv = dv.reduce((s, x) => s + x.div, 0);
  const ps = pq.reduce((s, x) => s + x.net, 0);
  if (cq.length && pq.length && ps !== 0) m.niRatio = (cq.reduce((s, x) => s + x.net, 0) / ps) * 100;
  return m;
}
function yearMap(f) {
  const y = {};
  f.forEach((x) => {
    if (!y[x.year]) y[x.year] = { op: 0, net: 0 };
    y[x.year].op += x.op;
    y[x.year].net += x.net;
  });
  return y;
}
function activeFlags(c) {
  const o = c.flags || {};
  return FLAGS.filter((k) => o[k] && o[k].checked).map((k) => ({
    flag: k,
    memo: (o[k].memo || "").trim(),
  }));
}
function latestMemo(c) {
  const m = (c.memos || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  return m.length ? m[m.length - 1] : null;
}
function schedule(c) {
  const today = new Date(todayStr() + "T00:00:00Z");
  const cy = today.getUTCFullYear(),
    ds = c.dividends || [],
    out = [];
  const hasCy = ds.some((d) => d.date.slice(0, 4) === String(cy));
  ds.forEach((d) => {
    const t = new Date(d.date + "T00:00:00Z");
    const diff = Math.round((t - today) / 864e5);
    if (diff >= 0) out.push({ c, date: d.date, amount: num(d.amount), diff, est: false });
  });
  if (!c.summary && !hasCy && ds.length) {
    const last = ds
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .pop();
    const p = cy + "-" + last.date.slice(5),
      t = new Date(p + "T00:00:00Z");
    if (!isNaN(t.getTime())) {
      const diff = Math.round((t - today) / 864e5);
      if (diff >= 0) out.push({ c, date: p, amount: num(last.amount), diff, est: true });
    }
  }
  return out.sort((a, b) => a.diff - b.diff);
}
function yieldText(amount, price) {
  const a = num(amount),
    p = num(price);
  return a !== null && p > 0 ? ((a / p) * 100).toFixed(2) + "%" : "";
}

/* ---------- 목록 ---------- */
function renderTabs() {
  const cs = state.companies;
  $("tabs").innerHTML = ["전체", "상", "중", "하", "미설정"]
    .map((t) => {
      const n = t === "전체" ? cs.length : cs.filter((c) => (c.opinion || "미설정") === t).length;
      const label = t === "상" || t === "중" || t === "하" ? "의견 " + t : t;
      return (
        '<div class="tab ' +
        (t === tabOp ? "active" : "") +
        '" data-click="setTab" data-arg="' +
        t +
        '">' +
        label +
        "(" +
        n +
        ")</div>"
      );
    })
    .join("");
}
function setTab(t) {
  tabOp = t;
  limit = 100;
  renderTabs();
  renderList();
}
function moreList() {
  limit += 100;
  renderList();
}
function onSearch() {
  limit = 100;
  query = $("searchInput").value.trim();
  $("searchClear").style.display = query ? "block" : "none";
  renderList();
}
function clearSearch() {
  $("searchInput").value = "";
  onSearch();
}
function cmpNull(a, b, dir) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return dir * (a - b);
}
function resetSearch() {
  $("dueSoon").setAttribute("aria-pressed", "false");
  $("yield3").setAttribute("aria-pressed", "false");
  $("sortSelect").value = "name";
  tabOp = "전체";
  renderTabs();
  clearSearch();
}
function searchText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s·,+.()-]/g, "");
}
function companyText(c) {
  const initials = String(c.name || "").replace(
    /[가-힣]/g,
    (x) => "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"[Math.floor((x.charCodeAt(0) - 44032) / 588)],
  );
  return searchText(
    [
      c.name,
      initials,
      c.code,
      c.market,
      c.sector,
      c.features,
      c.opinion,
      ...(c.memos || []).map((m) => m.memo),
    ].join("|"),
  );
}
function getList() {
  let l = state.companies.slice();
  if (tabOp !== "전체") l = l.filter((c) => (c.opinion || "미설정") === tabOp);
  const tokens = query.split(/\s+/).map(searchText).filter(Boolean);
  if (tokens.length)
    l = l.filter((c) => {
      const text = companyText(c);
      return tokens.every((t) => text.includes(t));
    });
  const soon = $("dueSoon").getAttribute("aria-pressed") === "true";
  const high = $("yield3").getAttribute("aria-pressed") === "true";
  const next = new Map();
  if (soon || $("sortSelect").value === "date") {
    const today = todayStr();
    for (const c of l) {
      let first = "";
      for (const d of c.dividends || [])
        if (d.date >= today && (!first || d.date < first)) first = d.date;
      if (first) next.set(c, Date.parse(first));
    }
    const end = Date.parse(today) + 30 * 864e5;
    if (soon) l = l.filter((c) => next.get(c) < end);
  }
  if (high) l = l.filter((c) => !c.customFinance && c.summary?.annDiv >= 3);
  $("resetSearch").hidden = !(
    soon ||
    high ||
    query ||
    tabOp !== "전체" ||
    $("sortSelect").value !== "name"
  );
  const M = new Map(l.map((c) => [c, metrics(c)]));
  const s = $("sortSelect").value,
    rank = { 상: 0, 중: 1, 하: 2 };
  const byName = (a, b) => a.name.localeCompare(b.name, "ko");
  if (s === "name") l.sort(byName);
  else if (s === "date")
    l.sort((a, b) => cmpNull(next.get(a) ?? null, next.get(b) ?? null, 1) || byName(a, b));
  else if (s === "opinion")
    l.sort(
      (a, b) =>
        (rank[a.opinion] != null ? rank[a.opinion] : 3) -
          (rank[b.opinion] != null ? rank[b.opinion] : 3) || byName(a, b),
    );
  else if (s === "niRatio") l.sort((a, b) => cmpNull(M.get(a).niRatio, M.get(b).niRatio, -1));
  else if (s === "pbr") l.sort((a, b) => cmpNull(M.get(a).pbr, M.get(b).pbr, 1));
  else if (s === "div") l.sort((a, b) => cmpNull(M.get(a).annDiv, M.get(b).annDiv, -1));
  else if (s === "finOld")
    l.sort((a, b) => {
      const sc = (c) => {
        const m = M.get(c).latest;
        return m ? m.year * 4 + m.quarter : -1e9;
      };
      return sc(a) - sc(b);
    });
  return { l, M };
}
function buildTable(items, extra) {
  const h = "<tr><th></th>" + items.map((i) => "<th>" + esc(i.label) + "</th>").join("") + "</tr>";
  const cls = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
  const r = (name, fn) => "<tr><td>" + name + "</td>" + items.map(fn).join("") + "</tr>";
  let b =
    r("영업이익(억)", (i) => '<td class="' + cls(i.op) + '">' + fmt(i.op) + "</td>") +
    r("당기순이익(억)", (i) => '<td class="' + cls(i.net) + '">' + fmt(i.net) + "</td>");
  if (extra) {
    b += r(
      "배당율",
      (i) => "<td>" + (num(i.div) !== null ? Number(i.div).toFixed(1) + "%" : "-") + "</td>",
    );
    b += r("발행주식수", (i) => "<td>" + (num(i.shares) !== null ? fmt(i.shares) : "-") + "</td>");
  }
  return (
    '<div class="tw"><table class="ft"><thead>' + h + "</thead><tbody>" + b + "</tbody></table></div>"
  );
}
function previewHtml(c, m) {
  const f = sortedFin(c),
    flags = activeFlags(c);
  const rib = flags.length
    ? '<div class="ribbon">⚠ ' +
      esc(flags.map((x) => (x.memo ? x.flag + "(" + x.memo + ")" : x.flag)).join(" · ")) +
      "</div>"
    : "";
  if (c.waiting || !f.length) {
    const yieldInfo =
      m.annDiv == null
        ? ""
        : '<div class="ratio">1년 배당수익률 <b>' + m.annDiv.toFixed(2) + "%</b></div>";
    const message = c.waiting ? "실적 불러오는 중…" : "공개된 실적 없음";
    return (
      '<div class="prev empty">' +
      rib +
      "<div>" +
      yieldInfo +
      '<div class="hint">' +
      message +
      "</div></div></div>"
    );
  }
  const ym = c.years && !c.customFinance ? c.years : yearMap(f),
    years = Object.keys(ym)
      .map(Number)
      .sort((a, b) => a - b)
      .slice(-5);
  const T = (v, s) => (v !== null ? v.toFixed(1) + s : "-");
  const ratio =
    '<div class="ratio">PER <b>' +
    T(m.per, "배") +
    "</b> · PBR <b>" +
    T(m.pbr, "배") +
    "</b> · ROE <b>" +
    T(m.roe, "%") +
    "</b></div>" +
    '<div class="ratio">' +
    (c.summary && !c.customFinance ? "1년 배당수익률" : "전년 배당률 합계") +
    " <b>" +
    T(m.annDiv, "%") +
    "</b> · 당기순이익률(전년대비) <b>" +
    T(m.niRatio, "%") +
    "</b></div>" +
    '<div class="ratio">최종반영분기 <b>' +
    m.latest.year +
    " Q" +
    m.latest.quarter +
    "</b></div>";
  const click = ' data-click="toggleMode" data-arg="' + c.id + '"';
  if (finMode[c.id] === "table") {
    const q = f.slice(-5).map((x) => ({
      label: x.year + " Q" + x.quarter,
      op: x.op,
      net: x.net,
      div: x.div,
      shares: x.shares,
    }));
    const y = years.map((k) => ({ label: k + "년", op: ym[k].op, net: ym[k].net }));
    return (
      '<div class="prev"' +
      click +
      ">" +
      rib +
      ratio +
      buildTable(q, true) +
      finChart(f) +
      buildTable(y, false) +
      '<div class="hint">탭하여 그래프로 보기</div></div>'
    );
  }
  pending.push({ id: c.id, years, ym });
  return (
    '<div class="prev"' +
    click +
    ">" +
    rib +
    ratio +
    finChart(f) +
    '<div class="chart-t" style="margin-top:10px">연간 영업이익 (억원)</div><canvas class="ch" id="co_' +
    c.id +
    '"></canvas>' +
    '<div class="chart-t" style="margin-top:8px">연간 당기순이익 (억원)</div><canvas class="ch" id="cn_' +
    c.id +
    '"></canvas>' +
    '<div class="legend"><span><span class="dot" style="background:var(--gain)"></span>이익</span><span><span class="dot" style="background:var(--loss)"></span>손실</span></div>' +
    '<div class="hint">탭하여 표로 보기</div></div>'
  );
}
function toggleMode(id) {
  finMode[id] = finMode[id] === "table" ? "chart" : "table";
  renderList();
}
function cardHtml(c, m) {
  const op = OPS.find((o) => o.id === c.opinion);
  const sub = [c.code, c.market, c.sector].filter(Boolean).map(esc).join(" · ");
  const nx = schedule(c)[0];
  let dl = "";
  if (nx) {
    const yt = yieldText(nx.amount, c.price);
    dl =
      '<div class="line">다음 배당기준일 <b>D-' +
      (nx.diff === 0 ? "DAY" : nx.diff) +
      "</b> " +
      sd(nx.date) +
      (nx.est ? " (전년도 기준 예상)" : "") +
      (nx.amount !== null
        ? " · 배당금 <b>" + fmt(nx.amount) + "원" + (yt ? "(" + yt + ")" : "") + "</b>"
        : " · 주당배당금 미정") +
      "</div>";
  }
  const dh = (c.dividends || [])
    .slice()
    .sort((x, y) => y.date.localeCompare(x.date))
    .slice(0, 4);
  if (dh.length)
    dl +=
      '<div class="line">배당기준일 ' +
      dh
        .map(
          (d) =>
            '<span class="tabular">' +
            sd(d.date) +
            (num(d.amount) !== null ? " <b>" + fmt(d.amount) + "원</b>" : "") +
            "</span>",
        )
        .join(" · ") +
      "</div>";
  const lm = latestMemo(c);
  return (
    '<div class="card">' +
    '<div class="c-top" data-click="openEdit" data-arg="' +
    c.id +
    '"><div><div><span class="c-name">' +
    esc(c.name) +
    "</span>" +
    (op ? '<span class="badge" style="background:' + op.hex + '">' + op.id + "</span>" : "") +
    "</div>" +
    (sub ? '<div class="c-sub tabular">' + sub + "</div>" : "") +
    "</div>" +
    (num(c.price) > 0
      ? '<div class="c-price">현재가<br><b class="tabular">' + fmt(c.price) + "</b></div>"
      : "") +
    "</div>" +
    previewHtml(c, m) +
    (c.features ? '<div class="feat">' + esc(c.features) + "</div>" : "") +
    dl +
    (lm ? '<div class="line"><b>' + sd(lm.date) + "</b> " + esc(lm.memo) + "</div>" : "") +
    '<div class="c-btns"><div class="btn" data-click="openEdit" data-arg="' +
    c.id +
    '">수정</div></div></div>'
  );
}
// Keep the original canvas layout, but only allocate bitmaps near the viewport.
const charts = new IntersectionObserver(
  (entries) => {
    for (const { target: cv, isIntersecting } of entries) {
      if (!cv.isConnected) continue;
      const p = cv.series;
      if (isIntersecting) drawBars(cv, p.years, (k) => p.ym[k][cv.id.startsWith("co_") ? "op" : "net"]);
      else cv.width = 0;
    }
  },
  { rootMargin: "800px" },
);
function renderList() {
  charts.disconnect();
  pending = [];
  const { l, M } = getList(),
    el = $("list");
  $("matchCount").textContent = fmt(l.length) + "개 기업";
  if (quoteDate) {
    const stamp = document.createElement("small");
    stamp.textContent = quoteDate.replaceAll("-", ".") + " 시세 기준";
    $("matchCount").append(stamp);
  }
  if (!state.companies.length) {
    el.innerHTML =
      '<div class="empty-state">🔎<br><br>등록된 기업이 없어요.<br>오른쪽 아래 + 버튼으로 추가해보세요.</div>';
    return;
  }
  if (!l.length) {
    el.innerHTML =
      '<div class="empty-state">' +
      (query ? '"' + esc(query) + '"에 대한 검색 결과가 없어요.' : "해당 조건의 기업이 없어요.") +
      "</div>";
    return;
  }
  el.innerHTML =
    l
      .slice(0, limit)
      .map((c) => cardHtml(c, M.get(c)))
      .join("") +
    (l.length > limit
      ? '<div class="btn" style="margin:10px 0" data-click="moreList">더 보기 (' +
        limit +
        " / " +
        l.length +
        ")</div>"
      : "");
  fetchAccounts(l.slice(0, limit));
  pending.forEach((p) => {
    for (const prefix of ["co_", "cn_"]) {
      const canvas = $(prefix + p.id);
      canvas.series = p;
      charts.observe(canvas);
    }
  });
}
function render() {
  renderTabs();
  renderList();
}
function drawBars(cv, years, fn) {
  if (!cv) return;
  const dpr = 2,
    w = cv.clientWidth || 300,
    h = 80;
  cv.width = w * dpr;
  cv.height = h * dpr;
  const x = cv.getContext("2d"),
    W = cv.width,
    H = cv.height,
    pT = 14 * dpr,
    pB = 14 * dpr,
    pX = 6 * dpr;
  const vals = years.map(fn);
  let lo = Math.min(0, ...vals),
    hi = Math.max(0, ...vals);
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const y = (v) => pT + (H - pT - pB) * (1 - (v - lo) / (hi - lo));
  const n = years.length,
    slot = (W - 2 * pX) / n,
    bw = Math.max(4 * dpr, slot * 0.45);
  const cs = getComputedStyle(document.documentElement),
    gain = cs.getPropertyValue("--gain").trim(),
    loss = cs.getPropertyValue("--loss").trim();
  x.strokeStyle = "rgba(139,148,167,.4)";
  x.setLineDash([4 * dpr, 4 * dpr]);
  x.lineWidth = dpr;
  x.beginPath();
  x.moveTo(pX, y(0));
  x.lineTo(W - pX, y(0));
  x.stroke();
  x.setLineDash([]);
  x.font = "bold " + 9.5 * dpr + "px sans-serif";
  x.textAlign = "center";
  years.forEach((k, i) => {
    const v = vals[i];
    if (v == null) return;
    const cx = pX + slot * (i + 0.5),
      t = y(Math.max(v, 0)),
      b = y(Math.min(v, 0));
    x.fillStyle = v >= 0 ? gain : loss;
    x.fillRect(cx - bw / 2, t, bw, Math.max(dpr, b - t));
    x.fillStyle = "#FFD54A";
    x.textBaseline = v >= 0 ? "bottom" : "top";
    x.fillText(fmt(Math.round(v)), cx, v >= 0 ? t - 2 * dpr : b + 2 * dpr);
    x.fillStyle = "#c3cad6";
    x.textBaseline = "alphabetic";
    x.fillText(String(k).slice(2), cx, H - 3 * dpr);
  });
}

/* ---------- 편집 ---------- */
async function openEdit(id) {
  const c = id ? state.companies.find((x) => x.id === id) : null;
  if (c?.waiting) {
    try {
      await loadAccounts([id]);
    } catch {
      toast("실적을 불러오지 못했어요");
      return;
    }
    if (!c.waiting) return openEdit(id);
    return;
  }
  editIsNew = !c;
  edit = c
    ? JSON.parse(JSON.stringify(c))
    : {
        id: uid(),
        name: "",
        code: "",
        market: "",
        sector: "",
        opinion: null,
        features: "",
        financials: [],
        equityByYear: {},
        dividends: [],
        flags: {},
        memos: [],
      };
  if (!edit.flags) edit.flags = {};
  if (!edit.memos) edit.memos = [];
  if (!edit.dividends) edit.dividends = [];
  if (!edit.equityByYear) edit.equityByYear = {};
  if (!edit.financials) edit.financials = [];
  divEditing = null;
  $("dBtn").textContent = "추가";
  $("dDate").value = "";
  $("dAmt").value = "";
  $("mInput").value = "";
  $("editTitle").textContent = c ? "기업 수정" : "기업 추가";
  $("fName").value = edit.name;
  $("fCode").value = edit.code || "";
  $("fMarket").value = edit.market || "";
  $("fSector").value = edit.sector || "";
  $("fPrice").value = num(edit.price) !== null ? edit.price : "";
  $("fFeatures").value = edit.features || "";
  $("delRow").style.display = c ? "flex" : "none";
  renderOpRow();
  renderFinSummary();
  renderDivList();
  renderFlagRows();
  renderMemoList();
  openOv("editOverlay");
  $("editSheet").scrollTop = 0;
}
function renderOpRow() {
  $("opRow").innerHTML =
    OPS.map(
      (o) =>
        '<div class="chip" style="' +
        (edit.opinion === o.id
          ? "background:" + o.hex + ";border-color:" + o.hex + ";color:#0e1116"
          : "") +
        '" data-click="setOp" data-arg="' +
        o.id +
        '">' +
        o.id +
        "</div>",
    ).join("") +
    '<div class="chip" style="' +
    (!edit.opinion ? "background:var(--text);color:var(--bg);border-color:var(--text)" : "") +
    '" data-click="setOp" data-arg="">미설정</div>';
}
function setOp(v) {
  edit.opinion = v || null;
  renderOpRow();
}
async function checkDupCode() {
  const code = $("fCode").value.trim();
  if (!code) return;
  const m = state.companies.find((c) => c.code && c.code.trim() === code && c.id !== edit.id);
  if (!m) return;
  if (await askConfirm("이미 등록된 종목코드예요 (" + m.name + "). 해당 기업으로 이동할까요?")) {
    closeOv("editOverlay");
    openEdit(m.id);
  }
}
function finChart(f) {
  const d = f.slice(-8);
  if (!d.length) return "";
  const W = 340,
    H = 170,
    L = 34,
    R = 6,
    T = 14,
    B = 30,
    pw = W - L - R,
    ph = H - T - B;
  let mx = 0,
    mn = 0;
  d.forEach((x) => {
    [x.op, x.net].forEach((v) => {
      v = num(v);
      if (v !== null) {
        mx = Math.max(mx, v);
        mn = Math.min(mn, v);
      }
    });
  });
  if (mx === mn) mx = 1;
  const y = (v) => T + (ph * (mx - v)) / (mx - mn),
    y0 = y(0),
    gw = pw / d.length,
    bw = Math.min(14, gw / 2 - 2);
  const k = (v) => (Math.abs(v) >= 10000 ? (v / 10000).toFixed(1) + "조" : fmt(Math.round(v)));
  let o = '<svg viewBox="0 0 ' + W + " " + H + '" style="width:100%;display:block">';
  [mx, 0, mn].forEach((v) => {
    if (v === 0 || v === mx || v === mn) {
      o +=
        '<line x1="' +
        L +
        '" x2="' +
        (W - R) +
        '" y1="' +
        y(v) +
        '" y2="' +
        y(v) +
        '" stroke="#fff" stroke-opacity="' +
        (v === 0 ? 0.3 : 0.08) +
        '"/><text x="' +
        (L - 3) +
        '" y="' +
        (y(v) + 3) +
        '" text-anchor="end" font-size="8" fill="#9aa">' +
        k(v) +
        "</text>";
    }
  });
  d.forEach((x, i) => {
    const cx = L + gw * i + gw / 2;
    [
      [x.op, "#6aa9ff", -bw - 1],
      [x.net, "#FFD54A", 1],
    ].forEach((a) => {
      const v = num(a[0]);
      if (v === null) return;
      const yy = y(v),
        top = Math.min(yy, y0),
        h = Math.max(1, Math.abs(yy - y0));
      o +=
        '<rect x="' +
        (cx + a[2]) +
        '" y="' +
        top +
        '" width="' +
        bw +
        '" height="' +
        h +
        '" rx="2" fill="' +
        a[1] +
        '"' +
        (v < 0 ? ' opacity=".55"' : "") +
        "/>";
    });
    o +=
      '<text x="' +
      cx +
      '" y="' +
      (H - 16) +
      '" text-anchor="middle" font-size="8" fill="#9aa">' +
      String(x.year).slice(2) +
      "." +
      x.quarter +
      "Q</text>";
  });
  o +=
    '</svg><div style="display:flex;gap:12px;justify-content:center;font-size:11px;color:#9aa;margin-top:2px"><span><i style="display:inline-block;width:8px;height:8px;background:#6aa9ff;border-radius:2px"></i> 영업이익</span><span><i style="display:inline-block;width:8px;height:8px;background:#FFD54A;border-radius:2px"></i> 당기순이익</span><span>(억원, 최근 8분기)</span></div>';
  return (
    '<div style="margin-top:10px;background:var(--surface2);border:1px solid var(--border);border-radius:12px;padding:10px 8px">' +
    o +
    "</div>"
  );
}
function renderFinSummary() {
  const f = sortedFin(edit);
  $("finSummary").innerHTML = f.length
    ? buildTable(
        f.slice(-5).map((x) => ({
          label: x.year + " Q" + x.quarter,
          op: x.op,
          net: x.net,
          div: x.div,
          shares: x.shares,
        })),
        true,
      ) + finChart(f)
    : '<div class="note">등록된 실적이 없어요. "일괄 입력"으로 추가하세요.</div>';
}
function renderDivList() {
  const el = $("divList");
  if (!el || !edit) return;
  const ds = edit.dividends.slice().sort((a, b) => a.date.localeCompare(b.date)),
    price = $("fPrice").value;
  if (!ds.length) {
    el.innerHTML = '<div class="note">등록된 배당기준일이 없어요.</div>';
    return;
  }
  el.innerHTML = ds
    .map((d) => {
      const a = num(d.amount),
        yt = yieldText(a, price);
      return (
        '<div class="hr"><span class="d tabular">' +
        sd(d.date) +
        '</span><span class="t tabular">' +
        (a !== null
          ? "배당금 <b>" + fmt(a) + "원" + (yt ? " (" + yt + ")" : "") + "</b>"
          : "배당금 미입력") +
        '</span><button data-click="editDiv" data-arg="' +
        d.date +
        '">수정</button><button data-click="delDiv" data-arg="' +
        d.date +
        '">삭제</button></div>'
      );
    })
    .join("");
}
function addDiv() {
  const d = $("dDate").value,
    a = $("dAmt").value.trim();
  if (!d) {
    toast("날짜를 선택해주세요");
    return;
  }
  const amt = a === "" ? null : parseFloat(a);
  if (a !== "" && isNaN(amt)) {
    toast("배당금을 정확히 입력해주세요");
    return;
  }
  if (divEditing) {
    if (d !== divEditing && edit.dividends.some((x) => x.date === d)) {
      toast("이미 등록된 날짜예요");
      return;
    }
    edit.dividends = edit.dividends.filter((x) => x.date !== divEditing);
    divEditing = null;
    $("dBtn").textContent = "추가";
  } else if (edit.dividends.some((x) => x.date === d)) {
    toast("이미 등록된 날짜예요");
    return;
  }
  edit.dividends.push({ date: d, amount: amt });
  $("dDate").value = "";
  $("dAmt").value = "";
  renderDivList();
}
function editDiv(d) {
  const e = edit.dividends.find((x) => x.date === d);
  if (!e) return;
  divEditing = d;
  $("dDate").value = e.date;
  $("dAmt").value = e.amount !== null && e.amount !== undefined ? e.amount : "";
  $("dBtn").textContent = "수정 완료";
}
function delDiv(d) {
  edit.dividends = edit.dividends.filter((x) => x.date !== d);
  if (divEditing === d) {
    divEditing = null;
    $("dBtn").textContent = "추가";
    $("dDate").value = "";
    $("dAmt").value = "";
  }
  renderDivList();
}
function renderFlagRows() {
  $("flagRows").innerHTML = FLAGS.map((k) => {
    const f = edit.flags[k] || { checked: false, memo: "" };
    return (
      '<div class="fl"><div class="chip" style="' +
      (f.checked ? "background:var(--loss);border-color:var(--loss);color:#fff" : "") +
      '" data-click="toggleFlag" data-arg="' +
      k +
      '">' +
      k +
      '</div><input placeholder="메모 (선택)" value="' +
      esc(f.memo || "") +
      '" data-input="flagMemo" data-arg="' +
      k +
      '"></div>'
    );
  }).join("");
}
function toggleFlag(k) {
  const f = edit.flags[k] || (edit.flags[k] = { checked: false, memo: "" });
  f.checked = !f.checked;
  renderFlagRows();
}
function flagMemo(k, v) {
  const f = edit.flags[k] || (edit.flags[k] = { checked: false, memo: "" });
  f.memo = v;
}
function renderMemoList() {
  const m = edit.memos.slice().sort((a, b) => a.date.localeCompare(b.date));
  $("memoList").innerHTML = m.length
    ? m
        .map(
          (e) =>
            '<div class="hr"><span class="t"><b class="tabular" style="color:var(--text)">' +
            sd(e.date) +
            "</b> " +
            esc(e.memo) +
            '</span><button data-click="delMemo" data-arg="' +
            e.date +
            '">삭제</button></div>',
        )
        .join("")
    : '<div class="note">등록된 메모가 없어요.</div>';
}
function addMemo() {
  const t = $("mInput").value.trim();
  if (!t) {
    toast("메모 내용을 입력해주세요");
    return;
  }
  const d = todayStr(),
    e = edit.memos.find((x) => x.date === d);
  if (e) e.memo = t;
  else edit.memos.push({ date: d, memo: t });
  $("mInput").value = "";
  renderMemoList();
}
function delMemo(d) {
  edit.memos = edit.memos.filter((x) => x.date !== d);
  renderMemoList();
}
function saveEdit() {
  const name = $("fName").value.trim();
  if (!name) {
    toast("종목명을 입력해주세요");
    return;
  }
  edit.name = name;
  edit.code = $("fCode").value.trim();
  edit.market = $("fMarket").value;
  edit.sector = $("fSector").value.trim();
  edit.price = num($("fPrice").value);
  edit.features = $("fFeatures").value.trim();
  const i = state.companies.findIndex((x) => x.id === edit.id);
  if (i >= 0) state.companies[i] = edit;
  else state.companies.push(edit);
  save();
  closeOv("editOverlay");
  render();
  toast(editIsNew ? "기업을 추가했어요" : "저장했어요");
}
async function delCompany() {
  if (!(await askConfirm("이 기업을 삭제할까요?"))) return;
  state.companies = state.companies.filter((x) => x.id !== edit.id);
  save();
  closeOv("editOverlay");
  render();
  toast("삭제했어요");
}

/* ---------- 재무 일괄 입력 ---------- */
function finYears() {
  const y = new Date().getFullYear();
  return [y, y - 1, y - 2, y - 3, y - 4];
}
function openFin() {
  const ex = {};
  edit.financials.forEach((f) => (ex[f.year + "-" + f.quarter] = f));
  let h = "";
  finYears().forEach((y) => {
    h +=
      '<div class="yt">' +
      y +
      '년</div><div class="fgh"><div></div><div>영업이익(억)</div><div>당기순이익(억)</div><div>배당율(%)</div><div>발행주식수</div></div>';
    for (let q = 4; q >= 1; q--) {
      const r = ex[y + "-" + q],
        v = (k) => (r && num(r[k]) !== null ? r[k] : "");
      h +=
        '<div class="fgr"><span>Q' +
        q +
        "</span>" +
        '<input type="number" step="any" id="f_' +
        y +
        "_" +
        q +
        '_op" value="' +
        v("op") +
        '">' +
        '<input type="number" step="any" id="f_' +
        y +
        "_" +
        q +
        '_net" value="' +
        v("net") +
        '">' +
        '<input type="number" step="any" id="f_' +
        y +
        "_" +
        q +
        '_div" value="' +
        v("div") +
        '">' +
        '<input type="number" step="any" id="f_' +
        y +
        "_" +
        q +
        '_sh" value="' +
        v("shares") +
        '"></div>';
    }
  });
  $("finGrid").innerHTML = h;
  $("eqGrid").innerHTML = finYears()
    .map(
      (y) =>
        '<div class="eqr"><span>' +
        y +
        '년</span><input type="number" step="any" id="eq_' +
        y +
        '" placeholder="자본총계(억원)" value="' +
        (num(edit.equityByYear[y]) !== null ? edit.equityByYear[y] : "") +
        '"></div>',
    )
    .join("");

  $("finPhotoMsg").textContent =
    "사진을 고르면 아래 표가 자동으로 채워져요. 값을 확인하고 [반영] → 기업 화면에서 [저장]을 눌러주세요.";
  openOv("finOverlay");
}
function saveFin() {
  let saved = 0,
    del = 0,
    skip = 0;
  finYears().forEach((y) => {
    for (let q = 1; q <= 4; q++) {
      const g = (k) => $("f_" + y + "_" + q + "_" + k).value.trim();
      const o = g("op"),
        n = g("net"),
        d = g("div"),
        s = g("sh");
      if (o === "" && n === "" && d === "" && s === "") {
        const b = edit.financials.length;
        edit.financials = edit.financials.filter((f) => !(f.year === y && f.quarter === q));
        if (edit.financials.length !== b) del++;
        continue;
      }
      if (o === "" || n === "") {
        skip++;
        continue;
      }
      const op = parseFloat(o),
        net = parseFloat(n),
        dv = d === "" ? null : parseFloat(d),
        sh = s === "" ? null : parseFloat(s);
      if (isNaN(op) || isNaN(net) || (d !== "" && isNaN(dv)) || (s !== "" && isNaN(sh))) {
        skip++;
        continue;
      }
      edit.financials = edit.financials.filter((f) => !(f.year === y && f.quarter === q));
      edit.financials.push({ year: y, quarter: q, op, net, div: dv, shares: sh });
      saved++;
    }
    const e = $("eq_" + y).value.trim();
    if (e === "") delete edit.equityByYear[y];
    else if (!isNaN(parseFloat(e))) edit.equityByYear[y] = parseFloat(e);
  });
  closeOv("finOverlay");
  renderFinSummary();
  const p = [];
  if (saved) p.push(saved + "개 분기 반영");
  if (del) p.push(del + "개 분기 삭제");
  if (skip) p.push(skip + "개는 값이 부족해 건너뜀");
  toast((p.join(" · ") || "변경 없음") + " (저장 버튼을 눌러야 최종 저장돼요)");
}

/* ---------- 사진으로 재무실적 입력 (Claude 비전 API) ---------- */
function imgToB64(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => {
      const im = new Image();
      im.onload = () => {
        const M = 1800;
        let w = im.width,
          h = im.height;
        const k = Math.min(1, M / Math.max(w, h));
        w = Math.round(w * k);
        h = Math.round(h * k);
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        cv.getContext("2d").drawImage(im, 0, 0, w, h);
        res(cv.toDataURL("image/jpeg", 0.88).split(",")[1]);
      };
      im.onerror = () => rej(new Error("이미지를 열 수 없어요"));
      im.src = fr.result;
    };
    fr.onerror = () => rej(new Error("파일을 읽을 수 없어요"));
    fr.readAsDataURL(file);
  });
}
const PHOTO_PROMPT =
  '이 이미지는 한국 증권사 HTS의 "재무추이(분기)" 표를 찍은 사진입니다. 표의 모든 행을 읽어 JSON만 출력하세요(설명·코드블록 금지).\n' +
  '형식: {"code":"종목코드 6자리 또는 null","name":"종목명 또는 null","rows":[{"yy":26,"mm":9,"equity":자본총계,"op":영업이익,"net":당기순이익,"bps":BPS}, ...]}\n' +
  "규칙:\n- 각 행의 결산년도 열에서 yy(연도 두 자리)와 mm(월)를 읽으세요. 괄호 안의 분기 표시(3Q 등)는 무시하고 월을 쓰세요.\n" +
  "- 숫자는 쉼표 없이 숫자로, 음수는 -를 붙여서. 단위는 화면 그대로(억원)입니다.\n- 칸이 비어 있으면 null. 추측하지 마세요.\n" +
  "- 사진이 비스듬하면 매출액 열을 기준으로 같은 행의 영업이익·당기순이익을 맞추세요.\n- 화면에 보이는 모든 분기 행을 최신순으로 포함하세요.";
async function finFromPhoto(inp) {
  const f = inp.files && inp.files[0];
  inp.value = "";
  if (!f) return;
  const msg = $("finPhotoMsg");
  const key = $("apiKey").value.trim();
  if (!key) {
    msg.textContent = "Claude API 키를 먼저 입력해주세요.";
    toast("API 키가 필요해요");
    return;
  }
  $("apiKey").value = "";
  msg.textContent = "사진을 읽는 중… (10~20초)";
  try {
    const b64 = await imgToB64(f);
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 4000,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } },
              { type: "text", text: PHOTO_PROMPT },
            ],
          },
        ],
      }),
    });
    if (!r.ok) {
      msg.textContent =
        "사진 분석 요청에 실패했어요. 인증키와 사용 한도를 확인해 주세요. (HTTP " + r.status + ")";
      return;
    }
    const j = await r.json();
    const txt = (j.content || []).map((x) => x.text || "").join("");
    const m = txt.match(/\{[\s\S]*\}/);
    if (!m) throw new Error("표를 읽지 못했어요");
    await applyPhotoData(JSON.parse(m[0]));
  } catch {
    msg.textContent = "사진을 분석하지 못했어요. 이미지와 연결 상태를 확인해 주세요.";
    toast("사진 입력 실패");
  }
}
async function applyPhotoData(d) {
  const msg = $("finPhotoMsg");
  const nz = (v) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
  const rows = (d.rows || [])
    .map((r) => ({
      yy: nz(r.yy),
      mm: nz(r.mm),
      eq: nz(r.equity),
      op: nz(r.op),
      net: nz(r.net),
      bps: nz(r.bps),
    }))
    .filter((r) => r.yy !== null && r.mm !== null);
  if (!rows.length) {
    msg.textContent = "읽은 행이 없어요. 사진을 다시 찍어주세요.";
    return;
  }
  const pc = d.code ? String(d.code).replace(/\D/g, "").padStart(6, "0") : "";
  const cur = ($("fCode").value || edit.code || "").trim();
  if (pc && cur && pc !== cur) {
    if (
      !(await askConfirm(
        "사진의 종목코드(" +
          pc +
          (d.name ? " " + d.name : "") +
          ")가 현재 기업(" +
          cur +
          ")과 달라요. 그래도 입력할까요?",
      ))
    ) {
      msg.textContent = "취소했어요.";
      return;
    }
  }
  if (pc && !cur) {
    $("fCode").value = pc;
    edit.code = pc;
    if (d.name && !$("fName").value.trim()) {
      $("fName").value = d.name;
      edit.name = d.name;
    }
  }
  const years = finYears();
  let filled = 0,
    blankOp = 0,
    skipped = 0;
  const seen = {};
  rows.forEach((r) => {
    const y = 2000 + r.yy,
      q = Math.ceil(r.mm / 3),
      k = y + "-" + q;
    if (seen[k] || !years.includes(y)) return;
    seen[k] = 1;
    if (r.net === null) {
      skipped++;
      return;
    }
    let op = r.op;
    if (op === null) {
      op = 0;
      blankOp++;
    }
    $("f_" + y + "_" + q + "_op").value = op;
    $("f_" + y + "_" + q + "_net").value = r.net;
    filled++;
  });
  // 자본총계: 지난 해는 12월 값, 최신 연도는 가장 최근 값
  const sorted = rows.slice().sort((a, b) => b.yy * 100 + b.mm - (a.yy * 100 + a.mm));
  const latest = sorted[0],
    eqSet = [];
  years.forEach((y) => {
    const yy = y - 2000;
    let r = rows.find((x) => x.yy === yy && x.mm === 12 && x.eq !== null);
    if (!r && latest && latest.yy === yy && latest.eq !== null) r = latest;
    if (r) {
      $("eq_" + y).value = r.eq;
      eqSet.push(y);
    }
  });
  // 발행주식수 추정 (자본총계÷BPS)
  let shNote = "";
  const lr = sorted.find((x) => x.eq !== null && x.bps && x.bps > 0 && years.includes(2000 + x.yy));
  if (lr) {
    const y = 2000 + lr.yy,
      q = Math.ceil(lr.mm / 3),
      sh = Math.round((lr.eq * 1e8) / lr.bps / 1000) * 1000;
    const el = $("f_" + y + "_" + q + "_sh");
    if (el) {
      el.value = sh;
      shNote = " · 발행주식수 약 " + sh.toLocaleString() + "주(추정)";
    }
  }
  const parts = [filled + "개 분기 입력"];
  if (eqSet.length) parts.push("자본총계 " + eqSet.length + "개 연도");
  if (blankOp) parts.push("영업이익 빈칸 " + blankOp + "개는 0");
  if (skipped) parts.push("순이익 빈칸 " + skipped + "개 건너뜀");
  msg.textContent = "✅ " + parts.join(" · ") + shNote + ". 값을 확인하고 [반영] → [저장]을 눌러주세요.";
  toast("사진에서 " + filled + "개 분기를 채웠어요");
}

/* ---------- 배당 팝업 ---------- */
function popupList(items) {
  $("divPopup").innerHTML = items.length
    ? items
        .map((x) => {
          const yt = yieldText(x.amount, x.c.price);
          return (
            '<div class="hr" style="cursor:pointer" data-click="goCard" data-arg="' +
            x.c.id +
            '"><span class="d tabular">' +
            sd(x.date) +
            '</span><span class="t tabular">D-' +
            (x.diff === 0 ? "DAY" : x.diff) +
            " " +
            esc(x.c.name) +
            "(" +
            (num(x.c.price) !== null ? fmt(x.c.price) : "-") +
            ") : <b>" +
            (x.amount !== null ? fmt(x.amount) + "원" + (yt ? "(" + yt + ")" : "") : "-") +
            "</b>" +
            (x.est ? ' <span style="color:var(--text3)">(전년도 기준 예상)</span>' : "") +
            "</span></div>"
          );
        })
        .join("")
    : '<div class="note">예정된 배당기준일이 없어요.</div>';
}
function allSchedule() {
  return state.companies.flatMap(schedule).sort((a, b) => a.diff - b.diff);
}
function showDividendPopup() {
  $("divTitle").textContent = "예정 배당기준일";
  popupList(allSchedule());
  openOv("divOverlay");
}
function checkDividends() {
  const s = allSchedule().filter((x) => x.diff <= 30);
  if (!s.length) return;
  $("divTitle").textContent = "📅 배당기준일 임박";
  popupList(s);
  openOv("divOverlay");
}
function goCard(id) {
  closeOv("divOverlay");
  if (tabOp !== "전체" || query) {
    tabOp = "전체";
    query = "";
    $("searchInput").value = "";
    $("searchClear").style.display = "none";
    render();
  }
  openEdit(id);
}

/* ---------- 데이터 관리 ---------- */
function exportJson() {
  return JSON.stringify({ version: 2, changes }, null, 1);
}
function copyJson() {
  const t = exportJson();
  const fb = () => {
    const a = document.createElement("textarea");
    a.value = t;
    document.body.appendChild(a);
    a.select();
    try {
      document.execCommand("copy");
      toast("복사했어요");
    } catch (e) {
      toast("복사 실패");
    }
    a.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText)
    navigator.clipboard.writeText(t).then(() => toast("복사했어요"), fb);
  else fb();
}
function downloadJson() {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([exportJson()], { type: "application/json" }));
  a.download = "기업조회_백업_" + todayStr() + ".json";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
// Only browsers that have an old investment notebook can migrate it.
try {
  if (localStorage.getItem("invest_note_v1")) $("legacyImport").style.display = "flex";
} catch {}
function migrateOld() {
  let raw = null;
  try {
    raw = localStorage.getItem("invest_note_v1");
  } catch (e) {}
  if (!raw) {
    toast("이 브라우저에서 기존 데이터를 찾지 못했어요. 투자관리 ⚙️에서 JSON 복사 후 붙여넣어 주세요");
    return;
  }
  applyImport(raw);
}
function importFile(inp) {
  const f = inp.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => applyImport(r.result);
  r.readAsText(f);
  inp.value = "";
}
function setHalt(c, halt) {
  const k = "거래중지",
    f = c.flags[k];
  if (halt) {
    if (!f) c.flags[k] = { checked: true, memo: "자동(거래상태 halt)" };
    else if (!f.checked) f.checked = true;
  } else if (f && f.checked && f.memo === "자동(거래상태 halt)") delete c.flags[k];
}
function importListing(inp) {
  const f = inp.files[0];
  if (!f) return;
  inp.value = "";
  const r = new FileReader();
  r.onload = async () => {
    const buf = r.result;
    let txt = new TextDecoder("utf-8").decode(buf);
    if (txt.includes("�")) {
      try {
        txt = new TextDecoder("euc-kr").decode(buf);
      } catch (e) {}
    }
    let rows = [];
    if (/<corp_code>/.test(txt)) {
      const d = new DOMParser().parseFromString(txt, "text/xml");
      rows.push(["회사명", "종목코드"]);
      d.querySelectorAll("list").forEach((l) => {
        const g = (t) => (l.querySelector(t) || {}).textContent || "";
        const sc = g("stock_code").trim();
        if (sc) rows.push([g("corp_name").trim(), sc]);
      });
    } else if (/<table/i.test(txt)) {
      const d = new DOMParser().parseFromString(txt, "text/html");
      d.querySelectorAll("tr").forEach((tr) =>
        rows.push([...tr.children].map((td) => td.textContent.trim())),
      );
    } else {
      const sep = txt.split("\n")[0].includes("\t") ? "\t" : ",";
      txt.split(/\r?\n/).forEach((l) => {
        if (l.trim()) rows.push(l.split(sep).map((s) => s.replace(/^"|"$/g, "").trim()));
      });
    }
    const hi = rows.findIndex(
      (r) =>
        r.some((c) => /종목코드|단축코드|표준코드/.test(c)) &&
        r.some((c) => /회사명|종목명|약명/.test(c)),
    );
    if (hi < 0) {
      toast("회사명/종목코드 열을 찾지 못했어요");
      return;
    }
    const H = rows[hi],
      col = (re) => H.findIndex((c) => re.test(c));
    const iP = col(/현재가/),
      iT = col(/거래상태/),
      iN = col(/회사명|종목명|약명/),
      iC = col(/종목코드|단축코드/) >= 0 ? col(/종목코드|단축코드/) : col(/표준코드/),
      iM = col(/시장구분|시장|소속부/),
      iS = col(/업종/);
    const byCode = {};
    state.companies.forEach((c) => {
      if (c.code) byCode[c.code] = c;
    });
    let add = 0,
      upd = 0;
    rows.slice(hi + 1).forEach((r) => {
      const name = r[iN],
        code = (r[iC] || "").replace(/\D/g, "").padStart(6, "0").slice(-6);
      if (!name || !/^\d{6}$/.test(code)) return;
      const mk = (r[iM] || "").replace("시장", "").trim(),
        sec = iS >= 0 ? r[iS] : "";
      const pr = iP >= 0 ? num(String(r[iP]).replace(/,/g, "")) : null,
        halt = iT >= 0 && /halt|정지/i.test(r[iT] || "");
      const ex = byCode[code];
      if (ex) {
        if (!ex.sector && sec) ex.sector = sec;
        if (mk) ex.market = normMk(mk);
        if (pr) ex.price = pr;
        ex.flags = structuredClone(ex.flags);
        setHalt(ex, halt);
        upd++;
      } else {
        const c = {
          id: uid(),
          name,
          code,
          market: normMk(mk),
          sector: sec,
          price: pr || null,
          opinion: null,
          features: "",
          financials: [],
          equityByYear: {},
          dividends: [],
          flags: {},
          memos: [],
        };
        setHalt(c, halt);
        state.companies.push(c);
        byCode[code] = c;
        add++;
      }
    });
    if (!add && !upd) {
      toast("가져올 기업이 없어요");
      return;
    }
    save();
    render();
    closeOv("settingsOverlay");
    toast(`신규 ${add}개 추가, 기존 ${upd}개 보완`);
  };
  r.readAsArrayBuffer(f);
}
function convertOld(h) {
  const ds = (h.dividendDates || []).map((d) =>
    typeof d === "string" ? { date: d, amount: null } : { date: d.date, amount: num(d.amount) },
  );
  if (h.dividendDate && !ds.some((d) => d.date === h.dividendDate))
    ds.push({ date: h.dividendDate, amount: null });
  const flags = {};
  if (h.statusFlagData)
    Object.keys(h.statusFlagData).forEach(
      (k) =>
        (flags[k] = { checked: !!h.statusFlagData[k].checked, memo: h.statusFlagData[k].memo || "" }),
    );
  else if (Array.isArray(h.statusFlags))
    h.statusFlags.forEach((k) => (flags[k] = { checked: true, memo: "" }));
  let memos = (h.memoHistory || []).map((m) => ({ date: m.date, memo: m.memo }));
  if (!memos.length && h.memo) memos = [{ date: todayStr(), memo: h.memo }];
  return {
    id: h.id || uid(),
    name: h.name || "",
    code: h.stockCode || "",
    market: normMk(h.market),
    sector: "",
    price: num(h.curPrice),
    opinion: h.opinion || null,
    features: "",
    financials: (h.financials || []).map((f) => ({
      year: f.year,
      quarter: f.quarter,
      op: f.operatingProfit,
      net: f.netIncome,
      div: num(f.dividendYield),
      shares: num(f.sharesOutstanding),
    })),
    equityByYear: h.equityByYear || {},
    dividends: ds,
    flags,
    memos,
  };
}
async function applyImport(raw) {
  let p;
  try {
    p = JSON.parse(raw);
  } catch (e) {
    toast("JSON 형식이 올바르지 않아요");
    return;
  }
  if (p?.version === 2 && p.changes) return importChanges(p.changes);
  let list = null;
  if (p && Array.isArray(p.companies)) list = p.companies;
  else if (p && Array.isArray(p.holdings))
    list = p.holdings
      .filter(
        (h) =>
          !h.isDraft &&
          (["주식", "우리사주"].includes(h.category) || (h.financials && h.financials.length)),
      )
      .map(convertOld);
  if (!list) {
    toast("가져올 수 있는 형식이 아니에요");
    return;
  }
  if (!(await askConfirm(list.length + "개 기업을 가져올까요? 기존 기업의 개인 기록을 덮어써요.")))
    return;
  try {
    mergeImport(list);
  } catch {
    toast("기업 정보 형식을 확인하세요");
    return;
  }
  closeOv("settingsOverlay");
  $("importText").value = "";
  toast(list.length + "개 기업을 가져왔어요");
}
async function resetAll() {
  if (!(await askConfirm("이 기기의 개인 변경분을 지우고 서버 데이터로 복원할까요? 되돌릴 수 없어요.")))
    return;
  changes = {};
  persist();
  rebuild();
  closeOv("settingsOverlay");
  toast("초기화했어요");
}

window.addEventListener("scroll", () => $("stt").classList.toggle("show", window.scrollY > 300), {
  passive: true,
});
function divMsg(t) {
  const e = $("divMsg");
  if (e) e.textContent = t;
}
function applyDivRecords(recs, quiet) {
  const by = {};
  state.companies.forEach((c) => {
    if (c.code) by[c.code] = c;
  });
  let nd = 0,
    nr = 0;
  recs.forEach((r) => {
    const c = by[r.code];
    if (!c || !r.date || r.dps === null || r.dps === undefined) return;
    if (!c.dividends) c.dividends = [];
    c.dividends = structuredClone(c.dividends);
    c.financials = structuredClone(c.financials);
    const ex = c.dividends.find((x) => x.date === r.date);
    if (ex) {
      if (ex.amount !== r.dps) {
        ex.amount = r.dps;
        nd++;
      }
    } else {
      c.dividends.push({ date: r.date, amount: r.dps });
      nd++;
    }
    if (r.rate !== null && r.rate !== undefined) {
      const y = +r.date.slice(0, 4),
        q = Math.ceil(+r.date.slice(5, 7) / 3),
        f = (c.financials || []).find((x) => x.year === y && x.quarter === q);
      if (f && (f.div === null || f.div === undefined)) {
        f.div = r.rate;
        nr++;
      }
    }
  });
  save();
  if (!quiet) render();
  return { nd, nr };
}
function importDivFile(inp) {
  const f = inp.files[0];
  if (!f) return;
  inp.value = "";
  const r = new FileReader();
  r.onload = () => {
    try {
      const arr = JSON.parse(r.result);
      if (!Array.isArray(arr)) throw new Error("형식");
      if (arr.some((r) => !validDay(r.date) || !Number.isFinite(r.dps))) throw Error();
      const a = applyDivRecords(arr);
      divMsg("가져오기 완료: 배당일/배당금 " + a.nd + "건, 시가배당률 " + a.nr + "건 반영");
      toast("배당 정보를 반영했어요");
    } catch (e) {
      toast("배당 JSON 형식이 아니에요");
    }
  };
  r.readAsText(f);
}
