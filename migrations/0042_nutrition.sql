-- Food log: calories and macros per meal, daily targets, and the user's own corrected values.
-- Additive only. Numbers are estimates (grams / kcal as whole or one-decimal numbers).
-- Body stats for the TDEE helper are NOT stored: the helper is a stateless calculator.
CREATE TABLE food_log (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  day TEXT NOT NULL,                      -- Asia/Bangkok calendar day
  meal TEXT NOT NULL CHECK (meal IN ('breakfast','lunch','dinner','snack')),
  name TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,            -- number of servings (0.5 = half)
  unit TEXT,                              -- display unit, e.g. จาน / ฟอง
  kcal REAL NOT NULL,                     -- totals for the whole entry (qty already applied)
  protein REAL NOT NULL DEFAULT 0,
  carb REAL NOT NULL DEFAULT 0,
  fat REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL CHECK (source IN ('table','custom','ai','ai_photo','manual')),
  food_key TEXT,                          -- normalised name, used to remember corrections
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX food_log_day ON food_log(user_email, deleted_at, day);

CREATE TABLE food_custom (
  user_email TEXT NOT NULL,
  food_key TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT,
  kcal REAL NOT NULL,                     -- per 1 serving
  protein REAL NOT NULL DEFAULT 0,
  carb REAL NOT NULL DEFAULT 0,
  fat REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_email, food_key)
);

CREATE TABLE nutrition_target (
  user_email TEXT PRIMARY KEY,
  kcal INTEGER NOT NULL,
  protein_pct INTEGER NOT NULL,
  carb_pct INTEGER NOT NULL,
  fat_pct INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
