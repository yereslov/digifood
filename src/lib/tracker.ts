export const STORAGE_KEY = "food-track-data-v1";

export const MEALS = [
  { id: "breakfast", name: "Breakfast", icon: "◒" },
  { id: "lunch", name: "Lunch", icon: "◓" },
  { id: "dinner", name: "Dinner", icon: "◑" },
  { id: "snacks", name: "Snacks", icon: "◔" },
] as const;

export type MealId = (typeof MEALS)[number]["id"];

export type Food = {
  id: string;
  name: string;
  brand?: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
};

export function formatFoodLabel(food: Pick<Food, "name" | "brand">): string {
  const brand = food.brand?.trim();
  return brand ? `${food.name} (${brand})` : food.name;
}

type FoodEntryBase = {
  id: string;
  name: string;
  grams: number;
  addedAt?: string;
};

export type FoodEntry = FoodEntryBase & (
  | { foodId: string; protein?: never; fat?: never; carbs?: never; kcal?: never }
  | {
    foodId?: never;
    protein: number;
    fat: number;
    carbs: number;
    kcal: number;
    nutritionBasis?: "per100g" | "directTotal";
  }
);

export type DefaultMealItem = {
  foodId: string;
  grams: number;
};

export type DayLog = {
  meals: Record<MealId, FoodEntry[]>;
  expenditureKcal?: number;
  weightKg?: number;
};

export type Settings = {
  intakeTarget: number;
  baseExpenditure: number;
  proteinTarget: number;
  fatTarget: number;
};

export type TrackerData = {
  version: 1;
  foods: Food[];
  logs: Record<string, DayLog>;
  settings: Settings;
  defaultMealItems?: Partial<Record<MealId, DefaultMealItem[]>>;
};

type LegacyDayLog = DayLog & {
  waterMl?: number;
  steps?: number;
  workouts?: { id: string; name: string; calories: number }[];
};

type TrackerDataInput = Omit<TrackerData, "settings" | "logs"> & {
  logs: Record<string, LegacyDayLog>;
  settings: Omit<Settings, "fatTarget"> & {
    fatTarget?: number;
    stepRate?: number;
    waterTarget?: number;
  };
};

export const emptyDay = (): DayLog => ({
  meals: { breakfast: [], lunch: [], dinner: [], snacks: [] },
});

export function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function offsetDateKey(key: string, offset: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  date.setDate(date.getDate() + offset);
  return localDateKey(date);
}

export function formatDate(key: string, options: Intl.DateTimeFormatOptions) {
  const [year, month, day] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en", options).format(
    new Date(year, month - 1, day, 12),
  );
}

export function createSeedData(today: string): TrackerData {
  const foods: Food[] = [
    { id: "oats", name: "Rolled oats", kcal: 372, protein: 13.5, fat: 7, carbs: 58 },
    { id: "milk", name: "1.5% milk", kcal: 46, protein: 3.4, fat: 1.5, carbs: 4.8 },
    { id: "whey", name: "Whey protein", kcal: 396, protein: 78, fat: 6, carbs: 8 },
    { id: "chicken", name: "Chicken breast", kcal: 120, protein: 23, fat: 2.6, carbs: 0 },
    { id: "crispbread", name: "Crispbread", kcal: 340, protein: 10, fat: 2, carbs: 68 },
    { id: "cream-cheese", name: "Protein cream cheese", kcal: 155, protein: 12, fat: 8, carbs: 8 },
    { id: "suluguni", name: "Suluguni cheese", kcal: 286, protein: 20, fat: 22, carbs: 0 },
    { id: "cashews", name: "Cashews", kcal: 553, protein: 18, fat: 44, carbs: 30 },
    { id: "curd-snack", name: "Glazed curd snack", kcal: 354, protein: 10, fat: 23, carbs: 27 },
    { id: "pasta", name: "Pasta, dry", kcal: 350, protein: 13, fat: 1.5, carbs: 72 },
  ];

  const settings: Settings = {
    intakeTarget: 1950,
    baseExpenditure: 2050,
    proteinTarget: 150,
    fatTarget: Math.round((1950 * 0.3) / 9),
  };
  const logs: TrackerData["logs"] = {};
  const sampleDays: { weight: number; expenditure: number; meals: [string, number][] }[] = [
    { weight: 72.8, expenditure: 2370, meals: [["oats", 60], ["milk", 200], ["whey", 25], ["chicken", 160], ["pasta", 75], ["crispbread", 30], ["cream-cheese", 40], ["curd-snack", 45]] },
    { weight: 72.6, expenditure: 2443, meals: [["oats", 55], ["milk", 180], ["whey", 25], ["chicken", 150], ["pasta", 80], ["suluguni", 25], ["cashews", 15]] },
    { weight: 72.7, expenditure: 2313, meals: [["oats", 60], ["milk", 200], ["whey", 20], ["chicken", 140], ["pasta", 70], ["crispbread", 25], ["cream-cheese", 35], ["curd-snack", 40]] },
    { weight: 72.4, expenditure: 2701, meals: [["oats", 55], ["milk", 200], ["whey", 25], ["chicken", 170], ["pasta", 75], ["suluguni", 20], ["cashews", 12]] },
    { weight: 72.5, expenditure: 2341, meals: [["oats", 60], ["milk", 180], ["whey", 25], ["chicken", 150], ["pasta", 70], ["crispbread", 30], ["cream-cheese", 35]] },
  ];

  for (let dayOffset = 4; dayOffset >= 0; dayOffset -= 1) {
    const sample = sampleDays[4 - dayOffset];
    const meals = emptyDay().meals;
    sample.meals.forEach(([foodId, grams], index) => {
      const food = foods.find((item) => item.id === foodId);
      if (!food) return;
      const meal = index < 3 ? "breakfast" : index < 5 ? "lunch" : index < 7 ? "snacks" : "dinner";
      meals[meal].push({
        id: `sample-${dayOffset}-${index}`,
        foodId,
        name: food.name,
        grams,
      });
    });
    logs[offsetDateKey(today, -dayOffset)] = {
      ...emptyDay(),
      expenditureKcal: sample.expenditure,
      meals,
      weightKg: sample.weight,
    };
  }

  return { version: 1, foods, logs, settings };
}

export function createEmptyData(): TrackerData {
  return {
    version: 1,
    foods: [],
    logs: {},
    settings: {
      intakeTarget: 0,
      baseExpenditure: 0,
      proteinTarget: 0,
      fatTarget: 0,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isDefaultMealItems(value: unknown): value is NonNullable<TrackerData["defaultMealItems"]> {
  if (!isRecord(value)) return false;
  return Object.entries(value).every(
    ([mealId, items]) =>
      MEALS.some(({ id }) => id === mealId) &&
      Array.isArray(items) &&
      items.every(
        (item) =>
          isRecord(item) &&
          typeof item.foodId === "string" &&
          isNonNegativeNumber(item.grams),
      ),
  );
}

export function isTrackerData(value: unknown): value is TrackerDataInput {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    !Array.isArray(value.foods) ||
    !isRecord(value.logs) ||
    !isRecord(value.settings)
  ) return false;
  const settings = value.settings;
  const logs = value.logs;
  const foodsValid = value.foods.every(
    (food) =>
      isRecord(food) &&
      typeof food.id === "string" &&
      typeof food.name === "string" &&
      (food.brand === undefined || typeof food.brand === "string") &&
      ["kcal", "protein", "fat", "carbs"].every((key) => isNonNegativeNumber(food[key])),
  );
  const settingsValid = ["intakeTarget", "baseExpenditure", "proteinTarget"].every(
    (key) => isNonNegativeNumber(settings[key]),
  ) &&
    (settings.fatTarget === undefined || isNonNegativeNumber(settings.fatTarget)) &&
    (settings.stepRate === undefined || isNonNegativeNumber(settings.stepRate)) &&
    (settings.waterTarget === undefined || isNonNegativeNumber(settings.waterTarget));
  const defaultMealItemsValid =
    value.defaultMealItems === undefined || isDefaultMealItems(value.defaultMealItems);
  const logsValid = Object.values(logs).every((log) => {
    if (!isRecord(log) || !isRecord(log.meals)) return false;
    const meals = log.meals;
    if (log.waterMl !== undefined && !isNonNegativeNumber(log.waterMl)) return false;
    if (log.expenditureKcal !== undefined && !isNonNegativeNumber(log.expenditureKcal)) return false;
    if (log.weightKg !== undefined && !isNonNegativeNumber(log.weightKg)) return false;
    if (log.steps !== undefined && !isNonNegativeNumber(log.steps)) return false;
    if (log.workouts !== undefined && !Array.isArray(log.workouts)) return false;
    const workouts = log.workouts ?? [];
    const mealsValid = MEALS.every(({ id }) =>
      Array.isArray(meals[id]) &&
      (meals[id] as unknown[]).every((entry) => {
        if (
          !isRecord(entry) ||
          typeof entry.id !== "string" ||
          typeof entry.name !== "string" ||
          !isNonNegativeNumber(entry.grams) ||
          (entry.addedAt !== undefined && typeof entry.addedAt !== "string")
        ) return false;

        if (typeof entry.foodId === "string") return entry.nutritionBasis === undefined;
        if (entry.foodId !== undefined) return false;
        return (
          entry.nutritionBasis === undefined ||
          entry.nutritionBasis === "per100g" ||
          entry.nutritionBasis === "directTotal"
        ) &&
          ["kcal", "protein", "fat", "carbs"].every((key) =>
            isNonNegativeNumber(entry[key]),
          );
      }),
    );
    return mealsValid && workouts.every((workout) => isRecord(workout) && typeof workout.id === "string" && typeof workout.name === "string" && isNonNegativeNumber(workout.calories));
  });
  return foodsValid && settingsValid && defaultMealItemsValid && logsValid;
}

export function normalizeTrackerData(value: unknown): TrackerData | null {
  if (!isTrackerData(value)) return null;

  const logs = Object.fromEntries(
    Object.entries(value.logs).map(([key, log]) => {
      const legacyActivity =
        ((log.steps ?? 0) / 1000) * (value.settings.stepRate ?? 38) +
        (log.workouts ?? []).reduce((total, workout) => total + workout.calories, 0);
      return [
        key,
        {
          meals: log.meals,
          ...(
            log.expenditureKcal !== undefined
              ? { expenditureKcal: log.expenditureKcal }
              : legacyActivity > 0
                ? { expenditureKcal: value.settings.baseExpenditure + legacyActivity }
                : {}
          ),
          ...(log.weightKg === undefined ? {} : { weightKg: log.weightKg }),
        },
      ];
    }),
  );

  return {
    version: value.version,
    foods: value.foods,
    logs,
    ...(value.defaultMealItems === undefined ? {} : { defaultMealItems: value.defaultMealItems }),
    settings: {
      intakeTarget: value.settings.intakeTarget,
      baseExpenditure: value.settings.baseExpenditure,
      proteinTarget: value.settings.proteinTarget,
      fatTarget: value.settings.fatTarget ?? Math.round((value.settings.intakeTarget * 0.3) / 9),
    },
  };
}
