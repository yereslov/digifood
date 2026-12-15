"use client";

import { ChangeEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  createSeedData,
  DefaultMealItem,
  emptyDay,
  Food,
  FoodEntry,
  formatDate,
  formatFoodLabel,
  MealId,
  MEALS,
  normalizeTrackerData,
  localDateKey,
  offsetDateKey,
  STORAGE_KEY,
  TrackerData,
} from "@/lib/tracker";

type Modal = "meal" | "new-food" | "settings" | null;
type ThemePreference = "light" | "dark";
type MainTab = "food" | "track" | "stats";
type FoodDraftField = "protein" | "fat" | "carbs" | "kcal";
type FoodDraft = Record<FoodDraftField, string>;
type QuickDraft = FoodDraft & { name: string; grams: string; };
type QuickEntryMode = "per100g" | "directTotal";
type DashboardNavigation = {
  tab: MainTab;
  modal: Modal;
  meal: MealId | null;
};
const FOOD_DRAFT_LIMITS: Record<FoodDraftField, number> = {
  protein: 100,
  fat: 100,
  carbs: 100,
  kcal: 900,
};
const QUICK_DRAFT_LIMITS: Record<QuickEntryMode, Record<FoodDraftField, number>> = {
  per100g: { protein: 100, fat: 100, carbs: 100, kcal: 900 },
  directTotal: { protein: 999, fat: 999, carbs: 999, kcal: 5000 },
};
type DashboardHistoryState = {
  foodTrackNavigation?: DashboardNavigation;
  foodTrackModal?: {
    modal: Exclude<Modal, null>;
    meal?: MealId;
  };
};

const MEAL_WINDOWS: Record<MealId, string> = {
  breakfast: "06:00 AM – 10:00 AM",
  lunch: "12:00 PM – 02:00 PM",
  dinner: "06:00 PM – 09:00 PM",
  snacks: "Anytime",
};

const numberFormat = new Intl.NumberFormat("en");
const makeId = () => crypto.randomUUID();
const THEME_STORAGE_KEY = "food-track-theme-v1";
const MAX_GRAMS = 999;
const MAX_DAILY_EXPENDITURE = 9999;
const MAX_WEIGHT_KG = 500;
const LAST_BACKUP_AT_KEY = "formdaily_last_backup_at";
const BACKUP_REMIND_AT_KEY = "formdaily_backup_remind_at";
const RESET_RECOVERY_STORAGE_KEY = "food-track-reset-recovery-v1";
const BACKUP_REMINDER_INTERVAL = 7 * 24 * 60 * 60 * 1000;
const BACKUP_SNOOZE_INTERVAL = 24 * 60 * 60 * 1000;
const GRAM_STEPS = [1, 5, 10, 25, 50, 100] as const;

function isMainTab(value: unknown): value is MainTab {
  return value === "food" || value === "track" || value === "stats";
}

function isMealId(value: unknown): value is MealId {
  return MEALS.some((meal) => meal.id === value);
}

function isNavigation(value: unknown): value is DashboardNavigation {
  if (!value || typeof value !== "object") return false;
  const navigation = value as Record<string, unknown>;
  return isMainTab(navigation.tab) &&
    (navigation.modal === null ||
      navigation.modal === "meal" ||
      navigation.modal === "new-food" ||
      navigation.modal === "settings") &&
    (navigation.meal === null || isMealId(navigation.meal));
}

function readNavigationFromUrl(): DashboardNavigation {
  const params = new URLSearchParams(window.location.search);
  const tabParam = params.get("tab");
  const modalParam = params.get("modal");
  const mealParam = params.get("meal");
  const meal = isMealId(mealParam) ? mealParam : null;
  const modal = modalParam === "meal" && meal
    ? "meal"
    : modalParam === "new-food" || modalParam === "settings"
      ? modalParam
      : null;
  return {
    tab: isMainTab(tabParam) ? tabParam : "food",
    modal,
    meal: modal ? meal : null,
  };
}

function navigationKey(navigation: DashboardNavigation): string {
  if (navigation.modal === "settings") return "modal:settings";
  if (navigation.modal === "new-food") return `modal:new-food:${navigation.meal ?? ""}`;
  if (navigation.modal === "meal") return `meal:${navigation.meal ?? ""}`;
  return `tab:${navigation.tab}`;
}

function navigationUrl(navigation: DashboardNavigation): URL {
  const url = new URL(window.location.href);
  if (navigation.tab === "food") url.searchParams.delete("tab");
  else url.searchParams.set("tab", navigation.tab);
  if (navigation.modal) url.searchParams.set("modal", navigation.modal);
  else url.searchParams.delete("modal");
  if (navigation.meal) url.searchParams.set("meal", navigation.meal);
  else url.searchParams.delete("meal");
  return url;
}

function createNavigationHistoryState(navigation: DashboardNavigation): DashboardHistoryState {
  const currentState: unknown = window.history.state;
  const nextState: Record<string, unknown> =
    currentState && typeof currentState === "object" ? { ...currentState } : {};
  nextState.foodTrackNavigation = navigation;
  if (navigation.modal) {
    nextState.foodTrackModal = {
      modal: navigation.modal,
      ...(navigation.meal ? { meal: navigation.meal } : {}),
    };
  } else {
    delete nextState.foodTrackModal;
  }
  return nextState;
}

function setHistoryScrollRestoration(restoration: ScrollRestoration) {
  window.history.scrollRestoration = restoration;
}

function parseTimestamp(value: string | null): number | null {
  if (value === null) return null;
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : null;
}

function applyDocumentTheme(theme: ThemePreference) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute(
    "content",
    theme === "light" ? "#FFFFFF" : "#121214",
  );
}

const normalizeIntegerInput = (raw: string): string => {
  const normalized = raw.replace(",", "").replace(/[^\d]/g, "");
  if (normalized === "") return "";
  return String(Number(normalized));
};
const normalizeDecimalInput = (raw: string): string => {
  const normalized = raw.replace(",", ".").replace(/[^\d.]/g, "");
  const [whole = "", ...decimalParts] = normalized.split(".");
  const decimal = decimalParts.join("").slice(0, 2);
  const formattedWhole = whole === "" ? "" : String(Number(whole));
  if (decimalParts.length === 0) return formattedWhole;
  return `${formattedWhole || "0"}.${decimal}`;
};
const normalizeFoodDraftInput = (
  raw: string,
  field: FoodDraftField,
  limit = FOOD_DRAFT_LIMITS[field],
): string => {
  const normalized = raw.replace(/,/g, ".").replace(/[^\d.]/g, "");
  const separatorIndex = normalized.indexOf(".");
  const wholePart = (separatorIndex === -1
    ? normalized
    : normalized.slice(0, separatorIndex)
  ).replace(/^0+(?=\d)/, "");
  const whole = wholePart || (separatorIndex === -1 ? "" : "0");
  const decimal = separatorIndex === -1
    ? ""
    : normalized.slice(separatorIndex + 1).replace(/\./g, "").slice(0, 1);
  const formatted = separatorIndex === -1 ? whole : `${whole || "0"}.${decimal}`;
  if (!formatted) return "";
  return Number(formatted) > limit
    ? String(limit)
    : formatted;
};
const parseFoodDraftValue = (raw: string, field: FoodDraftField): number => {
  const value = Number(normalizeFoodDraftInput(raw, field));
  return Number.isFinite(value) && value >= 0 ? value : 0;
};
const foodMacroMaxAllowed = (draft: FoodDraft, field: Exclude<FoodDraftField, "kcal">): number => {
  const otherMacrosSum = (["protein", "fat", "carbs"] as const)
    .filter((macro) => macro !== field)
    .reduce((sum, macro) => sum + parseFoodDraftValue(draft[macro], macro), 0);
  return Math.max(0, Number((100 - otherMacrosSum).toFixed(1)));
};
const directTotalMacroMaxAllowed = (
  draft: FoodDraft,
  field: Exclude<FoodDraftField, "kcal">,
): number => {
  const caloriesPerGram = field === "fat" ? 9 : 4;
  const otherCalories = (["protein", "fat", "carbs"] as const)
    .filter((macro) => macro !== field)
    .reduce((sum, macro) => {
      const value = Number(draft[macro]);
      return sum + (Number.isFinite(value) ? value : 0) * (macro === "fat" ? 9 : 4);
    }, 0);
  const remaining = Math.max(0, 5000 - otherCalories);
  return Math.min(999, Math.floor((remaining / caloriesPerGram) * 10) / 10);
};
const normalizeFoodDraftValue = (raw: string, field: FoodDraftField): string => {
  const normalized = normalizeFoodDraftInput(raw, field);
  return normalized.endsWith(".") ? normalized.slice(0, -1) : normalized;
};
const normalizeQuickDraftValue = (
  raw: string,
  field: FoodDraftField,
  mode: QuickEntryMode = "per100g",
): string => {
  const normalized = normalizeFoodDraftInput(raw, field, QUICK_DRAFT_LIMITS[mode][field]);
  return normalized.endsWith(".") ? normalized.slice(0, -1) : normalized;
};
const round = (value: number) => Math.round(value);

type NutritionTotals = {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
};

const DAILY_PROGRESS_METRICS: {
  key: keyof NutritionTotals;
  name: string;
  unit: "kcal" | "g";
  colorClass: string;
}[] = [
  { key: "kcal", name: "Calories", unit: "kcal", colorClass: "bg-active" },
  { key: "protein", name: "Protein", unit: "g", colorClass: "bg-protein" },
  { key: "fat", name: "Fat", unit: "g", colorClass: "bg-fat" },
  { key: "carbs", name: "Carbs", unit: "g", colorClass: "bg-carbs" },
];

function DailyProgressBars({
  totals,
  targets,
  mealTotals,
}: {
  totals: NutritionTotals;
  targets: NutritionTotals;
  mealTotals?: NutritionTotals;
}) {
  const mealCaloriesPercent = targets.kcal > 0
    ? Math.round((mealTotals?.kcal ?? 0) / targets.kcal * 100)
    : 0;

  return (
    <div className="flex flex-col gap-3" aria-label="Daily progress">
      {mealTotals && (
        <p className="m-0 text-xs leading-relaxed text-muted tabular-nums">
          This meal: {numberFormat.format(round(mealTotals.kcal))} kcal ({mealCaloriesPercent}%) · P{" "}
          {round(mealTotals.protein)}g · F {round(mealTotals.fat)}g · C {round(mealTotals.carbs)}g
        </p>
      )}
      {DAILY_PROGRESS_METRICS.map((metric) => {
        const total = totals[metric.key];
        const target = targets[metric.key];
        const currentMealTotal = mealTotals?.[metric.key] ?? 0;
        const hasTarget = target > 0;
        const isOverTarget = hasTarget && total > target;
        const totalPercent = hasTarget ? Math.max(0, total / target * 100) : 0;
        const otherMealsPercent = hasTarget
          ? Math.min(100, Math.max(0, (total - currentMealTotal) / target * 100))
          : 0;
        const currentMealPercent = hasTarget
          ? Math.min(100 - otherMealsPercent, Math.max(0, currentMealTotal / target * 100))
          : 0;
        const overflowPercent = isOverTarget
          ? Math.min((totalPercent - 100), 100)
          : 0;

        return (
          <div className="flex min-w-0 flex-col gap-1.5" key={metric.key}>
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted">{metric.name}</span>
              <strong className={`font-semibold tabular-nums ${isOverTarget ? "text-[#FB7185]" : "text-text"}`}>
                {numberFormat.format(round(total))}{" "}
                <span className={`font-normal ${isOverTarget ? "text-[#FB7185]" : "text-muted"}`}>
                  / {numberFormat.format(target)} {metric.unit}
                </span>
              </strong>
            </div>
            <div
              className="relative h-2.5 w-full overflow-hidden rounded-full bg-track"
              role="progressbar"
              aria-label={`${metric.name} ${round(total)} of ${target} ${metric.unit}`}
              aria-valuemin={0}
              aria-valuemax={target}
              aria-valuenow={hasTarget ? Math.min(Math.max(0, total), target) : 0}
            >
              {isOverTarget && (
                <span className={`absolute inset-0 ${metric.colorClass} opacity-30`} />
              )}
              {mealTotals ? (
                <>
                  {otherMealsPercent > 0 && (
                    <span
                      className={`absolute inset-y-0 left-0 ${metric.colorClass} opacity-35 transition-[width] duration-200`}
                      style={{ width: `${otherMealsPercent}%` }}
                    />
                  )}
                  {currentMealPercent > 0 && (
                    <span
                      className={`absolute inset-y-0 ${metric.colorClass} opacity-100 transition-[left,width] duration-200`}
                      style={{ left: `${otherMealsPercent}%`, width: `${currentMealPercent}%` }}
                    />
                  )}
                </>
              ) : (
                !isOverTarget && (
                  <span
                    className={`absolute inset-y-0 left-0 ${metric.colorClass} opacity-100 transition-[width] duration-200`}
                    style={{ width: `${Math.min(totalPercent, 100)}%` }}
                  />
                )
              )}
              {isOverTarget && (
                <span
                  className="absolute inset-y-0 left-0 z-10 bg-[#FB7185] transition-[width] duration-200"
                  style={{ width: `${overflowPercent}%` }}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function calculateFood(food: Food | undefined, grams: number) {
  if (!food) return { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  const factor = grams / 100;
  return {
    kcal: food.kcal * factor,
    protein: food.protein * factor,
    fat: food.fat * factor,
    carbs: food.carbs * factor,
  };
}

function calculateEntryNutrition(foodById: Map<string, Food>, entry: FoodEntry) {
  if (entry.foodId !== undefined) return calculateFood(foodById.get(entry.foodId), entry.grams);
  if (entry.nutritionBasis === "per100g") {
    const factor = entry.grams / 100;
    return {
      kcal: entry.kcal * factor,
      protein: entry.protein * factor,
      fat: entry.fat * factor,
      carbs: entry.carbs * factor,
    };
  }
  return {
    kcal: entry.kcal ?? 0,
    protein: entry.protein ?? 0,
    fat: entry.fat ?? 0,
    carbs: entry.carbs ?? 0,
  };
}

function mealNutrition(data: TrackerData, foodById: Map<string, Food>, key: string) {
  const day = data.logs[key];
  if (!day) return null;
  return Object.values(day.meals).flat().reduce(
    (sum, entry) => {
      const values = calculateEntryNutrition(foodById, entry);
      return {
        kcal: sum.kcal + values.kcal,
        protein: sum.protein + values.protein,
        fat: sum.fat + values.fat,
        carbs: sum.carbs + values.carbs,
      };
    },
    { kcal: 0, protein: 0, fat: 0, carbs: 0 },
  );
}

function MealEntryChip({ name, grams }: { name: string; grams: number; }) {
  return (
    <span className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-raised p-2">
      <span className="min-w-0 truncate">{name}</span>
      <span className="shrink-0 tabular-nums text-muted">{round(grams)}g</span>
    </span>
  );
}

function GramSelector({
  grams,
  label,
  onChange,
}: {
  grams: string;
  label: string;
  onChange: (grams: string) => void;
}) {
  const parsedGrams = /^\d+$/.test(grams) ? Number(grams) : 0;
  const displayedGrams = Math.min(MAX_GRAMS, Math.max(0, parsedGrams));

  return (
    <div className="grid gap-2" role="group" aria-label={`${label} portion weight controls`}>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="selected-food-grams" className="text-sm font-medium text-text">Portion weight</label>
        <div className="flex items-center gap-2">
          <input
            id="selected-food-grams"
            aria-label={`${label} portion weight in grams`}
            className="h-10 w-24 rounded-lg border border-divider bg-raised px-2 text-center font-mono text-base font-semibold tabular-nums text-text outline-none focus:border-focus"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={grams}
            onChange={(event) => {
              const digits = event.currentTarget.value.replace(/\D/g, "");
              onChange(digits === "" ? "" : String(Math.min(MAX_GRAMS, Number(digits))));
            }}
          />
          <span className="text-sm text-muted">g</span>
          <button
            type="button"
            disabled={displayedGrams === 0}
            onClick={() => onChange("0")}
            className="min-h-10 rounded-lg border border-divider bg-transparent px-3 text-sm font-medium text-muted transition-colors hover:bg-raised hover:text-text"
          >
            Reset
          </button>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {GRAM_STEPS.map((step) => (
          <button
            key={step}
            type="button"
            aria-label={`Add ${step} grams to ${label}`}
            onClick={() => onChange(String(Math.min(MAX_GRAMS, displayedGrams + step)))}
            className="min-h-10 rounded-lg border border-divider bg-raised text-sm font-semibold tabular-nums text-text transition-colors hover:bg-track"
          >
            +{step}
          </button>
        ))}
      </div>
    </div>
  );
}

type WeightTrendEntry = { date: string; weight: number; };

function WeightTrendCard({ entries }: { entries: WeightTrendEntry[]; }) {
  const first = entries[0];
  const latest = entries[entries.length - 1];
  const delta = first && latest ? latest.weight - first.weight : 0;
  const chartWidth = 360;
  const chartHeight = 138;
  const plotLeft = 48;
  const plotRight = 352;
  const plotTop = 10;
  const plotBottom = 102;
  const minWeight = entries.length ? Math.min(...entries.map((entry) => entry.weight)) : 0;
  const maxWeight = entries.length ? Math.max(...entries.map((entry) => entry.weight)) : 0;
  const scaleMin = minWeight - 0.5;
  const scaleMax = maxWeight + 0.5;
  const points = entries.map((entry, index) => {
    const x = entries.length === 1
      ? (plotLeft + plotRight) / 2
      : plotLeft + (index / (entries.length - 1)) * (plotRight - plotLeft);
    const y = plotTop + ((scaleMax - entry.weight) / (scaleMax - scaleMin)) * (plotBottom - plotTop);
    return { ...entry, x, y };
  });
  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const areaPath = firstPoint && lastPoint
    ? `${linePath} L ${lastPoint.x} ${plotBottom} L ${firstPoint.x} ${plotBottom} Z`
    : "";
  const gridLines = [scaleMax, (scaleMin + scaleMax) / 2, scaleMin].map((weight, index) => ({
    weight,
    y: plotTop + (index / 2) * (plotBottom - plotTop),
  }));
  const formatDelta = (value: number) =>
    `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)} kg`;

  return (
    <section
      className="mt-3 rounded-[17px] border border-divider bg-surface px-4 py-4 max-[600px]:px-3"
      aria-labelledby="weight-trend-title"
    >
      <header className="mb-3 flex items-center justify-between gap-3">
        <h3 className="m-0 text-base font-semibold text-text" id="weight-trend-title">Weight</h3>
        {latest && (
          <div className="flex items-baseline gap-2 text-right tabular-nums">
            <strong className="text-base font-semibold text-text">{latest.weight.toFixed(2)} kg</strong>
            <span className="text-xs text-muted">{formatDelta(delta)}</span>
          </div>
        )}
      </header>

      {entries.length === 0 ? (
        <div className="flex h-[124px] items-center justify-center text-sm text-muted">
          No weight entries yet
        </div>
      ) : entries.length === 1 ? (
        <div className="flex h-[124px] flex-col items-center justify-center gap-2">
          <span className="size-3 rounded-full bg-[#A1FF4A] ring-4 ring-[#A1FF4A]/10" />
          <span className="text-xs tabular-nums text-muted">
            {formatDate(entries[0].date, { weekday: "short", month: "short", day: "numeric" })}
          </span>
          <strong className="text-sm font-semibold tabular-nums text-text">
            {entries[0].weight.toFixed(2)} kg
          </strong>
        </div>
      ) : (
        <svg
          className="block h-[132px] w-full"
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Weight trend from ${formatDate(first.date, { month: "short", day: "numeric" })} to ${formatDate(latest.date, { month: "short", day: "numeric" })}, from ${first.weight.toFixed(2)} to ${latest.weight.toFixed(2)} kilograms`}
        >
          <defs>
            <linearGradient id="weight-trend-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#A1FF4A" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#A1FF4A" stopOpacity="0" />
            </linearGradient>
          </defs>
          {gridLines.map((gridLine, index) => (
            <g key={index}>
              <line
                x1={plotLeft}
                x2={plotRight}
                y1={gridLine.y}
                y2={gridLine.y}
                stroke="var(--color-divider)"
                strokeDasharray="3 4"
              />
              {index !== 1 && (
                <text
                  x="0"
                  y={gridLine.y + 3}
                  className="fill-muted text-[9px] tabular-nums"
                >
                  {gridLine.weight.toFixed(1)} kg
                </text>
              )}
            </g>
          ))}
          <path d={areaPath} fill="url(#weight-trend-fill)" />
          <path
            d={linePath}
            fill="none"
            stroke="#A1FF4A"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {points.map((point, index) => (
            <circle
              key={point.date}
              cx={point.x}
              cy={point.y}
              r={index === points.length - 1 ? 4 : 2.75}
              fill={index === points.length - 1 ? "#A1FF4A" : "var(--color-background)"}
              stroke="#A1FF4A"
              strokeWidth="2"
            />
          ))}
          <text x={plotLeft} y="130" className="fill-muted text-[9px] tabular-nums">
            {formatDate(first.date, { month: "short", day: "numeric" })}
          </text>
          <text x={plotRight} y="130" textAnchor="end" className="fill-muted text-[9px] tabular-nums">
            {formatDate(latest.date, { month: "short", day: "numeric" })}
          </text>
        </svg>
      )}
    </section>
  );
}

function Icon({
  name,
  size = 18,
}: {
  name: "settings" | "left" | "right" | "plus" | "copy" | "trash" | "edit" | "close" | "calendar" | "food" | "track" | "stats" | "sun" | "moon";
  size?: number;
}) {
  const paths = {
    settings: <><path d="M10.06 4.24 10.26 2.15 13.74 2.15 13.94 4.24 16.12 5.14 17.74 3.81 20.19 6.26 18.86 7.88 19.76 10.06 21.85 10.26 21.85 13.74 19.76 13.94 18.86 16.12 20.19 17.74 17.74 20.19 16.12 18.86 13.94 19.76 13.74 21.85 10.26 21.85 10.06 19.76 7.88 18.86 6.26 20.19 3.81 17.74 5.14 16.12 4.24 13.94 2.15 13.74 2.15 10.26 4.24 10.06 5.14 7.88 3.81 6.26 6.26 3.81 7.88 5.14Z" /><circle cx="12" cy="12" r="3" /></>,
    left: <path d="m15 18-6-6 6-6" />,
    right: <path d="m9 18 6-6-6-6" />,
    plus: <path d="M12 5v14M5 12h14" />,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
    trash: <><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6" /><path d="M10 11v5m4-5v5" /></>,
    edit: <><path d="M13.5 6.5l4 4M4 20l4.5-1 9.8-9.8a2.8 2.8 0 0 0-4-4L4.5 15l-1 5Z" /></>,
    close: <path d="m18 6-12 12M6 6l12 12" />,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
    food: <><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M17 3v18M17 3c3 2 3 7 0 9" /></>,
    track: <><path d="M4 19V5M4 19h17" /><path d="m7 15 4-4 3 2 6-7" /></>,
    stats: <><path d="M4 19V5M4 19h17" /><path d="M8 16v-4m5 4V8m5 8v-7" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></>,
    moon: <path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z" />,
  };
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function LogoIcon({ size = 29 }: { size?: number; }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="currentColor"
    >
      <path d="M474.38,192.05c-14.413-36.829-43.214-67.2-80.869-80.423c-40.875-14.34-83.482-6.199-123.937,4.969c-0.769-22.101,1.1-44.266,4.24-66.149c1.78-12.349,10.301-37.897-10.836-38.771c-17.545-0.728-17.594,22.756-19.301,34.733c-3.302,22.975-5.252,46.258-4.621,69.483c-9.719-1.618-19.316-5.236-28.996-7.243c-14.437-2.978-29.141-4.839-43.894-4.856c-28.429,0-56.486,7.534-79.881,23.987c-45.431,31.966-63.122,87.74-62.353,141.328c0.841,58.023,20.49,113.432,53.548,160.758c14.591,20.895,31.367,40.932,52.1,56.008c20.15,14.647,42.656,21.51,67.087,25.005c10.375,1.498,20.936,1.538,31.277-0.153c9.032-1.472,17.488-5.284,26.446-6.798c6.766-1.141,16.307,4.184,22.853,5.64c11.16,2.509,22.644,3.027,34.013,1.732c41.604-4.742,74.565-23.509,101.942-54.973C473.409,387.13,509.291,281.19,474.38,192.05z M446.947,333.962c-7.697,26.981-19.876,51.647-35.624,74.791c-13.943,20.491-30.104,40.795-50.821,54.794c-19.026,12.843-44.776,19.859-67.718,17.755c-11.67-1.06-22.295-6.668-33.883-7.769c-12.973-1.221-24.965,5.721-37.614,7.445c-49.736,6.766-89.018-27.02-115.99-64.464c-33.09-45.95-52.723-100.85-50.854-157.942c1.716-52.318,26.657-106.303,81.112-120.628c27.24-7.153,55.928-3.042,82.754,3.861c11.613,2.97,23.598,7.793,35.648,8.44c9.274,1.068,19.479-3.172,28.243-5.584c52.472-14.437,111.547-17.934,148.085,30.104C464.03,219.12,461.521,282.962,446.947,333.962z" />
      <path fill="#A1FF4A" d="M221.561,59.204c1.951-57.344-62.903-66.302-86.04-54.9C141.55,70.436,192.007,71.892,221.561,59.204z" />
    </svg>
  );
}

export default function Dashboard() {
  const [theme, setTheme] = useState<ThemePreference>("dark");
  const [data, setData] = useState<TrackerData | null>(null);
  const [ready, setReady] = useState(false);
  const [selectedDate, setSelectedDate] = useState("");
  const dateInputRef = useRef<HTMLInputElement>(null);
  const [mealLayout, setMealLayout] = useState<"list" | "carousel">("carousel");
  const [activeTab, setActiveTab] = useState<MainTab>("food");
  const [modal, setModal] = useState<Modal>(null);
  const [activeMeal, setActiveMeal] = useState<MealId | null>(null);
  const navigationRef = useRef<DashboardNavigation>({ tab: "food", modal: null, meal: null });
  const scrollPositionsRef = useRef(new Map<string, number>());
  const viewScrollRef = useRef<HTMLDivElement>(null);
  const [foodSearch, setFoodSearch] = useState("");
  const [showAllFoods, setShowAllFoods] = useState(false);
  const [selectedFood, setSelectedFood] = useState("");
  const [grams, setGrams] = useState("0");
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickEntryMode, setQuickEntryMode] = useState<QuickEntryMode>("per100g");
  const [quickDraft, setQuickDraft] = useState<QuickDraft>({
    name: "",
    grams: "0",
    protein: "0",
    fat: "0",
    carbs: "0",
    kcal: "0",
  });
  const [quickKcalManuallyEdited, setQuickKcalManuallyEdited] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [storageError, setStorageError] = useState("");
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(null);
  const [backupRemindAt, setBackupRemindAt] = useState<number | null>(null);
  const [backupReminderNow, setBackupReminderNow] = useState(0);
  const [backupReminderReady, setBackupReminderReady] = useState(false);
  const [newFoodKcalManuallyEdited, setNewFoodKcalManuallyEdited] = useState(false);
  const [foodDraft, setFoodDraft] = useState<FoodDraft>({
    protein: "0",
    fat: "0",
    carbs: "0",
    kcal: "",
  });
  const [editingFoodId, setEditingFoodId] = useState<string | null>(null);

  const applyNavigation = (navigation: DashboardNavigation) => {
    navigationRef.current = navigation;
    setActiveTab(navigation.tab);
    setModal(navigation.modal);
    setActiveMeal(navigation.meal);
    if (navigation.modal !== "meal") {
      setSelectedFood("");
      setGrams("0");
    }
  };

  const saveCurrentScroll = () => {
    const navigation = navigationRef.current;
    const scrollTop = navigation.modal
      ? viewScrollRef.current?.scrollTop ?? 0
      : window.scrollY;
    scrollPositionsRef.current.set(navigationKey(navigation), scrollTop);
  };

  const pushNavigation = (navigation: DashboardNavigation) => {
    const currentNavigation = navigationRef.current;
    if (
      currentNavigation.tab === navigation.tab &&
      currentNavigation.modal === navigation.modal &&
      currentNavigation.meal === navigation.meal
    ) return;
    saveCurrentScroll();
    window.history.pushState(
      createNavigationHistoryState(navigation),
      "",
      navigationUrl(navigation),
    );
    applyNavigation(navigation);
  };

  const replaceNavigation = (navigation: DashboardNavigation) => {
    window.history.replaceState(
      createNavigationHistoryState(navigation),
      "",
      navigationUrl(navigation),
    );
    applyNavigation(navigation);
  };

  const pushModal = (nextModal: Exclude<Modal, null>, meal: MealId | null = null) => {
    pushNavigation({ ...navigationRef.current, modal: nextModal, meal });
  };

  const closeModal = () => {
    setEditingFoodId(null);
    if (navigationRef.current.modal) {
      window.history.back();
      return;
    }

    replaceNavigation({ ...navigationRef.current, modal: null, meal: null });
  };

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
      const initialTheme: ThemePreference =
        savedTheme === "light" || savedTheme === "dark" ? savedTheme : "dark";
      applyDocumentTheme(initialTheme);
      queueMicrotask(() => setTheme(initialTheme));
    } catch (error) {
      applyDocumentTheme("dark");
      queueMicrotask(() => setTheme("dark"));
      const message = error instanceof Error
        ? `Could not read your theme preference: ${error.message}`
        : "Could not read your theme preference.";
      queueMicrotask(() => setStorageError(message));
    }
  }, []);

  useEffect(() => {
    let savedLastBackupAt: number | null = null;
    let savedBackupRemindAt: number | null = null;
    let readError = "";
    try {
      savedLastBackupAt = parseTimestamp(window.localStorage.getItem(LAST_BACKUP_AT_KEY));
      savedBackupRemindAt = parseTimestamp(window.localStorage.getItem(BACKUP_REMIND_AT_KEY));
    } catch (error) {
      readError = error instanceof Error
        ? `Could not read backup reminder settings: ${error.message}`
        : "Could not read backup reminder settings.";
    }
    queueMicrotask(() => {
      setLastBackupAt(savedLastBackupAt);
      setBackupRemindAt(savedBackupRemindAt);
      setBackupReminderNow(Date.now());
      setBackupReminderReady(true);
      if (readError) setStorageError(readError);
    });
  }, []);

  useEffect(() => {
    if (!backupReminderReady) return;
    const timer = window.setInterval(() => setBackupReminderNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [backupReminderReady]);

  useEffect(() => {
    const previousScrollRestoration = window.history.scrollRestoration;
    setHistoryScrollRestoration("manual");

    const currentState = window.history.state as DashboardHistoryState | null;
    const initialNavigation = isNavigation(currentState?.foodTrackNavigation)
      ? currentState.foodTrackNavigation
      : readNavigationFromUrl();
    if (!isNavigation(currentState?.foodTrackNavigation) && initialNavigation.modal) {
      const baseNavigation = { ...initialNavigation, modal: null, meal: null };
      window.history.replaceState(
        createNavigationHistoryState(baseNavigation),
        "",
        navigationUrl(baseNavigation),
      );
      window.history.pushState(
        createNavigationHistoryState(initialNavigation),
        "",
        navigationUrl(initialNavigation),
      );
    } else {
      window.history.replaceState(
        createNavigationHistoryState(initialNavigation),
        "",
        navigationUrl(initialNavigation),
      );
    }
    navigationRef.current = initialNavigation;
    queueMicrotask(() => applyNavigation(initialNavigation));

    const syncNavigationFromHistory = () => {
      saveCurrentScroll();
      const state = window.history.state as DashboardHistoryState | null;
      const navigation = isNavigation(state?.foodTrackNavigation)
        ? state.foodTrackNavigation
        : readNavigationFromUrl();
      applyNavigation(navigation);
    };

    window.addEventListener("popstate", syncNavigationFromHistory);
    return () => {
      window.removeEventListener("popstate", syncNavigationFromHistory);
      setHistoryScrollRestoration(previousScrollRestoration);
    };
  }, []);

  useLayoutEffect(() => {
    if (!ready) return;
    const navigation = navigationRef.current;
    const scrollTop = scrollPositionsRef.current.get(navigationKey(navigation)) ?? 0;
    if (navigation.modal) {
      if (viewScrollRef.current) viewScrollRef.current.scrollTop = scrollTop;
    } else {
      window.scrollTo({ top: scrollTop, behavior: "instant" });
    }
  }, [activeTab, activeMeal, modal, ready]);

  useEffect(() => {
    if (!modal) return;

    const bodyOverflow = document.body.style.overflow;
    const htmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = htmlOverflow;
    };
  }, [modal]);

  useEffect(() => {
    let loadedData: TrackerData | null = null;
    let loadError = "";
    let hasRecoverySnapshot = false;
    const today = localDateKey(new Date());
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      const parsed: unknown = saved === null ? createSeedData(today) : JSON.parse(saved);
      loadedData = normalizeTrackerData(parsed);
      if (!loadedData) throw new Error("Saved data is not a valid Food Track backup.");
      hasRecoverySnapshot = window.localStorage.getItem(RESET_RECOVERY_STORAGE_KEY) !== null;
    } catch (error) {
      loadError = error instanceof Error ? error.message : "Could not read saved data.";
    }
    queueMicrotask(() => {
      if (loadedData) setData(loadedData);
      setRecoveryAvailable(hasRecoverySnapshot);
      if (loadError) setStorageError(loadError);
      setSelectedDate(today);
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!ready || !data) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (error) {
      const message = error instanceof Error ? `Could not save your data: ${error.message}` : "Could not save your data.";
      queueMicrotask(() => setStorageError(message));
      return;
    }
    queueMicrotask(() => setStorageError((current) => current.startsWith("Could not save your data:") ? "" : current));
  }, [data, ready]);

  useEffect(() => {
    if (!ready || !("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV === "development") {
      const clearDevelopmentWorker = async () => {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
        const cacheNames = await caches.keys();
        await Promise.all(
          cacheNames
            .filter((name) => name.startsWith("formdaily-shell-"))
            .map((name) => caches.delete(name)),
        );
      };
      void clearDevelopmentWorker().catch((error: unknown) => {
        console.error("Food Track development service worker cleanup failed.", error);
      });
      return;
    }
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
    navigator.serviceWorker.register(`${basePath}/sw.js`, { scope: `${basePath}/` }).catch((error: unknown) => {
      console.error("Food Track service worker registration failed.", error);
    });
  }, [ready]);

  const todayKey = ready ? localDateKey(new Date()) : "";
  const dataForView = data;
  const day = dataForView && selectedDate
    ? dataForView.logs[selectedDate] ?? emptyDay()
    : emptyDay();
  const foodById = new Map((dataForView?.foods ?? []).map((food) => [food.id, food]));
  const parsedGrams = /^\d+$/.test(grams) ? Number(grams) : 0;
  const gramsAmount = Number.isFinite(parsedGrams) ? parsedGrams : 0;
  const selectedFoodNutrition = calculateFood(foodById.get(selectedFood), gramsAmount);
  const selectedFoodPreview = selectedFood && gramsAmount > 0
    ? selectedFoodNutrition
    : null;
  const meals = MEALS.map((meal) => {
    const entries = day.meals[meal.id];
    const totals = entries.reduce(
      (sum, entry) => {
        const values = calculateEntryNutrition(foodById, entry);
        return {
          kcal: sum.kcal + values.kcal,
          protein: sum.protein + values.protein,
          fat: sum.fat + values.fat,
          carbs: sum.carbs + values.carbs,
        };
      },
      { kcal: 0, protein: 0, fat: 0, carbs: 0 },
    );
    if (meal.id === activeMeal && selectedFoodPreview) {
      totals.kcal += selectedFoodPreview.kcal;
      totals.protein += selectedFoodPreview.protein;
      totals.fat += selectedFoodPreview.fat;
      totals.carbs += selectedFoodPreview.carbs;
    }
    return { ...meal, entries, totals };
  });
  const activeMealData = activeMeal ? meals.find((meal) => meal.id === activeMeal) ?? null : null;
  const editingFood = editingFoodId
    ? dataForView?.foods.find((food) => food.id === editingFoodId) ?? null
    : null;
  const filteredFoods = (data?.foods ?? []).filter((food) =>
    formatFoodLabel(food).toLocaleLowerCase().includes(foodSearch.trim().toLocaleLowerCase()),
  );
  const frequentFoodCounts = new Map<string, { count: number; grams: Map<number, number>; }>();
  if (activeMeal) {
    Object.values(dataForView?.logs ?? {}).forEach((log) => {
      log.meals[activeMeal].forEach((entry) => {
        if (!entry.foodId || !foodById.has(entry.foodId) || entry.grams <= 0) return;
        const stats = frequentFoodCounts.get(entry.foodId) ?? { count: 0, grams: new Map<number, number>() };
        stats.count += 1;
        stats.grams.set(entry.grams, (stats.grams.get(entry.grams) ?? 0) + 1);
        frequentFoodCounts.set(entry.foodId, stats);
      });
    });
  }
  const frequentFoods = Array.from(frequentFoodCounts, ([foodId, stats]) => {
    const food = foodById.get(foodId);
    const grams = Array.from(stats.grams)
      .sort(([gramsA, countA], [gramsB, countB]) => countB - countA || gramsA - gramsB)[0]?.[0];
    return food && grams !== undefined ? [{ food, grams, count: stats.count }] : [];
  })
    .flat()
    .sort((a, b) => b.count - a.count || formatFoodLabel(a.food).localeCompare(formatFoodLabel(b.food)))
    .slice(0, 5);
  const activeMealDefaultItems = activeMealData
    ? dataForView?.defaultMealItems?.[activeMealData.id] ?? []
    : [];
  const validDefaultItems = activeMealDefaultItems.flatMap((item) => {
    const food = foodById.get(item.foodId);
    return food && Number.isFinite(item.grams) && item.grams > 0 ? [{ ...item, food }] : [];
  });
  const hasUsableMealDefault =
    activeMealDefaultItems.length > 0 && validDefaultItems.length === activeMealDefaultItems.length;
  const currentMealMatchesDefault = Boolean(
    activeMealData &&
    hasUsableMealDefault &&
    activeMealData.entries.length > 0 &&
    activeMealDefaultItems.length === activeMealData.entries.length &&
    activeMealData.entries.every(
      (entry, index) =>
        entry.foodId !== undefined &&
        activeMealDefaultItems[index]?.foodId === entry.foodId &&
        activeMealDefaultItems[index]?.grams === entry.grams,
    ),
  );
  const canSaveCurrentMealDefault = Boolean(
    activeMealData &&
    activeMealData.entries.length > 0 &&
    activeMealData.entries.every(
      (entry) => entry.foodId !== undefined && foodById.has(entry.foodId) && Number.isFinite(entry.grams) && entry.grams > 0,
    ),
  );
  const defaultMealKcal = validDefaultItems.reduce(
    (sum, item) => sum + calculateFood(item.food, item.grams).kcal,
    0,
  );
  const defaultMealPreview = validDefaultItems
    .map((item) => `${formatFoodLabel(item.food)} ${item.grams}g`)
    .join(", ");
  const totals = meals.reduce(
    (sum, meal) => ({
      kcal: sum.kcal + meal.totals.kcal,
      protein: sum.protein + meal.totals.protein,
      fat: sum.fat + meal.totals.fat,
      carbs: sum.carbs + meal.totals.carbs,
    }),
    { kcal: 0, protein: 0, fat: 0, carbs: 0 },
  );
  const dailyExpenditure = day.expenditureKcal ?? dataForView?.settings.baseExpenditure ?? 2050;
  const hasDailyExpenditureOverride = day.expenditureKcal !== undefined;
  const hasLoggedEntries = Object.values(dataForView?.logs ?? {}).some((log) =>
    log.weightKg !== undefined ||
    log.expenditureKcal !== undefined ||
    Object.values(log.meals).some((entries) => entries.length > 0),
  );
  const backupIsDue = lastBackupAt === null
    ? hasLoggedEntries
    : backupReminderNow - lastBackupAt >= BACKUP_REMINDER_INTERVAL;
  const backupReminderActive = backupReminderReady &&
    backupIsDue &&
    (backupRemindAt === null || backupRemindAt <= backupReminderNow);
  const balance = round(totals.kcal - dailyExpenditure);
  const target = dataForView?.settings.intakeTarget ?? 1950;
  const proteinTarget = dataForView?.settings.proteinTarget ?? 150;
  const fatTarget = dataForView?.settings.fatTarget ?? round((target * 0.3) / 9);
  const carbsTarget = round(Math.max(0, (target - proteinTarget * 4 - fatTarget * 9) / 4));
  const dailyTargets = {
    kcal: target,
    protein: proteinTarget,
    fat: fatTarget,
    carbs: carbsTarget,
  };

  const updateData = (updater: (current: TrackerData) => TrackerData) => {
    setData((current) => (current ? updater(current) : current));
  };
  const updateDay = (updater: (current: typeof day) => typeof day) => {
    if (!selectedDate) return;
    updateData((current) => ({
      ...current,
      logs: {
        ...current.logs,
        [selectedDate]: updater(current.logs[selectedDate] ?? emptyDay()),
      },
    }));
  };
  const adjustDailyExpenditure = (amount: number) => {
    updateDay((current) => ({
      ...current,
      expenditureKcal: Math.min(
        MAX_DAILY_EXPENDITURE,
        Math.max(
          0,
          (current.expenditureKcal ??
            dataForView?.settings.baseExpenditure ??
            2050) + amount,
        ),
      ),
    }));
  };
  const adjustWeight = (amount: number) => {
    updateDay((current) => ({
      ...current,
      weightKg: Math.min(
        MAX_WEIGHT_KG,
        Math.max(0, Math.round(((current.weightKg ?? 0) + amount) * 10) / 10),
      ),
    }));
  };
  const openMeal = (mealId: MealId) => {
    setActiveMeal(mealId);
    setFoodSearch("");
    setShowAllFoods(false);
    setShowQuickAdd(false);
    resetQuickDraft();
    setSelectedFood("");
    setGrams("0");
    pushModal("meal", mealId);
  };

  const addFoodItems = (items: DefaultMealItem[], mealId = activeMeal) => {
    if (!mealId || items.length === 0) return;
    const addedAt = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date());
    const newEntries = items.flatMap((item) => {
      const food = foodById.get(item.foodId);
      if (!food || !Number.isFinite(item.grams) || item.grams <= 0) return [];
      return [{
        id: makeId(),
        foodId: item.foodId,
        name: formatFoodLabel(food),
        grams: item.grams,
        addedAt,
      }];
    });
    if (newEntries.length !== items.length) return;
    updateDay((current) => ({
      ...current,
      meals: {
        ...current.meals,
        [mealId]: [...current.meals[mealId], ...newEntries],
      },
    }));
    setFoodSearch("");
    setSelectedFood("");
    setGrams("0");
  };
  const addFood = (foodId: string, amount: number, mealId = activeMeal) => {
    addFoodItems([{ foodId, grams: amount }], mealId);
  };
  const removeMealEntry = (mealId: MealId, entryId: string) => {
    updateDay((current) => ({
      ...current,
      meals: {
        ...current.meals,
        [mealId]: current.meals[mealId].filter((entry) => entry.id !== entryId),
      },
    }));
    setSelectedFood("");
    setGrams("0");
    closeModal();
  };
  const resetQuickDraft = () => {
    setQuickDraft({ name: "", grams: "0", protein: "0", fat: "0", carbs: "0", kcal: "0" });
    setQuickEntryMode("per100g");
    setQuickKcalManuallyEdited(false);
  };
  const openQuickAdd = () => {
    resetQuickDraft();
    setShowQuickAdd(true);
  };
  const updateQuickMacro = (field: Exclude<FoodDraftField, "kcal">, rawValue: string) => {
    setQuickDraft((current) => {
      const maxAllowed = quickEntryMode === "per100g"
        ? foodMacroMaxAllowed(current, field)
        : quickKcalManuallyEdited
          ? QUICK_DRAFT_LIMITS.directTotal[field]
          : directTotalMacroMaxAllowed(current, field);
      const value = normalizeFoodDraftInput(rawValue, field, maxAllowed);
      const next = { ...current, [field]: value };
      if (!quickKcalManuallyEdited) {
        next.kcal = String(Math.round(
          (Number(next.protein) || 0) * 4 +
          (Number(next.fat) || 0) * 9 +
          (Number(next.carbs) || 0) * 4,
        ));
      }
      return next;
    });
  };
  const updateQuickEntryMode = (mode: QuickEntryMode) => {
    setQuickEntryMode(mode);
    setQuickDraft((current) => {
      const protein = normalizeFoodDraftInput(
        current.protein,
        "protein",
        QUICK_DRAFT_LIMITS[mode].protein,
      );
      const next = { ...current, protein };
      next.fat = normalizeFoodDraftInput(
        current.fat,
        "fat",
        mode === "per100g"
          ? foodMacroMaxAllowed(next, "fat")
          : QUICK_DRAFT_LIMITS.directTotal.fat,
      );
      next.carbs = normalizeFoodDraftInput(
        current.carbs,
        "carbs",
        mode === "per100g"
          ? foodMacroMaxAllowed(next, "carbs")
          : QUICK_DRAFT_LIMITS.directTotal.carbs,
      );
      if (!quickKcalManuallyEdited) {
        next.kcal = String(Math.round(
          (Number(next.protein) || 0) * 4 +
          (Number(next.fat) || 0) * 9 +
          (Number(next.carbs) || 0) * 4,
        ));
      }
      next.grams = mode === "directTotal" ? "" : current.grams;
      return next;
    });
  };
  const submitQuickAdd = () => {
    const entryGrams = Math.min(999, Number(clampGrams(quickDraft.grams)) || 0);
    if (!activeMeal || !selectedDate || (quickEntryMode === "per100g" && entryGrams <= 0)) return;
    const limits = QUICK_DRAFT_LIMITS[quickEntryMode];
    const entry: FoodEntry = {
      id: makeId(),
      name: quickDraft.name.trim() || "Quick item",
      grams: entryGrams,
      protein: Number(normalizeFoodDraftInput(quickDraft.protein, "protein", limits.protein)) || 0,
      fat: Number(normalizeFoodDraftInput(quickDraft.fat, "fat", limits.fat)) || 0,
      carbs: Number(normalizeFoodDraftInput(quickDraft.carbs, "carbs", limits.carbs)) || 0,
      kcal: Number(normalizeFoodDraftInput(quickDraft.kcal, "kcal", limits.kcal)) || 0,
      nutritionBasis: quickEntryMode,
      addedAt: new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date()),
    };
    updateDay((current) => ({
      ...current,
      meals: {
        ...current.meals,
        [activeMeal]: [...current.meals[activeMeal], entry],
      },
    }));
    setShowQuickAdd(false);
    resetQuickDraft();
  };
  const saveMealDefault = (mealId: MealId, items: DefaultMealItem[]) => {
    if (!items.length || items.some((item) => !foodById.has(item.foodId) || item.grams <= 0)) return;
    updateData((current) => ({
      ...current,
      defaultMealItems: {
        ...current.defaultMealItems,
        [mealId]: items,
      },
    }));
  };
  const clearMealDefault = (mealId: MealId) => {
    updateData((current) => {
      const defaultMealItems = { ...current.defaultMealItems };
      delete defaultMealItems[mealId];
      return { ...current, defaultMealItems };
    });
  };

  const copyYesterday = (mealId?: MealId) => {
    if (!dataForView || !selectedDate) return;
    const yesterday = dataForView.logs[offsetDateKey(selectedDate, -1)];
    if (!yesterday) return;
    updateDay((current) =>
      mealId
        ? { ...current, meals: { ...current.meals, [mealId]: yesterday.meals[mealId].map((item) => ({ ...item, id: makeId() })) } }
        : {
          ...yesterday,
          meals: {
            breakfast: yesterday.meals.breakfast.map((item) => ({ ...item, id: makeId() })),
            lunch: yesterday.meals.lunch.map((item) => ({ ...item, id: makeId() })),
            dinner: yesterday.meals.dinner.map((item) => ({ ...item, id: makeId() })),
            snacks: yesterday.meals.snacks.map((item) => ({ ...item, id: makeId() })),
          },
        },
    );
  };

  const updateSetting = (key: keyof TrackerData["settings"], value: number) => {
    updateData((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
  };
  const toggleTheme = () => {
    const nextTheme: ThemePreference = theme === "dark" ? "light" : "dark";
    applyDocumentTheme(nextTheme);
    setTheme(nextTheme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch (error) {
      setStorageError(
        error instanceof Error
          ? `Could not save your theme preference: ${error.message}`
          : "Could not save your theme preference.",
      );
    }
  };

  const weekStart = selectedDate
    ? offsetDateKey(selectedDate, -((new Date(`${selectedDate}T12:00:00`).getDay() + 6) % 7))
    : "";
  const weekDays = selectedDate
    ? Array.from({ length: 7 }, (_, index) => offsetDateKey(weekStart, index))
    : [];
  const sevenDayKeys = Array.from({ length: 7 }, (_, index) => offsetDateKey(selectedDate, index - 6));
  const previousWeekKeys = Array.from({ length: 7 }, (_, index) => offsetDateKey(selectedDate, index - 13));
  const periodStats = (keys: string[]) => {
    const records = keys.flatMap((key) => {
      const log = dataForView?.logs[key];
      const nutrition = dataForView ? mealNutrition(dataForView, foodById, key) : null;
      return log && nutrition ? [{ log, nutrition }] : [];
    });
    const totals = records.reduce(
      (sum, { log, nutrition }) => ({
        intake: sum.intake + nutrition.kcal,
        expenditure: sum.expenditure + (log.expenditureKcal ?? dataForView?.settings.baseExpenditure ?? 2050),
        protein: sum.protein + nutrition.protein,
        net: sum.net + nutrition.kcal - (log.expenditureKcal ?? dataForView?.settings.baseExpenditure ?? 2050),
      }),
      { intake: 0, expenditure: 0, protein: 0, net: 0 },
    );
    return { ...totals, days: records.length };
  };
  const currentStats = periodStats(sevenDayKeys);
  const currentWeights = sevenDayKeys.flatMap((key) => dataForView?.logs[key]?.weightKg ?? []);
  const weightsInPeriod = sevenDayKeys.flatMap((date) => {
    const weight = dataForView?.logs[date]?.weightKg;
    return weight === undefined ? [] : [{ date, weight }];
  });
  const recentWeightEntries = Object.entries(dataForView?.logs ?? {})
    .flatMap(([date, log]) => log.weightKg === undefined ? [] : [{ date, weight: log.weightKg }])
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-7);
  const weightTrendEntries = (weightsInPeriod.length ? weightsInPeriod : recentWeightEntries)
    .sort((a, b) => a.date.localeCompare(b.date));
  const currentAverageWeight = currentWeights.length
    ? currentWeights.reduce((sum, weight) => sum + weight, 0) / currentWeights.length
    : null;
  const previousWeights = previousWeekKeys.flatMap((key) => dataForView?.logs[key]?.weightKg ?? []);
  const previousAverageWeight = previousWeights.length
    ? previousWeights.reduce((sum, weight) => sum + weight, 0) / previousWeights.length
    : null;
  const weightChange = currentAverageWeight !== null && previousAverageWeight !== null
    ? currentAverageWeight - previousAverageWeight
    : null;
  const currentStatsAverageProtein = currentStats.days ? currentStats.protein / currentStats.days : 0;

  const openNewFood = () => {
    setNewFoodKcalManuallyEdited(false);
    setFoodDraft({ protein: "0", fat: "0", carbs: "0", kcal: "" });
    setEditingFoodId(null);
    pushModal("new-food", activeMeal);
  };

  const openEditFood = (food: Food) => {
    setNewFoodKcalManuallyEdited(true);
    const protein = normalizeFoodDraftValue(String(food.protein), "protein");
    const partialDraft: FoodDraft = { protein, fat: "", carbs: "", kcal: "" };
    const fat = normalizeFoodDraftInput(
      String(food.fat),
      "fat",
      foodMacroMaxAllowed(partialDraft, "fat"),
    );
    partialDraft.fat = fat;
    const carbs = normalizeFoodDraftInput(
      String(food.carbs),
      "carbs",
      foodMacroMaxAllowed(partialDraft, "carbs"),
    );
    setFoodDraft({
      protein,
      fat: normalizeFoodDraftValue(fat, "fat"),
      carbs: normalizeFoodDraftValue(carbs, "carbs"),
      kcal: normalizeFoodDraftValue(String(food.kcal), "kcal"),
    });
    setEditingFoodId(food.id);
    pushModal("new-food", activeMeal);
  };

  const updateFoodMacro = (field: Exclude<FoodDraftField, "kcal">, rawValue: string) => {
    setFoodDraft((current) => {
      const maxAllowed = foodMacroMaxAllowed(current, field);
      const value = normalizeFoodDraftInput(rawValue, field, maxAllowed);
      const next = { ...current, [field]: value };
      if (!newFoodKcalManuallyEdited) {
        next.kcal = String(Math.round(
          parseFoodDraftValue(next.protein, "protein") * 4 +
          parseFoodDraftValue(next.fat, "fat") * 9 +
          parseFoodDraftValue(next.carbs, "carbs") * 4,
        ));
        next.kcal = normalizeFoodDraftInput(next.kcal, "kcal");
      }
      return next;
    });
  };

  const deleteFood = (food: Food) => {
    if (!window.confirm(`Удалить «${formatFoodLabel(food)}» из библиотеки? Записи в дневнике останутся.`)) return;
    updateData((current) => ({
      ...current,
      foods: current.foods.filter((item) => item.id !== food.id),
    }));
    if (selectedFood === food.id) setSelectedFood("");
  };

  const downloadBackupFile = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const markBackupComplete = (): string | null => {
    const timestamp = Date.now();
    setLastBackupAt(timestamp);
    setBackupRemindAt(null);
    setBackupReminderNow(timestamp);
    try {
      window.localStorage.setItem(LAST_BACKUP_AT_KEY, String(timestamp));
      window.localStorage.removeItem(BACKUP_REMIND_AT_KEY);
      return null;
    } catch (error) {
      return error instanceof Error
        ? `Backup completed, but its reminder could not be saved: ${error.message}`
        : "Backup completed, but its reminder could not be saved.";
    }
  };

  const snoozeBackupReminder = (): string | null => {
    const remindAt = Date.now() + BACKUP_SNOOZE_INTERVAL;
    setBackupRemindAt(remindAt);
    try {
      window.localStorage.setItem(BACKUP_REMIND_AT_KEY, String(remindAt));
      return null;
    } catch (error) {
      return error instanceof Error
        ? `Reminder snoozed, but the change could not be saved: ${error.message}`
        : "Reminder snoozed, but the change could not be saved.";
    }
  };

  const exportBackup = () => {
    if (!dataForView) return;
    const blob = new Blob([JSON.stringify(dataForView, null, 2)], { type: "application/json" });
    downloadBackupFile(blob, `food-track-backup-${selectedDate || "data"}.json`);
    setSettingsMessage(markBackupComplete() ?? "Backup downloaded.");
  };

  const shareBackup = async () => {
    if (!dataForView) return;
    const file = new File(
      [JSON.stringify(dataForView, null, 2)],
      `formdaily-backup-${localDateKey(new Date())}.json`,
      { type: "application/json" },
    );
    if (
      typeof navigator.share === "function" &&
      navigator.canShare?.({ files: [file] }) === true
    ) {
      try {
        await navigator.share({ files: [file], title: "formdaily backup" });
        setSettingsMessage(markBackupComplete() ?? "Backup shared.");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setSettingsMessage(
          error instanceof Error ? `Could not share backup: ${error.message}` : "Could not share backup.",
        );
      }
      return;
    }

    downloadBackupFile(file, file.name);
    setSettingsMessage(markBackupComplete() ?? "Backup downloaded.");
  };

  const restoreBackup = (value: unknown) => {
    const normalized = normalizeTrackerData(value);
    if (!normalized) throw new Error("This is not a valid Food Track backup.");
    setData(normalized);
    setSettingsMessage("Backup restored.");
  };

  const restoreResetRecovery = () => {
    try {
      const saved = window.localStorage.getItem(RESET_RECOVERY_STORAGE_KEY);
      if (saved === null) {
        setRecoveryAvailable(false);
        setSettingsMessage("No reset recovery snapshot is available.");
        return;
      }
      const normalized = normalizeTrackerData(JSON.parse(saved) as unknown);
      if (!normalized) throw new Error("The reset recovery snapshot is not valid.");
      setData(normalized);
      setSettingsMessage("Reset recovery snapshot restored.");
    } catch (error) {
      setSettingsMessage(error instanceof Error
        ? `Could not restore the reset recovery snapshot: ${error.message}`
        : "Could not restore the reset recovery snapshot.");
    }
  };

  const importBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      restoreBackup(JSON.parse(await file.text()) as unknown);
    } catch (error) {
      setSettingsMessage(error instanceof Error ? error.message : "Could not read this backup.");
    } finally {
      input.value = "";
    }
  };

  const importClipboardBackup = async () => {
    try {
      restoreBackup(JSON.parse(await navigator.clipboard.readText()) as unknown);
    } catch (error) {
      setSettingsMessage(error instanceof Error ? error.message : "Could not read a backup from the clipboard.");
    }
  };

  const copyBackup = async () => {
    if (!dataForView) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(dataForView, null, 2));
      setSettingsMessage("Backup copied to clipboard.");
    } catch (error) {
      setSettingsMessage(error instanceof Error ? `Clipboard unavailable: ${error.message}` : "Clipboard unavailable.");
    }
  };

  const resetData = () => {
    if (!dataForView) return;
    if (!window.confirm("Clear all logged meals, daily expenditure and weight? Saved foods, defaults and settings will be kept. The previous recovery snapshot will remain available.")) return;
    try {
      if (window.localStorage.getItem(RESET_RECOVERY_STORAGE_KEY) === null) {
        window.localStorage.setItem(RESET_RECOVERY_STORAGE_KEY, JSON.stringify(dataForView));
      }
      setRecoveryAvailable(true);
    } catch (error) {
      setSettingsMessage(error instanceof Error
        ? `Reset canceled because a recovery snapshot could not be saved: ${error.message}`
        : "Reset canceled because a recovery snapshot could not be saved.");
      return;
    }
    setData((current) => current ? { ...current, logs: {} } : current);
    setSelectedDate(todayKey);
    setSelectedFood("");
    setGrams("0");
    setShowQuickAdd(false);
    resetQuickDraft();
    setSettingsMessage("Daily logs cleared. Saved foods, defaults and settings were kept.");
  };

  function clampGrams(raw: string): string {
    const digitsOnly = raw.replace(/\D/g, "");
    if (!digitsOnly) return "";
    const num = Math.min(MAX_GRAMS, Number(digitsOnly));
    return String(num);
  }

  const quickPreviewGrams = Number(clampGrams(quickDraft.grams)) || 0;
  const quickPreviewFactor = quickEntryMode === "per100g" ? quickPreviewGrams / 100 : 1;
  const quickPreview = {
    kcal: Math.round((Number(quickDraft.kcal) || 0) * quickPreviewFactor),
    protein: Math.round((Number(quickDraft.protein) || 0) * quickPreviewFactor),
    fat: Math.round((Number(quickDraft.fat) || 0) * quickPreviewFactor),
    carbs: Math.round((Number(quickDraft.carbs) || 0) * quickPreviewFactor),
  };

  const clampWeightInput = (raw: string): number | undefined => {
    if (raw === "") return undefined;
    const normalized = normalizeDecimalInput(raw);
    if (normalized === "") return undefined;
    const value = Number(normalized);
    return Number.isFinite(value) ? Math.min(MAX_WEIGHT_KG, Math.max(0, value)) : undefined;
  };

  const roundWeight = (value: number) => Math.round(value * 100) / 100;

  if (!ready) {
    return (
      <main className="min-h-svh overflow-x-clip bg-background pt-[max(0px,env(safe-area-inset-top))] pr-[max(0px,env(safe-area-inset-right))] pl-[max(0px,env(safe-area-inset-left))]">
        <div className="flex min-h-[70svh] flex-col items-center justify-center gap-3 text-muted"><span className="text-text"><LogoIcon /></span><span>Opening your journal…</span></div>
      </main>
    );
  }

  if (!dataForView) {
    return (
      <main className="min-h-svh overflow-x-clip bg-background pt-[max(0px,env(safe-area-inset-top))] pr-[max(0px,env(safe-area-inset-right))] pl-[max(0px,env(safe-area-inset-left))]">
        <div className="mx-auto w-full max-w-[760px] px-6 pb-[calc(112px+env(safe-area-inset-bottom))] max-[600px]:px-4 max-[380px]:px-3">
          <div className="flex min-h-[68px] items-center justify-between border-b border-divider max-[600px]:min-h-[62px]"><a className="inline-flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.5px] text-text no-underline" href="#"><span className="shrink-0"><LogoIcon /></span><span>form<span className="font-normal text-muted">daily</span></span></a></div>
          <div className="my-4 rounded-xl border border-error/25 bg-error/10 px-[15px] py-[13px] text-[15px] text-error" role="alert">{storageError || "Your saved data could not be opened."}</div>
          <button className="inline-flex min-h-10 items-center justify-center gap-2 rounded-[11px] border border-transparent bg-raised px-4 text-[14px] font-medium text-text transition-colors hover:bg-track disabled:cursor-not-allowed disabled:opacity-40" type="button" onClick={() => { const today = localDateKey(new Date()); setData(createSeedData(today)); setSelectedDate(today); setStorageError(""); }}>Restore sample data</button>
        </div>
      </main>
    );
  }

  const dateIsToday = selectedDate === todayKey;
  const monthLabel = formatDate(selectedDate, { month: "long", year: "numeric" });
  const openDatePicker = () => {
    const input = dateInputRef.current;
    if (!input) return;
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker();
        return;
      } catch {
        // Fall back to the standard input activation path.
      }
    }
    input.focus();
    input.click();
  };
  const trackedDays = sevenDayKeys.flatMap((key) => {
    const log = dataForView.logs[key];
    const nutrition = mealNutrition(dataForView, foodById, key);
    return log && nutrition ? [{ key, log, nutrition }] : [];
  });
  const maxDailyCalories = Math.max(
    1,
    ...trackedDays.flatMap(({ log, nutrition }) => [nutrition.kcal, log.expenditureKcal ?? dataForView.settings.baseExpenditure]),
  );
  const KCAL_PER_KG = 7700;
  const formatMassDelta = (netKcal: number) => {
    const kg = netKcal / KCAL_PER_KG;
    const sign = kg > 0 ? "+" : kg < 0 ? "−" : "";
    return `≈ ${sign}${Math.abs(kg).toFixed(2)} kg`;
  };

  return (
    <main className="min-h-svh overflow-x-clip bg-background pt-[max(0px,env(safe-area-inset-top))] pr-[max(0px,env(safe-area-inset-right))] pl-[max(0px,env(safe-area-inset-left))]">
      <div className="mx-auto w-full max-w-[760px] px-6 pb-[calc(112px+env(safe-area-inset-bottom))] max-[600px]:px-4 max-[380px]:px-3">
        <header className="flex min-h-[68px] items-center justify-between border-b border-divider max-[600px]:min-h-[62px]">
          <a
            className="inline-flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.5px] text-text no-underline"
            href="#"
            aria-label="Food Track home"
            onClick={(event) => {
              event.preventDefault();
              pushNavigation({ tab: "food", modal: null, meal: null });
            }}
          >
            <span className="shrink-0"><LogoIcon /></span>
            <span>Чук<span className="text-active ">Ченс</span></span>
          </a>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-2 text-[13px] text-muted"><span className="size-1.5 rounded-full bg-deficit" /> On this device</span>
            <button
              className="inline-grid size-10 shrink-0 place-items-center rounded-[11px] border border-divider bg-transparent text-muted transition-colors hover:bg-raised hover:text-text"
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} />
            </button>
            <button
              className="relative inline-grid size-10 shrink-0 place-items-center rounded-[11px] border border-divider bg-transparent text-muted transition-colors hover:bg-raised hover:text-text"
              type="button"
              onClick={() => { setSettingsMessage(""); pushModal("settings"); }}
              aria-label={backupReminderActive ? "Open settings, backup reminder due" : "Open settings"}
            >
              <Icon name="settings" />
              {backupReminderActive && (
                <span
                  aria-hidden="true"
                  className="absolute right-1 top-1 size-2 rounded-full bg-[#A1FF4A] ring-2 ring-surface"
                />
              )}
            </button>
          </div>
        </header>

        {storageError && <div className="my-4 rounded-xl border border-error/25 bg-error/10 px-[15px] py-[13px] text-[15px] text-error" role="alert">{storageError}</div>}

        <section
          className="mt-5 rounded-[17px] border border-divider bg-surface p-[17px] max-[600px]:mt-[15px] max-[600px]:px-[11px] max-[600px]:pt-[14px] max-[600px]:pb-[10px]"
          aria-label="Choose a day"
        >
          <div className="mb-[15px] flex items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <h1 className="m-0 text-[20px] font-semibold tracking-[-0.4px] text-text max-[380px]:text-[16px]">{monthLabel}</h1>
              {!dateIsToday && (
                <button
                  className="inline-flex underline min-h-8 shrink-0 items-center justify-center rounded-lg px-2 text-[13px] font-medium text-muted transition-colors hover:bg-raised hover:text-text"
                  type="button"
                  onClick={() => setSelectedDate(todayKey)}
                >
                  Today
                </button>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                className="inline-grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-text"
                type="button"
                aria-label="Previous week"
                onClick={() => setSelectedDate((current) => offsetDateKey(current, -7))}
              >
                <Icon name="left" size={17} />
              </button>
              <button
                className="inline-grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-text"
                type="button"
                aria-label="Next week"
                onClick={() => setSelectedDate((current) => offsetDateKey(current, 7))}
              >
                <Icon name="right" size={17} />
              </button>
              <button
                className="inline-grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-text"
                type="button"
                aria-label="Choose a date"
                onClick={openDatePicker}
              >
                <Icon name="calendar" size={18} />
              </button>
              <input
                ref={dateInputRef}
                className="sr-only"
                aria-label="Choose a date"
                type="date"
                value={selectedDate}
                onChange={(event) => {
                  if (event.target.value) setSelectedDate(event.target.value);
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {weekDays.map((key) => {
              const isSelected = key === selectedDate;
              return (
                <button
                  type="button"
                  key={key}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedDate(key)}
                  className={`relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-[5px] rounded-xl border border-transparent transition-colors ${isSelected
                    ? "bg-active/50 text-ink font-semibold text-text"
                    : "bg-transparent text-muted hover:bg-raised hover:text-text"
                    }`}
                >
                  <span className="text-[13px] font-medium">{formatDate(key, { weekday: "short" })}</span>
                  <strong className="text-[17px] font-semibold tabular-nums">
                    {formatDate(key, { day: "numeric" })}
                  </strong>
                </button>
              );
            })}
          </div>

        </section>

        {activeTab === "food" && (
          <>
            <section className="mt-4 min-w-0 rounded-[17px] border border-divider bg-surface p-5 max-[600px]:px-[15px] max-[600px]:py-[17px]">
              <div className="grid grid-cols-[minmax(0,1.25fr)_1px_minmax(220px,0.85fr)] items-center gap-5 max-[600px]:grid-cols-1 max-[600px]:gap-4">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="m-0 text-xs font-semibold tracking-[1.25px] text-muted">
                      {dateIsToday ? "TODAY" : "DAILY SUMMARY"}
                    </p>
                    <span
                      title="Intake minus expenditure"
                      className={`rounded-full bg-raised px-3 py-0.5 text-[13px] font-medium tabular-nums ${balance < 0 ? "text-deficit" : balance > 0 ? "text-surplus" : "text-muted"
                        }`}
                    >
                      {balance > 0 ? "+" : balance < 0 ? "−" : ""}
                      {numberFormat.format(Math.abs(balance))} kcal{" "}
                      {balance < 0 ? "deficit" : balance > 0 ? "surplus" : "balanced"}
                    </span>
                  </div>

                  <div className="mt-4 flex items-end justify-between gap-4">
                    <div className="min-w-0">
                      <div className="whitespace-nowrap text-[clamp(30px,5.5vw,40px)] font-semibold leading-none tracking-[-1.1px] text-text tabular-nums max-[380px]:text-[28px]">
                        {numberFormat.format(round(totals.kcal))}
                        <span className="text-[16px] font-medium tracking-[-0.2px] text-muted max-[380px]:text-[14px]">
                          {" "}
                          / {numberFormat.format(target)}
                        </span>
                      </div>
                      <div className="mt-2 text-xs tabular-nums text-muted">
                        {totals.kcal <= target
                          ? `${numberFormat.format(round(target - totals.kcal))} kcal left to goal`
                          : `${numberFormat.format(round(totals.kcal - target))} kcal over goal`}
                      </div>
                    </div>

                    <div className="shrink-0 text-right flex flex-col-reverse gap-2">
                      <span className="block text-[11px] font-medium tracking-[0.8px] text-muted uppercase">
                        Expenditure
                      </span>
                      <strong className="mt-1 block text-[26px] font-semibold leading-none tracking-[-0.6px] text-text tabular-nums max-[380px]:text-[22px]">
                        {numberFormat.format(round(dailyExpenditure))}
                        <span className="ml-1 text-xs font-normal text-muted">kcal</span>
                      </strong>
                    </div>
                  </div>
                </div>

                <div
                  aria-hidden="true"
                  className="h-full min-h-[120px] w-px bg-divider max-[600px]:h-px max-[600px]:min-h-0 max-[600px]:w-full"
                />

                <DailyProgressBars totals={totals} targets={dailyTargets} />
              </div>
            </section>

            <div className="mt-[27px] mb-3 flex items-center justify-between gap-3 max-[600px]:mt-[23px]">
              <div><h2 className="mt-1 mb-0 text-[23px] font-semibold tracking-[-0.5px] text-text">Meals</h2></div>
              <div className="flex items-center gap-2">
                <button
                  className="inline-flex min-h-9 items-center justify-center rounded-[11px] border border-divider bg-transparent px-3 text-[13px] font-medium text-muted transition-colors hover:bg-raised hover:text-text"
                  type="button"
                  aria-label={mealLayout === "list" ? "Switch to row layout" : "Switch to list layout"}
                  aria-pressed={mealLayout === "carousel"}
                  onClick={() => setMealLayout((current) => current === "list" ? "carousel" : "list")}
                >
                  {mealLayout === "list" ? "Row" : "List"}
                </button>
              </div>
            </div>

            <section
              className={mealLayout === "list"
                ? "grid min-w-0 max-w-full grid-cols-1 items-start gap-3"
                : "flex min-w-0 max-w-full snap-x snap-mandatory items-start gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"}
              aria-label="Meals"
            >
              {meals.map((meal) => (
                <article
                  className={`relative min-w-0 mb-2 cursor-pointer rounded-[17px] border border-divider bg-surface p-0 transition-colors hover:border-active/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-active ${mealLayout === "carousel" ? "w-[min(82vw,310px)] shrink-0 snap-start" : ""}`}
                  key={meal.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open ${meal.name} meal`}
                  onClick={() => openMeal(meal.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      openMeal(meal.id);
                    }
                  }}
                >
                  <div className="block w-full min-w-0 p-4 px-5 text-left">
                    <div className="flex min-w-0 items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-col gap-1"><h3 className="m-0 text-[18px] font-semibold text-text max-[600px]:text-[17px]">{meal.name}</h3><span className="text-[13px] text-muted max-[600px]:text-xs">{meal.entries[meal.entries.length - 1]?.addedAt || MEAL_WINDOWS[meal.id]}</span></div>
                      <div className="flex shrink-0 flex-col items-end gap-[3px]"><strong className="text-[15px] font-semibold tabular-nums text-text max-[600px]:text-sm max-[380px]:text-[13px]">{numberFormat.format(round(meal.totals.kcal))} kcal</strong><span className="text-[13px] text-muted max-[600px]:text-xs max-[380px]:text-[11px]">{round(meal.totals.protein)} g protein</span></div>
                    </div>
                    <div className="mt-3 min-w-0 text-[13px] text-muted flex flex-col gap-2">
                      {meal.entries.length ? (
                        meal.entries.map((entry) => <MealEntryChip key={entry.id} name={entry.foodId ? formatFoodLabel(foodById.get(entry.foodId) ?? { name: entry.name }) : entry.name} grams={entry.grams} />)
                      ) : (
                        <span className="meal-card-preview-empty">No foods yet</span>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </section>
          </>
        )}

        {activeTab === "track" && (
          <section className="block">
            <div className="mt-6 mb-3 flex items-end justify-between gap-3">
              <div>
                <p className="m-0 text-xs font-semibold tracking-[1.25px] text-muted">
                  DAILY INPUTS
                </p>
                <h2 className="mt-1 mb-0 text-[24px] font-semibold tracking-[-0.5px] text-text">
                  Track
                </h2>
              </div>
            </div>

            <div className="grid gap-3">
              <article className="min-w-0 rounded-[17px] border border-divider bg-surface p-[18px]">
                <label
                  className="flex items-center justify-between gap-3 text-base font-medium text-text"
                  htmlFor="morning-weight"
                >
                  <span>Body Weight</span>
                  <span className="text-sm font-normal text-muted">kg</span>
                </label>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease body weight by 0.1 kg"
                    disabled={(day.weightKg ?? 0) <= 0}
                    onClick={() => adjustWeight(-0.1)}
                    className="inline-flex h-12 w-[68px] shrink-0 items-center justify-center rounded-[11px] border border-divider bg-raised text-sm font-semibold tabular-nums text-text transition-colors hover:bg-track disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    -0.1
                  </button>
                  <input
                    id="morning-weight"
                    className="h-12 min-w-0 flex-1 rounded-[11px] border border-divider bg-raised px-2 text-center text-[18px] font-medium tabular-nums lining-nums text-text outline-none placeholder:text-muted focus:border-focus"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max={MAX_WEIGHT_KG}
                    step="0.01"
                    value={day.weightKg ?? ""}
                    placeholder="—"
                    onChange={(event) => {
                      const next = clampWeightInput(event.target.value);
                      event.target.value = next === undefined ? "" : normalizeDecimalInput(String(next));
                      updateDay((current) => ({
                        ...current,
                        weightKg: event.target.value === "" ? undefined : next,
                      }));
                    }}
                    onBlur={(event) => {
                      if (event.target.value === "") return;
                      const parsed = clampWeightInput(event.target.value);
                      updateDay((current) => ({
                        ...current,
                        weightKg: parsed === undefined ? undefined : roundWeight(parsed),
                      }));
                    }}
                  />
                  <button
                    type="button"
                    aria-label="Increase body weight by 0.1 kg"
                    disabled={(day.weightKg ?? 0) >= MAX_WEIGHT_KG}
                    onClick={() => adjustWeight(0.1)}
                    className="inline-flex h-12 w-[68px] shrink-0 items-center justify-center rounded-[11px] border border-[#A1FF4A] bg-[#A1FF4A] text-sm font-semibold tabular-nums text-[#17200E] transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    +0.1
                  </button>
                </div>
              </article>

              <article className="min-w-0 rounded-[17px] border border-divider bg-surface p-[18px]">
                <div className="flex items-center justify-between gap-3">
                  <label
                    className="text-base font-medium tracking-[0.8px] text-text"
                    htmlFor="daily-expenditure"
                  >
                    EXPENDITURE <span className="text-sm font-normal text-muted">(kcal)</span>
                  </label>
                  <button
                    type="button"
                    disabled={!hasDailyExpenditureOverride}
                    onClick={() =>
                      updateDay((current) => {
                        const next = { ...current };
                        delete next.expenditureKcal;
                        return next;
                      })
                    }
                    className="min-h-9 rounded-lg border border-divider bg-transparent px-3 text-sm font-medium text-muted transition-colors hover:bg-raised hover:text-text"
                  >
                    Reset
                  </button>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease expenditure by 100 kcal"
                    disabled={dailyExpenditure <= 0}
                    onClick={() => adjustDailyExpenditure(-100)}
                    className="inline-flex h-12 w-[68px] shrink-0 items-center justify-center rounded-[11px] border border-divider bg-raised text-sm font-semibold tabular-nums text-text transition-colors hover:bg-track disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    -100
                  </button>
                  <input
                    id="daily-expenditure"
                    className="h-12 min-w-0 flex-1 rounded-[11px] border border-divider bg-raised px-2 text-center text-[18px] font-medium tabular-nums lining-nums text-text outline-none placeholder:text-muted focus:border-focus"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max={MAX_DAILY_EXPENDITURE}
                    step="1"
                    value={dailyExpenditure}
                    onChange={(event) => {
                      const value = normalizeIntegerInput(event.target.value);
                      const expenditure = value === ""
                        ? 0
                        : Math.min(MAX_DAILY_EXPENDITURE, Number(value));
                      event.target.value = value === "" ? "" : String(expenditure);
                      updateDay((current) => ({
                        ...current,
                        expenditureKcal: expenditure,
                      }));
                    }}
                  />
                  <button
                    type="button"
                    aria-label="Increase expenditure by 100 kcal"
                    disabled={dailyExpenditure >= MAX_DAILY_EXPENDITURE}
                    onClick={() => adjustDailyExpenditure(100)}
                    className="inline-flex h-12 w-[68px] shrink-0 items-center justify-center rounded-[11px] border border-[#A1FF4A] bg-[#A1FF4A] text-sm font-semibold tabular-nums text-[#17200E] transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    +100
                  </button>
                </div>
                <p className="mt-2 mb-0 text-xs tabular-nums text-muted">
                  Default: {numberFormat.format(dataForView?.settings.baseExpenditure ?? 2050)} kcal
                </p>
              </article>
            </div>
          </section>
        )}

        {activeTab === "stats" && (
          <section className="block">
            <div className="mt-6 mb-3 flex items-end justify-between gap-3">
              <div>
                <p className="m-0 text-xs font-semibold tracking-[1.25px] text-muted">
                  RECENT DAYS
                </p>
                <h2 className="mt-1 mb-0 text-[24px] font-semibold tracking-[-0.5px] text-text">
                  Stats
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-2 overflow-hidden rounded-[17px] border border-divider bg-surface">
              <div className="col-span-2 flex items-start justify-between gap-4 border-b border-divider bg-surface px-4 py-4">
                <div className="min-w-0">
                  <span className="block text-xs font-medium tracking-[0.8px] text-muted uppercase">
                    7-day net balance
                  </span>
                  <strong
                    className={`mt-1 block text-[28px] font-semibold tabular-nums lining-nums tracking-[-0.5px] ${currentStats.net < 0 ? "text-deficit" : currentStats.net > 0 ? "text-surplus" : "text-muted"
                      }`}
                  >
                    {currentStats.net > 0 ? "+" : currentStats.net < 0 ? "−" : ""}
                    {numberFormat.format(Math.abs(round(currentStats.net)))}
                    <span className="ml-1 text-sm font-normal text-muted">kcal</span>
                  </strong>
                  <span className="mt-1 block text-xs tabular-nums text-muted">
                    {formatMassDelta(currentStats.net)}{" "}
                    {currentStats.net < 0
                      ? "in deficit"
                      : currentStats.net > 0
                        ? "in surplus"
                        : "balanced"}
                  </span>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium ${currentStats.net < 0
                    ? "border-deficit/25 bg-deficit/10 text-deficit"
                    : currentStats.net > 0
                      ? "border-surplus/25 bg-surplus/10 text-surplus"
                      : "border-divider bg-raised text-muted"
                    }`}
                >
                  {currentStats.net < 0 ? "In deficit" : currentStats.net > 0 ? "In surplus" : "Balanced"}
                </span>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5 border-r border-b border-divider px-4 py-3.5">
                <span className="text-xs text-muted">7-day intake</span>
                <strong className="text-[20px] font-semibold tabular-nums lining-nums tracking-[-0.3px] text-text">
                  {numberFormat.format(round(currentStats.intake))}
                  <small className="text-xs font-normal text-muted"> kcal</small>
                </strong>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5 border-b border-divider px-4 py-3.5">
                <span className="text-xs text-muted">7-day expenditure</span>
                <strong className="text-[20px] font-semibold tabular-nums lining-nums tracking-[-0.3px] text-text">
                  {numberFormat.format(round(currentStats.expenditure))}
                  <small className="text-xs font-normal text-muted"> kcal</small>
                </strong>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5 border-r border-b border-divider px-4 py-3.5">
                <span className="text-xs text-muted">Avg. protein</span>
                <strong className="text-[20px] font-semibold tabular-nums lining-nums tracking-[-0.3px] text-text">
                  {currentStats.days ? round(currentStatsAverageProtein) : "—"}
                  <small className="text-xs font-normal text-muted"> g / day</small>
                </strong>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5 border-b border-divider px-4 py-3.5">
                <span className="text-xs text-muted">Avg. weight</span>
                <strong className="text-[20px] font-semibold tabular-nums lining-nums tracking-[-0.3px] text-text">
                  {currentAverageWeight === null ? "—" : currentAverageWeight.toFixed(2)}
                  <small className="text-xs font-normal text-muted"> kg</small>
                </strong>
              </div>

              <div className="col-span-2 flex items-center justify-between gap-3 px-4 py-3.5">
                <span className="text-xs text-muted">Weight vs previous 7 days</span>
                <strong
                  className={`text-[18px] font-semibold tabular-nums lining-nums ${weightChange !== null && weightChange < 0 ? "text-deficit" : "text-text"
                    }`}
                >
                  {weightChange === null
                    ? "—"
                    : `${weightChange > 0 ? "+" : ""}${weightChange.toFixed(2)} kg`}
                </strong>
              </div>
            </div>

            <WeightTrendCard entries={weightTrendEntries} />

            <section
              className="mt-3 rounded-[17px] border border-divider bg-surface px-4 py-4 max-[600px]:px-3"
              aria-label="Daily intake and expenditure for the last seven days"
            >
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-divider pb-3">
                <h3 className="m-0 text-base font-semibold text-text">Daily totals</h3>
                <div className="flex items-center gap-3 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block size-2 rounded-full bg-chart-in" />
                    In
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block size-2 rounded-full bg-chart-out" />
                    Out
                  </span>
                </div>
              </div>

              <div className="divide-y divide-divider">
                {sevenDayKeys.map((key) => {
                  const log = dataForView.logs[key];
                  const nutrition = mealNutrition(dataForView, foodById, key);
                  const expenditure =
                    log?.expenditureKcal ?? (log ? dataForView.settings.baseExpenditure : 0);
                  const dayBalance = log && nutrition ? round(nutrition.kcal - expenditure) : 0;
                  const isSelectedDay = key === selectedDate;

                  return (
                    <div
                      key={key}
                      className={`grid grid-cols-[minmax(68px,0.75fr)_minmax(0,2fr)_auto] items-center gap-3 px-2 py-3 transition-colors ${isSelectedDay ? "bg-raised rounded-b-lg" : ""
                        }`}
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <strong className="text-sm font-medium text-text">
                          {formatDate(key, { weekday: "short", day: "numeric" })}
                        </strong>
                        {log?.weightKg !== undefined && (
                          <span className="text-xs tabular-nums text-muted">
                            {log.weightKg.toFixed(2)} kg
                          </span>
                        )}
                      </div>

                      <div className="min-w-0">
                        {log && nutrition ? (
                          <>
                            <div
                              className="flex flex-col gap-1"
                              aria-label={`${round(nutrition.kcal)} calories intake and ${round(expenditure)} calories expenditure`}
                            >
                              <span
                                className="block h-[5px] min-w-[4px] rounded-full bg-chart-in transition-[width] duration-200"
                                style={{
                                  width: `${Math.max(4, (nutrition.kcal / maxDailyCalories) * 100)}%`,
                                }}
                              />
                              <span
                                className="block h-[5px] min-w-[4px] rounded-full bg-chart-out transition-[width] duration-200"
                                style={{
                                  width: `${Math.max(4, (expenditure / maxDailyCalories) * 100)}%`,
                                }}
                              />
                            </div>
                            <span className="mt-1.5 block truncate text-xs tabular-nums text-muted">
                              In {numberFormat.format(round(nutrition.kcal))} · Out{" "}
                              {numberFormat.format(round(expenditure))}
                            </span>
                          </>
                        ) : (
                          <span className="block truncate text-xs text-muted">No entry</span>
                        )}
                      </div>

                      <strong
                        className={`text-sm font-semibold tabular-nums lining-nums ${dayBalance < 0 ? "text-deficit" : dayBalance > 0 ? "text-surplus" : "text-muted"
                          }`}
                      >
                        {log && nutrition
                          ? `${dayBalance > 0 ? "+" : dayBalance < 0 ? "−" : ""}${numberFormat.format(Math.abs(dayBalance))}`
                          : "—"}
                      </strong>
                    </div>
                  );
                })}
              </div>
            </section>
          </section>
        )}

        {activeTab === "track" && (
          <footer className="mt-5 text-center text-[13px] text-muted">All entries are saved on this device.</footer>
        )}
      </div>

      <nav
        className="fixed inset-x-0 bottom-0 z-30 flex justify-center gap-1.5 border-t border-divider bg-surface/95 px-4 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] backdrop-blur-xl"
        aria-label="Main tabs"
      >
        {([
          { id: "food", label: "Food", icon: "food" },
          { id: "track", label: "Track", icon: "track" },
          { id: "stats", label: "Stats", icon: "stats" },
        ] as const).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              type="button"
              key={tab.id}
              aria-pressed={isActive}
              onClick={() =>
                pushNavigation({ tab: tab.id, modal: null, meal: null })
              }
              className={`flex min-h-[54px] w-full max-w-[140px] flex-col items-center justify-center gap-1 rounded-xl border border-transparent text-[12px] font-medium transition-colors ${isActive
                ? "bg-active text-ink"
                : "bg-transparent text-muted hover:text-text"
                }`}
            >
              <Icon name={tab.icon} size={20} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {(modal === "meal" || (modal === "new-food" && activeMealData)) && activeMealData && (
        <div ref={viewScrollRef} className={`fixed inset-0 z-40 bg-background px-4 pt-[max(16px,env(safe-area-inset-top))] pb-[max(104px,env(safe-area-inset-bottom))] ${modal === "new-food" ? "overflow-hidden" : "overflow-y-auto"}`}>
          <section
            className="mx-auto flex w-full max-w-[680px] flex-col gap-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="meal-view-title"
          >
            <header className="flex items-start justify-between gap-3 border-b border-divider pb-3.5">
              <div className="min-w-0">
                <p className="m-0 text-xs font-semibold tracking-[1.2px] text-muted">
                  {formatDate(selectedDate, { weekday: "long", month: "short", day: "numeric" })}
                </p>
                <h2
                  id="meal-view-title"
                  className="mt-1 mb-0.5 text-[26px] font-semibold tracking-[-0.5px] text-text"
                >
                  {activeMealData.name}
                </h2>
                <span className="text-sm text-muted">{MEAL_WINDOWS[activeMealData.id]}</span>
              </div>
              <button
                type="button"
                aria-label="Close meal"
                onClick={closeModal}
                className="inline-grid size-10 shrink-0 place-items-center rounded-[11px] border border-divider bg-surface text-muted transition-colors hover:bg-raised hover:text-text"
              >
                <Icon name="close" />
              </button>
            </header>

            <div className="sticky top-[max(8px,env(safe-area-inset-top))] z-30 flex flex-col gap-2.5 rounded-[16px] border border-divider bg-surface px-4 py-3.5 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
              <span className="self-end text-xs text-muted">{activeMealData.entries.length} items</span>
              <DailyProgressBars
                totals={totals}
                targets={dailyTargets}
                mealTotals={activeMealData.totals}
              />
            </div>

            <section className="flex flex-col gap-2.5 rounded-[16px] border border-divider bg-surface p-3.5" aria-label="Add food to meal">
              {selectedFood && (
                <div className="flex flex-col gap-3 rounded-xl border border-[#A1FF4A]/35 bg-raised p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="m-0 text-[11px] font-semibold tracking-[0.8px] text-accent-text uppercase">Live preview</p>
                      <p className="mt-1 mb-0 truncate text-sm font-medium text-text">
                        {formatFoodLabel(foodById.get(selectedFood) ?? { name: "Selected food" })}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Cancel food preview"
                      onClick={() => {
                        setSelectedFood("");
                        setGrams("0");
                      }}
                      className="inline-grid size-9 shrink-0 place-items-center rounded-lg border border-divider bg-surface text-muted transition-colors hover:text-text"
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                  <GramSelector
                    grams={grams}
                    label="selected food"
                    onChange={setGrams}
                  />

                  <div
                    className="rounded-xl border border-divider bg-surface px-3.5 py-2.5"
                    aria-live="polite"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs tabular-nums text-muted">
                        Portion <span className="ml-1">{gramsAmount} g</span>
                      </span>
                      <strong className="text-sm font-semibold tabular-nums text-text">
                        {round(selectedFoodNutrition.kcal)} kcal
                      </strong>
                    </div>
                    <div className="mt-1.5 flex items-center gap-4 text-xs tabular-nums">
                      <span className="inline-flex items-center gap-1.5 text-muted">
                        <span className="size-2 rounded-full bg-protein" />
                        P {round(selectedFoodNutrition.protein)} g
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-muted">
                        <span className="size-2 rounded-full bg-fat" />
                        F {round(selectedFoodNutrition.fat)} g
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-muted">
                        <span className="size-2 rounded-full bg-carbs" />
                        C {round(selectedFoodNutrition.carbs)} g
                      </span>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => addFood(selectedFood, gramsAmount)}
                      disabled={gramsAmount <= 0}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-active px-4 text-sm font-semibold text-ink transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Add {gramsAmount > 0 ? `${gramsAmount} g` : ""} to {activeMealData.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFood("");
                        setGrams("0");
                      }}
                      className="min-h-11 rounded-xl border border-divider bg-surface px-4 text-sm font-medium text-muted transition-colors hover:text-text"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="flex min-w-0 gap-2">
                <label className="sr-only" htmlFor="meal-food-search">
                  Search saved foods
                </label>
                <input
                  id="meal-food-search"
                  type="search"
                  placeholder="Search food..."
                  value={foodSearch}
                  onChange={(event) => {
                    setFoodSearch(event.currentTarget.value);
                    setShowAllFoods(false);
                    setSelectedFood("");
                  }}
                  className="min-h-11 min-w-0 flex-1 rounded-xl border border-divider bg-raised px-3.5 text-[15px] text-text outline-none placeholder:text-muted focus:border-focus"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (showQuickAdd) {
                      setShowQuickAdd(false);
                      resetQuickDraft();
                    } else {
                      openQuickAdd();
                    }
                  }}
                  aria-expanded={showQuickAdd}
                  className="min-h-11 shrink-0 rounded-xl border border-active/40 bg-active/10 px-3 text-sm font-semibold text-accent-text transition-colors hover:bg-active/20"
                >
                  Quick add
                </button>
              </div>

              {showQuickAdd && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    submitQuickAdd();
                  }}
                  className="grid gap-3 rounded-xl border border-[#A1FF4A]/30 bg-raised p-3"
                  aria-label="Quick add food"
                >
                  <div className="grid grid-cols-2 gap-1 rounded-lg border border-divider bg-surface p-1">
                    {([
                      { mode: "per100g", label: "Per 100 g" },
                      { mode: "directTotal", label: "Direct total" },
                    ] as const).map(({ mode, label }) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={quickEntryMode === mode}
                        onClick={() => updateQuickEntryMode(mode)}
                        className={`min-h-6 rounded-md px-2 text-xs font-semibold transition-colors ${quickEntryMode === mode
                            ? "bg-active text-ink"
                            : "text-muted hover:bg-raised hover:text-text"
                          }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted">
                    Name <span className="sr-only">optional</span>
                    <input
                      type="text"
                      value={quickDraft.name}
                      placeholder="Quick item"
                      onChange={(event) => {
                        const name = event.currentTarget.value;
                        setQuickDraft((current) => ({ ...current, name }));
                      }}
                      className="min-h-10 w-full rounded-lg border border-divider bg-surface px-3 text-sm text-text outline-none placeholder:text-muted focus:border-focus"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { field: "protein", label: "Protein", unit: quickEntryMode === "per100g" ? "g / 100 g" : "g total" },
                      { field: "fat", label: "Fat", unit: quickEntryMode === "per100g" ? "g / 100 g" : "g total" },
                      { field: "carbs", label: "Carbs", unit: quickEntryMode === "per100g" ? "g / 100 g" : "g total" },
                      { field: "kcal", label: "Calories", unit: quickEntryMode === "per100g" ? "kcal / 100 g" : "kcal total" },
                    ] as const).map(({ field, label, unit }) => (
                      <label key={field} className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          {field !== "kcal" && (
                            <span
                              className={`size-1.5 rounded-full ${field === "protein" ? "bg-protein" : field === "fat" ? "bg-fat" : "bg-carbs"}`}
                            />
                          )}
                          {label} ({unit})
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={quickDraft[field]}
                          onChange={(event) => {
                            if (field === "kcal") {
                              const kcal = normalizeFoodDraftInput(
                                event.currentTarget.value,
                                "kcal",
                                QUICK_DRAFT_LIMITS[quickEntryMode].kcal,
                              );
                              setQuickKcalManuallyEdited(true);
                              setQuickDraft((current) => ({ ...current, kcal }));
                            } else {
                              updateQuickMacro(field, event.currentTarget.value);
                            }
                          }}
                          onBlur={() => setQuickDraft((current) => ({
                            ...current,
                            [field]: normalizeQuickDraftValue(current[field], field, quickEntryMode),
                          }))}
                          className="min-h-10 w-full rounded-lg border border-divider bg-surface px-3 text-sm tabular-nums text-text outline-none focus:border-focus"
                        />
                      </label>
                    ))}
                    <label className="col-span-2 flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted">
                      Portion weight (g) {quickEntryMode === "per100g" ? "· required" : "· optional"}
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={quickDraft.grams}
                        required={quickEntryMode === "per100g"}
                        onChange={(event) => {
                          const weight = clampGrams(event.currentTarget.value);
                          setQuickDraft((current) => ({ ...current, grams: weight }));
                        }}
                        className="min-h-10 w-full rounded-lg border border-divider bg-surface px-3 text-sm tabular-nums text-text outline-none placeholder:text-muted focus:border-focus"
                        placeholder={quickEntryMode === "directTotal" ? "Optional" : "Enter grams"}
                      />
                    </label>
                  </div>
                  <div
                    className="rounded-xl border border-divider bg-raised px-3.5 py-2.5"
                    aria-live="polite"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs tabular-nums text-muted">
                        {quickEntryMode === "per100g"
                          ? <>Portion <span className="ml-1">{quickPreviewGrams} g</span></>
                          : "Total"}
                      </span>
                      <strong className="text-sm font-semibold tabular-nums text-text">
                        {quickPreview.kcal} kcal
                      </strong>
                    </div>
                    <div className="mt-1.5 flex items-center gap-4 text-xs tabular-nums">
                      <span className="inline-flex items-center gap-1.5 text-muted">
                        <span className="size-2 rounded-full bg-protein" />
                        P {quickPreview.protein} g
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-muted">
                        <span className="size-2 rounded-full bg-fat" />
                        F {quickPreview.fat} g
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-muted">
                        <span className="size-2 rounded-full bg-carbs" />
                        C {quickPreview.carbs} g
                      </span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={quickEntryMode === "per100g" && quickPreviewGrams <= 0}
                      className="inline-flex min-h-10 flex-1 items-center justify-center rounded-lg bg-active px-3 text-sm font-semibold text-ink transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Add to {activeMealData.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickAdd(false);
                        resetQuickDraft();
                      }}
                      className="min-h-10 rounded-lg border border-divider bg-surface px-3 text-sm font-medium text-muted transition-colors hover:text-text"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {foodSearch.trim() === "" && frequentFoods.length > 0 && (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <p className="m-0 px-1 pt-1 text-[11px] font-semibold tracking-[0.8px] text-muted uppercase">
                    Frequent
                  </p>
                  <div className="grid min-w-0 grid-cols-2 gap-1.5">
                    {frequentFoods.map(({ food, grams: commonGrams }) => (
                      <div
                        key={`frequent-${food.id}`}
                        className="flex min-w-0 items-center justify-between rounded-xl border border-divider bg-raised"
                      >
                        <button
                          type="button"
                          onClick={() => addFood(food.id, commonGrams)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-1.5 py-2 pl-2.5 pr-1 text-left"
                        >
                          <span className="truncate text-xs font-medium text-text">
                            {formatFoodLabel(food)}
                          </span>
                          <span className="shrink-0 text-[11px] tabular-nums text-muted">
                            {commonGrams}g
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Choose custom grams for ${formatFoodLabel(food)}`}
                          onClick={() => {
                            setSelectedFood(food.id);
                            setGrams("0");
                          }}
                          className="mr-1 inline-grid size-6 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-text"
                        >
                          <Icon name="edit" size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {foodSearch.trim() === "" && (
                <button
                  type="button"
                  aria-expanded={showAllFoods}
                  aria-controls="meal-all-foods"
                  onClick={() => setShowAllFoods((current) => !current)}
                  className="flex min-h-9 items-center justify-between rounded-lg border border-divider bg-raised px-3 py-2 text-sm font-medium text-text transition-colors hover:bg-track"
                >
                  <span>All foods ({filteredFoods.length})</span>
                  <span className="text-xs text-muted">{showAllFoods ? "Hide" : "Show all"}</span>
                </button>
              )}

              {(foodSearch.trim() !== "" || showAllFoods) && (
                <div
                  id="meal-all-foods"
                  className="grid max-h-[340px] gap-2 overflow-y-auto pr-0.5"
                >
                  {filteredFoods.length === 0 ? (
                    <p className="m-0 px-2 py-4 text-center text-sm text-muted">No foods found</p>
                  ) : (
                    filteredFoods.map((food) => {
                      const isPicked = selectedFood === food.id;
                      return (
                        <div
                          key={food.id}
                          className={`flex w-full min-w-0 items-center gap-2 rounded-xl border p-1 transition-colors ${isPicked
                            ? "border-active/60 bg-active/10 text-text ring-1 ring-active/40"
                            : "border-transparent bg-raised text-text hover:bg-track"
                            }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFood(food.id);
                              setGrams("0");
                              setFoodSearch("");
                              setShowAllFoods(false);
                            }}
                            className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-2 py-1 text-left"
                          >
                            <span className="truncate text-[15px] font-medium text-text">{formatFoodLabel(food)}</span>
                            <span className="text-xs tabular-nums text-muted">
                              {numberFormat.format(food.kcal)} kcal · P {food.protein} · F {food.fat} · C {food.carbs}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Edit ${formatFoodLabel(food)}`}
                            onClick={() => openEditFood(food)}
                            className="inline-grid size-9 shrink-0 place-items-center rounded-lg border border-divider bg-surface text-muted transition-colors hover:text-text"
                          >
                            <Icon name="edit" size={16} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${formatFoodLabel(food)} from library`}
                            onClick={() => deleteFood(food)}
                            className="inline-grid size-9 shrink-0 place-items-center rounded-lg border border-error/20 bg-surface text-error transition-colors hover:bg-error/10"
                          >
                            <Icon name="trash" size={16} />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

            </section>

            <section className="flex flex-col gap-2" aria-label={`${activeMealData.name} logged foods`}>
              <div className="flex items-center justify-between gap-2 px-0.5">
                <h3 className="m-0 text-base font-semibold text-text">Logged</h3>
                <div className="flex items-center gap-2">
                  {activeMealData.entries.length > 0 && (
                    currentMealMatchesDefault ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-accent-text" aria-label="Current items match saved default">
                        <span aria-hidden="true">●</span> Default saved
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!canSaveCurrentMealDefault}
                        onClick={() => saveMealDefault(
                          activeMealData.id,
                          activeMealData.entries.flatMap((entry) =>
                            entry.foodId ? [{ foodId: entry.foodId, grams: entry.grams }] : [],
                          ),
                        )}
                        className="min-h-8 rounded-lg border border-divider bg-transparent px-2.5 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-text disabled:cursor-not-allowed"
                      >
                        {activeMealDefaultItems.length > 0 ? "Update default" : "Save as default"}
                      </button>
                    )
                  )}
                  {activeMealDefaultItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => clearMealDefault(activeMealData.id)}
                      className="min-h-8 rounded-lg border border-divider bg-transparent px-2.5 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-text"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              {activeMealData.entries.length === 0 && hasUsableMealDefault && (
                <button
                  type="button"
                  aria-label={`Add saved default foods to ${activeMealData.name}`}
                  onClick={() => addFoodItems(
                    validDefaultItems.map(({ foodId, grams }) => ({ foodId, grams })),
                    activeMealData.id,
                  )}
                  className="flex min-w-0 flex-col items-start gap-1 rounded-xl border border-[#A1FF4A]/50 bg-active px-3.5 py-3 text-left text-ink transition-colors hover:brightness-105"
                >
                  <strong className="text-sm font-semibold">Add default</strong>
                  <span className="w-full break-words text-xs tabular-nums text-ink/75">
                    {defaultMealPreview} · {round(defaultMealKcal)} kcal
                  </span>
                </button>
              )}
              {activeMealData.entries.length === 0 ? (
                <p className="m-0 rounded-xl border border-dashed border-divider px-4 py-6 text-center text-sm text-muted">
                  Nothing logged yet
                </p>
              ) : (
                <div className="grid gap-1.5">
                  {activeMealData.entries.map((entry) => {
                    const nutrition = calculateEntryNutrition(foodById, entry);
                    const savedFood = entry.foodId ? foodById.get(entry.foodId) : undefined;
                    const foodLabel = savedFood ? formatFoodLabel(savedFood) : entry.name;
                    return (
                      <div
                        key={entry.id}
                        className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-divider bg-surface px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[15px] font-medium text-text">{foodLabel}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-xs tabular-nums text-muted">
                            <span className="font-medium text-text/90">
                              {numberFormat.format(round(nutrition.kcal))} kcal
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="size-1.5 rounded-full bg-protein" />
                              P {round(nutrition.protein)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="size-1.5 rounded-full bg-fat" />
                              F {round(nutrition.fat)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="size-1.5 rounded-full bg-carbs" />
                              C {round(nutrition.carbs)}
                            </span>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {entry.grams > 0 && (
                            <span className="text-xs tabular-nums text-muted">
                              {numberFormat.format(entry.grams)} g
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={`Delete ${foodLabel}`}
                            onClick={() => removeMealEntry(activeMealData.id, entry.id)}
                            className="inline-grid size-8 shrink-0 place-items-center rounded-lg border border-error/20 bg-transparent text-error transition-colors hover:bg-error/10"
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </section>

          <button
            type="button"
            aria-label="Create new food"
            onClick={openNewFood}
            className="fixed right-6 bottom-6 z-50 grid size-14 place-items-center rounded-full bg-active text-ink shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition-transform active:scale-95"
          >
            <Icon name="plus" size={24} />
          </button>
        </div>
      )}

      {modal === "new-food" && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center overflow-y-auto bg-black/65 p-4 backdrop-blur-[3px] min-[700px]:items-center max-[600px]:p-[10px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <section
            className="my-auto w-full max-w-[560px] rounded-[20px] border border-divider bg-surface p-6 shadow-[0_24px_80px_rgba(0,0,0,0.45)] max-[600px]:rounded-[16px_16px_12px_12px] max-[600px]:p-[18px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-food-title"
          >
            <div className="mb-5 flex items-center justify-between gap-4">
              <div>
                <p className="m-0 text-xs font-semibold tracking-[1.25px] text-muted">
                  FOOD LIBRARY
                </p>
                <h2
                  className="mt-1 mb-0 text-[23px] font-semibold tracking-[-0.4px] text-text"
                  id="new-food-title"
                >
                  {editingFood ? "Edit food" : "Create new food"}
                </h2>
              </div>
              <button
                className="inline-grid size-10 shrink-0 place-items-center rounded-[11px] border border-divider bg-transparent text-muted transition-colors hover:bg-raised hover:text-text"
                type="button"
                aria-label="Close dialog"
                onClick={closeModal}
              >
                <Icon name="close" />
              </button>
            </div>

            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const name = String(form.get("name") ?? "").trim();
                const brand = String(form.get("brand") ?? "").trim();
                const numOrZero = (key: FoodDraftField) => {
                  const raw = normalizeFoodDraftValue(String(form.get(key) ?? ""), key);
                  if (!raw) return 0;
                  const val = Number(raw);
                  return Number.isFinite(val) && val >= 0 ? val : 0;
                };
                const protein = numOrZero("protein");
                const fat = numOrZero("fat");
                const carbs = numOrZero("carbs");
                const kcal = numOrZero("kcal");

                if (!name) return;
                const food: Food = editingFood
                  ? {
                    ...editingFood,
                    name,
                    brand: brand || undefined,
                    kcal,
                    protein,
                    fat,
                    carbs,
                  }
                  : {
                    id: makeId(),
                    name,
                    ...(brand ? { brand } : {}),
                    kcal,
                    protein,
                    fat,
                    carbs,
                  };
                updateData((current) => ({
                  ...current,
                  foods: editingFood
                    ? current.foods.map((item) => item.id === editingFood.id ? food : item)
                    : [...current.foods, food],
                }));
                setFoodSearch(editingFood ? "" : formatFoodLabel(food));
                setSelectedFood(editingFood ? editingFood.id : food.id);
                setGrams("0");
                closeModal();
              }}
            >
              <label className="flex min-w-0 flex-col gap-2 text-sm font-medium text-text">
                Food name
                <input
                  className="min-h-11 w-full rounded-[10px] border border-divider bg-raised px-3 text-base text-text outline-none placeholder:text-muted focus:border-focus"
                  name="name"
                  required
                  placeholder="e.g. Greek yogurt"
                  defaultValue={editingFood?.name ?? ""}
                />
              </label>

              <label className="flex min-w-0 flex-col gap-2 text-sm font-medium text-text">
                Brand (optional)
                <input
                  className="min-h-11 w-full rounded-[10px] border border-divider bg-raised px-3 text-base text-text outline-none placeholder:text-muted focus:border-focus"
                  name="brand"
                  placeholder="e.g. Valio or Epica"
                  defaultValue={editingFood?.brand ?? ""}
                />
              </label>

              <p className="m-0 text-[13px] leading-5 text-muted">
                Nutrition per 100 g · empty = 0
              </p>

              <div className="grid grid-cols-3 gap-3 max-[500px]:grid-cols-1">
                {([
                  { fieldName: "protein", label: "Protein (g)" },
                  { fieldName: "fat", label: "Fat (g)" },
                  { fieldName: "carbs", label: "Carbs (g)" },
                ] as const).map(({ fieldName, label }) => (
                  <label
                    className="flex min-w-0 flex-col gap-2 text-sm font-medium text-text"
                    key={fieldName}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span className={`size-1.5 rounded-full ${fieldName === "protein" ? "bg-protein" : fieldName === "fat" ? "bg-fat" : "bg-carbs"}`} />
                      {label}
                    </span>
                    <input
                      className="min-h-11 w-full rounded-[10px] border border-divider bg-raised px-3 text-base text-text outline-none placeholder:text-muted focus:border-focus tabular-nums lining-nums"
                      name={fieldName}
                      type="text"
                      inputMode="decimal"
                      placeholder="0"
                      value={foodDraft[fieldName]}
                      onChange={(event) => {
                        updateFoodMacro(fieldName, event.currentTarget.value);
                      }}
                      onBlur={(event) => {
                        const rawValue = event.currentTarget.value;
                        setFoodDraft((current) => ({
                          ...current,
                          [fieldName]: normalizeFoodDraftValue(
                            normalizeFoodDraftInput(
                              rawValue,
                              fieldName,
                              foodMacroMaxAllowed(current, fieldName),
                            ),
                            fieldName,
                          ),
                        }));
                      }}
                    />
                  </label>
                ))}
              </div>

              <label className="flex min-w-0 flex-col gap-2 text-sm font-medium text-text">
                <span>
                  Calories (kcal){" "}
                  <span className="ml-1 text-xs font-normal text-muted">
                    {newFoodKcalManuallyEdited ? "manual" : "auto: P×4 + F×9 + C×4"}
                  </span>
                </span>
                <input
                  className="min-h-11 w-full rounded-[10px] border border-divider bg-raised px-3 text-base text-text outline-none placeholder:text-muted focus:border-focus tabular-nums lining-nums"
                  name="kcal"
                  type="text"
                  inputMode="decimal"
                  placeholder="0"
                  value={foodDraft.kcal}
                  onChange={(event) => {
                    const value = normalizeFoodDraftInput(event.currentTarget.value, "kcal");
                    setNewFoodKcalManuallyEdited(true);
                    setFoodDraft((current) => ({ ...current, kcal: value }));
                  }}
                  onBlur={(event) => {
                    const value = normalizeFoodDraftValue(event.currentTarget.value, "kcal");
                    setFoodDraft((current) => ({ ...current, kcal: value }));
                  }}
                />
              </label>

              <div className="mt-2 flex justify-end gap-2">
                <button
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-[11px] border border-divider bg-transparent px-[14px] text-sm font-medium text-muted transition-colors hover:bg-raised hover:text-text"
                  type="button"
                  onClick={closeModal}
                >
                  Cancel
                </button>
                <button
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-[11px] border border-[#A1FF4A]/50 bg-active px-4 text-[14px] font-semibold text-ink transition-colors hover:brightness-105"
                  type="submit"
                >
                  {editingFood ? "Save changes" : "Save food"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {modal === "settings" && (
        <div ref={viewScrollRef} className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/65 p-4 backdrop-blur-[3px] min-[700px]:items-center max-[600px]:p-[10px]" onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal(); }}>
          <section className="my-auto w-full max-w-[560px] rounded-[20px] border border-divider bg-surface p-6 shadow-[0_24px_80px_rgba(0,0,0,0.45)] max-[600px]:rounded-[16px_16px_12px_12px] max-[600px]:p-[18px]" role="dialog" aria-modal="true" aria-labelledby="settings-title">
            <div className="mb-5 flex items-center justify-between gap-4"><div><p className="m-0 text-xs font-semibold tracking-[1.25px] text-muted">PREFERENCES</p><h2 className="mt-1 mb-0 text-[23px] font-semibold tracking-[-0.4px] text-text" id="settings-title">Settings & backup</h2></div><button className="inline-grid size-10 shrink-0 place-items-center rounded-[11px] border border-divider bg-transparent text-muted transition-colors hover:bg-raised hover:text-text" type="button" aria-label="Close dialog" onClick={closeModal}><Icon name="close" /></button></div>
            {backupReminderActive && (
              <div className="mb-5 rounded-xl border border-[#A1FF4A]/30 bg-[#A1FF4A]/5 p-4">
                <p className="m-0 text-sm font-semibold text-text">Keep your data safe</p>
                <p className="mt-1 mb-3 text-[13px] leading-5 text-muted">
                  Save a copy of your food and activity log.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    className="inline-flex min-h-10 items-center justify-center rounded-[11px] border border-[#A1FF4A]/50 bg-active px-4 text-sm font-semibold text-ink transition-colors hover:brightness-105"
                    type="button"
                    onClick={shareBackup}
                  >
                    Share backup
                  </button>
                  <button
                    className="inline-flex min-h-10 items-center justify-center rounded-[11px] border border-divider bg-transparent px-3 text-sm font-medium text-muted transition-colors hover:bg-raised hover:text-text"
                    type="button"
                    onClick={() =>
                      setSettingsMessage(
                        snoozeBackupReminder() ?? "Reminder snoozed for 24 hours.",
                      )
                    }
                  >
                    Remind tomorrow
                  </button>
                </div>
              </div>
            )}
            <div className="grid gap-5">
              <div className="grid gap-3 grid-cols-2 max-[500px]:grid-cols-1">
                <label className="flex min-w-0 flex-col gap-2 text-sm font-medium text-text">
                  Default Calorie Goal <span className="text-xs font-normal text-muted">kcal</span>
                  <input
                    className="min-h-11 w-full rounded-[10px] border border-divider bg-raised px-3 text-base text-text outline-none placeholder:text-muted focus:border-focus tabular-nums lining-nums"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    value={dataForView.settings.intakeTarget}
                    onChange={(event) => {
                      const value = normalizeIntegerInput(event.target.value);
                      event.target.value = value;
                      updateSetting("intakeTarget", value === "" ? 0 : Math.max(0, Number(value)));
                    }}
                  />
                </label>
                <label className="flex min-w-0 flex-col gap-2 text-sm font-medium text-text">
                  Default Daily Expenditure <span className="text-xs font-normal text-muted">kcal</span>
                  <input
                    className="min-h-11 w-full rounded-[10px] border border-divider bg-raised px-3 text-base text-text outline-none placeholder:text-muted focus:border-focus tabular-nums lining-nums"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    value={dataForView.settings.baseExpenditure}
                    onChange={(event) => {
                      const value = normalizeIntegerInput(event.target.value);
                      event.target.value = value;
                      updateSetting("baseExpenditure", value === "" ? 0 : Math.max(0, Number(value)));
                    }}
                  />
                </label>
                <label className="flex min-w-0 flex-col gap-2 text-sm font-medium text-text">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-protein" />
                    Protein Target <span className="text-xs font-normal text-muted">g / day</span>
                  </span>
                  <input
                    className="min-h-11 w-full rounded-[10px] border border-divider bg-raised px-3 text-base text-text outline-none placeholder:text-muted focus:border-focus tabular-nums lining-nums"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.1"
                    value={dataForView.settings.proteinTarget}
                    onChange={(event) => {
                      const value = normalizeDecimalInput(event.target.value);
                      event.target.value = value;
                      updateSetting("proteinTarget", value === "" ? 0 : Math.max(0, Number(value)));
                    }}
                  />
                </label>
                <label className="flex min-w-0 flex-col gap-2 text-sm font-medium text-text">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-fat" />
                    Fat Target <span className="text-xs font-normal text-muted">g / day</span>
                  </span>
                  <input
                    className="min-h-11 w-full rounded-[10px] border border-divider bg-raised px-3 text-base text-text outline-none placeholder:text-muted focus:border-focus tabular-nums lining-nums"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.1"
                    value={fatTarget}
                    onChange={(event) => {
                      const value = normalizeDecimalInput(event.target.value);
                      event.target.value = value;
                      updateSetting("fatTarget", value === "" ? 0 : Math.max(0, Number(value)));
                    }}
                  />
                </label>
              </div>
              <p className="m-0 text-xs tabular-nums text-muted">
                Carbs target is calculated from the remaining calories.
              </p>
              <div className="border-t border-divider pt-4"><p className="mb-1 text-[15px] font-medium text-text">Local data</p><p className="m-0 text-[13px] leading-5 text-muted mb-2">Export or restore a JSON backup.</p><div className="flex flex-wrap gap-2"><button className="inline-flex min-h-10 items-center justify-center gap-2 rounded-[11px] border border-transparent bg-raised px-4 text-[14px] font-medium text-text transition-colors hover:bg-track disabled:cursor-not-allowed disabled:opacity-40" type="button" onClick={exportBackup}>Export JSON</button><button className="inline-flex min-h-10 items-center justify-center gap-2 rounded-[11px] border border-divider bg-transparent px-[14px] text-sm font-medium text-muted transition-colors hover:bg-raised hover:text-text disabled:cursor-not-allowed disabled:opacity-40" type="button" onClick={copyBackup}>Copy JSON</button><button className="inline-flex min-h-10 items-center justify-center gap-2 rounded-[11px] border border-divider bg-transparent px-[14px] text-sm font-medium text-muted transition-colors hover:bg-raised hover:text-text disabled:cursor-not-allowed disabled:opacity-40" type="button" onClick={importClipboardBackup}>Import clipboard</button><label className="inline-flex min-h-10 items-center justify-center gap-2 rounded-[11px] border border-divider bg-transparent px-[14px] text-sm font-medium text-muted transition-colors hover:bg-raised hover:text-text disabled:cursor-not-allowed disabled:opacity-40 relative overflow-hidden">Import file<input className="absolute inset-0 h-full w-full cursor-pointer opacity-0" type="file" accept="application/json,.json" onChange={importBackup} /></label></div>{settingsMessage && <p className="mt-3 mb-0 text-sm text-deficit" role="status">{settingsMessage}</p>}</div>
              {recoveryAvailable && (
                <div className="mt-1 flex items-center justify-between gap-4 border-t border-divider pt-4">
                  <div className="min-w-0">
                    <strong className="text-[15px] font-semibold text-text">Reset recovery</strong>
                    <p className="mt-1 mb-0 text-[13px] text-muted">Restore the saved data snapshot from before the first reset.</p>
                  </div>
                  <button
                    className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-[11px] border border-active/40 bg-active/10 px-4 text-sm font-medium text-accent-text transition-colors hover:bg-active/20"
                    type="button"
                    onClick={restoreResetRecovery}
                  >
                    Restore snapshot
                  </button>
                </div>
              )}
              <div className="mt-1 flex items-center justify-between gap-4 border-t border-divider pt-4">
                <div className="min-w-0">
                  <strong className="text-[15px] font-semibold text-text">Reset daily logs</strong>
                  <p className="mt-1 mb-0 text-[13px] text-muted">Clear logged foods, daily expenditure and weight. Saved foods, defaults and settings stay intact.</p>
                </div>
                <button className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-[11px] border border-error/25 bg-error/10 px-4 text-sm font-medium text-error transition-colors hover:bg-error/15" type="button" onClick={resetData}>Reset</button>
              </div>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
