import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CircleDollarSign,
  Copy,
  ClipboardList,
  Download,
  History as HistoryIcon,
  Home,
  LoaderCircle,
  LogOut,
  PiggyBank,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Save,
  SwatchBook,
  Trash2,
  Undo2,
  Upload,
  UserCircle,
  WalletCards,
  Wrench,
  X
} from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Customized, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, apiFallbacksEnabled } from "./api";
import { ImportCoverageTable } from "./ImportCoverageTable";
import { categories as fallbackCategories, users as fallbackUsers } from "./mockData";
import type { Category, Currency, DashboardSummary, Expense, ExpenseSource, FundSummary, ImportBatch, ImportLine, MercadoPagoIntegration, ReceiptImport, ReceiptItem, SharedScope, User } from "./types";

function money(value: string | number, currency = "ARS") {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "ARS" ? 0 : 2,
    minimumFractionDigits: currency === "ARS" ? 0 : 2
  }).format(Number(value));
}

function numberFormat(value: string | number) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(Number(value));
}

function economicNumber(value: string | number) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(Math.round(Number(value) || 0));
}

function integerValue(value: string | number) {
  if (value === "") return "";
  return String(Math.round(Number(value) || 0));
}

function digitsOnly(value: string, max?: number) {
  const digits = value.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  if (!digits) return "";
  const number = Number(digits);
  return String(max === undefined ? number : Math.min(max, number));
}

function fxSourceLabel(source?: string) {
  return {
    blue_average: "Dolar blue promedio",
    fallback_local: "Fallback local"
  }[source ?? ""] ?? source ?? "Sin fuente";
}

const chartColors = ["#334155", "#475569", "#64748b", "#71717a", "#94a3b8", "#0ea5e9", "#2563eb", "#60a5fa", "#38bdf8", "#ef4444"];
const payerColors = ["#22c55e", "#f97316", "#38bdf8", "#e879f9", "#facc15", "#fb7185", "#a78bfa", "#14b8a6"];
const noDashboardCategoriesSelected = -1;
const legendOrder = [
  "Delivery",
  "Servicios",
  "Suscripciones",
  "Salud",
  "Auto",
  "Transporte",
  "Ocio / gasto personal",
  "Vacaciones",
  "Vestimenta",
  "Regalos",
  "Sin categoria"
];

const sharedDescriptionTokens = ["SUPERMERC", "CARREFOUR", "COTO", "JUMBO", "DISCO", "CHANGOMAS", "CHANGO MAS", "VEA ", "DIA %", "DIA ONLINE", "CARNICER", "FRIGORIFICO", "VERDULER"];
const personalServiceTokens = ["OPENAI", "CHATGPT", "TELEFONIA MOVIL", "TELEFONO MOVIL", "LINEA MOVIL", "MOVISTAR MOVIL", "CLARO MOVIL", "PERSONAL FLOW MOVIL", "TUENTI"];
const mobileProviderTokens = ["MOVISTAR", "CLARO", "PERSONAL", "TUENTI"];
const homeServiceTokens = ["HOGAR", "FIBRA", "INTERNET", "BANDA ANCHA", "FLOW"];

function initialSharedSuggestion(description: string, categoryName?: string) {
  const normalized = description.toUpperCase();
  if (personalServiceTokens.some((token) => normalized.includes(token))) return false;
  if (mobileProviderTokens.some((token) => normalized.includes(token)) && !homeServiceTokens.some((token) => normalized.includes(token))) return false;
  if (categoryName === "Servicios") return true;
  return sharedDescriptionTokens.some((token) => normalized.includes(token));
}

function toChartRows(rows: Array<Record<string, string>>) {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, key === "period" ? value : Number(value)])
    )
  ) as Array<Record<string, string | number>>;
}

function chartKeys(rows: Array<Record<string, string | number>>) {
  return Array.from(new Set(rows.flatMap((row) => Object.keys(row).filter((key) => key !== "period"))));
}

function orderedKeysByFirstValue(rows: Array<Record<string, string | number>>, categories: Array<Pick<Category, "name">>) {
  const keys = chartKeys(rows);
  const categoryOrder = new Map(categories.map((category, index) => [category.name, index]));
  return keys.sort((a, b) => {
    const firstA = rows.findIndex((row) => Number(row[a] ?? 0) !== 0);
    const firstB = rows.findIndex((row) => Number(row[b] ?? 0) !== 0);
    if (firstA !== firstB) return firstA - firstB;
    return (categoryOrder.get(a) ?? 999) - (categoryOrder.get(b) ?? 999);
  });
}

function rowTotal(row: Record<string, string | number> | undefined, keys: string[]) {
  if (!row) return 0;
  return keys.reduce((sum, key) => sum + Number(row[key] ?? 0), 0);
}

function netVisibleConsumptionRows(rows: Array<Record<string, string | number>>, keys: string[]) {
  return rows.map((row) => {
    const positiveTotal = keys.reduce((sum, key) => sum + Math.max(0, Number(row[key] ?? 0)), 0);
    const netTotal = Math.max(0, rowTotal(row, keys));
    const ratio = positiveTotal > 0 && netTotal < positiveTotal ? netTotal / positiveTotal : 1;
    return Object.fromEntries([
      ["period", row.period],
      ...keys.map((key) => [key, Math.max(0, Number(row[key] ?? 0)) * ratio])
    ]);
  }) as Array<Record<string, string | number>>;
}

function sortKeysByFinalAmount(rows: Array<Record<string, string | number>>, keys: string[]) {
  const row = [...rows].reverse().find((item) => rowTotal(item, keys) !== 0);
  return [...keys].sort((a, b) => Number(row?.[b] ?? 0) - Number(row?.[a] ?? 0));
}

function categoryNames(categories: Array<Pick<Category, "name">>) {
  return categories.map((category) => category.name);
}

function sortLegendNames(names: string[]) {
  const order = new Map(legendOrder.map((name, index) => [name, index]));
  return [...names].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b));
}

function monthPeriods(year: number) {
  return Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`);
}

function currentMonthPeriod(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function currentDateInputValue(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function periodEndDate(period: string) {
  const [year, month] = period.split("-").map(Number);
  const day = new Date(year, month, 0).getDate();
  return `${period}-${String(day).padStart(2, "0")}`;
}

function spreadsheetXmlValue(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function downloadExpensesXls(expenses: Expense[], categories: Category[], users: User[]) {
  const headers = ["Fecha", "Descripcion", "Pagado por", "Categoria", "Subcategoria", "Origen", "Alcance", "Recurrente", "Moneda", "Importe original", "Importe ARS", "Nota"];
  const rows = expenses.map((expense) => {
    const category = categories.find((item) => item.id === expense.category_id);
    const subcategory = category?.subcategories?.find((item) => item.id === expense.subcategory_id);
    return [
      expense.date,
      expense.description,
      users.find((item) => item.id === expense.paid_by_user_id)?.display_name ?? `Usuario #${expense.paid_by_user_id}`,
      category?.name ?? "Sin categoria",
      subcategory?.name ?? "",
      sourceLabel(expense.source, expense.card_network),
      expense.is_shared ? "Compartido" : "Personal",
      expense.is_recurring ? "Si" : "No",
      expense.currency,
      expense.original_amount,
      expense.amount_ars,
      expense.notes ?? ""
    ];
  });
  const xmlRows = [headers, ...rows]
    .map((row) => `<Row>${row.map((value) => `<Cell><Data ss:Type="String">${spreadsheetXmlValue(value)}</Data></Cell>`).join("")}</Row>`)
    .join("");
  const workbook = `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Consumos"><Table>${xmlRows}</Table></Worksheet></Workbook>`;
  const url = URL.createObjectURL(new Blob(["\ufeff", workbook], { type: "application/vnd.ms-excel;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `consumos-filtrados-${currentDateInputValue()}.xls`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function importDescriptionStorageKey(homeId: number, batchId: number) {
  return `spent-analyzer:import-descriptions:${homeId}:${batchId}`;
}

function storedImportDescriptions(homeId: number, batchId: number) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(importDescriptionStorageKey(homeId, batchId)) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length <= 240)
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

function clearStoredImportDescriptions(homeId: number, batchId: number) {
  window.localStorage.removeItem(importDescriptionStorageKey(homeId, batchId));
}

function shiftMonthPeriod(period: string, offset: number) {
  const [year, month] = period.split("-").map(Number);
  const date = new Date(year, month - 1 + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthWindowEnding(period: string, size: number) {
  return Array.from({ length: size }, (_, index) => shiftMonthPeriod(period, index - size + 1));
}

function fillMonthlyRows(rows: Array<Record<string, string | number>>, periods: string[], keys: string[]) {
  const byPeriod = new Map(rows.map((row) => [String(row.period), row]));
  return periods.map((period) => {
    const existing = byPeriod.get(period) ?? { period };
    return Object.fromEntries([
      ["period", period],
      ...keys.map((key) => [key, Number(existing[key] ?? 0)])
    ]);
  }) as Array<Record<string, string | number>>;
}

function fillCumulativeRows(rows: Array<Record<string, string | number>>, periods: string[], keys: string[]) {
  const byPeriod = new Map(rows.map((row) => [String(row.period), row]));
  const running: Record<string, number> = Object.fromEntries(keys.map((key) => [key, 0]));
  return periods.map((period) => {
    const existing = byPeriod.get(period);
    for (const key of keys) {
      if (existing && existing[key] !== undefined) running[key] = Number(existing[key] ?? 0);
    }
    return Object.fromEntries([
      ["period", period],
      ...keys.map((key) => [key, running[key] ?? 0])
    ]);
  }) as Array<Record<string, string | number>>;
}

function monthLabel(period: string) {
  const [year, month] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
}

function axisMonthLabel(period: string) {
  const [year, month] = period.split("-").map(Number);
  const name = new Intl.DateTimeFormat("es-AR", { month: "long" }).format(new Date(year, month - 1, 1));
  return `${period} (${name.charAt(0).toUpperCase()}${name.slice(1)})`;
}

function buildSortedStackRows(rows: Array<Record<string, string | number>>, periods: string[], keys: string[]) {
  const byPeriod = new Map(rows.map((row) => [String(row.period), row]));
  return periods.map((period) => {
    const row = byPeriod.get(period) ?? { period };
    const sorted = [...keys].sort((a, b) => Number(row[b] ?? 0) - Number(row[a] ?? 0));
    const output: Record<string, string | number> = {
      period,
      period_label: axisMonthLabel(period),
      monthly_total: keys.reduce((sum, key) => sum + Number(row[key] ?? 0), 0)
    };
    sorted.forEach((key, index) => {
      output[`slot_${index}`] = Number(row[key] ?? 0);
      output[`slot_${index}_category`] = key;
    });
    return output;
  });
}

function expensePeriod(expense: Pick<Expense, "date">) {
  return expense.date.slice(0, 7);
}

function groupExpensesByMonth(expenses: Expense[]) {
  return expenses.reduce<Record<string, Expense[]>>((acc, expense) => {
    const period = expensePeriod(expense);
    acc[period] = acc[period] ?? [];
    acc[period].push(expense);
    return acc;
  }, {});
}

function totalsByCurrency(expenses: Expense[]) {
  return expenses.reduce<Record<Currency, number>>((acc, expense) => {
    acc[expense.currency] = (acc[expense.currency] ?? 0) + Number(expense.original_amount);
    return acc;
  }, {} as Record<Currency, number>);
}

function formatCurrencyTotals(totals: Partial<Record<Currency, number>>) {
  return (["ARS", "USD"] as Currency[])
    .filter((currency) => Math.abs(totals[currency] ?? 0) > 0)
    .map((currency) => money(totals[currency] ?? 0, currency))
    .join(" / ") || money(0);
}

type ExpenseSortKey = "date" | "description" | "paid_by" | "category" | "source" | "shared" | "recurring" | "amount" | "notes";
type ExpenseSort = { key: ExpenseSortKey; direction: "asc" | "desc" };
type AverageSortKey = "category" | "currentMonth" | "lastMonth" | "average6";
type AverageSort = { key: AverageSortKey; direction: "asc" | "desc" };

function sortIndicator(sort: ExpenseSort, key: ExpenseSortKey) {
  if (sort.key !== key) return "";
  return sort.direction === "asc" ? " ↑" : " ↓";
}

function averageSortIndicator(sort: AverageSort, key: AverageSortKey) {
  if (sort.key !== key) return "";
  return sort.direction === "asc" ? " ↑" : " ↓";
}

function compareExpenseValues(a: string | number | boolean, b: string | number | boolean) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), "es-AR", { sensitivity: "base" });
}

function expenseSortValue(expense: Expense, key: ExpenseSortKey, categories: Category[], users: User[]) {
  const category = categories.find((item) => item.id === expense.category_id);
  const subcategory = category?.subcategories?.find((item) => item.id === expense.subcategory_id);
  const user = users.find((item) => item.id === expense.paid_by_user_id);
  return {
    date: expense.date,
    description: expense.description,
    paid_by: user?.display_name ?? "",
    category: `${category?.name ?? "Sin categoria"} ${subcategory?.name ?? ""}`,
    source: sourceLabel(expense.source, expense.card_network),
    shared: expense.is_shared,
    recurring: !!expense.is_recurring,
    amount: Number(expense.original_amount),
    notes: expense.notes ?? ""
  }[key];
}

function sortExpenses(expenses: Expense[], sort: ExpenseSort, categories: Category[], users: User[]) {
  return [...expenses].sort((a, b) => {
    const comparison = compareExpenseValues(expenseSortValue(a, sort.key, categories, users), expenseSortValue(b, sort.key, categories, users));
    if (comparison !== 0) return sort.direction === "asc" ? comparison : -comparison;
    return b.id - a.id;
  });
}

function refreshExpenseViews(queryClient: ReturnType<typeof useQueryClient>, homeId: number) {
  for (const key of ["expenses", "expense-trash", "dashboard", "cash", "fund", "fund-series", "fund-mp-activity", "history", "imports", "members"]) {
    queryClient.invalidateQueries({ queryKey: [key, homeId] });
  }
}

function categoryDeltaRows(rows: Array<Record<string, string | number>>, keys: string[], loadedPeriods: string[]) {
  const rowsByPeriod = new Map(rows.map((row) => [String(row.period), row]));
  return loadedPeriods.slice(1).map((period, periodIndex) => {
    const index = periodIndex + 1;
    const previousPeriods = loadedPeriods.slice(Math.max(0, index - 3), index);
    const row = rowsByPeriod.get(period) ?? { period };
    return {
      period: String(row.period),
      values: keys.map((key) => {
        const current = Number(row[key] ?? 0);
        const prior = previousPeriods.length
          ? previousPeriods.reduce((sum, priorPeriod) => sum + Number(rowsByPeriod.get(priorPeriod)?.[key] ?? 0), 0) / previousPeriods.length
          : 0;
        const percent = prior === 0 ? (current === 0 ? 0 : null) : ((current - prior) / Math.abs(prior)) * 100;
        return { key, current, prior, percent };
      })
    };
  });
}

function averageForPeriods(rowsByPeriod: Map<string, Record<string, string | number>>, key: string, periods: string[], loadedPeriods: Set<string>) {
  const values = periods
    .filter((period) => loadedPeriods.has(period))
    .map((period) => Number(rowsByPeriod.get(period)?.[key] ?? 0));
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function categoryAverageRows(
  rows: Array<Record<string, string | number>>,
  keys: string[],
  currentPeriod: string,
  latestStatementPeriod: string | null,
  loadedStatementPeriods: string[]
) {
  if (!latestStatementPeriod) return [];
  const rowsByPeriod = new Map(rows.map((row) => [String(row.period), row]));
  const loadedPeriods = new Set(loadedStatementPeriods);
  return keys
    .map((key) => ({
      key,
      currentMonth: Number(rowsByPeriod.get(currentPeriod)?.[key] ?? 0),
      lastMonth: Number(rowsByPeriod.get(latestStatementPeriod)?.[key] ?? 0),
      average6: averageForPeriods(rowsByPeriod, key, monthWindowEnding(latestStatementPeriod, 6), loadedPeriods)
    }));
}

type CategoryAverageRow = ReturnType<typeof categoryAverageRows>[number];

function sortCategoryAverageRows(rows: CategoryAverageRow[], sort: AverageSort) {
  return [...rows].sort((a, b) => {
    const left = sort.key === "category" ? a.key : a[sort.key];
    const right = sort.key === "category" ? b.key : b[sort.key];
    const comparison = typeof left === "number" && typeof right === "number"
      ? left - right
      : String(left).localeCompare(String(right), "es-AR", { sensitivity: "base" });
    if (comparison !== 0) return sort.direction === "asc" ? comparison : -comparison;
    return a.key.localeCompare(b.key, "es-AR", { sensitivity: "base" });
  });
}

function importTotals(lines: ImportLine[], selected: number[], sourceType?: string, reimbursementByLine: Record<number, boolean> = {}) {
  const totals = {
    total: {} as Record<string, number>,
    income: {} as Record<string, number>,
    expense: {} as Record<string, number>
  };
  for (const line of lines) {
    if (!selected.includes(line.id)) continue;
    const amount = Number(line.original_amount);
    totals.total[line.currency] = (totals.total[line.currency] ?? 0) + amount;
    if (sourceType === "bbva_account_xls") {
      if (line.kind === "income" && !reimbursementByLine[line.id]) totals.income[line.currency] = (totals.income[line.currency] ?? 0) + Math.abs(amount);
      else totals.expense[line.currency] = (totals.expense[line.currency] ?? 0) + Math.abs(amount);
    }
  }
  return totals;
}

function cardholderKey(line: Pick<ImportLine, "cardholder_name">) {
  return (line.cardholder_name?.trim() || "Titular").replace(/\s+/g, " ").toUpperCase();
}

function cardholderLabel(line: Pick<ImportLine, "cardholder_name">) {
  return line.cardholder_name?.trim() || "Titular";
}

function orderedImportLines(lines: ImportLine[], sourceType?: string) {
  if (sourceType === "bbva_account_xls") {
    return [...lines].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  }
  const currencyOrder: Record<Currency, number> = { USD: 0, ARS: 1 };
  return [...lines].sort((a, b) => {
    const holderDiff = cardholderKey(a).localeCompare(cardholderKey(b));
    if (holderDiff) return holderDiff;
    const currencyDiff = currencyOrder[a.currency] - currencyOrder[b.currency];
    if (currencyDiff) return currencyDiff;
    return a.id - b.id;
  });
}

function importLinePeriod(line: ImportLine) {
  return line.date.slice(0, 7);
}

function importMonthTotals(lines: ImportLine[], selected: number[], period: string, reimbursementByLine: Record<number, boolean>) {
  return importTotals(lines.filter((line) => importLinePeriod(line) === period), selected, "bbva_account_xls", reimbursementByLine);
}

function importMonthCurrencies(lines: ImportLine[], period: string) {
  return Array.from(new Set(lines.filter((line) => importLinePeriod(line) === period).map((line) => line.currency)));
}

function importShareText(lines: ImportLine[], selected: number[], sourceType?: string) {
  const selectedLines = orderedImportLines(lines, sourceType).filter((line) => selected.includes(line.id) && !isIgnoredImportLine(line));
  const totals = importTotals(selectedLines, selected, sourceType);
  const header = [
    `Total ARS: ${money(Math.abs(totals.total.ARS ?? 0), "ARS")}`,
    `Total USD: ${money(Math.abs(totals.total.USD ?? 0), "USD")}`
  ].join(" ");
  const details = selectedLines.map((line) => `${line.description} - ${money(line.original_amount, line.currency)}`);
  return [header, ...details].join("\n");
}

async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}

function ImportMonthTotals({ lines, selected, period, reimbursementByLine }: { lines: ImportLine[]; selected: number[]; period: string; reimbursementByLine: Record<number, boolean> }) {
  const totals = importMonthTotals(lines, selected, period, reimbursementByLine);
  const currencies = importMonthCurrencies(lines, period);
  return (
    <div className="import-totals month-totals" aria-label={`Totales ${period}`}>
      {currencies.includes("ARS") && (
        <>
          <span>Ingresos ARS <strong>{money(totals.income.ARS ?? 0, "ARS")}</strong></span>
          <span>Egresos ARS <strong>{money(totals.expense.ARS ?? 0, "ARS")}</strong></span>
        </>
      )}
      {currencies.includes("USD") && (
        <>
          <span>Ingresos USD <strong>{money(totals.income.USD ?? 0, "USD")}</strong></span>
          <span>Egresos USD <strong>{money(totals.expense.USD ?? 0, "USD")}</strong></span>
        </>
      )}
    </div>
  );
}

function categoryColor(name: string, categories: Array<Pick<Category, "name" | "color">>, keys: string[]) {
  return categories.find((category) => category.name === name)?.color ?? chartColors[Math.max(keys.indexOf(name), 0) % chartColors.length];
}

function categoryOpacity(active: string | null, name: string) {
  return active && active !== name ? 0.18 : 1;
}

function payerName(userId: number, users: Array<Pick<User, "id" | "display_name">>) {
  return users.find((user) => user.id === userId)?.display_name ?? `Usuario #${userId}`;
}

function payerColor(userId: number, users: Array<Pick<User, "id">>) {
  const index = users.findIndex((user) => user.id === userId);
  return payerColors[(index >= 0 ? index : Math.abs(userId)) % payerColors.length];
}

type CategoryPayerChartRow = {
  category: string;
  total: number;
  visibleTotal: number;
  selectedPeriods: string[];
  byUser: Array<{ userId: number; amount: number; visibleAmount: number }>;
};

function buildCategoryPayerRows(
  rows: DashboardSummary["monthly_category_by_payer"],
  selectedPeriods: string[]
): CategoryPayerChartRow[] {
  const selected = new Set(selectedPeriods);
  const byCategory = new Map<string, Map<number, number>>();
  for (const row of rows) {
    if (!selected.has(row.period)) continue;
    for (const category of row.categories) {
      if (!byCategory.has(category.name)) byCategory.set(category.name, new Map());
      const byUser = byCategory.get(category.name)!;
      for (const payer of category.by_user) {
        byUser.set(payer.user_id, (byUser.get(payer.user_id) ?? 0) + Number(payer.amount_ars));
      }
    }
  }
  return Array.from(byCategory.entries())
    .map(([category, byUser]) => {
      const payerAmounts = Array.from(byUser.entries()).map(([userId, amount]) => ({ userId, amount }));
      const total = payerAmounts.reduce((sum, payer) => sum + payer.amount, 0);
      const positiveTotal = payerAmounts.reduce((sum, payer) => sum + Math.max(0, payer.amount), 0);
      const visibleTotal = Math.max(0, total);
      const ratio = positiveTotal > 0 && visibleTotal < positiveTotal ? visibleTotal / positiveTotal : 1;
      return {
        category,
        total,
        visibleTotal,
        selectedPeriods,
        byUser: payerAmounts.map((payer) => ({
          ...payer,
          visibleAmount: Math.max(0, payer.amount) * ratio
        }))
      };
    })
    .filter((row) => Math.abs(row.total) > 0.005)
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category, "es-AR", { sensitivity: "base" }));
}

function sameStringArray(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

type ExpenseColumnFilters = {
  category: string;
  source: "all" | ExpenseSource | "import_pdf:visa" | "import_pdf:mastercard";
  recurring: "all" | "yes" | "no";
  dateFrom: string;
  dateTo: string;
};

const defaultExpenseColumnFilters: ExpenseColumnFilters = {
  category: "all", source: "all", recurring: "all", dateFrom: "", dateTo: ""
};
const expenseSources: ExpenseSource[] = ["manual", "import_pdf", "bank_import", "mercadopago", "cash", "transfer", "other"];

export function App() {
  const [section, setSection] = useState("dashboard");
  const [query, setQuery] = useState("");
  const [paidBy, setPaidBy] = useState("all");
  const [expenseCurrency, setExpenseCurrency] = useState<"all" | Currency>("all");
  const [expenseColumnFilters, setExpenseColumnFilters] = useState(defaultExpenseColumnFilters);
  const [sharedScope, setSharedScope] = useState<SharedScope>("all");
  const [dashboardCategoryIds, setDashboardCategoryIds] = useState<number[]>([]);
  const queryClient = useQueryClient();
  const currentUser = useQuery({ queryKey: ["me"], queryFn: api.me, retry: false });
  const households = useQuery({ queryKey: ["households"], queryFn: api.households, enabled: !!currentUser.data });
  const homeId = households.data?.[0]?.id ?? 1;
  const members = useQuery({ queryKey: ["members", homeId], queryFn: () => api.members(homeId), enabled: !!currentUser.data });
  const dashboard = useQuery({ queryKey: ["dashboard", homeId, paidBy, dashboardCategoryIds.join(","), sharedScope], queryFn: () => api.dashboard(homeId, paidBy, dashboardCategoryIds, sharedScope), enabled: !!currentUser.data });
  const expenses = useQuery({ queryKey: ["expenses", homeId], queryFn: () => api.expenses(homeId), enabled: !!currentUser.data });
  const categoryQuery = useQuery({ queryKey: ["categories", homeId], queryFn: () => api.categories(homeId), enabled: !!currentUser.data });
  const mercadoPago = useQuery({
    queryKey: ["mercadopago", homeId],
    queryFn: () => api.mercadoPagoIntegrations(homeId),
    enabled: !!currentUser.data,
    refetchInterval: (query) => query.state.data?.some((item) => item.last_sync_status === "running") ? 1500 : false
  });
  const mercadoPagoSyncing = mercadoPago.data?.some((item) => item.last_sync_status === "running") ?? false;
  const previousMercadoPagoSyncing = useRef(false);
  const cats = categoryQuery.data ?? (apiFallbacksEnabled ? fallbackCategories : []);
  const people = members.data?.length ? members.data : apiFallbacksEnabled ? fallbackUsers : [];
  useEffect(() => {
    if (previousMercadoPagoSyncing.current && !mercadoPagoSyncing) {
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", homeId] });
      queryClient.invalidateQueries({ queryKey: ["imports", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
    previousMercadoPagoSyncing.current = mercadoPagoSyncing;
  }, [homeId, mercadoPagoSyncing, queryClient]);
  const addExpense = useMutation({
    mutationFn: (expense: Partial<Expense>) => api.createExpense(homeId, expense),
    onSuccess: () => refreshExpenseViews(queryClient, homeId)
  });
  const updateExpense = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Partial<Expense> }) => api.updateExpense(homeId, id, payload),
    onSuccess: () => refreshExpenseViews(queryClient, homeId)
  });
  const deleteExpense = useMutation({
    mutationFn: (id: number) => api.deleteExpense(homeId, id),
    onSuccess: () => refreshExpenseViews(queryClient, homeId)
  });
  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      queryClient.clear();
      window.location.assign(import.meta.env.BASE_URL || "/");
    }
  });

  const filteredExpenses = useMemo(() => {
    const search = query.trim().toLowerCase();
    const uncategorizedIds = new Set(cats.filter((category) => category.name.toLowerCase() === "sin categoria").map((category) => category.id));
    return (expenses.data ?? []).filter((expense) => {
      const matchesText = !search || [
        expense.description, expense.notes ?? "",
        ...[expense.original_amount, expense.amount_ars].flatMap((amount) => [amount, String(Number(amount)), numberFormat(amount)]),
        money(expense.original_amount, expense.currency), money(expense.amount_ars, "ARS")
      ].some((field) => field.toLowerCase().includes(search));
      const matchesUser = paidBy === "all" || String(expense.paid_by_user_id) === paidBy;
      const matchesCurrency = expenseCurrency === "all" || expense.currency === expenseCurrency;
      const matchesShared = sharedScope === "all" || expense.is_shared === (sharedScope === "shared");
      const matchesCategory = expenseColumnFilters.category === "all"
        || (expenseColumnFilters.category === "uncategorized"
          ? expense.category_id === null || uncategorizedIds.has(expense.category_id)
          : String(expense.category_id) === expenseColumnFilters.category);
      const matchesSource = expenseColumnFilters.source === "all" || expense.source === expenseColumnFilters.source
        || `${expense.source}:${expense.card_network}` === expenseColumnFilters.source;
      const matchesRecurring = expenseColumnFilters.recurring === "all" || !!expense.is_recurring === (expenseColumnFilters.recurring === "yes");
      const matchesDate = (!expenseColumnFilters.dateFrom || expense.date >= expenseColumnFilters.dateFrom)
        && (!expenseColumnFilters.dateTo || expense.date <= expenseColumnFilters.dateTo);
      return matchesText && matchesUser && matchesCurrency && matchesShared && matchesCategory && matchesSource && matchesRecurring && matchesDate;
    });
  }, [expenses.data, cats, query, paidBy, expenseCurrency, sharedScope, expenseColumnFilters]);

  if (currentUser.isLoading) return <LoadingScreen />;
  if (currentUser.isError || !currentUser.data) return <LoginScreen />;
  const authenticatedUser = currentUser.data;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Home size={20} /></div>
          <div>
            <strong>Spent Analyzer</strong>
            <span>{households.data?.[0]?.name ?? "Casa Adrogue"}</span>
          </div>
        </div>
        <nav>
          <NavButton active={section === "dashboard"} icon={<CircleDollarSign />} label="Resumen" onClick={() => setSection("dashboard")} />
          <NavButton active={section === "expenses"} icon={<ReceiptText />} label="Consumos" onClick={() => setSection("expenses")} />
          <NavButton active={section === "imports"} icon={<Upload />} label="Carga de Resumenes" onClick={() => setSection("imports")} />
          <NavButton active={section === "cash"} icon={<WalletCards />} label="Efectivo" onClick={() => setSection("cash")} />
          <NavButton active={section === "fund"} icon={<PiggyBank />} label="Fondo común" onClick={() => setSection("fund")} />
          <NavButton active={section === "history"} icon={<HistoryIcon />} label="Historial" onClick={() => setSection("history")} />
          <NavButton active={section === "receipts"} icon={<ClipboardList />} label="Tickets" onClick={() => setSection("receipts")} />
          <NavButton active={section === "settings"} icon={<Settings />} label="Casa" onClick={() => setSection("settings")} />
        </nav>
        <div className="soon">
          <span>Proximas secciones</span>
          <button><PiggyBank size={16} /> Ahorros</button>
          <button><CalendarClock size={16} /> Compras futuras</button>
          <button><Wrench size={16} /> Mantenimiento</button>
        </div>
      </aside>
      <main className="content">
        <header className="topbar">
          <div>
            <p>Panel del hogar</p>
            <h1>{titleFor(section)}</h1>
          </div>
          <div className="top-actions">
            {mercadoPagoSyncing && <span className="sync-chip"><LoaderCircle size={16} /> Mercado Pago sincronizando</span>}
            {section === "dashboard" && dashboard.data?.fx_rate && <FxRateBadge fxRate={dashboard.data.fx_rate} />}
            <button className="user-chip" type="button" title="Ver mi usuario" onClick={() => setSection("profile")}>
              <UserCircle size={16} />
              {authenticatedUser.display_name}
            </button>
            <button className="icon-button" title="Alertas"><Bell size={18} /></button>
            <button className="icon-button" title="Cerrar sesion" onClick={() => logout.mutate()}><LogOut size={18} /></button>
          </div>
        </header>
        {section === "dashboard" && (
          <Dashboard
            categories={cats}
            data={dashboard.data}
            users={people}
            paidBy={paidBy}
            setPaidBy={setPaidBy}
            categoryIds={dashboardCategoryIds}
            setCategoryIds={setDashboardCategoryIds}
            sharedScope={sharedScope}
            setSharedScope={setSharedScope}
          />
        )}
        {section === "expenses" && (
          <Expenses
            homeId={homeId}
            categories={cats}
            expenses={filteredExpenses}
            users={people}
            currentUserId={authenticatedUser.id}
            onAdd={(payload) => addExpense.mutate(payload)}
            onUpdate={(id, payload) => updateExpense.mutate({ id, payload })}
            onDelete={(id) => deleteExpense.mutate(id)}
            paidBy={paidBy}
            currencyFilter={expenseCurrency}
            query={query}
            setPaidBy={setPaidBy}
            setCurrencyFilter={setExpenseCurrency}
            sharedScope={sharedScope}
            setSharedScope={setSharedScope}
            setQuery={setQuery}
            columnFilters={expenseColumnFilters}
            setColumnFilters={setExpenseColumnFilters}
          />
        )}
        {section === "imports" && <Imports categories={cats} users={people} currentUser={authenticatedUser} homeId={homeId} />}
        {section === "cash" && <CashWallet users={people} homeId={homeId} />}
        {section === "fund" && <HouseholdFund users={people} currentUser={authenticatedUser} homeId={homeId} />}
        {section === "history" && <HistoryPanel users={people} homeId={homeId} />}
        {section === "receipts" && <ReceiptsLab categories={cats} expenses={expenses.data ?? []} homeId={homeId} />}
        {section === "settings" && <SettingsPanel categories={cats} users={people} currentUser={currentUser.data!} homeId={homeId} />}
        {section === "profile" && <UserProfile currentUser={authenticatedUser} users={people} homeId={homeId} homeName={households.data?.[0]?.name ?? "Casa Adrogue"} />}
      </main>
    </div>
  );
}

function LoadingScreen() {
  return (
    <main className="auth-screen">
      <section className="auth-panel">
        <div className="brand-mark"><Home size={20} /></div>
        <h1>Finance</h1>
        <p>Cargando sesion...</p>
      </section>
    </main>
  );
}

function LoginScreen() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: api.login,
    onSuccess: () => window.location.assign(import.meta.env.BASE_URL || "/")
  });

  return (
    <main className="auth-screen">
      <form
        className="auth-panel"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate({ username, password });
        }}
      >
        <div className="brand-mark"><Home size={20} /></div>
        <h1>Finance</h1>
        <p>Ingresa con tu usuario local para ver los consumos del hogar.</p>
        <label>
          <span>Usuario</span>
          <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
        </label>
        <label>
          <span>Contrasena</span>
          <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" required />
        </label>
        {login.isError && <p className="form-error">Usuario o contrasena incorrectos.</p>}
        <button className="primary" type="submit" disabled={login.isPending}>Ingresar</button>
      </form>
    </main>
  );
}

function NavButton(props: { active: boolean; icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button className={props.active ? "nav active" : "nav"} type="button" title={props.label} aria-label={props.label} onClick={props.onClick}>
      {props.icon}
      <span>{props.label}</span>
    </button>
  );
}

function titleFor(section: string) {
  return {
    dashboard: "Resumen de consumos",
    expenses: "Consumos del hogar",
    imports: "Carga de Resumenes",
    cash: "Billetera de efectivo",
    fund: "Fondo común del hogar",
    history: "Historial",
    receipts: "Tickets de compras",
    settings: "Configuracion de casa",
    profile: "Mi usuario"
  }[section];
}

function UserProfile({ currentUser, users, homeId, homeName }: { currentUser: User; users: User[]; homeId: number; homeName: string }) {
  const member = users.find((user) => user.id === currentUser.id);
  const sameNameMembers = users.filter(
    (user) => user.id !== currentUser.id && user.display_name.trim().toLowerCase() === currentUser.display_name.trim().toLowerCase()
  );
  return (
    <section className="grid two">
      <div className="panel profile-panel">
        <h2>Usuario autenticado</h2>
        <div className="profile-identity">
          <UserCircle size={42} />
          <div>
            <strong>{currentUser.display_name}</strong>
            <span>{currentUser.email}</span>
          </div>
        </div>
        <dl className="profile-details">
          <div>
            <dt>ID</dt>
            <dd>#{currentUser.id}</dd>
          </div>
          <div>
            <dt>Rol en la casa</dt>
            <dd>{member?.role ?? "Sin membresia"}</dd>
          </div>
          <div>
            <dt>Consumos asociados</dt>
            <dd>{numberFormat(member?.consumption_count ?? 0)}</dd>
          </div>
          <div>
            <dt>Casa</dt>
            <dd>{homeName}</dd>
          </div>
        </dl>
      </div>
      <div className="panel profile-panel">
        <h2>Coincidencias</h2>
        {sameNameMembers.length ? (
          <div className="stack">
            <p className="warning">Hay otros miembros con el mismo nombre visible. Para distinguirlos, usá el mail o el ID.</p>
            {sameNameMembers.map((user) => (
              <div className="member-row profile-match-row" key={user.id}>
                <div className="member-name">
                  <strong>{user.display_name}</strong>
                  <small>#{user.id} - {user.role ?? "member"}</small>
                </div>
                <span>{user.email}</span>
                <strong>{numberFormat(user.consumption_count ?? 0)}</strong>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">No hay otros miembros con el mismo nombre visible.</p>
        )}
      </div>
      <MercadoPagoSelfPanel currentUser={currentUser} homeId={homeId} />
    </section>
  );
}

function MercadoPagoSelfPanel({ currentUser, homeId }: { currentUser: User; homeId: number }) {
  const [token, setToken] = useState("");
  const today = useMemo(() => currentDateInputValue(), []);
  const [range, setRange] = useState(() => ({ start_date: today, end_date: today }));
  const [regenerate, setRegenerate] = useState(false);
  const [message, setMessage] = useState("");
  const queryClient = useQueryClient();
  const mercadoPago = useQuery({ queryKey: ["mercadopago", homeId], queryFn: () => api.mercadoPagoIntegrations(homeId) });
  const integration = (mercadoPago.data ?? []).find((item) => item.user_id === currentUser.id);
  const backendSyncing = integration?.last_sync_status === "running";
  const previousSyncStatus = useRef(integration?.last_sync_status);
  const connectMercadoPago = useMutation({
    mutationFn: (accessToken: string) => api.connectMercadoPago(homeId, currentUser.id, accessToken),
    onSuccess: () => {
      setToken("");
      setMessage("Token validado");
      queryClient.invalidateQueries({ queryKey: ["mercadopago", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const syncMercadoPago = useMutation({
    mutationKey: ["mercadopago-sync", homeId, currentUser.id],
    mutationFn: ({ startDate, endDate, forceRegenerate = false }: { startDate?: string; endDate?: string; forceRegenerate?: boolean }) =>
      api.syncMercadoPago(
        homeId,
        currentUser.id,
        startDate || endDate ? { start_date: startDate || undefined, end_date: endDate || undefined, regenerate: forceRegenerate } : undefined
      ),
    onSuccess: () => {
      setMessage("Sincronizacion iniciada");
      queryClient.invalidateQueries({ queryKey: ["mercadopago", homeId] });
    }
  });
  const disconnectMercadoPago = useMutation({
    mutationFn: () => api.disconnectMercadoPago(homeId, currentUser.id),
    onSuccess: () => {
      setMessage("Integracion desconectada");
      queryClient.invalidateQueries({ queryKey: ["mercadopago", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  useEffect(() => {
    const previous = previousSyncStatus.current;
    if (previous === "running" && integration?.last_sync_status === "ok") {
      setMessage(`Sync OK: ${integration.last_sync_imported ?? 0} importados, ${integration.last_sync_ignored ?? 0} ignorados, ${integration.last_sync_duplicates ?? 0} duplicados`);
    } else if (previous === "running" && integration?.last_sync_status === "error") {
      setMessage("");
    }
    previousSyncStatus.current = integration?.last_sync_status;
  }, [integration?.last_sync_duplicates, integration?.last_sync_ignored, integration?.last_sync_imported, integration?.last_sync_status]);
  const syncKind = syncMercadoPago.variables?.startDate || syncMercadoPago.variables?.endDate ? "range" : "now";
  const validRange = Boolean(range.start_date && range.end_date && range.start_date <= range.end_date && range.end_date <= today);
  return (
    <div className="panel profile-panel wide">
      <h2>Mercado Pago</h2>
      <div className="mp-row self">
        <div className="mp-row-heading">
          <div className="member-name">
            <strong>{currentUser.display_name}</strong>
            <small>{mercadoPagoStatus(integration)}</small>
          </div>
          <span className={integration?.connected ? "status" : "status warning-status"}>
            {integration?.connected ? "Conectado" : "No conectado"}
          </span>
        </div>
        <div className="mp-meta">
          <span>Cuenta: {integration?.mp_nickname || integration?.mp_user_id || "Sin identificar"}</span>
          <span>Ultima sync: {integration?.last_sync_completed_at ? new Date(integration.last_sync_completed_at).toLocaleString("es-AR") : "Nunca"}</span>
          {integration?.last_report_file_name && <span>Reporte: {integration.last_report_file_name}</span>}
        </div>
        {integration?.last_sync_status === "error" && integration.last_sync_error && <div className="warning">Ultimo error: {integration.last_sync_error}</div>}
        {message && <div className="status mp-result">{message}</div>}
        <div className="mp-actions self">
          <input
            type="password"
            value={token}
            placeholder={integration?.connected ? "Reemplazar Access Token" : "Access Token"}
            aria-label="Access Token Mercado Pago"
            onChange={(event) => setToken(event.target.value)}
          />
          <button
            className="primary"
            disabled={token.trim().length < 10 || connectMercadoPago.isPending || backendSyncing}
            onClick={() => {
              connectMercadoPago.reset();
              syncMercadoPago.reset();
              setMessage("");
              connectMercadoPago.mutate(token.trim());
            }}
          >
            {connectMercadoPago.isPending ? <LoaderCircle className="spin" size={16} /> : <WalletCards size={16} />}
            {integration?.connected ? "Reemplazar" : "Conectar"}
          </button>
          <button
            className="mp-sync-button"
            disabled={!integration?.connected || syncMercadoPago.isPending || backendSyncing}
            onClick={() => {
              syncMercadoPago.reset();
              setMessage("");
              syncMercadoPago.mutate({});
            }}
          >
            {(syncMercadoPago.isPending && syncKind === "now") || backendSyncing ? <LoaderCircle className="spin" size={16} /> : <CalendarClock size={16} />}
            {(syncMercadoPago.isPending && syncKind === "now") || backendSyncing ? "Sincronizando" : "Sincronizar ahora"}
          </button>
          <button
            className="icon-button danger"
            title="Desconectar Mercado Pago"
            aria-label="Desconectar Mercado Pago"
            disabled={!integration?.connected || disconnectMercadoPago.isPending || backendSyncing}
            onClick={() => {
              if (window.confirm("Desconectar Mercado Pago de tu usuario? Se elimina el token guardado.")) {
                disconnectMercadoPago.mutate();
              }
            }}
          >
            <Trash2 size={16} />
          </button>
        </div>
        <div className="mp-range self">
          <label>
            <span>Desde</span>
            <input
              type="date"
              value={range.start_date}
              aria-label="Desde Mercado Pago"
              max={range.end_date || today}
              onChange={(event) => setRange((current) => ({ ...current, start_date: event.target.value }))}
            />
          </label>
          <label>
            <span>Hasta</span>
            <input
              type="date"
              value={range.end_date}
              aria-label="Hasta Mercado Pago"
              min={range.start_date || undefined}
              max={today}
              onChange={(event) => setRange((current) => ({ ...current, end_date: event.target.value }))}
            />
          </label>
          <button
            className="mp-sync-button"
            disabled={!integration?.connected || syncMercadoPago.isPending || backendSyncing || !validRange}
            onClick={() => {
              if (!range.start_date || !range.end_date) return;
              syncMercadoPago.reset();
              setMessage("");
              syncMercadoPago.mutate({ startDate: range.start_date, endDate: range.end_date, forceRegenerate: regenerate });
            }}
          >
            {(syncMercadoPago.isPending || backendSyncing) && syncKind === "range" ? <LoaderCircle className="spin" size={16} /> : <CalendarClock size={16} />}
            {(syncMercadoPago.isPending || backendSyncing) && syncKind === "range" ? "Sincronizando rango" : "Sincronizar rango"}
          </button>
          <label className="mp-regenerate-toggle"><input type="checkbox" checked={regenerate} onChange={(event) => setRegenerate(event.target.checked)} /> Regenerar reporte aunque ya exista</label>
        </div>
        {connectMercadoPago.isError && <p className="form-error settings-error">{connectMercadoPago.error.message}</p>}
        {syncMercadoPago.isError && <p className="form-error settings-error">{syncMercadoPago.error.message}</p>}
        {disconnectMercadoPago.isError && <p className="form-error settings-error">{disconnectMercadoPago.error.message}</p>}
      </div>
    </div>
  );
}

function MercadoPagoImportSync({ currentUser, homeId }: { currentUser: User; homeId: number }) {
  const queryClient = useQueryClient();
  const today = useMemo(() => currentDateInputValue(), []);
  const [syncRange, setSyncRange] = useState(() => ({ start_date: today, end_date: today }));
  const [regenerate, setRegenerate] = useState(false);
  const mercadoPago = useQuery({ queryKey: ["mercadopago", homeId], queryFn: () => api.mercadoPagoIntegrations(homeId) });
  const integration = (mercadoPago.data ?? []).find((item) => item.user_id === currentUser.id);
  const backendSyncing = integration?.last_sync_status === "running";
  const syncMercadoPago = useMutation({
    mutationKey: ["mercadopago-sync", homeId, currentUser.id],
    mutationFn: (range?: { start_date: string; end_date: string; regenerate?: boolean }) => api.syncMercadoPago(homeId, currentUser.id, range),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mercadopago", homeId] });
    }
  });
  const validRange = Boolean(syncRange.start_date && syncRange.end_date && syncRange.start_date <= syncRange.end_date && syncRange.end_date <= today);
  return (
    <div className="panel import-drop mp-import-card">
      <div>
        <h2>Sincronizar Mercado Pago</h2>
        <p>
          {integration?.connected
            ? `Importa los movimientos nuevos de ${integration.mp_nickname || currentUser.display_name}.`
            : "Conecta tu cuenta y administra el token desde Mi usuario."}
        </p>
        {integration?.last_sync_status === "ok" && (
          <small className="muted">Ultima sync: {integration.last_sync_imported ?? 0} importados, {integration.last_sync_duplicates ?? 0} duplicados.</small>
        )}
        {integration?.last_sync_status === "error" && integration.last_sync_error && <small className="form-error">{integration.last_sync_error}</small>}
        {syncMercadoPago.isError && <small className="form-error">{syncMercadoPago.error.message}</small>}
      </div>
      <div className="mp-import-sync-actions">
        <button className="primary" type="button" disabled={!integration?.connected || syncMercadoPago.isPending || backendSyncing} onClick={() => syncMercadoPago.mutate(undefined)} aria-label="Sincronizar Mercado Pago desde resumenes">
          {syncMercadoPago.isPending || backendSyncing ? <LoaderCircle className="spin" size={16} /> : <CalendarClock size={16} />}
          {syncMercadoPago.isPending || backendSyncing ? "Sincronizando Mercado Pago" : "Sincronizar Mercado Pago"}
        </button>
        <label><span>Desde</span><input type="date" aria-label="Desde Mercado Pago desde resumenes" value={syncRange.start_date} max={syncRange.end_date || today} onChange={(event) => setSyncRange((current) => ({ ...current, start_date: event.target.value }))} /></label>
        <label><span>Hasta</span><input type="date" aria-label="Hasta Mercado Pago desde resumenes" value={syncRange.end_date} min={syncRange.start_date || undefined} max={today} onChange={(event) => setSyncRange((current) => ({ ...current, end_date: event.target.value }))} /></label>
        <button className="mp-sync-button" type="button" disabled={!integration?.connected || !validRange || syncMercadoPago.isPending || backendSyncing} onClick={() => syncMercadoPago.mutate({ ...syncRange, regenerate })}>Sincronizar rango</button>
        <label className="mp-regenerate-toggle"><input type="checkbox" checked={regenerate} onChange={(event) => setRegenerate(event.target.checked)} /> Regenerar reporte aunque ya exista</label>
      </div>
      <small className="muted">Para fechas anteriores a hoy se reutiliza un reporte disponible o una tarea pendiente del mismo rango. Regenerar solicita uno nuevo.</small>
    </div>
  );
}

function FxRateBadge({
  fxRate
}: {
  fxRate: NonNullable<Awaited<ReturnType<typeof api.dashboard>>["fx_rate"]>;
}) {
  return (
    <div className="fx-rate-badge" aria-label="Tipo de cambio Blue usado para conversiones">
      <div>
        <span>Tipo de cambio Blue</span>
        <small>{fxRate.date ?? "sin fecha"}{fxRate.is_fallback ? " - sin cotizacion cargada" : ""}</small>
      </div>
      <strong>US$ 1 = {money(fxRate.rate, "ARS")}</strong>
    </div>
  );
}

function CollapsibleDashboardPanel({
  title,
  children,
  className = "",
  defaultCollapsed = false,
  testId
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
  defaultCollapsed?: boolean;
  testId?: string;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const bodyId = useId();
  const titleText = typeof title === "string" ? title : "seccion";
  return (
    <div className={`panel collapsible-panel ${className} ${collapsed ? "is-collapsed" : ""}`} data-testid={testId}>
      <button
        className="section-toggle"
        type="button"
        aria-controls={bodyId}
        aria-expanded={!collapsed}
        aria-label={`${collapsed ? "Expandir" : "Colapsar"} ${titleText}`}
        onClick={() => setCollapsed((current) => !current)}
      >
        <h2>{title}</h2>
        <span className="section-toggle-indicator" aria-hidden="true">
          {collapsed ? <ChevronRight size={17} /> : <ChevronDown size={17} />}
          {collapsed ? "Expandir" : "Colapsar"}
        </span>
      </button>
      <div className="collapsible-panel-content" aria-hidden={collapsed}>
        <div className="collapsible-panel-body" id={bodyId}>
          {children}
        </div>
      </div>
    </div>
  );
}

function Dashboard({
  categories,
  data,
  users,
  paidBy,
  setPaidBy,
  categoryIds,
  setCategoryIds,
  sharedScope,
  setSharedScope
}: {
  categories: Array<Pick<Category, "id" | "name" | "color">>;
  data?: Awaited<ReturnType<typeof api.dashboard>>;
  users: User[];
  paidBy: string;
  setPaidBy: (value: string) => void;
  categoryIds: number[];
  setCategoryIds: (value: number[]) => void;
  sharedScope: SharedScope;
  setSharedScope: (value: SharedScope) => void;
}) {
  const [activeMonthlyCategory, setActiveMonthlyCategory] = useState<string | null>(null);
  const [activeLegendCategory, setActiveLegendCategory] = useState<string | null>(null);
  const [expandedRecurring, setExpandedRecurring] = useState<Record<string, boolean>>({});
  const [averageSort, setAverageSort] = useState<AverageSort>({ key: "average6", direction: "desc" });
  const [selectedCategoryPayerPeriods, setSelectedCategoryPayerPeriods] = useState<string[]>([]);
  const currentYear = new Date().getFullYear();
  const currentPeriod = currentMonthPeriod();
  const periods = monthPeriods(currentYear);
  const rawMonthlyData = toChartRows(data?.monthly_by_category ?? []);
  const baseMonthlyKeys = Array.from(new Set([...categoryNames(categories), ...chartKeys(rawMonthlyData)]));
  const categoryKeys = categoryNames(categories).filter((name) => baseMonthlyKeys.includes(name));
  const legendKeys = sortLegendNames(categoryKeys);
  const monthlyData = netVisibleConsumptionRows(fillMonthlyRows(rawMonthlyData, periods, baseMonthlyKeys), baseMonthlyKeys);
  const monthlyStackData = buildSortedStackRows(monthlyData, periods, baseMonthlyKeys);
  const rawCumulativeData = toChartRows(data?.cumulative_by_category ?? []);
  const cumulativeKeys = sortKeysByFinalAmount(rawCumulativeData, orderedKeysByFirstValue(rawCumulativeData, categories));
  const cumulativeData = netVisibleConsumptionRows(fillCumulativeRows(rawCumulativeData, periods, cumulativeKeys), cumulativeKeys);
  const cardStatementPeriods = [...(data?.card_statement_periods ?? [])].sort();
  const currentYearStatementPeriods = cardStatementPeriods.filter((period) => period.startsWith(`${currentYear}-`));
  const deltaRows = categoryDeltaRows(monthlyData, categoryKeys, currentYearStatementPeriods);
  const deltaPeriods = deltaRows.map((row) => row.period);
  const latestCardStatementPeriod = cardStatementPeriods.length ? cardStatementPeriods[cardStatementPeriods.length - 1] : null;
  const averageRows = sortCategoryAverageRows(
    categoryAverageRows(rawMonthlyData, categoryKeys, currentPeriod, latestCardStatementPeriod, cardStatementPeriods),
    averageSort
  );
  const categoryPayerPeriods = Array.from(new Set((data?.monthly_category_by_payer ?? []).map((row) => row.period))).sort();
  const categoryPayerRows = buildCategoryPayerRows(data?.monthly_category_by_payer ?? [], selectedCategoryPayerPeriods);
  const categoryPayerIds = Array.from(
    new Set(categoryPayerRows.flatMap((row) => row.byUser.filter((payer) => Math.abs(payer.amount) > 0.005).map((payer) => payer.userId)))
  ).sort((a, b) => {
    const indexA = users.findIndex((user) => user.id === a);
    const indexB = users.findIndex((user) => user.id === b);
    return (indexA >= 0 ? indexA : 999) - (indexB >= 0 ? indexB : 999) || a - b;
  });
  const categoryPayerChartWidth = Math.max(720, categoryPayerRows.length * 108);
  const allCategoryIds = categories.map((category) => Number(category.id));
  const noCategoriesSelected = categoryIds.includes(noDashboardCategoriesSelected);
  const activeChartCategory = activeLegendCategory ?? activeMonthlyCategory;
  const toggleLegendCategory = (name: string) => setActiveLegendCategory((current) => (current === name ? null : name));
  const updateAverageSort = (key: AverageSortKey) => {
    setAverageSort((current) => current.key === key ? { key, direction: current.direction === "asc" ? "desc" : "asc" } : { key, direction: key === "category" ? "asc" : "desc" });
  };
  useEffect(() => {
    setSelectedCategoryPayerPeriods((current) => {
      if (!categoryPayerPeriods.length) return current.length ? [] : current;
      const valid = current.filter((period) => categoryPayerPeriods.includes(period));
      const next = valid.length ? valid : [categoryPayerPeriods[categoryPayerPeriods.length - 1]];
      return sameStringArray(current, next) ? current : next;
    });
  }, [categoryPayerPeriods.join("|")]);
  const toggleCategoryPayerPeriod = (period: string, checked: boolean) => {
    setSelectedCategoryPayerPeriods((current) => {
      const next = checked ? Array.from(new Set([...current, period])).sort() : current.filter((item) => item !== period);
      return sameStringArray(current, next) ? current : next;
    });
  };
  return (
    <section className="grid dashboard-grid">
      <div className="panel dashboard-filters wide">
        <h2>Filtros</h2>
        <p className="muted">En los gráficos, las compras de tarjeta se muestran en el mes del resumen; los demás consumos, en el mes de su fecha.</p>
        <div className="filter-summary-row">
          <label>
            <span>Vista</span>
            <select value={paidBy} onChange={(event) => setPaidBy(event.target.value)} aria-label="Filtrar resumen por usuario">
              <option value="all">Todo el hogar</option>
              {users.map((user) => <option value={user.id} key={user.id}>{user.display_name}</option>)}
            </select>
          </label>
          <label>
            <span>Alcance</span>
            <select value={sharedScope} onChange={(event) => setSharedScope(event.target.value as SharedScope)} aria-label="Filtrar resumen por alcance">
              <option value="all">Todos</option>
              <option value="shared">Compartidos</option>
              <option value="personal">Personales</option>
            </select>
          </label>
        </div>
        <div className="filter-checks" aria-label="Filtrar resumen por categorias">
          <div className="filter-heading">
            <span>Categorias</span>
            <div className="filter-actions">
              <button className="text-button" onClick={() => setCategoryIds([])} disabled={!categoryIds.length}>Todas</button>
              <button className="text-button" onClick={() => setCategoryIds([noDashboardCategoriesSelected])} disabled={noCategoriesSelected}>Limpiar</button>
            </div>
          </div>
          <div className="filter-grid">
          {sortLegendNames(categories.map((category) => category.name)).map((categoryName) => {
            const category = categories.find((item) => item.name === categoryName);
            if (!category) return null;
            const categoryId = Number(category.id);
            return (
            <label key={category.name} className="check-row">
              <input
                type="checkbox"
                aria-label={`Categoria ${category.name}`}
                checked={!noCategoriesSelected && (!categoryIds.length || categoryIds.includes(categoryId))}
                onChange={(event) => {
                  if (event.target.checked) {
                    if (noCategoriesSelected) {
                      setCategoryIds([categoryId]);
                    } else {
                      setCategoryIds(categoryIds.length ? [...categoryIds, categoryId] : allCategoryIds);
                    }
                  } else {
                    const current = categoryIds.length ? categoryIds.filter((id) => id !== noDashboardCategoriesSelected) : allCategoryIds;
                    const next = current.filter((item) => item !== categoryId);
                    setCategoryIds(next.length ? next : [noDashboardCategoriesSelected]);
                  }
                }}
              />
              <i style={{ background: category.color }} />
              {category.name}
            </label>
            );
          })}
          </div>
        </div>
      </div>
      <div className="panel chart-panel wide" data-testid="monthly-chart-panel">
        <h2>Consumo mensual {currentYear}</h2>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={monthlyStackData} margin={{ top: 32, right: 8, bottom: 0, left: 0 }} onMouseLeave={() => setActiveMonthlyCategory(null)}>
            <CartesianGrid stroke="#223047" vertical={false} />
            <XAxis dataKey="period_label" tick={{ fill: "#94a3b8", fontSize: 12 }} />
            <YAxis tickFormatter={(value) => numberFormat(value)} tick={{ fill: "#94a3b8", fontSize: 12 }} />
            <Tooltip
              content={<MonthlySegmentTooltip activeCategory={activeMonthlyCategory} />}
              cursor={false}
              contentStyle={{ background: "#0f172a", border: "1px solid #263449", color: "#e2e8f0" }}
              itemStyle={{ color: "#e2e8f0" }}
              labelStyle={{ color: "#e2e8f0" }}
            />
            {baseMonthlyKeys.map((_, slotIndex) => (
              <Bar key={slotIndex} dataKey={`slot_${slotIndex}`} stackId="month" isAnimationActive={false} activeBar={false}>
                {monthlyStackData.map((row) => {
                  const category = String(row[`slot_${slotIndex}_category`] ?? "");
                  const value = Number(row[`slot_${slotIndex}`] ?? 0);
                  return (
                    <Cell
                      key={`${row.period}-${slotIndex}`}
                      data-testid={value ? "monthly-segment" : undefined}
                      fill={categoryColor(category, categories, legendKeys)}
                      fillOpacity={categoryOpacity(activeChartCategory, category)}
                      stroke={activeChartCategory === category ? "#f8fafc" : undefined}
                      strokeWidth={activeChartCategory === category ? 1 : 0}
                      onMouseEnter={() => setActiveMonthlyCategory(category)}
                    />
                  );
                })}
              </Bar>
            ))}
            <Customized component={<MonthlyTotalLabels rows={monthlyStackData} />} />
          </BarChart>
        </ResponsiveContainer>
        <CategoryLegend categories={categories} names={legendKeys} active={activeChartCategory} onToggle={toggleLegendCategory} />
      </div>
      <div className="panel chart-panel wide category-consumption-panel" data-testid="category-consumption-chart-panel">
        <div className="chart-heading-row">
          <h2>Consumos por categoria</h2>
          <div className="chart-month-selector" aria-label="Meses para consumos por categoria">
            {categoryPayerPeriods.map((period) => (
              <label className="check-row month-check" key={period}>
                <input
                  type="checkbox"
                  aria-label={`Mes ${axisMonthLabel(period)}`}
                  checked={selectedCategoryPayerPeriods.includes(period)}
                  onChange={(event) => toggleCategoryPayerPeriod(period, event.target.checked)}
                />
                {axisMonthLabel(period)}
              </label>
            ))}
          </div>
        </div>
        {categoryPayerPeriods.length ? (
          <>
            <div className="wide-chart-scroll">
              <div className="category-consumption-chart-inner" style={{ minWidth: categoryPayerChartWidth }}>
                <ResponsiveContainer width="100%" height={320}>
                  <BarChart data={categoryPayerRows} margin={{ top: 34, right: 24, bottom: 64, left: 8 }}>
                    <CartesianGrid stroke="#223047" vertical={false} />
                    <XAxis dataKey="category" interval={0} height={74} tick={<CategoryAxisTick />} />
                    <YAxis tickFormatter={(value) => numberFormat(value)} tick={{ fill: "#94a3b8", fontSize: 12 }} />
                    <Tooltip
                      content={<CategoryPayerTooltip users={users} />}
                      cursor={false}
                      contentStyle={{ background: "#0f172a", border: "1px solid #263449", color: "#e2e8f0" }}
                      itemStyle={{ color: "#e2e8f0" }}
                      labelStyle={{ color: "#e2e8f0" }}
                    />
                    <Bar
                      dataKey="visibleTotal"
                      shape={<CategoryPayerBarShape users={users} />}
                      isAnimationActive={false}
                      activeBar={false}
                    >
                      <LabelList dataKey="total" content={<CategoryTotalLabel />} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
            <PayerLegend users={users} userIds={categoryPayerIds} />
          </>
        ) : <p className="muted">Todavia no hay consumos por categoria para esta vista.</p>}
      </div>
      <div className="panel recurring-panel wide">
        <h2>Proyeccion recurrente</h2>
        {(data?.recurring_preview ?? []).length ? (
          <div className="recurring-table-wrap">
            <table className="recurring-table">
              <colgroup>
                <col className="recurring-name-col" />
                <col className="recurring-category-col" />
                <col className="recurring-subcategory-col" />
                <col className="recurring-month-col" />
                <col className="recurring-money-col" />
                <col className="recurring-money-col" />
                <col className="recurring-money-col" />
                <col className="recurring-money-col" />
              </colgroup>
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Categoria</th>
                  <th>Subcategoria</th>
                  <th>Ultimo mes</th>
                  <th>Ultimo consumo</th>
                  <th>Promedio mensual</th>
                  <th>Acumulado</th>
                  <th>Proyeccion anualizada</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recurring_preview ?? []).map((item, index) => {
                  const rowKey = `${item.description}-${item.category ?? ""}-${item.subcategory ?? ""}-${index}`;
                  const monthly = Number(item.monthly_average ?? item.expected_amount);
                  const lastAmount = Number(item.last_amount ?? item.expected_amount);
                  const accumulated = Number(item.accumulated_amount ?? monthly);
                  const annualized = Number(item.annualized_amount ?? monthly * 12);
                  const itemCount = item.items?.length ?? 0;
                  return (
                    <Fragment key={rowKey}>
                      <tr>
                        <td>
                          <button
                            className="link-button recurring-name"
                            onClick={() => setExpandedRecurring((current) => ({ ...current, [rowKey]: !current[rowKey] }))}
                            disabled={!itemCount}
                            type="button"
                          >
                            {expandedRecurring[rowKey] ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            {item.description}
                            {item.warning && (
                              <span className="status warning-status recurring-warning" title={item.warning}>
                                <AlertTriangle size={14} /> Revisar
                              </span>
                            )}
                          </button>
                        </td>
                        <td>{item.category ?? "Sin categoria"}</td>
                        <td>{item.subcategory ?? "-"}</td>
                        <td>{item.last_period ? axisMonthLabel(item.last_period) : "-"}</td>
                        <td>{money(lastAmount, item.currency)}</td>
                        <td>{money(monthly, item.currency)}</td>
                        <td>{money(accumulated, item.currency)}</td>
                        <td><strong>{money(annualized, item.currency)}</strong></td>
                      </tr>
                      {expandedRecurring[rowKey] && item.items?.map((expense) => (
                        <tr className="recurring-detail-row" key={`${rowKey}-${expense.date}-${expense.description}-${expense.amount}`}>
                          <td>{expense.date} - {expense.description}</td>
                          <td></td>
                          <td></td>
                          <td></td>
                          <td>{money(expense.amount, expense.currency)}</td>
                          <td>{money(expense.amount_ars, "ARS")}</td>
                          <td></td>
                          <td></td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">Todavia no hay consumos marcados como recurrentes.</p>}
      </div>
      <CollapsibleDashboardPanel title={`Consumo acumulado ${currentYear}`} className="chart-panel wide cumulative-chart" defaultCollapsed testId="cumulative-section">
        <ResponsiveContainer width="100%" height={420}>
          <AreaChart data={cumulativeData}>
            <CartesianGrid stroke="#223047" vertical={false} />
            <XAxis dataKey="period" tickFormatter={(value) => axisMonthLabel(String(value))} tick={{ fill: "#94a3b8", fontSize: 12 }} />
            <YAxis tickFormatter={(value) => numberFormat(value)} tick={{ fill: "#94a3b8", fontSize: 12 }} />
            <Tooltip
              formatter={(value, name) => [money(Number(value)), String(name)]}
              cursor={false}
              offset={24}
              allowEscapeViewBox={{ x: true, y: true }}
              wrapperStyle={{ zIndex: 20 }}
              contentStyle={{ background: "#0f172a", border: "1px solid #263449", color: "#e2e8f0" }}
              itemStyle={{ color: "#e2e8f0" }}
              labelStyle={{ color: "#e2e8f0" }}
            />
            {cumulativeKeys.map((key) => (
              <Area
                key={key}
                type="monotone"
                dataKey={key}
                stackId="year"
                stroke={categoryColor(key, categories, cumulativeKeys)}
                strokeOpacity={activeChartCategory && activeChartCategory !== key ? 0.22 : 1}
                fill={categoryColor(key, categories, cumulativeKeys)}
                fillOpacity={activeChartCategory && activeChartCategory !== key ? 0.12 : 0.78}
                isAnimationActive={false}
                activeDot={{
                  r: 5,
                  stroke: "#f8fafc",
                  strokeWidth: 2,
                  fill: categoryColor(key, categories, cumulativeKeys)
                }}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
        <CategoryLegend categories={categories} names={legendKeys.filter((name) => cumulativeKeys.includes(name))} active={activeChartCategory} onToggle={toggleLegendCategory} />
      </CollapsibleDashboardPanel>
      <CollapsibleDashboardPanel title="Promedio mensual por categoria" className="chart-panel wide" defaultCollapsed testId="category-average-section">
        {latestCardStatementPeriod ? (
          <div className="average-table-wrap">
            <table className="average-table">
              <thead>
                <tr>
                  <th>
                    <button className="sort-header" type="button" onClick={() => updateAverageSort("category")}>
                      Categoria{averageSortIndicator(averageSort, "category")}
                    </button>
                  </th>
                  <th>
                    <button className="sort-header" type="button" onClick={() => updateAverageSort("currentMonth")}>
                      Mes en curso{averageSortIndicator(averageSort, "currentMonth")}
                    </button>
                  </th>
                  <th>
                    <button className="sort-header" type="button" onClick={() => updateAverageSort("lastMonth")}>
                      <span className="header-lines">
                        <span>Ultimo mes</span>
                        <span>({axisMonthLabel(latestCardStatementPeriod)}){averageSortIndicator(averageSort, "lastMonth")}</span>
                      </span>
                    </button>
                  </th>
                  <th>
                    <button className="sort-header" type="button" onClick={() => updateAverageSort("average6")}>
                      <span className="header-lines">
                        <span>Promedio mensual</span>
                        <span>(6 meses){averageSortIndicator(averageSort, "average6")}</span>
                      </span>
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {averageRows.map((row) => (
                  <tr key={row.key}>
                    <td>
                      <span className="category-cell">
                        <i style={{ background: categoryColor(row.key, categories, legendKeys) }} />
                        {row.key}
                      </span>
                    </td>
                    <td>{money(row.currentMonth)}</td>
                    <td>{money(row.lastMonth)}</td>
                    <td>{money(row.average6)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">Todavia no hay resumenes de tarjeta comparables para esta vista.</p>}
      </CollapsibleDashboardPanel>
      <CollapsibleDashboardPanel title={`Variacion mensual por categoria ${currentYear}`} className="chart-panel wide" defaultCollapsed testId="category-variation-section">
        <div className="delta-table-wrap">
          <table className="delta-table">
            <thead>
              <tr>
                <th>Categoria</th>
                {deltaPeriods.map((period) => <th key={period}>{axisMonthLabel(period)}</th>)}
              </tr>
            </thead>
            <tbody>
              {categoryKeys.map((key) => (
                <tr key={key}>
                  <td>{key}</td>
                  {deltaPeriods.map((period) => {
                    const value = deltaRows.find((row) => row.period === period)?.values.find((item) => item.key === key) ?? { percent: 0 };
                    return (
                    <td key={period}>
                      <span className={value.percent === null ? "delta new" : value.percent > 0 ? "delta up" : value.percent < 0 ? "delta down" : "delta flat"}>
                        {value.percent === null ? "Nuevo" : `${value.percent > 0 ? "+" : ""}${numberFormat(value.percent)}%`}
                      </span>
                    </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CollapsibleDashboardPanel>
    </section>
  );
}

function MonthlySegmentTooltip({
  active,
  payload,
  activeCategory
}: {
  active?: boolean;
  payload?: Array<{ payload?: Record<string, string | number> }>;
  activeCategory?: string | null;
}) {
  if (!active || !payload?.length || !activeCategory) return null;
  const row = payload[0].payload ?? {};
  const slot = Object.keys(row).find((key) => key.startsWith("slot_") && !key.endsWith("_category") && row[`${key}_category`] === activeCategory);
  const value = slot ? Number(row[slot] ?? 0) : 0;
  if (!value) return null;
  return (
    <div className="chart-tooltip" role="tooltip">
      <strong>{activeCategory}</strong>
      <span>{money(value)}</span>
    </div>
  );
}

function MonthlyTotalLabels({
  rows,
  xAxisMap,
  yAxisMap,
  offset
}: {
  rows: Array<Record<string, string | number>>;
  xAxisMap?: Record<string, { scale?: ((value: string) => number) & { bandwidth?: () => number } }>;
  yAxisMap?: Record<string, { scale?: (value: number) => number }>;
  offset?: { left?: number; width?: number };
}) {
  const xScale = xAxisMap?.["0"]?.scale;
  const yScale = yAxisMap?.["0"]?.scale;
  if (!xScale || !yScale) return null;
  const bandWidth = xScale.bandwidth?.() ?? Number(offset?.width ?? 0) / Math.max(rows.length, 1);
  return (
    <g>
      {rows.map((row) => {
        const total = Number(row.monthly_total ?? 0);
        if (total <= 0) return null;
        const labelX = xScale(String(row.period_label)) + bandWidth / 2;
        const labelY = yScale(total) - 9;
        return (
          <text key={String(row.period)} x={labelX} y={labelY} textAnchor="middle" className="bar-total-label monthly-total-label" data-testid="monthly-total-label">
            {money(total)}
          </text>
        );
      })}
    </g>
  );
}

function CategoryPayerTooltip({
  active,
  payload,
  users
}: {
  active?: boolean;
  payload?: Array<{ payload?: CategoryPayerChartRow }>;
  users: User[];
}) {
  if (!active || !payload?.length || !payload[0].payload) return null;
  const row = payload[0].payload;
  return (
    <div className="chart-tooltip category-payer-tooltip" role="tooltip">
      <strong>{row.category}</strong>
      <small>{row.selectedPeriods.map(axisMonthLabel).join(" / ")}</small>
      <span>{money(row.total)}</span>
      {row.byUser
        .filter((payer) => Math.abs(payer.amount) > 0.005)
        .sort((a, b) => b.amount - a.amount)
        .map((payer) => {
          const percent = row.total ? (payer.amount / row.total) * 100 : 0;
          return (
            <div className="tooltip-row" key={payer.userId}>
              <i style={{ background: payerColor(payer.userId, users) }} />
              <span>{payerName(payer.userId, users)}</span>
              <strong>{money(payer.amount)}</strong>
              <em>{numberFormat(percent)}%</em>
            </div>
          );
        })}
    </div>
  );
}

function CategoryPayerBarShape({
  x,
  y,
  width,
  height,
  payload,
  users
}: {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  height?: number | string;
  payload?: CategoryPayerChartRow;
  users: User[];
}) {
  const barX = Number(x ?? 0);
  const barY = Number(y ?? 0);
  const barWidth = Number(width ?? 0);
  const barHeight = Number(height ?? 0);
  const total = payload?.visibleTotal ?? 0;
  if (!payload || total <= 0 || barWidth <= 0 || barHeight <= 0) return null;

  let nextY = barY + barHeight;
  const visibleSegments = payload.byUser.filter((payer) => payer.visibleAmount > 0);
  return (
    <g data-testid="category-consumption-bar">
      {visibleSegments.map((payer, index) => {
        const segmentHeight = index === visibleSegments.length - 1
          ? nextY - barY
          : Math.max(1, (barHeight * payer.visibleAmount) / total);
        nextY -= segmentHeight;
        return (
          <rect
            key={payer.userId}
            x={barX}
            y={nextY}
            width={barWidth}
            height={segmentHeight}
            fill={payerColor(payer.userId, users)}
            rx={index === visibleSegments.length - 1 ? 5 : 0}
          />
        );
      })}
    </g>
  );
}

function CategoryTotalLabel({
  x,
  y,
  width,
  value
}: {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  value?: string | number;
}) {
  if (value === undefined || value === null) return null;
  const labelX = Number(x ?? 0) + Number(width ?? 0) / 2;
  const labelY = Number(y ?? 0) - 9;
  return (
    <text x={labelX} y={labelY} textAnchor="middle" className="bar-total-label">
      {money(Number(value))}
    </text>
  );
}

function CategoryAxisTick({
  x,
  y,
  payload
}: {
  x?: number;
  y?: number;
  payload?: { value?: string };
}) {
  const label = String(payload?.value ?? "");
  const words = label.split(/\s+/);
  const lines = words.reduce<string[]>((acc, word) => {
    const last = acc[acc.length - 1] ?? "";
    if (!last || `${last} ${word}`.length > 15) acc.push(word);
    else acc[acc.length - 1] = `${last} ${word}`;
    return acc;
  }, []).slice(0, 3);
  return (
    <text x={x} y={y} textAnchor="middle" fill="#94a3b8" fontSize={12}>
      {lines.map((line, index) => (
        <tspan key={`${line}-${index}`} x={x} dy={index === 0 ? 14 : 15}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function PayerLegend({ users, userIds }: { users: User[]; userIds: number[] }) {
  if (!userIds.length) return null;
  return (
    <div className="chart-legend payer-legend" aria-label="Leyenda de pagadores">
      {userIds.map((userId) => (
        <span key={userId}>
          <i style={{ background: payerColor(userId, users) }} />
          {payerName(userId, users)}
        </span>
      ))}
    </div>
  );
}

function CategoryLegend({
  categories,
  names,
  active,
  onToggle
}: {
  categories: Array<Pick<Category, "name" | "color">>;
  names: string[];
  active?: string | null;
  onToggle?: (name: string) => void;
}) {
  if (!names.length) return null;
  return (
    <div className="chart-legend" aria-label="Leyenda de categorias">
      {names.map((name) => (
        <button
          key={name}
          className={active && active !== name ? "dimmed" : undefined}
          onClick={() => onToggle?.(name)}
          aria-pressed={active === name}
          type="button"
        >
          <i style={{ background: categoryColor(name, categories, names) }} />
          {name}
        </button>
      ))}
    </div>
  );
}

function Expenses(props: {
  homeId: number;
  categories: Category[];
  expenses: Expense[];
  users: User[];
  currentUserId: number;
  query: string;
  paidBy: string;
  currencyFilter: "all" | Currency;
  sharedScope: SharedScope;
  columnFilters: ExpenseColumnFilters;
  setColumnFilters: (value: ExpenseColumnFilters) => void;
  setQuery: (value: string) => void;
  setPaidBy: (value: string) => void;
  setCurrencyFilter: (value: "all" | Currency) => void;
  setSharedScope: (value: SharedScope) => void;
  onAdd: (payload: Partial<Expense>) => void;
  onUpdate: (id: number, payload: Partial<Expense>) => void;
  onDelete: (id: number) => void;
}) {
  const [expenseDate, setExpenseDate] = useState(() => currentDateInputValue());
  const [showTrash, setShowTrash] = useState(false);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [paidByUserId, setPaidByUserId] = useState(String(props.currentUserId));
  const [categoryId, setCategoryId] = useState(String(props.categories[0]?.id ?? ""));
  const [subcategoryId, setSubcategoryId] = useState("");
  const [source, setSource] = useState<ExpenseSource>("cash");
  const [isRecurring, setIsRecurring] = useState(false);
  const [isShared, setIsShared] = useState(false);
  const [sharedTouched, setSharedTouched] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<number | null>(null);
  const [editDescription, setEditDescription] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editPaidByUserId, setEditPaidByUserId] = useState("");
  const [editCategoryId, setEditCategoryId] = useState("");
  const [editSubcategoryId, setEditSubcategoryId] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editIsRecurring, setEditIsRecurring] = useState(false);
  const [editIsShared, setEditIsShared] = useState(false);
  const [expandedMonths, setExpandedMonths] = useState<Record<string, boolean>>({});
  const [sort, setSort] = useState<ExpenseSort>({ key: "date", direction: "desc" });
  const selectedCategory = props.categories.find((category) => String(category.id) === categoryId);
  const editingCategory = props.categories.find((category) => String(category.id) === editCategoryId);
  const currentMonth = new Date().toISOString().slice(0, 7);
  const groupedExpenses = groupExpensesByMonth(props.expenses);
  const visibleTotals = totalsByCurrency(props.expenses);
  const periods = Object.keys(groupedExpenses).sort().reverse();
  const hasColumnFilters = props.columnFilters.category !== "all" || props.columnFilters.source !== "all"
    || props.columnFilters.recurring !== "all" || !!props.columnFilters.dateFrom || !!props.columnFilters.dateTo;
  const hasActiveFilters = !!props.query.trim() || props.paidBy !== "all" || props.currencyFilter !== "all" || props.sharedScope !== "all" || hasColumnFilters;
  const activeFilterKey = JSON.stringify([props.query.trim().toLowerCase(), props.paidBy, props.currencyFilter, props.sharedScope, props.columnFilters]);
  const periodKey = periods.join("|");
  const previousFilterKey = useRef(activeFilterKey);
  useEffect(() => {
    setPaidByUserId(String(props.currentUserId));
  }, [props.currentUserId]);
  useEffect(() => {
    const filterChanged = previousFilterKey.current !== activeFilterKey;
    previousFilterKey.current = activeFilterKey;
    if (!hasActiveFilters) return;
    setExpandedMonths((current) => {
      const next = { ...current };
      let changed = false;
      for (const period of periods) {
        if ((filterChanged || next[period] === undefined) && next[period] !== true) {
          next[period] = true;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [activeFilterKey, hasActiveFilters, periodKey]);
  const isMonthExpanded = (period: string) => expandedMonths[period] ?? period === currentMonth;
  const allMonthsExpanded = periods.length > 0 && periods.every((period) => isMonthExpanded(period));
  const setAllMonthsExpanded = (expanded: boolean) => {
    setExpandedMonths((current) => {
      const next = { ...current };
      for (const period of periods) next[period] = expanded;
      return next;
    });
  };
  const updateSort = (key: ExpenseSortKey) => {
    setSort((current) => current.key === key ? { key, direction: current.direction === "asc" ? "desc" : "asc" } : { key, direction: key === "amount" || key === "date" ? "desc" : "asc" });
  };
  const startEditing = (expense: Expense) => {
    setEditingExpenseId(expense.id);
    setEditDescription(expense.description);
    setEditAmount(String(expense.original_amount));
    setEditPaidByUserId(String(expense.paid_by_user_id));
    setEditCategoryId(expense.category_id ? String(expense.category_id) : "");
    setEditSubcategoryId(expense.subcategory_id ? String(expense.subcategory_id) : "");
    setEditNotes(expense.notes ?? "");
    setEditIsRecurring(!!expense.is_recurring);
    setEditIsShared(expense.is_shared);
  };
  return (
    <section className="stack">
      <div className="toolbar"><button type="button" className="primary" aria-expanded={showTrash} onClick={() => setShowTrash(!showTrash)}><Trash2 size={16} />{showTrash ? "Ocultar papelera" : "Ver papelera"}</button></div>
      {showTrash && <ExpenseTrash homeId={props.homeId} users={props.users} />}
      <div className="expense-layout">
        <div className="expense-side">
          <div className="panel form-panel expense-filter-panel">
            <h2>Filtros</h2>
            <label className="search">
              <Search size={16} />
              <input value={props.query} onChange={(e) => props.setQuery(e.target.value)} placeholder="Buscar gasto" aria-label="Buscar gasto" />
            </label>
            <small className="muted">Buscar por descripcion, importe o notas.</small>
            <label>
              <span>Pagado por</span>
              <select value={props.paidBy} onChange={(e) => props.setPaidBy(e.target.value)} aria-label="Filtrar por usuario">
                <option value="all">Hogar</option>
                {props.users.map((u) => <option value={u.id} key={u.id}>{u.display_name}</option>)}
              </select>
            </label>
            <label>
              <span>Categoria</span>
              <select aria-label="Filtrar por categoria" value={props.columnFilters.category}
                onChange={(event) => props.setColumnFilters({ ...props.columnFilters, category: event.target.value })}>
                <option value="all">Todas</option>
                <option value="uncategorized">Sin categoria</option>
                {props.categories.filter((category) => category.name.toLowerCase() !== "sin categoria")
                  .map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </label>
            <label>
              <span>Origen</span>
              <select aria-label="Filtrar por origen" value={props.columnFilters.source}
                onChange={(event) => props.setColumnFilters({ ...props.columnFilters, source: event.target.value as ExpenseColumnFilters["source"] })}>
                <option value="all">Todos</option>
                {expenseSources.map((source) => <option key={source} value={source}>{sourceLabel(source)}</option>)}
                <option value="import_pdf:visa">Credito Visa</option>
                <option value="import_pdf:mastercard">Credito Mastercard</option>
              </select>
            </label>
            <label>
              <span>Recurrente</span>
              <select aria-label="Filtrar por recurrente" value={props.columnFilters.recurring}
                onChange={(event) => props.setColumnFilters({ ...props.columnFilters, recurring: event.target.value as ExpenseColumnFilters["recurring"] })}>
                <option value="all">Todos</option>
                <option value="yes">Si</option>
                <option value="no">No</option>
              </select>
            </label>
            <div className="expense-filter-grid">
              <label>
                <span>Moneda</span>
                <select value={props.currencyFilter} onChange={(e) => props.setCurrencyFilter(e.target.value as "all" | Currency)} aria-label="Filtrar por moneda">
                  <option value="all">Todas</option>
                  <option value="ARS">ARS</option>
                  <option value="USD">USD</option>
                </select>
              </label>
              <label>
                <span>Alcance</span>
                <select value={props.sharedScope} onChange={(e) => props.setSharedScope(e.target.value as SharedScope)} aria-label="Filtrar gastos por alcance">
                  <option value="all">Todos</option>
                  <option value="shared">Compartidos</option>
                  <option value="personal">Personales</option>
                </select>
              </label>
            </div>
            <div className="expense-filter-grid">
              <label>
                <span>Fecha desde</span>
                <input type="date" aria-label="Filtrar fecha desde" value={props.columnFilters.dateFrom} max={props.columnFilters.dateTo || undefined}
                  onChange={(event) => props.setColumnFilters({ ...props.columnFilters, dateFrom: event.target.value })} />
              </label>
              <label>
                <span>Fecha hasta</span>
                <input type="date" aria-label="Filtrar fecha hasta" value={props.columnFilters.dateTo} min={props.columnFilters.dateFrom || undefined}
                  onChange={(event) => props.setColumnFilters({ ...props.columnFilters, dateTo: event.target.value })} />
              </label>
            </div>
            <button className="mp-sync-button" type="button" disabled={!hasActiveFilters} onClick={() => {
              props.setQuery("");
              props.setPaidBy("all");
              props.setCurrencyFilter("all");
              props.setSharedScope("all");
              props.setColumnFilters(defaultExpenseColumnFilters);
            }}>Limpiar filtros</button>
            <button
              className="primary"
              type="button"
              disabled={!props.expenses.length}
              onClick={() => downloadExpensesXls(props.expenses, props.categories, props.users)}
            >
              <Download size={16} /> Descargar XLS ({props.expenses.length})
            </button>
          </div>
          <form
            className="panel form-panel expense-new-form"
            onSubmit={(e) => {
              e.preventDefault();
              props.onAdd({
                date: expenseDate,
                description,
                paid_by_user_id: Number(paidByUserId),
                category_id: categoryId ? Number(categoryId) : null,
                subcategory_id: subcategoryId ? Number(subcategoryId) : null,
                source,
                currency: "ARS" as Currency,
                original_amount: amount,
                notes: notes.trim() || null,
                is_recurring: isRecurring,
                is_shared: isShared
              });
              setDescription("");
              setAmount("");
              setNotes("");
              setSubcategoryId("");
              setIsRecurring(false);
              setIsShared(false);
              setSharedTouched(false);
            }}
          >
            <h2>Nuevo gasto</h2>
            <label className="statement-period-control">
              <span>Fecha del gasto</span>
              <input type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} aria-label="Fecha del gasto" required />
            </label>
            <input value={description} onChange={(e) => {
              setDescription(e.target.value);
              if (!sharedTouched) setIsShared(initialSharedSuggestion(e.target.value, selectedCategory?.name));
            }} aria-label="Descripcion" placeholder="Descripcion" />
            <input value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Importe" placeholder="Monto" inputMode="decimal" />
            <select value={paidByUserId} onChange={(e) => setPaidByUserId(e.target.value)} aria-label="Pagado por">
              {props.users.map((u) => <option value={u.id} key={u.id}>{u.display_name}</option>)}
            </select>
            <select value={categoryId} onChange={(e) => {
              const nextCategory = props.categories.find((category) => String(category.id) === e.target.value);
              setCategoryId(e.target.value);
              setSubcategoryId("");
              if (nextCategory?.name === "Suscripciones" || nextCategory?.name === "Servicios") setIsRecurring(true);
              if (!sharedTouched) setIsShared(initialSharedSuggestion(description, nextCategory?.name));
            }} aria-label="Categoria">
              {props.categories.map((c) => <option value={c.id} key={c.id}>{c.name}</option>)}
            </select>
            <select value={subcategoryId} onChange={(e) => setSubcategoryId(e.target.value)} aria-label="Subcategoria">
              <option value="">Sin subcategoria</option>
              {(selectedCategory?.subcategories ?? []).map((subcategory) => <option value={subcategory.id} key={subcategory.id}>{subcategory.name}</option>)}
            </select>
            <select value={source} onChange={(e) => setSource(e.target.value as ExpenseSource)} aria-label="Origen">
              <option value="cash">Efectivo</option>
              <option value="transfer">Transferencia</option>
              <option value="mercadopago">Debito MercadoPago</option>
              <option value="other">Otro</option>
            </select>
            <label className="check-row form-check">
              <input type="checkbox" checked={isRecurring} onChange={(event) => setIsRecurring(event.target.checked)} />
              Recurrente
            </label>
            <label className="check-row form-check">
              <input type="checkbox" checked={isShared} onChange={(event) => { setIsShared(event.target.checked); setSharedTouched(true); }} />
              Compartido con el hogar
            </label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value.slice(0, 500))} aria-label="Nota" placeholder="Nota opcional" maxLength={500} />
            <button className="primary" type="submit"><Plus size={16} /> Agregar</button>
          </form>
        </div>
        <div className="panel table-panel expense-movements">
          <div className="table-heading">
            <div>
              <h2>Movimientos</h2>
              <div className="import-totals">
                <span>Total ARS <strong>{money(visibleTotals.ARS ?? 0, "ARS")}</strong></span>
                <span>Total USD <strong>{money(visibleTotals.USD ?? 0, "USD")}</strong></span>
              </div>
            </div>
            <button
              className="primary month-bulk-toggle"
              type="button"
              disabled={!periods.length}
              onClick={() => setAllMonthsExpanded(!allMonthsExpanded)}
              aria-label={allMonthsExpanded ? "Colapsar todos los meses" : "Expandir todos los meses"}
            >
              {allMonthsExpanded ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
              {allMonthsExpanded ? "Colapsar todos" : "Expandir todos"}
            </button>
          </div>
          <div className="expense-table-scroll" role="region" aria-label="Movimientos del hogar" tabIndex={0}>
          <table className="expense-table">
            <colgroup>
              <col className="expense-date-col" />
              <col className="expense-description-col" />
              <col className="expense-paid-col" />
              <col className="expense-category-col" />
              <col className="expense-source-col" />
              <col className="expense-shared-col" />
              <col className="expense-recurring-col" />
              <col className="expense-amount-col" />
              <col className="expense-note-col" />
              <col className="expense-actions-col" />
            </colgroup>
            <thead>
              <tr>
                <th><button className="sort-header" onClick={() => updateSort("date")}>Fecha{sortIndicator(sort, "date")}</button></th>
                <th><button className="sort-header" onClick={() => updateSort("description")}>Descripcion{sortIndicator(sort, "description")}</button></th>
                <th><button className="sort-header" onClick={() => updateSort("paid_by")}>Pago{sortIndicator(sort, "paid_by")}</button></th>
                <th><button className="sort-header" onClick={() => updateSort("category")}>Categoria{sortIndicator(sort, "category")}</button></th>
                <th><button className="sort-header" onClick={() => updateSort("source")}>Origen{sortIndicator(sort, "source")}</button></th>
                <th><button className="sort-header" onClick={() => updateSort("shared")}>Compartido{sortIndicator(sort, "shared")}</button></th>
                <th className="recurring-cell"><button className="sort-header" onClick={() => updateSort("recurring")}>Recurrente{sortIndicator(sort, "recurring")}</button></th>
                <th className="amount-cell"><button className="sort-header" onClick={() => updateSort("amount")}>Importe{sortIndicator(sort, "amount")}</button></th>
                <th><button className="sort-header" onClick={() => updateSort("notes")}>Nota{sortIndicator(sort, "notes")}</button></th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {!periods.length && <tr><td colSpan={10}>No hay consumos que coincidan con los filtros.</td></tr>}
              {periods.map((period) => {
                const monthExpenses = groupedExpenses[period];
                const sortedMonthExpenses = sortExpenses(monthExpenses, sort, props.categories, props.users);
                const expanded = isMonthExpanded(period);
                const monthTotals = totalsByCurrency(monthExpenses);
                return (
                  <Fragment key={period}>
                    <tr className="month-group-row">
                      <td colSpan={10}>
                        <button
                          className="month-toggle"
                          onClick={() => setExpandedMonths((current) => ({ ...current, [period]: !expanded }))}
                          aria-label={`${expanded ? "Colapsar" : "Expandir"} ${monthLabel(period)}`}
                        >
                          {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          <strong>{monthLabel(period)}</strong>
                          <span>{monthExpenses.length} gastos</span>
                          <b>{formatCurrencyTotals(monthTotals)}</b>
                        </button>
                      </td>
                    </tr>
                    {expanded && sortedMonthExpenses.map((expense) => {
                      const cat = props.categories.find((c) => c.id === expense.category_id);
                      const subcat = cat?.subcategories?.find((subcategory) => subcategory.id === expense.subcategory_id);
                      const isEditing = editingExpenseId === expense.id;
                      return (
                        <Fragment key={expense.id}>
                          <tr className={!expense.category_id ? "needs-review-row" : undefined}>
                            <td>{expense.date}</td>
                            <td className="description-cell">
                              {isEditing ? (
                                <input
                                  className="description-edit"
                                  value={editDescription}
                                  maxLength={240}
                                  onChange={(event) => setEditDescription(event.target.value)}
                                  aria-label={`Editar descripcion ${expense.description}`}
                                />
                              ) : expense.description}
                            </td>
                            <td>{isEditing ? (
                              <select value={editPaidByUserId} onChange={(event) => setEditPaidByUserId(event.target.value)} aria-label={`Editar pagador ${expense.description}`}>
                                {props.users.map((user) => <option key={user.id} value={user.id}>{user.display_name}</option>)}
                              </select>
                            ) : props.users.find((u) => u.id === expense.paid_by_user_id)?.display_name ?? "Usuario"}</td>
                            <td className="category-cell">
                              {isEditing ? (
                                <div className="inline-edit-fields">
                                  <select
                                    value={editCategoryId}
                                    onChange={(event) => {
                                      setEditCategoryId(event.target.value);
                                      setEditSubcategoryId("");
                                      const nextCategory = props.categories.find((category) => String(category.id) === event.target.value);
                                      if (nextCategory?.name === "Suscripciones" || nextCategory?.name === "Servicios") setEditIsRecurring(true);
                                    }}
                                    aria-label={`Editar categoria ${expense.description}`}
                                  >
                                    <option value="">Sin categoria</option>
                                    {props.categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
                                  </select>
                                  <select
                                    value={editSubcategoryId}
                                    disabled={!editingCategory?.subcategories?.length}
                                    onChange={(event) => setEditSubcategoryId(event.target.value)}
                                    aria-label={`Editar subcategoria ${expense.description}`}
                                  >
                                    <option value="">Sin subcategoria</option>
                                    {(editingCategory?.subcategories ?? []).map((subcategory) => <option value={subcategory.id} key={subcategory.id}>{subcategory.name}</option>)}
                                  </select>
                                </div>
                              ) : (
                                <span className={!expense.category_id ? "chip warning-chip" : "chip"} style={{ borderColor: cat?.color }}>
                                  {!expense.category_id && <AlertTriangle size={14} />}
                                  {cat?.name ?? "Sin categoria"}{subcat ? ` / ${subcat.name}` : ""}
                                </span>
                              )}
                            </td>
                            <td className="source-cell"><span className="source-label">{sourceLabel(expense.source, expense.card_network)}</span></td>
                            <td className="shared-cell">
                              {isEditing ? (
                                <label className="check-row form-check edit-shared-check">
                                  <input
                                    type="checkbox"
                                    checked={editIsShared}
                                    onChange={(event) => setEditIsShared(event.target.checked)}
                                    aria-label={`Editar compartido ${expense.description}`}
                                  />
                                  Compartido
                                </label>
                              ) : (
                                <span className={expense.is_shared ? "chip shared-chip" : "chip"}>{expense.is_shared ? "Compartido" : "Personal"}</span>
                              )}
                            </td>
                            <td className="recurring-cell">
                              {isEditing ? (
                                <input type="checkbox" checked={editIsRecurring} onChange={(event) => setEditIsRecurring(event.target.checked)} aria-label={`Editar recurrente ${expense.description}`} />
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={!!expense.is_recurring}
                                  onChange={(event) => props.onUpdate(expense.id, { is_recurring: event.target.checked })}
                                  aria-label={`Recurrente ${expense.description}`}
                                />
                              )}
                            </td>
                            <td className="amount-cell">
                              {isEditing ? (
                                <input className="amount-cell-input" value={editAmount} onChange={(event) => setEditAmount(event.target.value)} aria-label={`Editar importe ${expense.description}`} inputMode="decimal" />
                              ) : (
                                money(expense.original_amount, expense.currency)
                              )}
                            </td>
                            <td className="note-cell">
                              {isEditing ? (
                                <textarea className="note-edit" value={editNotes} onChange={(event) => setEditNotes(event.target.value.slice(0, 500))} aria-label={`Editar nota ${expense.description}`} maxLength={500} />
                              ) : (
                                <span className={expense.notes?.trim() ? "note-value" : "muted"}>{expense.notes?.trim() || "-"}</span>
                              )}
                            </td>
                            <td className="actions-cell">
                              {isEditing ? (
                                <div className="row-actions">
                                  <button
                                    className="icon-button"
                                    title="Guardar gasto"
                                    aria-label={`Guardar gasto ${expense.description}`}
                                    disabled={!editDescription.trim()}
                                    onClick={() => {
                                      props.onUpdate(expense.id, {
                                        description: editDescription.trim(),
                                        category_id: editCategoryId ? Number(editCategoryId) : null,
                                        subcategory_id: editSubcategoryId ? Number(editSubcategoryId) : null,
                                        original_amount: editAmount,
                                        paid_by_user_id: Number(editPaidByUserId),
                                        notes: editNotes.trim() || null,
                                        is_recurring: editIsRecurring,
                                        is_shared: editIsShared
                                      });
                                      setEditingExpenseId(null);
                                    }}
                                  >
                                    <Save size={16} />
                                  </button>
                                  <button className="icon-button" title="Cancelar" aria-label={`Cancelar edicion ${expense.description}`} onClick={() => setEditingExpenseId(null)}>
                                    <X size={16} />
                                  </button>
                                </div>
                              ) : (
                                <div className="row-actions">
                                  <button className="icon-button" title="Editar gasto" aria-label={`Editar gasto ${expense.description}`} onClick={() => startEditing(expense)}>
                                    <Settings size={16} />
                                  </button>
                                  <button
                                    className="icon-button danger"
                                    title="Eliminar gasto"
                                    aria-label={`Eliminar gasto ${expense.description}`}
                                    onClick={() => {
                                      if (window.confirm(`Mover el gasto "${expense.description}" a la papelera? Podés restaurarlo desde allí.`)) {
                                        props.onDelete(expense.id);
                                      }
                                    }}
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      </div>
    </section>
  );
}

function ExpenseTrash({ homeId, users }: { homeId: number; users: User[] }) {
  const queryClient = useQueryClient();
  const trash = useQuery({ queryKey: ["expense-trash", homeId], queryFn: () => api.deletedExpenses(homeId) });
  const restore = useMutation({
    mutationFn: (expenseId: number) => api.restoreExpense(homeId, expenseId),
    onSuccess: () => refreshExpenseViews(queryClient, homeId)
  });
  return <div className="panel table-panel" aria-label="Papelera de consumos">
    <h2>Papelera</h2>
    <p className="muted">Estos consumos no cuentan en los totales. Volver a importar o sincronizar no los restaura.</p>
    <p className="muted">Los consumos importados que se borraron antes de incorporar la papelera se recuperan volviendo a importar su archivo o sincronizando su período.</p>
    {trash.isLoading ? <p>Cargando papelera...</p> : trash.isError ? <p className="form-error">{trash.error.message}</p> : !trash.data?.length ? <p>La papelera está vacía.</p> : (
      <div className="expense-trash-list">
        {trash.data.map((expense) => (
          <div className="expense-trash-row" key={expense.id}>
            <div className="expense-trash-details">
              <strong>{expense.description}</strong>
              <small>{expense.date} · {users.find((user) => user.id === expense.paid_by_user_id)?.display_name ?? "Usuario"} · {sourceLabel(expense.source, expense.card_network)}</small>
              <span>{money(expense.original_amount, expense.currency)}</span>
            </div>
            <button type="button" className="primary" disabled={restore.isPending} onClick={() => restore.mutate(expense.id)} aria-label={`Restaurar ${expense.description}`}><Undo2 size={16} />Restaurar</button>
          </div>
        ))}
      </div>
    )}
    {restore.isError && <p className="form-error">{restore.error.message}</p>}
  </div>;
}

function Imports({ categories, users, currentUser, homeId }: { categories: Category[]; users: User[]; currentUser: User; homeId: number }) {
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [categoryByLine, setCategoryByLine] = useState<Record<number, number | null>>({});
  const [subcategoryByLine, setSubcategoryByLine] = useState<Record<number, number | null>>({});
  const [recurringByLine, setRecurringByLine] = useState<Record<number, boolean>>({});
  const [sharedByLine, setSharedByLine] = useState<Record<number, boolean>>({});
  const [sharedTouchedByLine, setSharedTouchedByLine] = useState<Record<number, boolean>>({});
  const [notesByLine, setNotesByLine] = useState<Record<number, string>>({});
  const [descriptionByLine, setDescriptionByLine] = useState<Record<number, string>>({});
  const [reimbursementByLine, setReimbursementByLine] = useState<Record<number, boolean>>({});
  const [paidByByHolder, setPaidByByHolder] = useState<Record<string, string>>({});
  const [copiedHolder, setCopiedHolder] = useState<string | null>(null);
  const [statementPeriod, setStatementPeriod] = useState("");
  const [paidByUserId, setPaidByUserId] = useState(String(currentUser.id));
  const queryClient = useQueryClient();
  const pendingImports = useQuery({ queryKey: ["imports", homeId, "parsed"], queryFn: () => api.imports(homeId, "parsed") });
  const loadBatch = (data: ImportBatch) => {
    const savedDescriptions = data.source_type === "bbva_account_xls" ? storedImportDescriptions(homeId, data.id) : {};
    const defaultPayer = String(data.source_type === "bbva_account_xls" ? currentUser.id : data.default_paid_by_user_id ?? data.uploaded_by_user_id);
    const holderPayers = Object.fromEntries(Array.from(new Set(data.lines.map(cardholderKey))).map((holder) => [holder, defaultPayer]));
    setBatch(data);
    setPaidByUserId(defaultPayer);
    setSelected(data.lines.filter(isSelectableImportLine).map((line) => line.id));
    setCategoryByLine(Object.fromEntries(data.lines.map((line) => [line.id, line.suggested_category_id])));
    setSubcategoryByLine(Object.fromEntries(data.lines.map((line) => [line.id, line.suggested_subcategory_id])));
    setRecurringByLine(Object.fromEntries(data.lines.map((line) => [line.id, line.suggested_recurring])));
    setSharedByLine(Object.fromEntries(data.lines.map((line) => {
      const payerId = Number(holderPayers[cardholderKey(line)] ?? currentUser.id);
      const payerIsMauro = users.find((user) => user.id === payerId)?.display_name.toUpperCase().includes("MAURO") ?? false;
      return [line.id, line.suggested_shared || (data.card_network === "mastercard" && payerIsMauro)];
    })));
    setSharedTouchedByLine({});
    setNotesByLine(Object.fromEntries(data.lines.map((line) => [line.id, line.notes ?? ""])));
    setDescriptionByLine(Object.fromEntries(data.lines.map((line) => [line.id, savedDescriptions[String(line.id)] ?? line.description])));
    setReimbursementByLine(Object.fromEntries(data.lines.map((line) => [line.id, line.kind === "reimbursement"])));
    setPaidByByHolder(holderPayers);
    setStatementPeriod(data.statement_period ?? "");
    setCopiedHolder(null);
  };
  useEffect(() => {
    if (!batch || batch.source_type !== "bbva_account_xls") return;
    const overrides = Object.fromEntries(
      batch.lines
        .filter((line) => (descriptionByLine[line.id] ?? line.description) !== line.description)
        .map((line) => [line.id, descriptionByLine[line.id]])
    );
    const storageKey = importDescriptionStorageKey(homeId, batch.id);
    if (Object.keys(overrides).length) window.localStorage.setItem(storageKey, JSON.stringify(overrides));
    else window.localStorage.removeItem(storageKey);
  }, [batch, descriptionByLine, homeId]);
  const updateBatch = useMutation({
    mutationFn: ({ batchId, nextStatementPeriod }: { batchId: number; nextStatementPeriod: string }) =>
      api.updateImportBatch(homeId, batchId, { statement_period: nextStatementPeriod || null }),
    onSuccess: (data) => {
      setBatch(data);
      setStatementPeriod(data.statement_period ?? "");
      queryClient.invalidateQueries({ queryKey: ["imports", homeId, "parsed"] });
      queryClient.invalidateQueries({ queryKey: ["imports", homeId, "all"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const uploadCard = useMutation({
    mutationFn: (file: File) => api.uploadCardImport(homeId, file),
    onSuccess: (data) => {
      loadBatch(data);
      queryClient.invalidateQueries({ queryKey: ["imports", homeId, "parsed"] });
    }
  });
  const uploadAccount = useMutation({
    mutationFn: (file: File) => api.uploadAccountImport(homeId, file),
    onSuccess: (data) => {
      loadBatch(data);
      queryClient.invalidateQueries({ queryKey: ["imports", homeId, "parsed"] });
    }
  });
  const commit = useMutation({
    mutationFn: async () => {
      const rejected = (batch?.lines ?? [])
        .filter((line) => line.status === "pending" && !selected.includes(line.id) && !isIgnoredImportLine(line))
        .map((line) => line.id);
      const paidByOverrides = batch?.source_type === "bbva_account_xls"
        ? {}
        : Object.fromEntries(
            (batch?.lines ?? [])
              .filter((line) => selected.includes(line.id))
              .map((line) => [line.id, Number(paidByByHolder[cardholderKey(line)] ?? paidByUserId)])
          );
      if (batch!.source_type !== "bbva_account_xls" && statementPeriod !== (batch!.statement_period ?? "")) {
        await api.updateImportBatch(homeId, batch!.id, { statement_period: statementPeriod || null });
      }
      const descriptionOverrides = Object.fromEntries(
        batch!.lines
          .filter((line) => selected.includes(line.id) && batch!.source_type === "bbva_account_xls")
          .map((line) => [line.id, (descriptionByLine[line.id] ?? line.description).trim()])
      );
      return api.commitImport(homeId, batch!.id, selected, Number(paidByUserId), categoryByLine, subcategoryByLine, recurringByLine, sharedByLine, notesByLine, descriptionOverrides, reimbursementByLine, paidByOverrides, rejected);
    },
    onSuccess: () => {
      if (batch) clearStoredImportDescriptions(homeId, batch.id);
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", homeId] });
      setBatch(null);
      setSelected([]);
      setCategoryByLine({});
      setSubcategoryByLine({});
      setRecurringByLine({});
      setSharedByLine({});
      setSharedTouchedByLine({});
      setNotesByLine({});
      setDescriptionByLine({});
      setReimbursementByLine({});
      setPaidByByHolder({});
      setStatementPeriod("");
      setCopiedHolder(null);
      queryClient.invalidateQueries({ queryKey: ["imports", homeId, "parsed"] });
      queryClient.invalidateQueries({ queryKey: ["imports", homeId, "all"] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const deleteImport = useMutation({
    mutationFn: (batchId: number) => api.deleteImport(homeId, batchId),
    onSuccess: (_, batchId) => {
      clearStoredImportDescriptions(homeId, batchId);
      if (batch?.id === batchId) {
        setBatch(null);
        setSelected([]);
        setCategoryByLine({});
        setSubcategoryByLine({});
        setRecurringByLine({});
        setSharedByLine({});
        setSharedTouchedByLine({});
        setNotesByLine({});
        setDescriptionByLine({});
        setReimbursementByLine({});
        setPaidByByHolder({});
        setStatementPeriod("");
        setCopiedHolder(null);
      }
      queryClient.invalidateQueries({ queryKey: ["imports", homeId, "parsed"] });
    }
  });
  const totals = importTotals(batch?.lines ?? [], selected, batch?.source_type, reimbursementByLine);
  const reviewCount = (batch?.lines ?? []).filter((line) => selected.includes(line.id) && !categoryByLine[line.id] && !isIgnoredImportLine(line)).length;
  const invalidDescriptionCount = (batch?.lines ?? []).filter(
    (line) => selected.includes(line.id) && batch?.source_type === "bbva_account_xls" && !(descriptionByLine[line.id] ?? line.description).trim()
  ).length;
  const reviewLines = useMemo(() => orderedImportLines(batch?.lines ?? [], batch?.source_type), [batch]);
  const duplicateCounts = batch?.lines.reduce<Record<string, number>>((acc, line) => {
    acc[line.duplicate_status] = (acc[line.duplicate_status] ?? 0) + 1;
    return acc;
  }, {}) ?? {};
  const visibleDuplicateCounts = {
    previously_parsed: batch?.source_type === "bbva_account_xls" ? 0 : duplicateCounts.previously_parsed ?? 0,
    already_committed: duplicateCounts.already_committed ?? 0,
    deleted: duplicateCounts.deleted ?? 0
  };
  return (
    <section className="stack">
      <div className="import-choice-grid">
      <div className="panel import-drop">
        <div>
          <h2>Importar resumen Tarjeta BBVA</h2>
          <p>Subi un PDF para revisar cada linea antes de convertirla en gasto.</p>
        </div>
        <label className="primary file-button">
          <Upload size={16} /> Elegir PDF
          <input
            type="file"
            accept="application/pdf"
            aria-label="Elegir resumen de tarjeta PDF"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) uploadCard.mutate(file);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      <div className="panel import-drop">
        <div>
          <h2>Importar movimientos de cuenta</h2>
          <p>Subi un XLS para separar debitos, transferencias, extracciones, ingresos y pagos de tarjeta.</p>
        </div>
        <label className="primary file-button">
          <Upload size={16} /> Elegir XLS
          <input
            type="file"
            accept=".xls,application/vnd.ms-excel"
            aria-label="Elegir movimientos de cuenta XLS"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) uploadAccount.mutate(file);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      <MercadoPagoImportSync currentUser={currentUser} homeId={homeId} />
      </div>
      {!!pendingImports.data?.length && (
        <div className="panel">
          <h2>Importaciones no finalizadas</h2>
          {deleteImport.isError && <div className="warning">No se pudo borrar la importacion. Si ya fue convertida, no se elimina para proteger los gastos creados.</div>}
          <div className="stack">
            {pendingImports.data.map((item) => (
              <div className="list-row pending-import-row" data-testid={`pending-import-${item.id}`} key={item.id}>
                <span>{item.filename} - {item.created_at ? new Date(item.created_at).toLocaleString("es-AR") : "Sin fecha"} - {item.lines.length} lineas</span>
                <div className="row-actions">
                  <button className="primary" onClick={() => loadBatch(item)}>Continuar</button>
                  <button
                    className="icon-button danger"
                    title="Borrar importacion"
                    aria-label="Borrar importacion"
                    disabled={deleteImport.isPending}
                    onClick={() => {
                      if (window.confirm(`Borrar la importacion "${item.filename}"? Esta accion elimina las lineas parseadas no convertidas.`)) {
                        deleteImport.mutate(item.id);
                      }
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {(uploadCard.isPending || uploadAccount.isPending) && <div className="panel">Parseando resumen...</div>}
      {batch && (
        <div className="panel table-panel" data-testid={`active-import-${batch.id}`}>
          {visibleDuplicateCounts.deleted > 0 && <div className="warning">{visibleDuplicateCounts.deleted} consumo(s) están en la papelera. Para recuperarlos, entrá a Consumos → Ver papelera y elegí Restaurar.</div>}
          {(visibleDuplicateCounts.previously_parsed > 0 || visibleDuplicateCounts.already_committed > 0) && (
            <div className="warning">
              {visibleDuplicateCounts.previously_parsed ? `${visibleDuplicateCounts.previously_parsed} lineas ya habian sido parseadas pero no convertidas. ` : ""}
              {visibleDuplicateCounts.already_committed ? `${visibleDuplicateCounts.already_committed} lineas ya fueron convertidas a consumos y quedan desmarcadas para evitar duplicarlas.` : ""}
            </div>
          )}
          <div className="table-heading">
            <div>
              <h2>Lineas detectadas</h2>
              {batch.source_type !== "bbva_account_xls" && (
                <div className="import-totals" aria-label="Totales importados">
                  <>
                    <span>Total ARS <strong>{money(Math.abs(totals.total.ARS ?? 0), "ARS")}</strong></span>
                    <span>Total USD <strong>{money(Math.abs(totals.total.USD ?? 0), "USD")}</strong></span>
                  </>
                </div>
              )}
              <div className={reviewCount ? "review-counter warning-status" : "review-counter"}>
                <AlertTriangle size={16} />
                Consumos a revisar: <strong>{reviewCount}</strong>
              </div>
              {batch.source_type === "bbva_account_xls" && <small className="muted">Las descripciones editadas se guardan en este navegador hasta procesar la carga.</small>}
              {batch.source_type === "bbva_visa_pdf" && <small className="muted">{batch.owner_name ? `Titular detectado: ${batch.owner_name}. ` : "Titular no detectado. "}Pagador predeterminado: {users.find((user) => user.id === (batch.default_paid_by_user_id ?? batch.uploaded_by_user_id))?.display_name ?? "quien cargó el resumen"}. Podés cambiarlo para cada grupo de consumos.</small>}
              {!!invalidDescriptionCount && <small className="form-error">Completá la descripción de {invalidDescriptionCount} movimiento(s) seleccionado(s).</small>}
            </div>
            <div className="toolbar compact">
              {batch.source_type !== "bbva_account_xls" && (
                <label className="statement-period-control">
                  <span>Mes del resumen</span>
                  <input
                    type="month"
                    value={statementPeriod}
                    onChange={(event) => setStatementPeriod(event.target.value)}
                    onBlur={() => {
                      if (statementPeriod !== (batch.statement_period ?? "")) {
                        updateBatch.mutate({ batchId: batch.id, nextStatementPeriod: statementPeriod });
                      }
                    }}
                    aria-label="Mes del resumen de tarjeta"
                  />
                </label>
              )}
              <select value={paidByUserId} onChange={(e) => {
                const nextPayer = e.target.value;
                setPaidByUserId(nextPayer);
                setPaidByByHolder(Object.fromEntries(batch.lines.map((line) => [cardholderKey(line), nextPayer])));
                if (batch.card_network === "mastercard") {
                  const payerIsMauro = users.find((user) => String(user.id) === nextPayer)?.display_name.toUpperCase().includes("MAURO") ?? false;
                  setSharedByLine((current) => ({ ...current, ...Object.fromEntries(batch.lines.filter((line) => !sharedTouchedByLine[line.id]).map((line) => [line.id, payerIsMauro || line.suggested_shared])) }));
                }
              }} aria-label="Pagador del resumen">
                {users.map((u) => <option value={u.id} key={u.id}>{u.display_name}</option>)}
              </select>
              <button className="primary" disabled={!selected.length || !!invalidDescriptionCount || commit.isPending || updateBatch.isPending} onClick={() => commit.mutate()}>
                Procesar {selected.length} lineas
              </button>
            </div>
          </div>
          <table>
            <thead><tr><th></th><th>Fecha</th><th>Descripcion</th><th>Tipo</th><th>Reintegro</th><th>Categoria</th><th>Subcategoria</th><th>Recurrente</th><th>Compartido</th><th>Nota</th><th>Importe</th><th>Estado</th></tr></thead>
            <tbody>
              {reviewLines.map((line, index) => {
                const selectedCategory = categories.find((category) => category.id === categoryByLine[line.id]);
                const isLineDisabled = !isSelectableImportLine(line);
                const hidePreviouslyParsed = batch.source_type === "bbva_account_xls" && line.duplicate_status === "previously_parsed";
                const showDuplicateWarning = line.duplicate_status !== "new" && !hidePreviouslyParsed;
                const showMonthSeparator = batch.source_type === "bbva_account_xls" && (index === 0 || importLinePeriod(reviewLines[index - 1]) !== importLinePeriod(line));
                const showHolderSeparator = batch.source_type !== "bbva_account_xls" && (index === 0 || cardholderKey(reviewLines[index - 1]) !== cardholderKey(line));
                const showCurrencySeparator = batch.source_type !== "bbva_account_xls" && (index === 0 || reviewLines[index - 1].currency !== line.currency || cardholderKey(reviewLines[index - 1]) !== cardholderKey(line));
                const holderLines = batch.lines.filter((item) => cardholderKey(item) === cardholderKey(line));
                const holderTotals = importTotals(holderLines, selected, batch.source_type);
                const holderSelectedCount = holderLines.filter((item) => selected.includes(item.id) && !isIgnoredImportLine(item)).length;
                const holderKey = cardholderKey(line);
                return (
                  <Fragment key={line.id}>
                    {showHolderSeparator && (
                      <tr className="person-separator">
                        <td colSpan={12}>
                          <div className="person-separator-content">
                            <div>
                              <strong>{cardholderLabel(line)}</strong>
                              <div className="import-totals month-totals">
                                <span>Total ARS <strong>{money(Math.abs(holderTotals.total.ARS ?? 0), "ARS")}</strong></span>
                                <span>Total USD <strong>{money(Math.abs(holderTotals.total.USD ?? 0), "USD")}</strong></span>
                              </div>
                            </div>
                            <div className="row-actions">
                              <select
                                className="person-action-control"
                                value={paidByByHolder[holderKey] ?? paidByUserId}
                                onChange={(event) => {
                                  const nextPayerId = Number(event.target.value);
                                  const payerIsMauro = users.find((user) => user.id === nextPayerId)?.display_name.toUpperCase().includes("MAURO") ?? false;
                                  setPaidByByHolder((current) => ({ ...current, [holderKey]: event.target.value }));
                                  if (batch.card_network === "mastercard") {
                                    setSharedByLine((current) => ({
                                      ...current,
                                      ...Object.fromEntries(holderLines.filter((item) => !sharedTouchedByLine[item.id]).map((item) => [item.id, payerIsMauro || item.suggested_shared]))
                                    }));
                                  }
                                }}
                                aria-label={`Pagador ${cardholderLabel(line)}`}
                              >
                                {users.map((u) => <option value={u.id} key={u.id}>{u.display_name}</option>)}
                              </select>
                              <button
                                className="person-action-control"
                                title="Copiar consumos"
                                aria-label={`Copiar consumos ${cardholderLabel(line)}`}
                                disabled={!holderSelectedCount}
                                onClick={async () => {
                                  await copyTextToClipboard(importShareText(holderLines, selected, batch.source_type));
                                  setCopiedHolder(holderKey);
                                  window.setTimeout(() => setCopiedHolder((current) => current === holderKey ? null : current), 1800);
                                }}
                                type="button"
                              >
                                <Copy size={16} />
                                Copiar
                              </button>
                              {copiedHolder === holderKey && <span className="copy-feedback">Copiado</span>}
                              <button
                                className="person-action-control"
                                onClick={() => setSelected((current) => Array.from(new Set([...current, ...holderLines.filter(isSelectableImportLine).map((item) => item.id)])))}
                                type="button"
                              >
                                Seleccionar persona
                              </button>
                              <button
                                className="person-action-control danger"
                                onClick={() => setSelected((current) => current.filter((id) => !holderLines.some((item) => item.id === id)))}
                                type="button"
                              >
                                Omitir persona
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    {showMonthSeparator && (
                      <tr className="month-separator">
                        <td colSpan={12}>
                          <strong>{monthLabel(importLinePeriod(line))}</strong>
                          <ImportMonthTotals lines={batch.lines} selected={selected} period={importLinePeriod(line)} reimbursementByLine={reimbursementByLine} />
                        </td>
                      </tr>
                    )}
                    {showCurrencySeparator && (
                      <tr className={`currency-separator ${line.currency.toLowerCase()}`}>
                        <td colSpan={12}>Consumos en {line.currency}</td>
                      </tr>
                    )}
                    <tr
                      key={line.id}
                      data-testid={`import-line-${line.id}`}
                      className={isLineDisabled ? "ignored-row" : !categoryByLine[line.id] ? "needs-review-row" : undefined}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.includes(line.id)}
                          disabled={isLineDisabled}
                          title={line.duplicate_status === "deleted" ? "Restaurar desde Papelera" : isLineDisabled ? ignoredImportReason(line) : undefined}
                          onChange={(event) => {
                            setSelected((current) =>
                              event.target.checked ? [...current, line.id] : current.filter((id) => id !== line.id)
                            );
                          }}
                        />
                      </td>
                      <td>{line.date}</td>
                      <td>
                        {batch.source_type === "bbva_account_xls" ? (
                          <input
                            className="table-input import-description-input"
                            value={descriptionByLine[line.id] ?? line.description}
                            maxLength={240}
                            disabled={isLineDisabled}
                            onChange={(event) => setDescriptionByLine((current) => ({ ...current, [line.id]: event.target.value }))}
                            aria-label={`Descripcion ${line.description}`}
                          />
                        ) : line.description}
                      </td>
                      <td>{kindLabel(line.kind)}</td>
                      <td>
                        {batch.source_type === "bbva_account_xls" && line.kind === "income" ? (
                          <input
                            type="checkbox"
                            checked={!!reimbursementByLine[line.id]}
                            disabled={isLineDisabled}
                            onChange={(event) => setReimbursementByLine((current) => ({ ...current, [line.id]: event.target.checked }))}
                            aria-label={`Marcar reintegro ${line.description}`}
                          />
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                      <td>
                        <select
                          value={categoryByLine[line.id] ?? ""}
                          disabled={isLineDisabled}
                          onChange={(event) => {
                            const nextCategoryId = event.target.value ? Number(event.target.value) : null;
                            setCategoryByLine((current) => ({
                              ...current,
                              [line.id]: nextCategoryId
                            }));
                            setSubcategoryByLine((current) => ({
                              ...current,
                              [line.id]: null
                            }));
                            const nextCategory = categories.find((category) => category.id === nextCategoryId);
                            if (nextCategory?.name === "Suscripciones" || nextCategory?.name === "Servicios") {
                              setRecurringByLine((current) => ({ ...current, [line.id]: true }));
                            }
                            if (!sharedTouchedByLine[line.id]) {
                              setSharedByLine((current) => ({
                                ...current,
                                [line.id]: initialSharedSuggestion(line.description, nextCategory?.name)
                              }));
                            }
                          }}
                          aria-label={`Categoria ${line.description}`}
                        >
                          <option value="">Revisar</option>
                          {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
                        </select>
                      </td>
                      <td>
                        <select
                          value={subcategoryByLine[line.id] ?? ""}
                          disabled={isLineDisabled || !(selectedCategory?.subcategories?.length)}
                          onChange={(event) =>
                            setSubcategoryByLine((current) => ({
                              ...current,
                              [line.id]: event.target.value ? Number(event.target.value) : null
                            }))
                          }
                          aria-label={`Subcategoria ${line.description}`}
                        >
                          <option value="">Sin subcategoria</option>
                          {(selectedCategory?.subcategories ?? []).map((subcategory) => <option value={subcategory.id} key={subcategory.id}>{subcategory.name}</option>)}
                        </select>
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          checked={!!recurringByLine[line.id]}
                          disabled={isLineDisabled}
                          onChange={(event) => setRecurringByLine((current) => ({ ...current, [line.id]: event.target.checked }))}
                          aria-label={`Recurrente ${line.description}`}
                        />
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          checked={!!sharedByLine[line.id]}
                          disabled={isLineDisabled}
                          onChange={(event) => {
                            setSharedByLine((current) => ({ ...current, [line.id]: event.target.checked }));
                            setSharedTouchedByLine((current) => ({ ...current, [line.id]: true }));
                          }}
                          aria-label={`Compartido ${line.description}`}
                        />
                      </td>
                      <td>
                        <input
                          className="table-input"
                          value={notesByLine[line.id] ?? ""}
                          maxLength={500}
                          disabled={isLineDisabled}
                          placeholder="Nota"
                          onChange={(event) => setNotesByLine((current) => ({ ...current, [line.id]: event.target.value }))}
                          aria-label={`Nota ${line.description}`}
                        />
                      </td>
                      <td>{money(line.original_amount, line.currency)}</td>
                      <td>
                        <span className={isLineDisabled || showDuplicateWarning || !categoryByLine[line.id] ? "status warning-status" : "status"}>
                          {!isLineDisabled && !categoryByLine[line.id] ? <AlertTriangle size={14} /> : null}
                          {line.duplicate_status === "deleted" ? "En papelera" : line.duplicate_status === "already_committed" ? "Ya convertida" : !isLineDisabled && !categoryByLine[line.id] ? "Revisar categoria" : isLineDisabled ? ignoredImportReason(line) : hidePreviouslyParsed ? "Lista" : duplicateLabel(line.duplicate_status)}
                        </span>
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function CashWallet({ users, homeId }: { users: User[]; homeId: number }) {
  const cash = useQuery({ queryKey: ["cash", homeId], queryFn: () => api.cashWallet(homeId) });
  const [adjustUserId, setAdjustUserId] = useState(String(users[0]?.id ?? 1));
  const [adjustCurrency, setAdjustCurrency] = useState<Currency>("ARS");
  const [targetBalance, setTargetBalance] = useState("");
  const queryClient = useQueryClient();
  const adjust = useMutation({
    mutationFn: () => api.adjustCashWallet(homeId, {
      user_id: Number(adjustUserId),
      currency: adjustCurrency,
      target_balance: targetBalance,
      description: "Ajuste manual de efectivo"
    }),
    onSuccess: () => {
      setTargetBalance("");
      queryClient.invalidateQueries({ queryKey: ["cash", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  return (
    <section className="grid two">
      <div className="metric">
        <span>Efectivo sin asignar</span>
        <strong>{money(cash.data?.balances.reduce((sum, item) => sum + Number(item.balance), 0) ?? 0)}</strong>
        <small>Retiros menos gastos manuales en efectivo</small>
      </div>
      <form
        className="panel form-panel"
        onSubmit={(event) => {
          event.preventDefault();
          if (targetBalance.trim()) adjust.mutate();
        }}
      >
        <h2>Ajustar efectivo</h2>
        <select value={adjustUserId} onChange={(event) => setAdjustUserId(event.target.value)} aria-label="Usuario efectivo">
          {users.map((user) => <option value={user.id} key={user.id}>{user.display_name}</option>)}
        </select>
        <select value={adjustCurrency} onChange={(event) => setAdjustCurrency(event.target.value as Currency)} aria-label="Moneda efectivo">
          <option value="ARS">ARS</option>
          <option value="USD">USD</option>
        </select>
        <input value={targetBalance} onChange={(event) => setTargetBalance(event.target.value)} placeholder="Saldo correcto" aria-label="Saldo correcto" inputMode="decimal" />
        <button className="primary" disabled={!targetBalance.trim() || adjust.isPending}>Guardar ajuste</button>
      </form>
      <div className="panel">
        <h2>Ultimos movimientos</h2>
        <div className="stack">
          {(cash.data?.entries ?? []).map((entry) => (
            <div className="list-row" key={entry.id}>
              <span>{entry.description} - {users.find((u) => u.id === entry.user_id)?.display_name ?? "Usuario"}</span>
              <strong>{money(entry.amount, entry.currency)}</strong>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function HistoryPanel({ users, homeId }: { users: User[]; homeId: number }) {
  const [tab, setTab] = useState<"log" | "imports">("log");
  const history = useQuery({ queryKey: ["history", homeId], queryFn: () => api.history(homeId), enabled: tab === "log" });
  const imports = useQuery({ queryKey: ["imports", homeId, "coverage"], queryFn: () => api.importCoverage(homeId), enabled: tab === "imports", staleTime: 60_000 });
  return (
    <section className="panel table-panel">
      <div className="tabs">
        <button className={tab === "log" ? "active" : undefined} onClick={() => setTab("log")}>Log</button>
        <button className={tab === "imports" ? "active" : undefined} onClick={() => setTab("imports")}>Resumen de importaciones</button>
      </div>
      {tab === "log" ? (
        <>
          <h2>Actividad reciente</h2>
          <table>
            <thead><tr><th>Fecha</th><th>Usuario</th><th>Operacion</th><th>Detalle</th><th>Monto</th></tr></thead>
            <tbody>
              {(history.data ?? []).map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.created_at).toLocaleString("es-AR")}</td>
                  <td>{users.find((user) => user.id === item.actor_user_id)?.display_name ?? "Sistema"}</td>
                  <td>{actionLabel(item.action)}</td>
                  <td>{item.description}</td>
                  <td>{item.amount ? money(item.amount, item.currency ?? "ARS") : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : imports.isPending ? (
        <div className="import-coverage-loading" role="status"><LoaderCircle className="spin" size={22} /> Cargando resumen de importaciones…</div>
      ) : imports.isError ? (
        <div className="stack"><p className="form-error">No se pudo cargar el resumen: {imports.error.message}</p><button className="mp-sync-button" onClick={() => imports.refetch()}>Reintentar</button></div>
      ) : <ImportCoverageTable imports={imports.data} users={users} />}
    </section>
  );
}

function ReceiptsLab({ categories, expenses, homeId }: { categories: Category[]; expenses: Expense[]; homeId: number }) {
  const [receiptTab, setReceiptTab] = useState<"review" | "associate">("review");
  const [expenseId, setExpenseId] = useState("");
  const [activeReceiptId, setActiveReceiptId] = useState<number | null>(null);
  const [pendingUpload, setPendingUpload] = useState<{ filename: string; status: "processing" | "cancelled" | "timeout" | "error" } | null>(null);
  const [editableItems, setEditableItems] = useState<Array<ReceiptItem & { accepted: boolean }>>([]);
  const [receiptCategoryId, setReceiptCategoryId] = useState<number | null>(null);
  const [associationExpenseIds, setAssociationExpenseIds] = useState<Record<number, string>>({});
  const [associationCategoryIds, setAssociationCategoryIds] = useState<Record<number, string>>({});
  const [reviewSaved, setReviewSaved] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const queryClient = useQueryClient();
  const receipts = useQuery({ queryKey: ["receipts", homeId], queryFn: () => api.receipts(homeId) });
  const receiptRows = receipts.data ?? [];
  const reviewReceipts = receiptRows.filter((receipt) => !["reviewed", "associated"].includes(receipt.status));
  const associationReceipts = receiptRows.filter((receipt) => receipt.status === "reviewed" && !receipt.expense_id);
  const pendingAssociationCount = associationReceipts.length;
  const deleteReceipt = useMutation({
    mutationFn: (receiptId: number) => api.deleteReceipt(homeId, receiptId),
    onSuccess: (_, receiptId) => {
      if (activeReceiptId === receiptId) setActiveReceiptId(null);
      queryClient.invalidateQueries({ queryKey: ["receipts", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const saveReview = useMutation({
    mutationFn: () => api.updateReceiptItems(homeId, activeReceipt!.id, receiptCategoryId, editableItems.map((item) => ({
      id: item.id,
      description: item.description,
      subcategory_id: item.subcategory_id,
      suggested_subcategory_name: item.suggested_subcategory_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      total_amount: item.total_amount,
      accepted: item.accepted
    }))),
    onSuccess: (updatedReceipt) => {
      setReviewSaved(true);
      setReceiptTab("associate");
      setActiveReceiptId(null);
      queryClient.setQueryData<ReceiptImport[]>(["receipts", homeId], (current) =>
        current?.map((receipt) => receipt.id === updatedReceipt.id ? updatedReceipt : receipt) ?? [updatedReceipt]
      );
      queryClient.invalidateQueries({ queryKey: ["receipts", homeId] });
      queryClient.invalidateQueries({ queryKey: ["categories", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const associateReceipt = useMutation({
    mutationFn: ({ receiptId, nextExpenseId, categoryId }: { receiptId: number; nextExpenseId: number; categoryId: number | null }) =>
      api.associateReceipt(homeId, receiptId, { expense_id: nextExpenseId, category_id: categoryId }),
    onSuccess: (updatedReceipt) => {
      queryClient.setQueryData<ReceiptImport[]>(["receipts", homeId], (current) =>
        current?.map((receipt) => receipt.id === updatedReceipt.id ? updatedReceipt : receipt) ?? [updatedReceipt]
      );
      queryClient.invalidateQueries({ queryKey: ["receipts", homeId] });
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const activeReceipt = reviewReceipts.find((receipt) => receipt.id === activeReceiptId) ?? reviewReceipts[0] ?? null;
  const isUploading = pendingUpload?.status === "processing";
  const selectedCategory = categories.find((category) => category.id === receiptCategoryId) ?? null;
  useEffect(() => {
    if (!activeReceipt) {
      setEditableItems([]);
      setReceiptCategoryId(null);
      setReviewSaved(false);
      return;
    }
    setEditableItems(activeReceipt.items.map((item) => ({ ...item, accepted: item.status !== "rejected" })));
    setReceiptCategoryId(activeReceipt.category_id ?? categories[0]?.id ?? null);
    setReviewSaved(activeReceipt.status === "reviewed");
  }, [activeReceipt?.id, activeReceipt?.items.length, activeReceipt?.status, activeReceipt?.category_id, categories.length]);
  const clearUploadTimers = () => {
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
  };
  const cancelUpload = () => {
    cancelledRef.current = true;
    abortRef.current?.abort();
    clearUploadTimers();
    abortRef.current = null;
    setPendingUpload((current) => current ? { ...current, status: "cancelled" } : null);
  };
  const uploadFiles = async (files: File[]) => {
    if (!files.length) return;
    cancelledRef.current = false;
    const controller = new AbortController();
    abortRef.current = controller;
    const filename = files.length === 1 ? files[0].name : `${files.length} archivos`;
    setPendingUpload({ filename, status: "processing" });
    timeoutRef.current = window.setTimeout(() => {
      controller.abort();
      setPendingUpload({ filename, status: "timeout" });
    }, 120000);
    try {
      const receipt = await api.uploadReceipt(homeId, files, expenseId ? Number(expenseId) : undefined, controller.signal);
      clearUploadTimers();
      abortRef.current = null;
      setPendingUpload(null);
      setActiveReceiptId(receipt.id);
      queryClient.invalidateQueries({ queryKey: ["receipts", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    } catch {
      clearUploadTimers();
      abortRef.current = null;
      setPendingUpload((current) => current ? { ...current, status: cancelledRef.current ? "cancelled" : current.status === "timeout" ? "timeout" : "error" } : null);
    }
  };
  const updateItem = (id: number, patch: Partial<ReceiptItem & { accepted: boolean }>) => {
    setReviewSaved(false);
    setEditableItems((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item));
  };
  const acceptedTotal = editableItems.filter((item) => item.accepted).reduce((sum, item) => sum + Number(item.total_amount || 0), 0);
  const subcategoryOptions = selectedCategory?.subcategories ?? [];
  const setItemSubcategory = (item: ReceiptItem & { accepted: boolean }, value: string) => {
    if (!value) {
      updateItem(item.id, { subcategory_id: null, suggested_subcategory_name: null });
    } else if (value.startsWith("id:")) {
      updateItem(item.id, { subcategory_id: Number(value.slice(3)), suggested_subcategory_name: null });
    } else if (value.startsWith("new:")) {
      updateItem(item.id, { subcategory_id: null, suggested_subcategory_name: value.slice(4) });
    }
  };
  const subcategoryValue = (item: ReceiptItem) => {
    if (item.subcategory_id) return `id:${item.subcategory_id}`;
    if (item.suggested_subcategory_name) return `new:${item.suggested_subcategory_name}`;
    return "";
  };
  return (
    <section className="stack">
      <div className="tabs receipt-tabs">
        <button className={receiptTab === "review" ? "active" : ""} onClick={() => setReceiptTab("review")}>Carga y revision</button>
        <button className={receiptTab === "associate" ? "active" : ""} onClick={() => setReceiptTab("associate")}>
          Asociacion
          {pendingAssociationCount > 0 && <span className="badge warning-badge"><AlertTriangle size={14} /> {pendingAssociationCount}</span>}
        </button>
      </div>
      {receiptTab === "review" && (
      <>
      <div className="panel receipt-upload-panel">
        <div>
          <h2>Ticket experimental</h2>
          <p className="muted">Subi una foto, video o texto OCR. El ticket se revisa primero y despues se asocia a un gasto existente.</p>
        </div>
        <div className="receipt-upload-controls">
          <select value={expenseId} onChange={(event) => setExpenseId(event.target.value)} aria-label="Gasto asociado al ticket" disabled={isUploading}>
            <option value="">Sin asociar todavia</option>
            {expenses.slice(0, 80).map((expense) => (
              <option value={expense.id} key={expense.id}>{expense.date} - {expense.description} - {money(expense.original_amount, expense.currency)}</option>
            ))}
          </select>
          <label className={isUploading ? "primary file-button disabled" : "primary file-button"}>
            <Upload size={16} /> Subir ticket
            <input
              type="file"
              accept="image/*,video/*,.txt"
              aria-label="Subir ticket"
              disabled={isUploading}
              multiple
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                if (files.length) void uploadFiles(files);
                event.currentTarget.value = "";
              }}
            />
          </label>
          {isUploading && <button className="icon-button danger" title="Cancelar carga" onClick={cancelUpload}><X size={16} /></button>}
        </div>
        <div className="receipt-loads">
          {pendingUpload && (
            <div className="receipt-load-row pending">
              {pendingUpload.status === "processing" ? <i className="spinner" /> : <AlertTriangle size={16} />}
              <span>{pendingUpload.filename} - {receiptUploadStatusLabel(pendingUpload.status)}</span>
              {pendingUpload.status === "processing" ? <button className="text-button" onClick={cancelUpload}>Cancelar</button> : <button className="text-button" onClick={() => setPendingUpload(null)}>Ocultar</button>}
            </div>
          )}
          {reviewReceipts.map((receipt) => (
            <div className={activeReceipt?.id === receipt.id ? "receipt-load-row active" : "receipt-load-row"} key={receipt.id}>
              <button className="text-button" onClick={() => setActiveReceiptId(receipt.id)}>{receipt.filename}</button>
              <span>{receiptStatusLabel(receipt.status)} - {receipt.items.length} items</span>
              <strong>{receipt.parsed_total ? money(receipt.parsed_total) : receipt.created_at ? new Date(receipt.created_at).toLocaleDateString("es-AR") : ""}</strong>
              <button
                className="icon-button danger"
                title="Borrar ticket"
                aria-label={`Borrar ticket ${receipt.filename}`}
                disabled={deleteReceipt.isPending}
                onClick={() => {
                  if (window.confirm(`Borrar el ticket "${receipt.filename}"?`)) deleteReceipt.mutate(receipt.id);
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          {!reviewReceipts.length && !pendingUpload && <p className="muted">No hay tickets pendientes de revision.</p>}
        </div>
      </div>
      <div className="panel table-panel receipt-review-panel">
        <div className="table-heading">
          <div>
            <h2>Items del ticket</h2>
            <p className="muted">{activeReceipt ? `${activeReceipt.filename} - ${editableItems.length} items detectados` : "Selecciona o carga un ticket para revisar sus items."}</p>
          </div>
          {activeReceipt && (
            <div className="toolbar compact">
              {reviewSaved && <span className="status">Revision guardada</span>}
              <label className="inline-label">
                <span>Categoria del ticket</span>
                <select
                  value={receiptCategoryId ?? ""}
                  aria-label="Categoria del ticket"
                  onChange={(event) => {
                    setReviewSaved(false);
                    setReceiptCategoryId(event.target.value ? Number(event.target.value) : null);
                    setEditableItems((items) => items.map((item) => ({ ...item, subcategory_id: null })));
                  }}
                >
                  <option value="">Sin categoria</option>
                  {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
                </select>
              </label>
              <span className="status">Total seleccionado {money(acceptedTotal)}</span>
              <button className="primary" disabled={!editableItems.length || saveReview.isPending} onClick={() => saveReview.mutate()}>
                <Save size={16} /> Guardar revision
              </button>
            </div>
          )}
        </div>
        {isUploading ? (
          <div className="receipt-processing-large" role="status" aria-label="Procesando ticket">
            <i className="spinner large" />
            <strong>Analizando ticket</strong>
            <span>{pendingUpload?.filename ?? "Ticket"} puede usar IA o OCR local y tardar hasta 2 minutos.</span>
            <button className="text-button" onClick={cancelUpload}>Cancelar</button>
          </div>
        ) : activeReceipt && editableItems.length ? (
          <table>
            <thead>
              <tr><th></th><th>Descripcion</th><th>Subcategoria</th><th>Cantidad</th><th>Precio unitario</th><th>Total</th><th>Estado</th></tr>
            </thead>
            <tbody>
              {editableItems.map((item) => (
                <tr key={item.id} className={!item.accepted ? "ignored-row" : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      checked={item.accepted}
                      aria-label={`Aceptar item ${item.description}`}
                      onChange={(event) => updateItem(item.id, { accepted: event.target.checked })}
                    />
                  </td>
                  <td>
                    <input value={item.description} onChange={(event) => updateItem(item.id, { description: event.target.value })} aria-label={`Descripcion item ${item.id}`} />
                  </td>
                  <td>
                    <select value={subcategoryValue(item)} onChange={(event) => setItemSubcategory(item, event.target.value)} aria-label={`Subcategoria item ${item.id}`}>
                      <option value="">Sin subcategoria</option>
                      {subcategoryOptions.map((subcategory) => <option value={`id:${subcategory.id}`} key={subcategory.id}>{subcategory.name}</option>)}
                      {item.suggested_subcategory_name && !subcategoryOptions.some((subcategory) => subcategory.name === item.suggested_subcategory_name) && (
                        <option value={`new:${item.suggested_subcategory_name}`}>{item.suggested_subcategory_name} (nueva)</option>
                      )}
                    </select>
                  </td>
                  <td>
                    <input value={item.quantity ?? ""} onChange={(event) => updateItem(item.id, { quantity: event.target.value || null })} aria-label={`Cantidad item ${item.id}`} inputMode="decimal" />
                  </td>
                  <td>
                    <input value={item.unit_price ?? ""} onChange={(event) => updateItem(item.id, { unit_price: event.target.value || null })} aria-label={`Precio item ${item.id}`} inputMode="decimal" />
                  </td>
                  <td>
                    <input value={item.total_amount} onChange={(event) => updateItem(item.id, { total_amount: event.target.value })} aria-label={`Total item ${item.id}`} inputMode="decimal" />
                  </td>
                  <td><span className={item.accepted ? "status" : "status warning-status"}>{item.accepted ? "Aceptado" : "Ignorado"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : activeReceipt ? (
          <div className="warning">Este ticket no tiene items detectados. Podés borrarlo y volver a cargar una foto/video con mejor foco o luz.</div>
        ) : null}
      </div>
      </>
      )}
      {receiptTab === "associate" && (
        <div className="panel table-panel receipt-review-panel">
          <div className="table-heading">
            <div>
              <h2>Asociacion de tickets a gastos</h2>
              <p className="muted">Los tickets revisados quedan aca hasta asociarlos al gasto de tarjeta, debito o efectivo correspondiente.</p>
            </div>
            {pendingAssociationCount > 0 && <span className="status warning-status"><AlertTriangle size={14} /> {pendingAssociationCount} pendientes</span>}
          </div>
          {associationReceipts.length ? (
            <table>
              <thead>
                <tr><th>Ticket</th><th>Total</th><th>Categoria</th><th>Gasto asociado</th><th>Acciones</th></tr>
              </thead>
              <tbody>
                {associationReceipts.map((receipt) => {
                  const selectedExpenseId = associationExpenseIds[receipt.id] ?? "";
                  const selectedCategoryId = associationCategoryIds[receipt.id] ?? String(receipt.category_id ?? "");
                  return (
                    <tr key={receipt.id}>
                      <td>
                        <strong>{receipt.filename}</strong>
                        <div className="muted">{receipt.items.filter((item) => item.status !== "rejected").length} items aceptados</div>
                      </td>
                      <td>{receipt.parsed_total ? money(receipt.parsed_total) : "-"}</td>
                      <td>
                        <select
                          value={selectedCategoryId}
                          aria-label={`Categoria para ticket ${receipt.filename}`}
                          onChange={(event) => setAssociationCategoryIds((current) => ({ ...current, [receipt.id]: event.target.value }))}
                        >
                          <option value="">Sin categoria</option>
                          {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
                        </select>
                      </td>
                      <td>
                        <select
                          value={selectedExpenseId}
                          aria-label={`Gasto para ticket ${receipt.filename}`}
                          onChange={(event) => setAssociationExpenseIds((current) => ({ ...current, [receipt.id]: event.target.value }))}
                        >
                          <option value="">Seleccionar gasto</option>
                          {expenses.slice(0, 160).map((expense) => (
                            <option value={expense.id} key={expense.id}>{expense.date} - {expense.description} - {money(expense.original_amount, expense.currency)}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <div className="row-actions">
                          <button
                            className="primary"
                            disabled={!selectedExpenseId || associateReceipt.isPending}
                            onClick={() => associateReceipt.mutate({ receiptId: receipt.id, nextExpenseId: Number(selectedExpenseId), categoryId: selectedCategoryId ? Number(selectedCategoryId) : null })}
                          >
                            Asociar
                          </button>
                          <button
                            className="icon-button danger"
                            title="Borrar ticket"
                            aria-label={`Borrar ticket ${receipt.filename}`}
                            disabled={deleteReceipt.isPending}
                            onClick={() => {
                              if (window.confirm(`Borrar el ticket "${receipt.filename}"?`)) deleteReceipt.mutate(receipt.id);
                            }}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="muted">No hay tickets pendientes de asociacion.</p>
          )}
        </div>
      )}
    </section>
  );
}

function EconomicInput({ value, onChange, ariaLabel, placeholder, className = "" }: { value: string; onChange: (value: string) => void; ariaLabel: string; placeholder?: string; className?: string }) {
  return <input className={className} type="text" inputMode="numeric" aria-label={ariaLabel} placeholder={placeholder} value={value === "" ? "" : economicNumber(value)} onChange={(event) => onChange(digitsOnly(event.target.value))} />;
}

function HelpHint({ text }: { text: string }) {
  return <span className="help-hint" tabIndex={0} role="note" aria-label={text} data-help={text}><CircleHelp size={17} /></span>;
}

function HouseholdFund({ users, currentUser, homeId }: { users: User[]; currentUser: User; homeId: number }) {
  const [period, setPeriod] = useState(() => shiftMonthPeriod(currentMonthPeriod(), -1));
  const [monthlyAmount, setMonthlyAmount] = useState("4000000");
  const [shares, setShares] = useState<Record<number, string>>({});
  const [openingDate, setOpeningDate] = useState(() => `${period}-01`);
  const [openingAmount, setOpeningAmount] = useState("0");
  const [movement, setMovement] = useState(() => ({ date: periodEndDate(period), from: "", to: "fund", amount: "", note: "" }));
  const [editingMovementId, setEditingMovementId] = useState<number | null>(null);
  const [mpSelectedMonthOnly, setMpSelectedMonthOnly] = useState(false);
  const queryClient = useQueryClient();
  const fund = useQuery({ queryKey: ["fund", homeId, period], queryFn: () => api.fundSummary(homeId, period) });
  const series = useQuery({ queryKey: ["fund-series", homeId], queryFn: () => api.fundSeries(homeId) });
  const mpActivity = useQuery({ queryKey: ["fund-mp-activity", homeId], queryFn: () => api.fundMpActivity(homeId) });
  const data = fund.data;
  const selectPeriod = (nextPeriod: string) => {
    setPeriod(nextPeriod);
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(nextPeriod)) {
      setEditingMovementId(null);
      setMovement((current) => ({ ...current, date: periodEndDate(nextPeriod), amount: "", note: "" }));
    }
  };

  useEffect(() => {
    if (data?.config) {
      setMonthlyAmount(integerValue(data.config.monthly_amount));
      setShares(Object.fromEntries(data.config.shares.map((item) => [item.user_id, integerValue(item.percentage)])));
      if (data.opening_balance) {
        setOpeningDate(data.opening_balance.start_date);
        setOpeningAmount(integerValue(data.opening_balance.amount));
      }
      return;
    }
    setOpeningDate(`${period}-01`);
    setOpeningAmount("0");
    if (!users.length) return;
    if (users.length === 2) {
      const mauro = users.find((item) => item.display_name.toLowerCase().includes("mauro"));
      const mica = users.find((item) => item.display_name.toLowerCase().includes("mica"));
      if (mauro && mica) {
        setShares({ [mauro.id]: "76", [mica.id]: "24" });
        return;
      }
    }
    const base = Math.floor(100 / users.length);
    const next = Object.fromEntries(users.map((item) => [item.id, String(base)]));
    next[users[users.length - 1].id] = String(100 - base * (users.length - 1));
    setShares(next);
  }, [data?.config, period, users]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["fund", homeId] });
    queryClient.invalidateQueries({ queryKey: ["fund-series", homeId] });
    queryClient.invalidateQueries({ queryKey: ["fund-mp-activity", homeId] });
    queryClient.invalidateQueries({ queryKey: ["history", homeId] });
  };
  const saveConfig = useMutation({
    mutationFn: () => api.updateFundConfig(homeId, period, { monthly_amount: monthlyAmount, shares: users.map((item) => ({ user_id: item.id, percentage: shares[item.id] ?? "0" })) }),
    onSuccess: refresh
  });
  const saveOpening = useMutation({
    mutationFn: () => api.updateFundOpeningBalance(homeId, { start_date: openingDate, amount: openingAmount }),
    onSuccess: refresh
  });
  const activate = useMutation({
    mutationFn: async () => {
      await api.updateFundOpeningBalance(homeId, { start_date: openingDate, amount: openingAmount });
      return api.updateFundConfig(homeId, period, { monthly_amount: monthlyAmount, shares: users.map((item) => ({ user_id: item.id, percentage: shares[item.id] ?? "0" })) });
    },
    onSuccess: refresh
  });
  const closeOrApprove = useMutation({
    mutationFn: async () => {
      let summary: FundSummary = data!;
      if (summary.status === "abierto") summary = await api.closeFundMonth(homeId, period);
      const mustApprove = summary.plan?.some((item) => item.from_user_id === currentUser.id && Number(item.amount) > 0);
      const alreadyApproved = summary.approvals?.some((item) => item.user_id === currentUser.id && item.approved);
      return mustApprove && !alreadyApproved ? api.approveFundMonth(homeId, period) : summary;
    },
    onSuccess: refresh
  });
  const reopen = useMutation({ mutationFn: () => api.reopenFundMonth(homeId, period), onSuccess: refresh });
  const createMovement = useMutation({
    mutationFn: () => {
      const payload = { date: movement.date, from_user_id: movement.from === "fund" ? null : Number(movement.from), to_user_id: movement.to === "fund" ? null : Number(movement.to), amount: movement.amount, note: movement.note.trim() || null };
      return editingMovementId ? api.updateFundMovement(homeId, editingMovementId, payload) : api.createFundMovement(homeId, payload);
    },
    onSuccess: () => { setEditingMovementId(null); setMovement((current) => ({ ...current, amount: "", note: "" })); refresh(); }
  });
  const deleteMovement = useMutation({ mutationFn: (id: number) => api.deleteFundMovement(homeId, id), onSuccess: refresh });
  const classifyMp = useMutation({
    mutationFn: ({ earningId, classification, contributorId }: { earningId: number; classification: string; contributorId: number | null }) =>
      api.updateFundMpContribution(homeId, earningId, { classification, contributor_user_id: contributorId }),
    onSuccess: refresh
  });
  const markMpShared = useMutation({
    mutationFn: (expenseId: number) => api.updateExpense(homeId, expenseId, { is_shared: true }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", homeId] });
      refresh();
    }
  });
  const shareTotal = users.reduce((sum, item) => sum + Number(shares[item.id] ?? 0), 0);
  const mutationError = saveConfig.error || saveOpening.error || activate.error || closeOrApprove.error || reopen.error || createMovement.error || classifyMp.error || markMpShared.error;

  if (fund.isLoading) return <section className="panel"><p className="muted">Calculando el fondo común…</p></section>;
  if (fund.isError || !data) return <section className="panel"><p className="form-error">{fund.error?.message ?? "No se pudo cargar el fondo común."}</p></section>;

  if (!data.activated) {
    return (
      <section className="fund-page grid">
        <div className="fund-toolbar panel">
          <div>
            <span className="eyebrow">Período</span>
            <input aria-label="Mes del fondo" type="month" value={period} onChange={(event) => selectPeriod(event.target.value)} />
            <HelpHint text="Elegí el mes que querés consultar o configurar. Podés volver a otro mes aunque éste todavía no tenga fondo iniciado." />
          </div>
          <span className={`fund-status ${data.status}`}>{fundStatusLabel(data.status)}</span>
        </div>
        <div className="fund-activation panel">
          <div className="fund-section-heading">
            <div><span className="eyebrow">Activación</span><h2>Empezá desde un saldo real</h2></div>
            <HelpHint text="Define desde qué mes empieza el fondo y cuánto dinero real había disponible. No reconstruye ni modifica meses anteriores." />
          </div>
          <p className="muted">No reconstruiremos meses anteriores. La fecha y el saldo inicial serán el punto de partida verificable.</p>
          <div className="fund-config-grid activation-grid">
            <label><span>Fecha de inicio</span><input type="date" value={openingDate} min={`${period}-01`} max={`${period}-01`} onChange={(event) => setOpeningDate(event.target.value)} /></label>
            <label><span>Saldo inicial real</span><EconomicInput ariaLabel="Saldo inicial real" value={openingAmount} onChange={setOpeningAmount} /></label>
            <label><span>Fondo mensual</span><EconomicInput ariaLabel="Fondo mensual" value={monthlyAmount} onChange={setMonthlyAmount} /></label>
            {users.map((member) => <label className="fund-percent-field" key={member.id}><span>{member.display_name} (%)</span><input className="fund-percent-input" type="text" inputMode="numeric" maxLength={3} value={shares[member.id] ?? ""} onChange={(event) => setShares((current) => ({ ...current, [member.id]: digitsOnly(event.target.value, 100) }))} /></label>)}
            <div className={Math.abs(shareTotal - 100) < .0001 ? "fund-share-total valid" : "fund-share-total invalid"}>Total: {economicNumber(shareTotal)}%</div>
          </div>
          <button className="primary" disabled={activate.isPending || Math.abs(shareTotal - 100) >= .0001 || Number(monthlyAmount) <= 0} onClick={() => activate.mutate()}><PiggyBank size={16} /> Activar fondo común</button>
          {activate.isError && <p className="form-error">{activate.error.message}</p>}
        </div>
      </section>
    );
  }

  const totals = data.totals!;
  const ownApproval = data.approvals?.find((item) => item.user_id === currentUser.id);
  const ownObligation = data.plan?.filter((item) => item.from_user_id === currentUser.id).reduce((sum, item) => sum + Number(item.amount), 0) ?? 0;
  const canCloseOrApprove = data.status === "abierto" || (data.status === "pendiente_aprobacion" && ownObligation > 0 && !ownApproval?.approved);
  const mpIncomes = (mpActivity.data?.incomes ?? []).filter((item) => !mpSelectedMonthOnly || item.date.startsWith(period));
  const mpPersonalOutflows = (mpActivity.data?.personal_outflows ?? []).filter((item) => !mpSelectedMonthOnly || item.date.startsWith(period));
  const chartRows = (series.data ?? []).map((item) => ({ ...item, configured_fund: Number(item.configured_fund), shared_expenses: Number(item.shared_expenses), surplus_or_excess: Number(item.surplus_or_excess), agreed_balance: Number(item.agreed_balance), verified_balance: Number(item.verified_balance) }));
  const surplusRange = Math.max(1, ...chartRows.map((row) => Math.abs(row.surplus_or_excess))) * 1.25;
  return (
    <section className="fund-page grid">
      <div className="fund-toolbar panel">
        <div>
          <span className="eyebrow">Período</span>
          <input aria-label="Mes del fondo" type="month" value={period} onChange={(event) => selectPeriod(event.target.value)} />
          <HelpHint text="Cambia el mes consultado. La configuración se hereda del último mes configurado, sin alterar meses anteriores." />
        </div>
        <span className={`fund-status ${data.status}`}>{fundStatusLabel(data.status)}</span>
        {data.config?.inherited && <small>Configuración heredada de {monthLabel(data.config.source_period)}</small>}
      </div>
      {data.alerts.map((alert) => <div className={alert.includes("superan") || data.status === "desactualizado" ? "warning fund-alert danger-alert" : "warning fund-alert"} key={alert}><AlertTriangle size={17} /> {alert}</div>)}

      <div className="fund-metrics">
        <FundMetric label="Fondo del mes" value={totals.configured_fund} help="Objetivo mensual configurado para financiar los gastos compartidos." />
        <FundMetric label="Gastos compartidos" value={totals.shared_expenses} help="Suma de consumos marcados como compartidos asignados a este período." />
        <FundMetric label={Number(totals.surplus_or_excess) >= 0 ? "Sobrante" : "Exceso"} value={Math.abs(Number(totals.surplus_or_excess))} danger={Number(totals.surplus_or_excess) < 0} help="Diferencia entre el fondo mensual y los gastos compartidos. Un exceso aumenta la base a financiar." />
        <FundMetric label="Saldo acordado" value={totals.agreed_balance} help="Saldo que debería quedar después de cumplir el cierre acordado, aunque las transferencias aún no estén verificadas." />
        <FundMetric label="Saldo verificado" value={totals.verified_balance} help="Saldo respaldado por el inicial y por movimientos registrados o importados. Aceptar un cierre registra contablemente las transferencias del plan para quien acepta; no verifica una operación bancaria." />
        <FundMetric label={Number(totals.difference) < -.01 ? "Faltante real" : Number(totals.difference) > .01 ? "Sobrante real" : "Diferencia"} value={Math.abs(Number(totals.difference))} danger={Math.abs(Number(totals.difference)) > .01} help="Se calcula como saldo verificado menos saldo acordado. Si el verificado es negativo, la diferencia incluye tanto ese saldo bajo cero como el importe acordado que debería quedar. Cero significa que ambos saldos coinciden." />
      </div>

      {Number(totals.surplus_or_excess) < 0 && <p className="fund-excess-explainer">El exceso de {money(Math.abs(Number(totals.surplus_or_excess)))} se reparte con los porcentajes actuales. El extra ya está incluido en «Debe cubrir»; «Pendiente» también descuenta lo adelantado y aportado.</p>}
      <div className="fund-positions">
        {data.positions?.map((position) => <article className="panel fund-person" key={position.user_id}>
          <div><strong>{position.display_name}</strong><span>{economicNumber(position.percentage)}%</span><HelpHint text="Debe cubrir aplica el porcentaje al fondo y al exceso, si lo hay. Aportó al fondo muestra depósitos positivos; los reintegros enviados y recibidos se muestran aparte. Pendiente o A recibir combina esos movimientos con lo que ya adelantó en compras." /></div>
          <dl>
            {Number(totals.surplus_or_excess) < 0 && <>
              <div><dt>Cuota base</dt><dd>{money(position.base_quota)}</dd></div>
              <div className="fund-excess-share"><dt>Extra por exceso</dt><dd>{money(position.extra_quota)}</dd></div>
            </>}
            <div className={Number(totals.surplus_or_excess) < 0 ? "fund-quota-total" : undefined}><dt>Debe cubrir</dt><dd>{money(position.quota)}</dd></div>
            <div><dt>Adelantó</dt><dd>{money(position.direct_paid)}</dd></div>
            <div><dt>Aportó al fondo</dt><dd>{money(position.fund_deposits)}</dd></div>
            {Number(position.reimbursements_sent) > 0 && <div><dt>Reintegros enviados</dt><dd>{money(position.reimbursements_sent)}</dd></div>}
            {Number(position.reimbursements_received) > 0 && <div><dt>Reintegros recibidos</dt><dd>{money(position.reimbursements_received)}</dd></div>}
            {Number(position.personal_repaid) > 0 && <div><dt>Repuso compra personal</dt><dd>{money(position.personal_repaid)}</dd></div>}
            <div><dt>{Number(position.outstanding) >= 0 ? "Pendiente" : "A recibir"}</dt><dd>{money(Math.abs(Number(position.outstanding)))}</dd></div>
          </dl>
        </article>)}
      </div>

      <div className="panel fund-plan">
        <div className="fund-section-heading"><div><span className="eyebrow">Plan automático</span><h2>Para cerrar {monthLabel(period)}</h2></div><HelpHint text="Distribuye primero reintegros entre personas y luego indica cuánto debe quedar en el fondo. Al aceptar tu parte se registran sus movimientos con fecha contable del último día del mes. No se ejecutan transferencias bancarias. Si Mercado Pago importa después ese mismo depósito, revisá la posible duplicación." /></div>
        {data.plan?.length ? <div className="fund-plan-list">{data.plan.map((item, index) => <div key={`${item.from_user_id}-${item.to_user_id}-${index}`}><span>{item.from_name} <strong>→</strong> {item.to_name}{item.reason === "personal_mp_outflow" && <small className="fund-plan-reason">Reponer compra personal de la cuenta MP del fondo</small>}</span><strong>{money(item.amount)}</strong></div>)}</div> : <p className="muted">No quedan transferencias pendientes para este cierre.</p>}
        {ownObligation > 0 && <p className="fund-own-callout">Te corresponde completar {money(ownObligation)} según el desglose de arriba. Al aceptar, esos movimientos quedarán registrados como realizados en este mes; el botón no envía dinero.</p>}
        <div className="fund-close-actions">
          {data.status === "desactualizado" ? <button className="primary" disabled={reopen.isPending} onClick={() => reopen.mutate()}>Reabrir y recalcular</button> : canCloseOrApprove ? <button className="primary" disabled={closeOrApprove.isPending} onClick={() => closeOrApprove.mutate()}>{closeOrApprove.isPending ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />} {ownObligation > 0 ? `Aceptar y registrar mi parte de ${monthLabel(period)}` : `Calcular cierre de ${monthLabel(period)}`}</button> : <span className="status">{data.status === "cerrado" ? "Cierre aceptado" : "Esperando las demás aprobaciones"}</span>}
          {data.approvals?.map((item) => <span className={item.approved ? "status" : "status warning-status"} key={item.user_id}>{item.display_name}: {item.approved ? "aceptado" : "pendiente"}</span>)}
        </div>
      </div>

      <div className="grid two fund-charts">
        <div className="panel chart-panel"><div className="fund-chart-heading"><h2>Gastos frente al fondo</h2><HelpHint text="Compara el objetivo mensual con los gastos compartidos efectivos de cada mes." /></div><ResponsiveContainer width="100%" height={260}><BarChart data={chartRows} margin={{ top: 28, right: 8, left: 8, bottom: 0 }}><CartesianGrid stroke="#1e293b" vertical={false} /><XAxis dataKey="period" stroke="#94a3b8" /><YAxis hide /><Tooltip formatter={(value) => money(Number(value))} /><Bar dataKey="configured_fund" name="Fondo" fill="#38bdf8" radius={[4,4,0,0]} isAnimationActive={false}><LabelList dataKey="configured_fund" position="top" formatter={(value: unknown) => economicNumber(Number(value))} fill="#bae6fd" fontSize={11} /></Bar><Bar dataKey="shared_expenses" name="Gastos" fill="#f59e0b" radius={[4,4,0,0]} isAnimationActive={false}><LabelList dataKey="shared_expenses" position="top" formatter={(value: unknown) => economicNumber(Number(value))} fill="#fde68a" fontSize={11} /></Bar></BarChart></ResponsiveContainer></div>
        <div className="panel chart-panel"><div className="fund-chart-heading"><h2>Sobrante o exceso</h2><HelpHint text="Muestra cuánto quedó por debajo del fondo o cuánto lo superaron los gastos en cada mes." /></div><ResponsiveContainer width="100%" height={260}><BarChart data={chartRows} margin={{ top: 28, right: 8, left: 8, bottom: 0 }}><CartesianGrid stroke="#1e293b" vertical={false} /><XAxis dataKey="period" stroke="#94a3b8" /><YAxis hide domain={[-surplusRange, surplusRange]} /><Tooltip formatter={(value) => money(Number(value))} /><ReferenceLine y={0} stroke="#94a3b8" strokeWidth={1.5} /><Bar dataKey="surplus_or_excess" name="Resultado" radius={[4,4,0,0]} isAnimationActive={false}>{chartRows.map((row) => <Cell key={row.period} fill={row.surplus_or_excess >= 0 ? "#22c55e" : "#ef4444"} />)}<LabelList dataKey="surplus_or_excess" content={<FundDivergingLabel />} /></Bar></BarChart></ResponsiveContainer></div>
        <div className="panel chart-panel wide"><div className="fund-chart-heading"><h2>Evolución de saldos</h2><HelpHint text="Contrasta el saldo acordado al cerrar cada mes con el saldo que está respaldado por movimientos reales." /></div><ResponsiveContainer width="100%" height={280}><AreaChart data={chartRows} margin={{ top: 32, right: 28, left: 28, bottom: 0 }}><defs><linearGradient id="agreedFund" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#38bdf8" stopOpacity={.45}/><stop offset="100%" stopColor="#38bdf8" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#1e293b" vertical={false} /><XAxis dataKey="period" stroke="#94a3b8" /><YAxis hide /><Tooltip formatter={(value) => money(Number(value))} /><Area dataKey="agreed_balance" name="Acordado" stroke="#38bdf8" fill="url(#agreedFund)" isAnimationActive={false}><LabelList dataKey="agreed_balance" position="top" formatter={(value: unknown) => economicNumber(Number(value))} fill="#bae6fd" fontSize={11} /></Area><Area dataKey="verified_balance" name="Verificado" stroke="#22c55e" fill="transparent" isAnimationActive={false}><LabelList dataKey="verified_balance" position="bottom" formatter={(value: unknown) => economicNumber(Number(value))} fill="#bbf7d0" fontSize={11} /></Area></AreaChart></ResponsiveContainer></div>
      </div>

      <div className="panel fund-movement-panel">
        <div className="fund-section-heading"><div><span className="eyebrow">Movimientos reales</span><h2>Registrar aporte o reintegro</h2></div><HelpHint text="Registra transferencias reales entre personas y el fondo. Persona a persona redistribuye quién soportó el gasto; persona a fondo aumenta el saldo verificado." /></div>
        <form className="fund-movement-form" onSubmit={(event) => { event.preventDefault(); createMovement.mutate(); }}>
          <input aria-label="Fecha del movimiento" type="date" value={movement.date} onChange={(event) => setMovement((current) => ({ ...current, date: event.target.value }))} required />
          <select aria-label="Origen del movimiento" value={movement.from} onChange={(event) => setMovement((current) => ({ ...current, from: event.target.value }))} required><option value="">Origen…</option><option value="fund">Fondo común</option>{users.map((item) => <option value={item.id} key={item.id}>{item.display_name}</option>)}</select>
          <span>→</span>
          <select aria-label="Destino del movimiento" value={movement.to} onChange={(event) => setMovement((current) => ({ ...current, to: event.target.value }))} required><option value="fund">Fondo común</option>{users.map((item) => <option value={item.id} key={item.id}>{item.display_name}</option>)}</select>
          <EconomicInput ariaLabel="Importe del movimiento" placeholder="Monto" value={movement.amount} onChange={(value) => setMovement((current) => ({ ...current, amount: value }))} />
          <input aria-label="Nota del movimiento" placeholder="Nota" value={movement.note} onChange={(event) => setMovement((current) => ({ ...current, note: event.target.value }))} />
          <button className="primary" disabled={createMovement.isPending || !movement.from || movement.from === movement.to}>{editingMovementId ? <Save size={16} /> : <Plus size={16} />} {editingMovementId ? "Guardar" : "Registrar"}</button>
        </form>
        <div className="table-wrap"><table><thead><tr><th>Fecha</th><th>Movimiento</th><th>Tipo</th><th>Importe</th><th></th></tr></thead><tbody>{data.movements?.map((item) => <tr key={`${item.kind}-${item.id}`}><td>{item.date}</td><td>{item.label}{item.note && <small>{item.note}</small>}</td><td>{item.kind === "manual" ? "Manual" : item.kind === "mp_contribution" ? "Ingreso MP" : item.kind === "closure" ? "Cierre" : "Derivado"}</td><td>{money(item.amount)}</td><td>{item.editable && <div className="row-actions"><button className="icon-button" title="Editar movimiento" onClick={() => { setEditingMovementId(Number(item.id)); setMovement({ date: item.date, from: item.from_user_id == null ? "fund" : String(item.from_user_id), to: item.to_user_id == null ? "fund" : String(item.to_user_id), amount: item.amount, note: item.note ?? "" }); }}><Settings size={15} /></button><button className="icon-button danger" title="Eliminar movimiento" onClick={() => deleteMovement.mutate(Number(item.id))}><Trash2 size={15} /></button></div>}</td></tr>)}</tbody></table></div>
      </div>

      <div className="panel fund-mp-panel">
        <div className="fund-section-heading"><div><span className="eyebrow">Mercado Pago</span><h2>Cuentas del fondo e ingresos</h2></div><HelpHint text="La configuración de cuentas se administra en Configuración del hogar. Los ingresos y gastos de una cuenta del fondo sólo participan desde el mes en que se la activa. Los ingresos se asignan al aportante real." /></div>
        <div className="fund-mp-accounts">
          {users.map((member) => { const integration = data.mp_integrations.find((item) => item.user_id === member.id); return <div className="fund-mp-account" key={member.id}>
            <span><strong>{member.display_name}</strong><small>{integration ? integration.nickname || "Cuenta Mercado Pago conectada" : "Sin cuenta MP conectada"}</small></span>
            <strong>{integration?.fund_role === "fondo_comun" ? "Cuenta del fondo" : "Personal"}</strong>
          </div>; })}
        </div>
        <p className="muted fund-mp-explainer">Las compras nuevas de una cuenta MP del fondo se importan como compartidas por defecto. Las compras personales anteriores o excepcionales se pueden corregir aquí o en Consumos.</p>
        <div className="fund-mp-subheading"><div><h3>Ingresos a las cuentas del fondo</h3><HelpHint text="Se muestran ingresos de todos los meses de las cuentas MP activadas. Los ingresos nuevos quedan pendientes hasta que elijas manualmente el aportante. Las asignaciones anteriores se conservan y pueden corregirse. Excluir evita contarlo como dinero del fondo." /></div><label><input type="checkbox" checked={mpSelectedMonthOnly} onChange={(event) => setMpSelectedMonthOnly(event.target.checked)} /> Sólo {monthLabel(period)}</label></div>
        {mpActivity.isLoading ? <p className="muted">Cargando movimientos MP…</p> : mpActivity.isError ? <p className="form-error">{mpActivity.error.message}</p> : mpIncomes.length ? (
          <div className="fund-mp-list">{mpIncomes.map((item) => (
            <div className="fund-mp-row" key={item.earning_id}>
              <div>
                <strong>{item.description}</strong>
                <small>{item.date} · cuenta de {item.account_name ?? "titular"} · {money(item.amount_ars)}</small>
                <small>{item.payer_name ? `Pagador: ${item.payer_name}` : "Pagador no informado"}{item.payer_document_suffix ? ` · documento ••••${item.payer_document_suffix}` : ""}{item.payment_method_type ? ` · ${item.payment_method_type}` : ""}</small>
                <small>{item.assignment_source === "manual" ? "Asignado manualmente" : item.assignment_source ? "Asignación automática anterior (revisar)" : item.classification === "excluded" ? "Excluido del fondo" : "Pendiente de clasificación manual"}</small>
              </div>
              <select aria-label={`Clasificar ${item.description}`} value={item.classification === "contribution" ? String(item.contributor_user_id) : item.classification} disabled={classifyMp.isPending} onChange={(event) => {
                const value = event.target.value;
                classifyMp.mutate({ earningId: item.earning_id, classification: /^\d+$/.test(value) ? "contribution" : value, contributorId: /^\d+$/.test(value) ? Number(value) : null });
              }}>
                <option value="pending">Pendiente</option>
                {users.map((member) => <option key={member.id} value={member.id}>Aporte de {member.display_name}</option>)}
                <option value="excluded">Excluir</option>
              </select>
            </div>
          ))}</div>
        ) : <p className="muted">No hay ingresos de cuentas MP del fondo {mpSelectedMonthOnly ? "en este mes" : "todavía"}.</p>}
        <div className="fund-mp-subheading"><div><h3>Salidas personales a conciliar</h3><HelpHint text="Si por error se pagó una compra personal desde una cuenta del fondo, se atribuye al titular y reduce el saldo real. Sus depósitos al fondo de ese mismo mes reponen primero esta salida; si queda un importe pendiente, aparece separado en el plan de cierre. No se suma a los gastos compartidos." /></div></div>
        {mpPersonalOutflows.length ? <div className="fund-mp-personal-list">{mpPersonalOutflows.map((item) => <div className="fund-mp-personal-row" key={item.expense_id}><div><strong>{item.description}</strong><small>{item.date} · cuenta de {item.account_name ?? "titular"} · compra personal</small></div><strong>{money(item.amount_ars)}</strong><button className="mp-sync-button" type="button" disabled={markMpShared.isPending} onClick={() => markMpShared.mutate(item.expense_id)}>Marcar compartida</button></div>)}</div> : <p className="muted">No hay compras personales en las cuentas MP del fondo {mpSelectedMonthOnly ? "en este mes" : "todavía"}.</p>}
        {Number(totals.personal_to_repay) > 0 && <p className="fund-own-callout">Pendiente de reponer en {monthLabel(period)}: {money(totals.personal_to_repay)}. Registrá una transferencia del titular al fondo en “Registrar aporte o reintegro”.</p>}
      </div>
      <div className="panel fund-config-panel">
        <div className="fund-section-heading"><div><span className="eyebrow">Configuración mensual</span><h2>Monto y distribución</h2></div><div className="fund-heading-actions"><HelpHint text="Define el objetivo mensual y qué porcentaje corresponde a cada integrante. El cambio rige desde este mes hacia adelante hasta una nueva configuración." /><button className="primary" disabled={saveConfig.isPending || Math.abs(shareTotal - 100) >= .0001} onClick={() => saveConfig.mutate()}><Save size={16} /> Guardar desde {monthLabel(period)}</button></div></div>
        <div className="fund-config-grid compact">
          <label className="fund-amount-field"><span>Fondo mensual</span><EconomicInput ariaLabel="Fondo mensual" value={monthlyAmount} onChange={setMonthlyAmount} /></label>
          {users.map((member) => <label className="fund-percent-field" key={member.id}><span>{member.display_name} (%)</span><input className="fund-percent-input" type="text" inputMode="numeric" maxLength={3} value={shares[member.id] ?? ""} onChange={(event) => setShares((current) => ({ ...current, [member.id]: digitsOnly(event.target.value, 100) }))} /></label>)}
          <div className={Math.abs(shareTotal - 100) < .0001 ? "fund-share-total valid" : "fund-share-total invalid"}>Total {economicNumber(shareTotal)}%</div>
        </div>
        <div className="fund-opening-editor"><label><span>Inicio del saldo real</span><input type="date" value={openingDate} onChange={(event) => setOpeningDate(event.target.value)} /></label><label><span>Saldo inicial verificado</span><EconomicInput ariaLabel="Saldo inicial verificado" value={openingAmount} onChange={setOpeningAmount} /></label><button className="mp-sync-button" disabled={saveOpening.isPending} onClick={() => saveOpening.mutate()}>Corregir saldo inicial</button></div>
      </div>
      {mutationError && <p className="form-error">{mutationError.message}</p>}
    </section>
  );
}

function FundMetric({ label, value, danger = false, help }: { label: string; value: string | number; danger?: boolean; help: string }) {
  return <article className={danger ? "metric fund-metric danger" : "metric fund-metric"}><div className="fund-metric-heading"><span>{label}</span><HelpHint text={help} /></div><strong>{money(value)}</strong></article>;
}

function FundDivergingLabel({ x = 0, y = 0, width = 0, height = 0, value = 0 }: { x?: number | string; y?: number | string; width?: number | string; height?: number | string; value?: number | string }) {
  const amount = Number(value);
  if (!amount) return null;
  return <text className="fund-diverging-label" x={Number(x) + Number(width) / 2} y={amount > 0 ? Number(y) - 8 : Number(y) + Number(height) + 15} textAnchor="middle" fill="#e2e8f0" fontSize={11}>{economicNumber(amount)}</text>;
}

function fundStatusLabel(status: FundSummary["status"]) {
  return { abierto: "Abierto", pendiente_aprobacion: "Pendiente de aprobación", cerrado: "Cerrado", desactualizado: "Cierre desactualizado" }[status];
}

function SettingsPanel({ categories, users, currentUser, homeId }: { categories: Category[]; users: User[]; currentUser: User; homeId: number }) {
  const queryClient = useQueryClient();
  const isOwner = users.some((member) => member.id === currentUser.id && member.role === "owner");
  const fundAccounts = useQuery({ queryKey: ["fund-accounts", homeId], queryFn: () => api.mercadoPagoFundAccounts(homeId), enabled: isOwner });
  const fundRoleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: "personal" | "fondo_comun" }) => api.updateMercadoPagoFundRole(homeId, userId, role, currentMonthPeriod()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["fund-accounts", homeId] });
      queryClient.invalidateQueries({ queryKey: ["fund", homeId] });
      queryClient.invalidateQueries({ queryKey: ["fund-series", homeId] });
      queryClient.invalidateQueries({ queryKey: ["fund-mp-activity", homeId] });
    }
  });
  const [name, setName] = useState("");
  const [color, setColor] = useState("#38bdf8");
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [editUserName, setEditUserName] = useState("");
  const [editUserEmail, setEditUserEmail] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("#38bdf8");
  const [selectedSubcategoryCategoryId, setSelectedSubcategoryCategoryId] = useState<number | null>(categories[0]?.id ?? null);
  const [subcategoryName, setSubcategoryName] = useState("");
  const [editingSubcategoryId, setEditingSubcategoryId] = useState<number | null>(null);
  const [editSubcategoryName, setEditSubcategoryName] = useState("");
  const selectedSubcategoryCategory = categories.find((category) => category.id === selectedSubcategoryCategoryId) ?? categories[0];
  const updateMember = useMutation({
    mutationFn: ({ id, nextName, nextEmail }: { id: number; nextName: string; nextEmail: string }) =>
      api.updateMember(homeId, id, { display_name: nextName, email: nextEmail }),
    onSuccess: () => {
      setEditingUserId(null);
      setEditUserName("");
      setEditUserEmail("");
      queryClient.invalidateQueries({ queryKey: ["members", homeId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", homeId] });
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const deleteMember = useMutation({
    mutationFn: (id: number) => api.deleteMember(homeId, id),
    onSuccess: (_, deletedId) => {
      if (editingUserId === deletedId) {
        setEditingUserId(null);
        setEditUserName("");
        setEditUserEmail("");
      }
      queryClient.invalidateQueries({ queryKey: ["members", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const createCategory = useMutation({
    mutationFn: () => api.createCategory(homeId, { name, color, icon: "tag" }),
    onSuccess: () => {
      setName("");
      queryClient.invalidateQueries({ queryKey: ["categories", homeId] });
    }
  });
  const updateCategory = useMutation({
    mutationFn: ({ id, nextName, nextColor }: { id: number; nextName: string; nextColor: string }) =>
      api.updateCategory(homeId, id, { name: nextName, color: nextColor, icon: "tag" }),
    onSuccess: () => {
      setEditingCategoryId(null);
      queryClient.invalidateQueries({ queryKey: ["categories", homeId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", homeId] });
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
    }
  });
  const loadDefaultCategories = useMutation({
    mutationFn: () => api.loadDefaultCategories(homeId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["categories", homeId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", homeId] });
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const createSubcategory = useMutation({
    mutationFn: () => api.createSubcategory(homeId, { category_id: selectedSubcategoryCategory!.id, name: subcategoryName.trim() }),
    onSuccess: () => {
      setSubcategoryName("");
      queryClient.invalidateQueries({ queryKey: ["categories", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const updateSubcategory = useMutation({
    mutationFn: ({ id, nextName }: { id: number; nextName: string }) => api.updateSubcategory(homeId, id, { name: nextName }),
    onSuccess: () => {
      setEditingSubcategoryId(null);
      setEditSubcategoryName("");
      queryClient.invalidateQueries({ queryKey: ["categories", homeId] });
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  const deleteSubcategory = useMutation({
    mutationFn: (id: number) => api.deleteSubcategory(homeId, id),
    onSuccess: (_, deletedId) => {
      if (editingSubcategoryId === deletedId) {
        setEditingSubcategoryId(null);
        setEditSubcategoryName("");
      }
      queryClient.invalidateQueries({ queryKey: ["categories", homeId] });
      queryClient.invalidateQueries({ queryKey: ["expenses", homeId] });
      queryClient.invalidateQueries({ queryKey: ["imports", homeId] });
      queryClient.invalidateQueries({ queryKey: ["receipts", homeId] });
      queryClient.invalidateQueries({ queryKey: ["history", homeId] });
    }
  });
  return (
    <section className="grid two">
      {isOwner && <div className="panel settings-fund-accounts">
        <h2>Cuentas Mercado Pago del fondo</h2>
        <p className="muted">Sólo el administrador puede cambiar esta configuración. El cambio se aplica desde {monthLabel(currentMonthPeriod())} y conserva los meses anteriores. Para conectar o sincronizar una cuenta, debe hacerlo su titular.</p>
        {fundAccounts.isLoading ? <p className="muted">Cargando cuentas…</p> : fundAccounts.isError ? <p className="form-error">{fundAccounts.error.message}</p> : <div className="fund-mp-accounts">{fundAccounts.data?.map((account) => <div className="fund-mp-account" key={account.user_id}>
          <span><strong>{account.display_name}</strong><small>{account.connected ? account.nickname || "Cuenta conectada" : "Sin cuenta conectada"}</small></span>
          <button type="button" className="mp-sync-button" disabled={!account.connected || fundRoleMutation.isPending} onClick={() => {
            const role = account.fund_role === "fondo_comun" ? "personal" : "fondo_comun";
            if (window.confirm(`¿Cambiar la cuenta de ${account.display_name} a ${role === "fondo_comun" ? "cuenta del fondo" : "personal"} desde ${monthLabel(currentMonthPeriod())}? Esto afecta los ingresos y gastos del fondo desde ese mes.`)) fundRoleMutation.mutate({ userId: account.user_id, role });
          }}>{account.fund_role === "fondo_comun" ? "Cuenta del fondo · cambiar a personal" : "Personal · incorporar al fondo"}</button>
        </div>)}</div>}
        {fundRoleMutation.isError && <p className="form-error">{fundRoleMutation.error.message}</p>}
      </div>}
      <div className="panel">
        <h2>Miembros</h2>
        <div className="member-list">
          <div className="member-row member-header">
            <span>Nombre</span>
            <span>Mail</span>
            <span>Consumos</span>
            <span>Acciones</span>
          </div>
          {users.map((user) => {
            const isEditing = editingUserId === user.id;
            return (
              <div className="member-row" key={user.id}>
                {isEditing ? (
                  <>
                    <input value={editUserName} onChange={(event) => setEditUserName(event.target.value)} aria-label={`Nombre usuario ${user.display_name}`} />
                    <input value={editUserEmail} onChange={(event) => setEditUserEmail(event.target.value)} aria-label={`Mail usuario ${user.display_name}`} />
                    <strong>{numberFormat(user.consumption_count ?? 0)}</strong>
                    <div className="row-actions">
                      <button
                        className="icon-button"
                        title="Guardar usuario"
                        aria-label={`Guardar usuario ${user.display_name}`}
                        disabled={!editUserName.trim() || !editUserEmail.trim() || updateMember.isPending}
                        onClick={() => updateMember.mutate({ id: user.id, nextName: editUserName.trim(), nextEmail: editUserEmail.trim() })}
                      >
                        <Save size={16} />
                      </button>
                      <button className="icon-button" title="Cancelar" aria-label="Cancelar edicion de usuario" onClick={() => setEditingUserId(null)}>
                        <X size={16} />
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="member-name">
                      <strong>{user.display_name}</strong>
                      <small>{user.role ?? "member"}</small>
                    </div>
                    <span>{user.email}</span>
                    <strong>{numberFormat(user.consumption_count ?? 0)}</strong>
                    <div className="row-actions">
                      <button
                        className="icon-button"
                        title="Editar usuario"
                        aria-label={`Editar usuario ${user.display_name}`}
                        onClick={() => {
                          setEditingUserId(user.id);
                          setEditUserName(user.display_name);
                          setEditUserEmail(user.email);
                        }}
                      >
                        <Settings size={16} />
                      </button>
                      <button
                        className="icon-button danger"
                        title={user.consumption_count ? "No se puede eliminar con consumos asociados" : "Eliminar usuario"}
                        aria-label={`Eliminar usuario ${user.display_name}`}
                        disabled={deleteMember.isPending || Boolean(user.consumption_count)}
                        onClick={() => {
                          if (window.confirm(`Eliminar a "${user.display_name}" de la casa? Solo se permite si no tiene consumos asociados.`)) {
                            deleteMember.mutate(user.id);
                          }
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
        {updateMember.isError && <p className="form-error settings-error">No se pudo editar el usuario. Revisá que el mail no este repetido.</p>}
        {deleteMember.isError && <p className="form-error settings-error">No se pudo eliminar el usuario. Solo se pueden borrar usuarios sin consumos asociados.</p>}
      </div>
      <div className="panel">
        <h2>Categorias</h2>
        <button
          className="primary settings-default-button"
          type="button"
          disabled={loadDefaultCategories.isPending}
          onClick={() => loadDefaultCategories.mutate()}
        >
          <Copy size={16} /> Cargar configuracion por defecto
        </button>
        <form
          className="category-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) createCategory.mutate();
          }}
        >
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nueva categoria" aria-label="Nueva categoria" />
          <label className="color-input" title="Color">
            <SwatchBook size={16} />
            <input type="color" value={color} onChange={(event) => setColor(event.target.value)} aria-label="Color" />
          </label>
          <button className="primary" type="submit" disabled={!name.trim() || createCategory.isPending}>Agregar</button>
        </form>
        <div className="stack">
          {categories.map((category) => {
            const isEditing = editingCategoryId === category.id;
            return (
              <div className="list-row category-row" key={category.id}>
                {isEditing ? (
                  <>
                    <input value={editName} onChange={(event) => setEditName(event.target.value)} aria-label={`Nombre categoria ${category.name}`} />
                    <label className="color-input compact-color" title="Color">
                      <SwatchBook size={16} />
                      <input type="color" value={editColor} onChange={(event) => setEditColor(event.target.value)} aria-label={`Color categoria ${category.name}`} />
                    </label>
                    <div className="row-actions">
                      <button
                        className="icon-button"
                        title="Guardar categoria"
                        disabled={!editName.trim() || updateCategory.isPending}
                        onClick={() => updateCategory.mutate({ id: category.id, nextName: editName.trim(), nextColor: editColor })}
                      >
                        <Save size={16} />
                      </button>
                      <button className="icon-button" title="Cancelar" onClick={() => setEditingCategoryId(null)}>
                        <X size={16} />
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span>{category.name}</span>
                    <div className="row-actions">
                      <i style={{ background: category.color }} />
                      <button
                        className="icon-button"
                        title="Editar categoria"
                        onClick={() => {
                          setEditingCategoryId(category.id);
                          setEditName(category.name);
                          setEditColor(category.color);
                        }}
                      >
                        <Settings size={16} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="panel wide">
        <h2>Subcategorias</h2>
        <form
          className="category-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (selectedSubcategoryCategory && subcategoryName.trim()) createSubcategory.mutate();
          }}
        >
          <select
            value={selectedSubcategoryCategory?.id ?? ""}
            aria-label="Categoria para subcategorias"
            onChange={(event) => setSelectedSubcategoryCategoryId(event.target.value ? Number(event.target.value) : null)}
          >
            {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
          </select>
          <input value={subcategoryName} onChange={(event) => setSubcategoryName(event.target.value)} placeholder="Nueva subcategoria" aria-label="Nueva subcategoria" />
          <button className="primary" type="submit" disabled={!selectedSubcategoryCategory || !subcategoryName.trim() || createSubcategory.isPending}>Agregar</button>
        </form>
        <div className="stack">
          {(selectedSubcategoryCategory?.subcategories ?? []).map((subcategory) => {
            const isEditing = editingSubcategoryId === subcategory.id;
            return (
              <div className="list-row category-row" key={subcategory.id}>
                {isEditing ? (
                  <>
                    <input value={editSubcategoryName} onChange={(event) => setEditSubcategoryName(event.target.value)} aria-label={`Nombre subcategoria ${subcategory.name}`} />
                    <div className="row-actions">
                      <button
                        className="icon-button"
                        title="Guardar subcategoria"
                        disabled={!editSubcategoryName.trim() || updateSubcategory.isPending}
                        onClick={() => updateSubcategory.mutate({ id: subcategory.id, nextName: editSubcategoryName.trim() })}
                      >
                        <Save size={16} />
                      </button>
                      <button className="icon-button" title="Cancelar" onClick={() => setEditingSubcategoryId(null)}>
                        <X size={16} />
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span>{subcategory.name}</span>
                    <div className="row-actions">
                      <button
                        className="icon-button"
                        title="Editar subcategoria"
                        aria-label={`Editar subcategoria ${subcategory.name}`}
                        onClick={() => {
                          setEditingSubcategoryId(subcategory.id);
                          setEditSubcategoryName(subcategory.name);
                        }}
                      >
                        <Settings size={16} />
                      </button>
                      {!subcategory.is_system && (
                        <button
                          className="icon-button danger"
                          title="Eliminar subcategoria"
                          aria-label={`Eliminar subcategoria ${subcategory.name}`}
                          disabled={deleteSubcategory.isPending}
                          onClick={() => {
                            if (window.confirm(`Eliminar la subcategoria "${subcategory.name}"? Los gastos asociados se conservan sin subcategoria.`)) {
                              deleteSubcategory.mutate(subcategory.id);
                            }
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
          {selectedSubcategoryCategory && !(selectedSubcategoryCategory.subcategories ?? []).length && <p className="muted">Esta categoria todavia no tiene subcategorias.</p>}
        </div>
      </div>
    </section>
  );
}

function sourceLabel(source: ExpenseSource, cardNetwork?: string | null) {
  if (source === "import_pdf" && cardNetwork === "visa") return "Credito Visa";
  if (source === "import_pdf" && cardNetwork === "mastercard") return "Credito Mastercard";
  return { manual: "Manual", import_pdf: "Credito", bank_import: "Cuenta", mercadopago: "Debito MercadoPago", cash: "Efectivo", transfer: "Transferencia", other: "Otro" }[source];
}

function mercadoPagoStatus(integration?: MercadoPagoIntegration) {
  if (!integration?.connected) return "Sin token guardado";
  if (integration.last_sync_status === "running") return "Sincronizando";
  if (integration.last_sync_status === "error") return "Con error";
  if (integration.last_sync_status === "ok") return "Sincronizada";
  return "Token validado";
}

function kindLabel(kind: string) {
  return {
    purchase: "Compra",
    refund: "Reintegro",
    payment: "Pago",
    tax: "Impuesto",
    fee: "Comision",
    adjustment: "Ajuste",
    debit_purchase: "Debito",
    cash_withdrawal: "Extraccion efectivo",
    card_payment: "Pago tarjeta ignorado",
    transfer: "Transferencia",
    income: "Ingreso",
    reimbursement: "Reintegro",
    previous_payment: "Pago anterior"
  }[kind] ?? kind;
}

function duplicateLabel(status: string) {
  return { new: "Nueva", previously_parsed: "Parseada antes", already_committed: "Ya convertida", deleted: "En papelera" }[status] ?? status;
}

function isSelectableImportLine(line: ImportLine) {
  return line.status === "pending" && line.duplicate_status !== "already_committed" && line.duplicate_status !== "deleted" && !isIgnoredImportLine(line);
}

function isIgnoredImportKind(kind: string) {
  return kind === "card_payment" || kind === "previous_payment";
}

function isIgnoredImportLine(line: { kind: string; description: string }) {
  return isIgnoredImportKind(line.kind) || line.description.toUpperCase().includes("TITULOS");
}

function ignoredImportReason(line: { kind: string; description: string }) {
  if (line.kind === "previous_payment") return "Pago anterior";
  if (line.description.toUpperCase().includes("TITULOS")) return "Operacion MEP ignorada";
  return "Ignorado";
}

function actionLabel(action: string) {
  return {
    expense_create: "Gasto creado",
    expense_update: "Gasto editado",
    expense_delete: "Gasto eliminado",
    expense_restore: "Gasto restaurado",
    member_update: "Usuario editado",
    member_delete: "Usuario eliminado",
    import_upload: "Statement cargado",
    import_commit: "Importacion procesada",
    import_delete: "Importacion borrada",
    mercadopago_connect: "Mercado Pago conectado",
    mercadopago_disconnect: "Mercado Pago desconectado",
    mercadopago_sync: "Mercado Pago sincronizado",
    cash_create: "Efectivo creado",
    cash_adjust: "Efectivo ajustado",
    category_create: "Categoria creada",
    category_update: "Categoria editada",
    subcategory_create: "Subcategoria creada",
    subcategory_update: "Subcategoria editada",
    receipt_upload: "Ticket cargado",
    receipt_review: "Ticket revisado",
    receipt_associate: "Ticket asociado",
    receipt_delete: "Ticket borrado"
  }[action] ?? action;
}

function receiptStatusLabel(status: ReceiptImport["status"]) {
  return {
    parsed: "Parseado",
    parsed_llm: "Parseado con IA",
    reviewed: "Revisado",
    associated: "Asociado",
    ocr_no_items: "OCR sin items",
    uploaded_pending_ocr: "Pendiente OCR",
    uploaded_unsupported: "Formato pendiente"
  }[status] ?? status;
}

function receiptUploadStatusLabel(status: "processing" | "cancelled" | "timeout" | "error") {
  return {
    processing: "Analizando ticket",
    cancelled: "Cancelado",
    timeout: "Tiempo agotado",
    error: "Error de carga"
  }[status];
}
