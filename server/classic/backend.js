// Keep user edits separate from the live market, including across reloads.
const quotes = new Map(),
  accounts = new Map(),
  base = new Map();
const fields = [
  "name",
  "code",
  "market",
  "price",
  "sector",
  "features",
  "opinion",
  "dividends",
  "financials",
  "equityByYear",
  "memos",
  "flags",
];
let changes = {},
  version = "",
  refreshing = false;
const validDay = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v);
const hundredMillion = (v) => (v == null ? null : Math.round(v / 1e6) / 100);
const quarter = (d) => Math.ceil(+d.slice(5, 7) / 3);
const year = (d) => Number(d.slice(0, 4));

function company(s) {
  const record = accounts.get(s.code);
  const dividends = s.events
    .filter((e) => validDay(e.date))
    .map((e) => ({ date: e.date, amount: e.amount ?? null, rate: e.rate ?? null }));
  const years = {},
    equityByYear = {};
  for (const q of record?.years || []) {
    years[year(q.date)] = { op: hundredMillion(q.op), net: hundredMillion(q.net) };
    if (q.equity != null) equityByYear[year(q.date)] = hundredMillion(q.equity);
  }
  const financials = (record?.quarters || []).map((q) => ({
    year: year(q.date),
    quarter: q.quarter,
    op: hundredMillion(q.op),
    net: hundredMillion(q.net),
    div: dividends.find((e) => e.date === q.date)?.rate ?? null,
    shares: null,
  }));
  const c = {
    id: s.code,
    code: s.code,
    name: s.name,
    market: normMk(s.market),
    sector: s.industry || "",
    features: s.products || "",
    price: s.price,
    flags: {},
    opinion: null,
    memos: [],
    financials,
    years,
    equityByYear,
    dividends,
    waiting: !record,
    summary: {
      per: s.per,
      pbr: s.pbr,
      roe: s.roe,
      annDiv: s.yield,
      niRatio: s.annualRatio,
      latest: s.report ? { year: year(s.report), quarter: quarter(s.report) } : null,
    },
  };
  setHalt(c, s.halted);
  return c;
}
function merged(c) {
  const patch = changes[c.id];
  return {
    ...c,
    ...structuredClone(patch || {}),
    customFinance: !!(patch?.financials || patch?.equityByYear || patch?.price != null),
  };
}
function rebuild() {
  state.companies = [];
  for (const c of base.values()) if (!changes[c.id]?.hidden) state.companies.push(merged(c));
  for (const [id, c] of Object.entries(changes)) {
    if (id.startsWith("c") && c.name && !base.has(id))
      state.companies.push({ ...structuredClone(c), id });
  }
  render();
}
function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(changes));
  } catch {
    toast("저장 공간을 확인해주세요");
  }
}
function save() {
  const seen = new Set();
  for (const c of state.companies) {
    seen.add(c.id);
    const original = base.get(c.id),
      patch = {};
    for (const k of fields) {
      if (!original || (original[k] !== c[k] && JSON.stringify(original[k]) !== JSON.stringify(c[k])))
        patch[k] = c[k];
    }
    if (Object.keys(patch).length) changes[c.id] = patch;
    else delete changes[c.id];
    c.customFinance = !!(patch.financials || patch.equityByYear || patch.price != null);
  }
  for (const id of base.keys()) if (!seen.has(id)) changes[id] = { hidden: true };
  for (const id of Object.keys(changes)) if (id.startsWith("c") && !seen.has(id)) delete changes[id];
  persist();
}
function sanitize(raw) {
  const out = {};
  if (raw.hidden) return { hidden: true };
  for (const k of fields)
    if (Object.hasOwn(raw, k)) {
      const value = raw[k];
      if (k === "price") out[k] = num(value);
      else if (k === "dividends")
        out[k] = value
          .filter((x) => validDay(x.date))
          .map((x) => ({ date: x.date, amount: num(x.amount), rate: num(x.rate) }));
      else if (k === "memos")
        out[k] = value
          .filter((x) => validDay(x.date))
          .map((x) => ({ date: x.date, memo: String(x.memo || "") }));
      else if (k === "flags")
        out[k] = Object.fromEntries(
          FLAGS.filter((f) => value?.[f]).map((f) => [
            f,
            { checked: !!value[f].checked, memo: String(value[f].memo || "") },
          ]),
        );
      else if (k === "financials")
        out[k] = value
          .filter((q) => Number.isInteger(+q.year) && [1, 2, 3, 4].includes(+q.quarter))
          .map((q) => ({
            year: +q.year,
            quarter: +q.quarter,
            op: num(q.op),
            net: num(q.net),
            div: num(q.div),
            shares: num(q.shares),
          }));
      else if (k === "equityByYear")
        out[k] = Object.fromEntries(
          Object.entries(value)
            .filter(([y]) => /^\d{4}$/.test(y))
            .map(([y, v]) => [y, num(v)]),
        );
      else out[k] = String(value ?? "");
    }
  return out;
}
function cleanChanges(raw) {
  return Object.fromEntries(
    Object.entries(raw)
      .filter(([id]) => /^(?:[A-Z0-9]{6}|c[a-z0-9]{6,30})$/.test(id))
      .map(([id, c]) => [id, sanitize(c)]),
  );
}
async function importChanges(raw) {
  try {
    const next = cleanChanges(raw);
    if (!(await askConfirm("이 기기의 개인 변경분을 백업으로 교체할까요?"))) return;
    changes = next;
    persist();
    rebuild();
    closeOv("settingsOverlay");
    $("importText").value = "";
  } catch {
    toast("백업 파일 형식을 확인하세요");
  }
}
function mergeImport(list) {
  const next = { ...changes };
  for (const item of list) {
    const c = sanitize(item);
    if (!c.name) continue;
    if (base.has(c.code)) next[c.code] = c;
    else next[uid()] = c;
  }
  changes = next;
  persist();
  rebuild();
}
try {
  changes = cleanChanges(JSON.parse(localStorage.getItem(KEY) || "{}"));
} catch {}

const loading = new Map();
let retryTimer, loadTimer;
async function loadAccounts(ids) {
  const existing = ids.filter((id) => loading.has(id)).map((id) => loading.get(id));
  const missing = ids.filter((id) => !loading.has(id) && !accounts.has(id));
  if (missing.length) {
    const generation = version.split(".").slice(0, 2).join(".");
    const work = (async () => {
      const response = await fetch("/api/classic/accounts?codes=" + missing.join(","));
      if (!response.ok) throw Error();
      const data = await response.json();
      if (generation !== version.split(".").slice(0, 2).join(".")) return;
      for (const id of missing) {
        if (!quotes.has(id)) continue;
        accounts.set(id, data[id] || {});
        const c = company(quotes.get(id));
        base.set(id, c);
        const current = state.companies.find((x) => x.id === id);
        if (current) Object.assign(current, merged(c));
      }
    })().finally(() => missing.forEach((id) => loading.delete(id)));
    missing.forEach((id) => loading.set(id, work));
    existing.push(work);
  }
  await Promise.all(existing);
}
function fetchAccounts(visible) {
  clearTimeout(loadTimer);
  const ids = visible.filter((c) => c.waiting).map((c) => c.id);
  if (!ids.length) return;
  loadTimer = setTimeout(async () => {
    try {
      for (let i = 0; i < ids.length; i += 100) await loadAccounts(ids.slice(i, i + 100));
      renderList();
    } catch {
      toast("실적 조회를 다시 시도할게요");
      clearTimeout(retryTimer);
      retryTimer = setTimeout(renderList, 15000);
    }
  }, 90);
}
async function refresh() {
  if (refreshing || document.hidden) return;
  refreshing = true;
  try {
    const status = await (await fetch("/api/status")).json();
    const job = status.jobs.filings;
    $("progress").textContent =
      "통합 공시 " +
      fmt(job.done) +
      " / " +
      fmt(job.total) +
      "건 · " +
      (job.phase === "ready"
        ? "완료"
        : job.eta == null
          ? "남은 시간 계산 중"
          : "약 " + Math.ceil(job.eta / 60) + "분 남음");
    $("dartStatus").textContent = [
      job.opendart == null ? "" : "OpenDART " + fmt(job.opendart) + "건 · KIND " + fmt(job.kind) + "건",
      job.fallback ? "보완 대기 " + fmt(job.fallback) + "건" : "",
      status.opendart?.message,
    ]
      .filter(Boolean)
      .join(" · ");
    if (version === status.revision || $("editOverlay").classList.contains("open")) return;
    const response = await fetch("/api/market" + (version ? "?since=" + version : ""));
    if (!response.ok) throw Error();
    const payload = await response.json();
    if ($("editOverlay").classList.contains("open")) return;
    version = response.headers.get("X-Market-Revision");
    if (payload.today) marketToday = payload.today;
    if (payload.date) quoteDate = payload.date;
    if (!payload.partial) {
      quotes.clear();
      accounts.clear();
      base.clear();
    }
    for (const s of payload.stocks) {
      quotes.set(s.code, s);
      base.set(s.code, company(s));
    }
    if (!payload.partial || payload.stocks.length) rebuild();
    if ($("divOverlay").classList.contains("open")) popupList(allSchedule());
  } catch {
    $("progress").textContent = "서버 연결을 다시 시도하고 있어요.";
    if (!version) $("list").textContent = $("progress").textContent;
  } finally {
    refreshing = false;
  }
}
// Preserve the original controls with CSP-safe delegated handlers.
const actions = {
  click: {
    addDiv,
    addMemo,
    clearSearch,
    toggleSoon: () => {
      const active = $("dueSoon").getAttribute("aria-pressed") !== "true";
      $("dueSoon").setAttribute("aria-pressed", String(active));
      if (active) $("sortSelect").value = "date";
      else if ($("sortSelect").value === "date") $("sortSelect").value = "name";
      onSearch();
    },
    toggleYield: () => {
      $("yield3").setAttribute(
        "aria-pressed",
        String($("yield3").getAttribute("aria-pressed") !== "true"),
      );
      onSearch();
    },
    resetSearch,
    closeOv,
    copyJson,
    delCompany,
    delDiv,
    delMemo,
    downloadJson,
    editDiv,
    goCard,
    migrateOld,
    moreList,
    openEdit,
    openFin,
    openOv,
    openDart: () => $("dartSettings").showModal(),
    closeDart: () => $("dartSettings").close(),
    resetAll,
    saveEdit,
    saveFin,
    setOp,
    setTab,
    showDividendPopup,
    toggleFlag,
    toggleMode,
    scrollUp: () => window.scrollTo({ top: 0, behavior: "smooth" }),
    finCam: () => $("finCam").click(),
    finPhoto: () => $("finPhoto").click(),
    pasteImport: () => applyImport($("importText").value),
  },
  input: { onSearch, renderDivList, flagMemo },
  change: {
    finFromPhoto,
    importDivFile,
    importFile,
    importListing,
    sortList: () => {
      limit = 100;
      renderList();
    },
  },
  blur: { checkDupCode },
};
for (const [type, handlers] of Object.entries(actions)) {
  document.addEventListener(
    type,
    (event) => {
      const target = event.target.closest("[data-" + type + "]");
      if (!target) return;
      const name = target.dataset[type];
      if (Object.hasOwn(handlers, name))
        handlers[name](type === "change" ? target : target.dataset.arg, target.value);
    },
    type === "blur",
  );
}
document.addEventListener("visibilitychange", refresh);
setInterval(refresh, 10000);
refresh();
$("dartSettings").addEventListener("close", () => {
  $("dartForm").reset();
  $("dartResult").textContent = "";
});
$("dartForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button");
  if (button.disabled) return;
  const body = JSON.stringify({ new: $("dartKey").value.trim() });
  form.reset();
  for (const control of form.elements) control.disabled = true;
  const result = $("dartResult");
  result.textContent = "";
  button.textContent = "확인 중…";
  try {
    const response = await fetch("/api/opendart/rotate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      credentials: "omit",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
    result.style.color = response.ok ? "var(--gain)" : "var(--y)";
    const data = await response.json();
    if ($("dartSettings").open) result.textContent = data.message;
  } catch {
    result.style.color = "var(--y)";
    if ($("dartSettings").open)
      result.textContent = "서버 응답을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.";
  } finally {
    for (const control of form.elements) control.disabled = false;
    button.textContent = "확인 후 교체";
  }
});
