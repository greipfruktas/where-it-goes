const STORAGE_KEY = "where-it-goes-expenses-v1";
const GROUPS_KEY = "where-it-goes-groups-v1";
const STYLE_KEY = "where-it-goes-style-v1";
const IMPORT_RULES_KEY = "where-it-goes-import-rules-v1";
const styleOptions = {
  pocket: { label: "A", themeColor: "#f3ecdc" },
  neon: { label: "B", themeColor: "#151714" },
  swiss: { label: "C", themeColor: "#f7f7f2" }
};

const defaultCategories = [
  { name: "Food", emoji: "🥑", color: "#e6f0df" },
  { name: "Home", emoji: "🏡", color: "#f3e7d4" },
  { name: "Transport", emoji: "🚲", color: "#dfeaf0" },
  { name: "Bills", emoji: "🧾", color: "#eee4f0" },
  { name: "Shopping", emoji: "🛍️", color: "#f5e1df" },
  { name: "Health", emoji: "🩹", color: "#e2efea" },
  { name: "Fun", emoji: "🎟️", color: "#f4ebcf" },
  { name: "Other", emoji: "✨", color: "#e8e9e5" }
];
const labels = ["Must", "Work", "Family", "Treat", "Subscription"];

let expenses = loadExpenses();
let categories = loadCategories();
let selectedMonth = monthKey(new Date());
const PERIOD_KEY = "where-it-goes-period-v1";
const savedPeriod = loadPeriod();
let periodMode = savedPeriod?.mode ?? "month";
let rangeStart = savedPeriod?.start ?? `${selectedMonth}-01`;
let rangeEnd = savedPeriod?.end ?? endOfMonthString(selectedMonth);

function loadPeriod(key = PERIOD_KEY) {
  try {
    return validPeriod(JSON.parse(localStorage.getItem(key)));
  } catch { return null; }
}

function validPeriod(saved) {
  try {
    if (!["month", "range"].includes(saved?.mode)) return null;
    for (const date of [saved.start, saved.end]) {
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          date.startsWith("0000") || new Date(date).toISOString().slice(0, 10) !== date) return null;
    }
    return { mode: saved.mode, start: saved.start, end: saved.end };
  } catch { return null; }
}

let periodSession;
const periodField = "where_it_goes_period_v1";

function displayPeriod(period) {
  periodMode = period?.mode ?? "month";
  rangeStart = period?.start ?? `${selectedMonth}-01`;
  rangeEnd = period?.end ?? endOfMonthString(selectedMonth);
  render();
}

function cachePeriod(key, period, pending = false) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...period, pending }));
  } catch { /* Filtering still works when storage is unavailable. */ }
}

function savePeriod() {
  const period = validPeriod({ mode: periodMode, start: rangeStart, end: rangeEnd });
  if (!period) return;
  const session = periodSession;
  if (!session) return cachePeriod(PERIOD_KEY, period);
  session.pending = period;
  cachePeriod(session.key, period, true);
  clearTimeout(session.timer);
  session.timer = setTimeout(() => syncPeriod(session), 400);
}

async function syncPeriod(session) {
  if (!session || session !== periodSession || session.busy) return;
  session.busy = true;
  try {
    const result = await session.auth.getUser();
    const user = result.data?.user;
    if (session !== periodSession || result.error || user?.id !== session.id) return;
    const remote = validPeriod(user.user_metadata?.[periodField]);
    if (!session.pending && remote) {
      cachePeriod(session.key, remote);
      if (remote.mode !== periodMode || remote.start !== rangeStart || remote.end !== rangeEnd) displayPeriod(remote);
      return;
    }
    // Seed a new account only after confirming that it has no saved filter.
    const period = session.pending || loadPeriod(session.key) || loadPeriod();
    if (!period) return;
    const saved = await session.auth.updateUser({ data: { [periodField]: period } });
    if (session !== periodSession || saved.error || saved.data?.user?.id !== session.id) return;
    if (session.pending && session.pending !== period) {
      session.timer = setTimeout(() => syncPeriod(session), 400);
      return;
    }
    session.pending = null;
    cachePeriod(session.key, period);
    displayPeriod(period);
  } catch {
    // Pending edits are retried on reconnect, tab activation or the next refresh.
  } finally {
    session.busy = false;
  }
}

function usePeriodAccount(id, auth) {
  if (periodSession?.id === id) return;
  clearTimeout(periodSession?.timer);
  clearInterval(periodSession?.refresh);
  periodSession = null;
  if (!id) return displayPeriod(loadPeriod());
  const key = `${PERIOD_KEY}:${id}`;
  const cached = loadPeriod(key);
  const session = periodSession = { id, key, auth };
  try {
    if (JSON.parse(localStorage.getItem(key))?.pending) session.pending = cached;
  } catch { /* Ignore damaged cache. */ }
  displayPeriod(cached);
  syncPeriod(session);
  session.refresh = setInterval(() => {
    if (!document.hidden) syncPeriod(session);
  }, 60000);
}

window.addEventListener("online", () => syncPeriod(periodSession));
document.addEventListener("visibilitychange", () => syncPeriod(periodSession));
let selectedCategory = "Food";
let selectedLabels = [];
let selectedReimbursementPercent = 0;
let expandedBreakdownCategories = new Set();
let selectedStyle = loadStyle();
let importRules = loadImportRules();
let activePersonalNamespace = "guest";
const personalMutationListeners = new Set();

const $ = (selector) => document.querySelector(selector);
const money = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });

function localDateString(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function monthKey(date) {
  return localDateString(date).slice(0, 7);
}

function endOfMonthString(month) {
  const end = new Date(`${month}-01T12:00:00`);
  end.setMonth(end.getMonth() + 1);
  end.setDate(0);
  return localDateString(end);
}

function loadExpenses() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; }
  catch { return []; }
}

function loadCategories() {
  try {
    const saved = JSON.parse(localStorage.getItem(GROUPS_KEY)) || [];
    const normalized = saved
      .filter((category) => category?.name)
      .map((category, index) => ({
        name: String(category.name).trim(),
        emoji: String(category.emoji || defaultCategories[index]?.emoji || "✨").trim() || "✨",
        color: category.color || defaultCategories[index]?.color || "#e8e9e5",
        archived: category.archived === true
      }));
    return normalized.length ? normalized : [...defaultCategories];
  } catch {
    return [...defaultCategories];
  }
}

function loadStyle() {
  try {
    const saved = localStorage.getItem(STYLE_KEY);
    return styleOptions[saved] ? saved : "pocket";
  } catch {
    return "pocket";
  }
}

function activeCategories() {
  return categories.filter(({ archived }) => !archived);
}

function normalizeImportRules(value, availableCategories = categories) {
  const names = new Set((availableCategories || []).filter(({ archived }) => !archived).map(({ name }) => name));
  return (Array.isArray(value) ? value : []).filter((rule) =>
    typeof rule?.merchantKey === "string" && rule.merchantKey.trim()
    && typeof rule.category === "string" && names.has(rule.category)
    && Number.isFinite(Number(rule.updatedAt))
  ).map((rule) => ({ merchantKey: rule.merchantKey.trim(), category: rule.category, updatedAt: Number(rule.updatedAt) }));
}

function loadImportRules() {
  try { return normalizeImportRules(JSON.parse(localStorage.getItem(IMPORT_RULES_KEY)) || []); }
  catch { return []; }
}

function persist() {
  if (activePersonalNamespace === "guest") localStorage.setItem(STORAGE_KEY, JSON.stringify(expenses));
  else persistAccountSnapshot();
}

function persistCategories() {
  if (activePersonalNamespace === "guest") localStorage.setItem(GROUPS_KEY, JSON.stringify(categories));
  else persistAccountSnapshot();
}

function clonePersonalValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function recoverPersonalCategories(value, expenseItems = []) {
  if (Array.isArray(value) && value.length) return clonePersonalValue(value);
  const recovered = clonePersonalValue(defaultCategories);
  const known = new Set(recovered.map(({ name }) => name));
  for (const expense of Array.isArray(expenseItems) ? expenseItems : []) {
    const name = typeof expense?.category === "string" ? expense.category.trim() : "";
    if (!name || known.has(name)) continue;
    recovered.push({ name, emoji: "✨", color: "#e8e9e5" });
    known.add(name);
  }
  return recovered;
}

function accountCacheKey(namespace) {
  return `where-it-goes-personal-cache-v2:${encodeURIComponent(namespace)}`;
}

function persistAccountSnapshot() {
  const key = accountCacheKey(activePersonalNamespace);
  let deletedRows = [];
  try {
    const cached = JSON.parse(localStorage.getItem(key));
    deletedRows = Array.isArray(cached?.rows) ? cached.rows.filter((row) => row.deletedAt || row.deleted_at) : [];
  } catch {}
  localStorage.setItem(key, JSON.stringify({ rows: [...deletedRows, ...expenses], categories, style: selectedStyle, importRules }));
}

function emitPersonalMutation(mutation) {
  personalMutationListeners.forEach((listener) => listener(mutation));
}

function personalSnapshot() {
  return clonePersonalValue({ expenses, categories, style: selectedStyle, importRules });
}

function replacePersonalSnapshot(snapshot = {}) {
  expenses = clonePersonalValue(snapshot.expenses || snapshot.rows || []).filter((row) => !(row.deletedAt || row.deleted_at));
  categories = recoverPersonalCategories(snapshot.categories, expenses);
  selectedStyle = styleOptions[snapshot.style] ? snapshot.style : "pocket";
  importRules = normalizeImportRules(clonePersonalValue(snapshot.importRules || []), categories);
  if (!activeCategories().some(({ name }) => name === selectedCategory)) selectedCategory = activeCategories()[0]?.name || "";
  selectedLabels = [];
  expandedBreakdownCategories = new Set();
  persistCategories();
  persist();
  if (activePersonalNamespace === "guest") localStorage.setItem(STYLE_KEY, selectedStyle);
  if (activePersonalNamespace === "guest") localStorage.setItem(IMPORT_RULES_KEY, JSON.stringify(importRules));
  initChoices();
  applyAppStyle(selectedStyle, false);
  render();
}

globalThis.whereItGoesPersonalData = {
  usePeriodAccount,
  activeCategories: () => clonePersonalValue(activeCategories()),
  snapshot: personalSnapshot,
  replaceSnapshot: replacePersonalSnapshot,
  useNamespace(namespace, snapshot) {
    activePersonalNamespace = namespace || "guest";
    replacePersonalSnapshot(snapshot);
  },
  onMutation(listener) {
    personalMutationListeners.add(listener);
    return () => personalMutationListeners.delete(listener);
  },
  commitImportBatch(batch) {
    const nextExpenses = clonePersonalValue(batch?.expenses || []);
    const pendingRules = clonePersonalValue(batch?.learnedRules || []);
    nextExpenses.forEach(validateImportedExpense);
    const nextById = new Map(expenses.map((expense) => [expense.id, clonePersonalValue(expense)]));
    nextExpenses.forEach((expense) => nextById.set(expense.id, expense));
    let nextRules = clonePersonalValue(importRules);
    pendingRules.forEach((rule) => {
      const normalized = normalizeImportRules([rule], categories);
      if (!normalized.length) throw new Error("Import category rule is invalid");
      nextRules = nextRules.filter((item) => item.merchantKey !== normalized[0].merchantKey);
      nextRules.push(normalized[0]);
    });
    expenses = [...nextById.values()];
    importRules = nextRules;
    persist();
    if (activePersonalNamespace === "guest") localStorage.setItem(IMPORT_RULES_KEY, JSON.stringify(importRules));
    nextExpenses.forEach((expense) => emitPersonalMutation({ kind: "expense_upsert", expense: clonePersonalValue(expense) }));
    emitPersonalMutation({ kind: "settings_replace", settings: { categories: clonePersonalValue(categories), style: selectedStyle, importRules: clonePersonalValue(importRules) } });
    render();
    return nextExpenses.length;
  },
  showStorageError(message) { showToast(message); }
};

function validateImportedExpense(expense) {
  if (!expense || typeof expense.id !== "string" || !expense.id.trim()) throw new Error("Expense ID is invalid");
  if (!Number.isFinite(Number(expense.amount)) || Number(expense.amount) <= 0) throw new Error("Expense amount is invalid");
  if (!categories.some(({ name, archived }) => name === expense.category && !archived)) throw new Error("Expense category is invalid");
  if (!Array.isArray(expense.labels) || expense.labels.some((label) => !labels.includes(label))) throw new Error("Expense labels are invalid");
  const percent = Number(expense.reimbursementPercent);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error("Expense reimbursement is invalid");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(expense.date))) throw new Error("Expense date is invalid");
  if (typeof expense.note !== "string" || expense.note.length > 60) throw new Error("Expense description is invalid");
  if (!Number.isFinite(Number(expense.createdAt))) throw new Error("Expense creation time is invalid");
}

function formatDate(dateString, options = { day: "numeric", month: "short" }) {
  return new Intl.DateTimeFormat("en-IE", options).format(new Date(`${dateString}T12:00:00`));
}

function normalizedRange(start, end) {
  return start <= end ? { start, end } : { start: end, end: start };
}

function expensesForPeriod(items, period) {
  if (period.mode === "range") {
    const range = normalizedRange(period.start, period.end);
    return items.filter((expense) => expense.date >= range.start && expense.date <= range.end);
  }
  return items.filter((expense) => expense.date.startsWith(period.month));
}

function periodLabel(period) {
  if (period.mode !== "range") {
    return new Intl.DateTimeFormat("en-IE", { month: "long", year: "numeric" }).format(new Date(`${period.month}-15T12:00:00`));
  }
  const range = normalizedRange(period.start, period.end);
  return `${formatDate(range.start)} – ${formatDate(range.end)}`;
}

function shortDateLabel(dateString) {
  return formatDate(dateString, { day: "numeric", month: "short" });
}

function currentPeriod() {
  return periodMode === "range" ? { mode: "range", start: rangeStart, end: rangeEnd } : { mode: "month", month: selectedMonth };
}

function categoryFor(name) {
  return categories.find((category) => category.name === name)
    || defaultCategories.find((category) => category.name === name)
    || categories.at(-1)
    || defaultCategories.at(-1);
}

function applyAppStyle(style, save = true) {
  selectedStyle = styleOptions[style] ? style : "pocket";
  document.body.dataset.style = selectedStyle;
  if (document.documentElement) document.documentElement.dataset.style = selectedStyle;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", styleOptions[selectedStyle].themeColor);
  $("#styleButtonLabel").textContent = styleOptions[selectedStyle].label;
  document.querySelectorAll("[data-style-option]").forEach((button) => {
    const active = button.dataset.styleOption === selectedStyle;
    button.classList.toggle("selected", active);
    button.setAttribute("aria-pressed", String(active));
  });
  localStorage.setItem(STYLE_KEY, selectedStyle);
  if (save && activePersonalNamespace !== "guest") persistAccountSnapshot();
}

function renameCategory(state, oldName, nextCategory) {
  const nextName = String(nextCategory.name || oldName).trim() || oldName;
  const nextEmoji = String(nextCategory.emoji || "✨").trim().slice(0, 4) || "✨";
  const categories = state.categories.map((category) => category.name === oldName ? {
    ...category,
    name: nextName,
    emoji: nextEmoji
  } : category);
  const expenses = state.expenses.map((expense) => expense.category === oldName ? { ...expense, category: nextName } : expense);
  const selectedCategory = state.selectedCategory === oldName ? nextName : state.selectedCategory;
  const expandedCategories = new Set([...state.expandedCategories].map((category) => category === oldName ? nextName : category));
  return { categories, expenses, selectedCategory, expandedCategories };
}

function applyCategoryChanges(state, nextCategories) {
  const renameMap = new Map(state.categories.map((category, index) => [category.name, nextCategories[index]?.name || category.name]));
  const categories = nextCategories.map((category, index) => ({
    ...state.categories[index],
    ...category
  }));
  const expenses = state.expenses.map((expense) => renameMap.has(expense.category) ? { ...expense, category: renameMap.get(expense.category) } : expense);
  const selectedCategory = renameMap.get(state.selectedCategory) || state.selectedCategory;
  const expandedCategories = new Set([...state.expandedCategories].map((category) => renameMap.get(category) || category));
  return { categories, expenses, selectedCategory, expandedCategories };
}

function reimbursementPercent(expense) {
  return Math.min(100, Math.max(0, Number(expense.reimbursementPercent) || 0));
}

function amountComingBack(expense) {
  return expense.amount * reimbursementPercent(expense) / 100;
}

function yourShare(expense) {
  return expense.amount - amountComingBack(expense);
}

function initChoices(existingCategory) {
  $("#categoryChoices").innerHTML = categories.filter(({ name, archived }) => !archived || name === existingCategory).map(({ name, emoji }) => `
    <button class="choice${name === selectedCategory ? " selected" : ""}" type="button" data-category="${escapeHTML(name)}">
      <span class="emoji">${escapeHTML(emoji)}</span><span>${escapeHTML(name)}</span>
    </button>`).join("");
  $("#labelChoices").innerHTML = labels.map((label) => `
    <button class="label-choice" type="button" data-label="${label}">${label}</button>`).join("");
}

function render() {
  const period = currentPeriod();
  const filtered = expensesForPeriod(expenses, period)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const paidTotal = filtered.reduce((sum, expense) => sum + expense.amount, 0);
  const comingBackTotal = filtered.reduce((sum, expense) => sum + amountComingBack(expense), 0);
  const total = paidTotal - comingBackTotal;

  $("#monthLabel").textContent = periodLabel({ mode: "month", month: selectedMonth });
  $("#monthInput").value = selectedMonth;
  $("#rangeStartInput").value = rangeStart;
  $("#rangeEndInput").value = rangeEnd;
  updateRangeDisplays();
  $("#monthControls").hidden = periodMode !== "month";
  $("#rangeControls").hidden = periodMode !== "range";
  document.querySelectorAll("[data-period-mode]").forEach((button) => {
    const selected = button.dataset.periodMode === periodMode;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  $("#periodTotalLabel").textContent = "Your share";
  $("#monthTotal").textContent = money.format(total);
  $("#expenseCount").textContent = filtered.length ? `${filtered.length} entr${filtered.length === 1 ? "y" : "ies"}` : "No entries yet";
  $("#reimbursementSummary").hidden = comingBackTotal === 0;
  $("#reimbursementSummary").textContent = `${money.format(comingBackTotal)} back`;
  $("#moneyWheel").style.background = categoryWheelGradient(filtered, total);

  renderBreakdown(filtered, total);
  renderExpenseList($("#recentList"), filtered.slice(0, 4), periodMode === "range" ? "No expenses in this date range." : "No expenses this month. Add your first one.");
  renderHistory();
}

function updateRangeDisplays() {
  $("#rangeStartDisplay").textContent = shortDateLabel(rangeStart);
  $("#rangeEndDisplay").textContent = shortDateLabel(rangeEnd);
}

function categoryTotals(monthly, total) {
  const totals = monthly.reduce((map, expense) => {
    map[expense.category] = (map[expense.category] || 0) + yourShare(expense);
    return map;
  }, Object.create(null));
  const expensesByCategory = monthly.reduce((map, expense) => {
    map[expense.category] = [...(map[expense.category] || []), expense];
    return map;
  }, Object.create(null));
  return Object.entries(totals)
    .sort((a, b) => b[1] - a[1])
    .map(([name, amount]) => ({
      name,
      amount,
      category: categoryFor(name),
      percent: total ? Math.round((amount / total) * 100) : 0,
      expenses: expensesByCategory[name] || []
    }));
}

function categoryWheelGradient(monthly, total) {
  const rows = categoryTotals(monthly, total).filter((row) => row.amount > 0);
  if (!rows.length || total <= 0) return "linear-gradient(145deg, rgba(255,255,255,.22), rgba(255,255,255,.06))";
  let cursor = 0;
  const stops = rows.map((row, index) => {
    const start = cursor;
    const end = index === rows.length - 1 ? 100 : cursor + (row.amount / total) * 100;
    cursor = end;
    return `${wheelColor(row.category.color)} ${start.toFixed(2).replace(/\.00$/, "")}% ${end.toFixed(2).replace(/\.00$/, "")}%`;
  });
  return `conic-gradient(${stops.join(", ")})`;
}

function wheelColor(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  return color.toLowerCase();
}

function breakdownMarkup(monthly, total, expandedCategories) {
  const rows = categoryTotals(monthly, total);
  return rows.length ? rows.map(({ name, amount, category, percent, expenses }) => {
    const expanded = expandedCategories.has(name);
    return `<div class="breakdown-group${expanded ? " open" : ""}">
      <button class="breakdown-row" type="button" data-breakdown-category="${escapeHTML(name)}" aria-expanded="${expanded}">
        <div class="category-icon" style="background:${category.color}">${escapeHTML(category.emoji)}</div>
        <div class="breakdown-copy"><strong>${escapeHTML(name)}</strong><div class="progress"><span style="width:${percent}%"></span></div></div>
        <div class="breakdown-amount"><strong>${money.format(amount)}</strong><span>${percent}% · ${expenses.length} item${expenses.length === 1 ? "" : "s"}</span></div>
        <span class="breakdown-chevron" aria-hidden="true">⌄</span>
      </button>
      ${expanded ? `<div class="breakdown-expenses">${expenses.map(expenseMarkup).join("")}</div>` : ""}
    </div>`;
  }).join("") : `<div class="empty-state">Your category breakdown will appear here.</div>`;
}

function renderBreakdown(monthly, total) {
  $("#breakdown").innerHTML = breakdownMarkup(monthly, total, expandedBreakdownCategories);
}

function expenseMarkup(expense) {
  const category = categoryFor(expense.category);
  const percentBack = reimbursementPercent(expense);
  const detail = [expense.category, ...(expense.labels || []), formatDate(expense.date)].join(" · ");
  return `<button class="expense-item" data-expense-id="${expense.id}">
    <span class="category-icon" style="background:${category.color}">${escapeHTML(category.emoji)}</span>
    <span class="expense-main"><strong>${escapeHTML(expense.note || expense.category)}</strong><span>${escapeHTML(detail)}</span></span>
    <span class="expense-price"><strong>${money.format(expense.amount)}</strong><span>${percentBack ? `${money.format(yourShare(expense))} yours` : "Paid"}</span></span>
  </button>`;
}

function renderExpenseList(container, items, emptyMessage) {
  container.innerHTML = items.length ? items.map(expenseMarkup).join("") : `<div class="empty-state">${emptyMessage}</div>`;
}

function renderHistory() {
  const query = $("#searchInput").value.trim().toLowerCase();
  const filtered = [...expenses]
    .filter((expense) => [expense.category, expense.note, ...(expense.labels || [])].join(" ").toLowerCase().includes(query))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);

  if (!filtered.length) {
    $("#historyList").innerHTML = `<div class="empty-state">${query ? "No matching expenses." : "Your expenses will collect here."}</div>`;
    return;
  }
  let previous = "";
  $("#historyList").innerHTML = filtered.map((expense) => {
    const heading = expense.date === previous ? "" : `<div class="date-divider">${formatDate(expense.date, { weekday: "short", day: "numeric", month: "long", year: "numeric" })}</div>`;
    previous = expense.date;
    return heading + expenseMarkup(expense);
  }).join("");
}

function escapeHTML(value = "") {
  return value.replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

function openSheet(expense = null) {
  $("#expenseForm").reset();
  $("#expenseId").value = expense?.id || "";
  $("#dateInput").value = expense?.date || localDateString();
  $("#amountInput").value = expense ? expense.amount.toFixed(2) : "";
  $("#noteInput").value = expense?.note || "";
  selectedCategory = expense?.category || categories.find(({ archived }) => !archived)?.name || "";
  initChoices(expense?.category);
  selectedLabels = [...(expense?.labels || [])];
  selectedReimbursementPercent = reimbursementPercent(expense || {});
  $("#customReimbursementInput").value = selectedReimbursementPercent && ![50, 100].includes(selectedReimbursementPercent) ? selectedReimbursementPercent : 25;
  $("#formModeLabel").textContent = expense ? "EDIT ENTRY" : "NEW ENTRY";
  $("#sheetTitle").textContent = expense ? "Edit expense" : "Add expense";
  $("#deleteButton").hidden = !expense;
  updateChoices();
  $("#expenseSheet").hidden = false;
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => $("#amountInput").focus());
}

function closeSheet() {
  $("#expenseSheet").hidden = true;
  document.body.style.overflow = "";
}

const categoryIcons = ["🥑", "🏡", "🚲", "🧾", "🛍️", "🩹", "🎟️", "✨", "🍔", "☕", "🛒", "🚗", "🚌", "✈️", "⛽", "🐾", "🎁", "📚", "💻", "📱", "💡", "💊", "🎮", "🏋️", "👕", "💰", "🧳", "🛠️"];

function categoryIcon(value) {
  return /^(?:\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*$/u.test(value) ? value : "✨";
}

function categoryEditRow(category, index) {
  const icon = categoryIcon(category.emoji);
  const icons = categoryIcons.includes(icon) ? categoryIcons : [icon, ...categoryIcons];
  return `
    <div class="group-edit-row" data-category-row>
      <details class="category-icon-picker">
        <summary aria-label="Choose icon for ${escapeHTML(category.name || "new category")}">${icon}</summary>
        <div class="category-icon-options">${icons.map((option) => `<button type="button" data-category-icon="${option}" aria-label="Use ${option}" aria-pressed="${option === icon}">${option}</button>`).join("")}</div>
        <input type="hidden" data-group-emoji="${index}" value="${icon}" />
      </details>
      <input class="group-name-input" data-group-name="${index}" maxlength="24" value="${escapeHTML(category.name)}" aria-label="${escapeHTML(category.name)} name" />
      <label class="category-archive"><input type="checkbox" data-archive-category aria-label="Archive ${escapeHTML(category.name || "new category")}"${category.archived ? " checked" : ""} /> Archive</label>
    </div>`;
}

function openGroupsSheet() {
  $("#groupsList").innerHTML = categories.map(categoryEditRow).join("");
  $("#groupsSheet").hidden = false;
  document.body.style.overflow = "hidden";
}

function closeGroupsSheet() {
  $("#groupsSheet").hidden = true;
  document.body.style.overflow = $("#expenseSheet").hidden ? "" : "hidden";
}

function saveGroups() {
  const nextCategories = [...$("#groupsList").querySelectorAll("[data-category-row]")].map((row, index) => {
    const previous = categories[index];
    const archived = row.querySelector("[data-archive-category]").checked;
    return {
      color: previous?.color || defaultCategories[index % defaultCategories.length].color,
      name: archived && previous ? previous.name : row.querySelector("[data-group-name]").value.trim(),
      emoji: archived && previous ? previous.emoji : categoryIcon(row.querySelector("[data-group-emoji]").value),
      archived
    };
  }).filter((category, index) => index < categories.length || category.name);
  if (!nextCategories.some(({ archived }) => !archived)) { showToast("Keep at least one active category"); return; }
  if (nextCategories.some((category) => !category.name)) { showToast("Category name needed"); return; }
  const lowerNames = nextCategories.map((category) => category.name.toLowerCase());
  if (new Set(lowerNames).size !== lowerNames.length) { showToast("Category names must be unique"); return; }

  const oldCategories = categories;
  ({ categories, expenses, selectedCategory, expandedCategories: expandedBreakdownCategories } = applyCategoryChanges({
    categories,
    expenses,
    selectedCategory,
    expandedCategories: expandedBreakdownCategories
  }, nextCategories));
  if (!activeCategories().some(({ name }) => name === selectedCategory)) selectedCategory = activeCategories()[0]?.name || "";
  const renameMap = new Map(oldCategories.map((category, index) => [category.name, nextCategories[index]?.name || category.name]));
  importRules = normalizeImportRules(importRules.map((rule) => ({ ...rule, category: renameMap.get(rule.category) || rule.category })), categories);

  persistCategories();
  persist();
  if (activePersonalNamespace === "guest") localStorage.setItem(IMPORT_RULES_KEY, JSON.stringify(importRules));
  emitPersonalMutation({ kind: "settings_replace", settings: { categories: clonePersonalValue(categories), style: selectedStyle, importRules: clonePersonalValue(importRules) } });
  initChoices();
  updateChoices();
  render();
  closeGroupsSheet();
  showToast("Categories updated");
}

function updateChoices() {
  document.querySelectorAll("[data-category]").forEach((button) => button.classList.toggle("selected", button.dataset.category === selectedCategory));
  document.querySelectorAll("[data-label]").forEach((button) => button.classList.toggle("selected", selectedLabels.includes(button.dataset.label)));
  const enabled = selectedReimbursementPercent > 0;
  const preset = [50, 100].includes(selectedReimbursementPercent) ? String(selectedReimbursementPercent) : "custom";
  $("#reimbursementToggle").classList.toggle("selected", enabled);
  $("#reimbursementToggle").setAttribute("aria-checked", String(enabled));
  $("#reimbursementDetails").hidden = !enabled;
  document.querySelectorAll("[data-reimbursement]").forEach((button) => button.classList.toggle("selected", button.dataset.reimbursement === preset));
  $("#customReimbursementField").hidden = !enabled || preset !== "custom";
  updateReimbursementPreview();
}

function updateReimbursementPreview() {
  const amount = Number.parseFloat($("#amountInput").value) || 0;
  const comingBack = amount * selectedReimbursementPercent / 100;
  $("#reimbursementPreview").hidden = selectedReimbursementPercent === 0 || amount === 0;
  $("#reimbursementPreview").textContent = `${money.format(comingBack)} coming back · your share ${money.format(amount - comingBack)}`;
}

function showToast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => $("#toast").classList.remove("show"), 1800);
}

function downloadFile(content, type, filename) {
  const blob = new Blob([content], { type });
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
  link.click();
  URL.revokeObjectURL(link.href);
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function expensesCSV() {
  const headers = ["Date", "Category", "Labels", "Note", "Paid", "Coming back %", "Coming back", "Your share"];
  const rows = [...expenses]
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
    .map((expense) => [
      expense.date,
      expense.category,
      (expense.labels || []).join(", "),
      expense.note || "",
      expense.amount.toFixed(2),
      reimbursementPercent(expense),
      amountComingBack(expense).toFixed(2),
      yourShare(expense).toFixed(2)
    ]);
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

function exportExpenses(format) {
  if (!expenses.length) { showToast("Nothing to export yet"); return; }
  if (format === "csv") {
    downloadFile(`\uFEFF${expensesCSV()}`, "text/csv;charset=utf-8", `where-it-goes-${localDateString()}.csv`);
    showToast("Excel export ready");
    return;
  }
  downloadFile(JSON.stringify(expenses, null, 2), "application/json", `where-it-goes-${localDateString()}.json`);
  showToast("Backup export ready");
}

function toggleExportMenu(forceOpen = null) {
  const menu = $("#exportMenu");
  const open = forceOpen ?? menu.hidden;
  menu.hidden = !open;
  $("#exportButton").setAttribute("aria-expanded", String(open));
}

function toggleStyleMenu(forceOpen = null) {
  const menu = $("#styleMenu");
  const open = forceOpen ?? menu.hidden;
  menu.hidden = !open;
  $("#styleButton").setAttribute("aria-expanded", String(open));
}

function switchView(view) {
  document.querySelectorAll(".view").forEach((element) => element.classList.toggle("active", element.id === `${view}View`));
  document.querySelectorAll(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  $(".topbar").style.display = view === "overview" ? "" : "none";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function changeMonth(delta) {
  const date = new Date(`${selectedMonth}-15T12:00:00`);
  date.setMonth(date.getMonth() + delta);
  selectedMonth = monthKey(date);
  render();
}

initChoices();
applyAppStyle(selectedStyle, false);
render();

$("#addButton").addEventListener("click", () => openSheet());
$("#closeSheet").addEventListener("click", closeSheet);
$("#expenseSheet").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeSheet(); });
$("#manageGroupsButton").addEventListener("click", openGroupsSheet);
$("#closeGroupsSheet").addEventListener("click", closeGroupsSheet);
$("#groupsSheet").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeGroupsSheet(); });
$("#saveGroupsButton").addEventListener("click", saveGroups);
$("#groupsList").addEventListener("click", (event) => {
  const option = event.target.closest("[data-category-icon]");
  if (!option) return;
  const picker = option.closest(".category-icon-picker");
  const icon = option.dataset.categoryIcon;
  picker.querySelector("[data-group-emoji]").value = icon;
  const trigger = picker.querySelector("summary");
  trigger.textContent = icon;
  picker.querySelectorAll("[data-category-icon]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button === option));
  });
  picker.open = false;
  trigger.focus();
});
$("#addCategoryButton").addEventListener("click", () => {
  const list = $("#groupsList");
  const index = list.querySelectorAll("[data-category-row]").length;
  list.insertAdjacentHTML("beforeend", categoryEditRow({ name: "", emoji: "✨" }, index));
  list.querySelector(`[data-group-name="${index}"]`)?.focus();
});
$("#categoryChoices").addEventListener("click", (event) => {
  const button = event.target.closest("[data-category]");
  if (button) { selectedCategory = button.dataset.category; updateChoices(); }
});
$("#labelChoices").addEventListener("click", (event) => {
  const button = event.target.closest("[data-label]");
  if (!button) return;
  selectedLabels = selectedLabels.includes(button.dataset.label) ? selectedLabels.filter((label) => label !== button.dataset.label) : [...selectedLabels, button.dataset.label];
  updateChoices();
});
$("#reimbursementToggle").addEventListener("click", () => {
  const enabled = selectedReimbursementPercent > 0;
  selectedReimbursementPercent = enabled ? 0 : 50;
  updateChoices();
});
$("#reimbursementChoices").addEventListener("click", (event) => {
  const button = event.target.closest("[data-reimbursement]");
  if (!button) return;
  selectedReimbursementPercent = button.dataset.reimbursement === "custom" ? Math.min(100, Math.max(1, Number($("#customReimbursementInput").value) || 25)) : Number(button.dataset.reimbursement);
  updateChoices();
});
$("#customReimbursementInput").addEventListener("input", (event) => {
  selectedReimbursementPercent = Math.min(100, Math.max(1, Number(event.target.value) || 1));
  updateChoices();
});
$("#amountInput").addEventListener("input", (event) => {
  event.target.value = event.target.value.replace(",", ".").replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
  updateReimbursementPreview();
});
$("#expenseForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const amount = Number.parseFloat($("#amountInput").value);
  if (!amount || amount <= 0) { showToast("Enter an amount first"); return; }
  const id = $("#expenseId").value;
  if (!categories.some(({ name, archived }) => name === selectedCategory && !archived)
      && !(id && expenses.some((item) => item.id === id && item.category === selectedCategory))) {
    showToast("Choose a category"); return;
  }
  const entry = {
    id: id || crypto.randomUUID(), amount, category: selectedCategory, labels: selectedLabels, reimbursementPercent: selectedReimbursementPercent,
    date: $("#dateInput").value, note: $("#noteInput").value.trim(), createdAt: id ? expenses.find((item) => item.id === id)?.createdAt : Date.now()
  };
  expenses = id ? expenses.map((item) => item.id === id ? entry : item) : [...expenses, entry];
  selectedMonth = entry.date.slice(0, 7);
  persist(); emitPersonalMutation({ kind: "expense_upsert", expense: clonePersonalValue(entry) }); closeSheet(); render(); switchView("overview"); showToast(id ? "Expense updated" : "Expense saved");
});
$("#deleteButton").addEventListener("click", () => {
  const id = $("#expenseId").value;
  expenses = expenses.filter((item) => item.id !== id);
  persist(); emitPersonalMutation({ kind: "expense_delete", expenseId: id }); closeSheet(); render(); showToast("Expense deleted");
});
document.addEventListener("click", (event) => {
  const expenseButton = event.target.closest("[data-expense-id]");
  if (expenseButton) openSheet(expenses.find((item) => item.id === expenseButton.dataset.expenseId));
  const breakdownButton = event.target.closest("[data-breakdown-category]");
  if (breakdownButton) {
    const category = breakdownButton.dataset.breakdownCategory;
    expandedBreakdownCategories = new Set(expandedBreakdownCategories);
    expandedBreakdownCategories.has(category) ? expandedBreakdownCategories.delete(category) : expandedBreakdownCategories.add(category);
    render();
    return;
  }
  const viewButton = event.target.closest("[data-view], [data-view-target]");
  if (viewButton) switchView(viewButton.dataset.view || viewButton.dataset.viewTarget);
});
$("#previousMonth").addEventListener("click", () => changeMonth(-1));
$("#nextMonth").addEventListener("click", () => changeMonth(1));
$("#monthLabel").addEventListener("click", () => $("#monthInput").showPicker?.());
$("#monthInput").addEventListener("change", (event) => { if (event.target.value) { selectedMonth = event.target.value; render(); } });
document.querySelectorAll("[data-period-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    periodMode = button.dataset.periodMode;
    savePeriod();
    render();
  });
});
function updateRangeStart(event) {
  if (!event.target.value) return;
  rangeStart = event.target.value;
  savePeriod();
  render();
}

function updateRangeEnd(event) {
  if (!event.target.value) return;
  rangeEnd = event.target.value;
  savePeriod();
  render();
}

$("#rangeStartInput").addEventListener("input", updateRangeStart);
$("#rangeStartInput").addEventListener("change", updateRangeStart);
$("#rangeEndInput").addEventListener("input", updateRangeEnd);
$("#rangeEndInput").addEventListener("change", updateRangeEnd);
$("#searchInput").addEventListener("input", renderHistory);
$("#exportButton").addEventListener("click", (event) => {
  event.stopPropagation();
  toggleStyleMenu(false);
  toggleExportMenu();
});
$("#exportMenu").addEventListener("click", (event) => {
  event.stopPropagation();
  const button = event.target.closest("[data-export-format]");
  if (!button) return;
  toggleExportMenu(false);
  exportExpenses(button.dataset.exportFormat);
});
$("#styleButton").addEventListener("click", (event) => {
  event.stopPropagation();
  toggleExportMenu(false);
  toggleStyleMenu();
});
$("#styleMenu").addEventListener("click", (event) => {
  event.stopPropagation();
  const button = event.target.closest("[data-style-option]");
  if (!button) return;
  applyAppStyle(button.dataset.styleOption);
  emitPersonalMutation({ kind: "settings_replace", settings: { categories: clonePersonalValue(categories), style: selectedStyle, importRules: clonePersonalValue(importRules) } });
  toggleStyleMenu(false);
  showToast(`Style ${styleOptions[selectedStyle].label} applied`);
});
document.addEventListener("click", () => { toggleExportMenu(false); toggleStyleMenu(false); });
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  toggleExportMenu(false);
  toggleStyleMenu(false);
  if (!$("#expenseSheet").hidden) closeSheet();
});

if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js"));
