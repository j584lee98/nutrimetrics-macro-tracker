ALTER TABLE "Food" ADD COLUMN "usdaDataType" TEXT;

CREATE TABLE "UserUsdaFood" (
    "userId" TEXT NOT NULL,
    "foodId" TEXT NOT NULL,

    PRIMARY KEY ("userId", "foodId"),
    CONSTRAINT "UserUsdaFood_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UserUsdaFood_foodId_fkey" FOREIGN KEY ("foodId") REFERENCES "Food" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "UserUsdaFood_foodId_idx" ON "UserUsdaFood"("foodId");

INSERT OR IGNORE INTO "UserUsdaFood" ("userId", "foodId")
SELECT "Meal"."userId", "Food"."id"
FROM "MealEntry"
JOIN "Meal" ON "Meal"."id" = "MealEntry"."mealId"
JOIN "Food" ON "Food"."id" = "MealEntry"."foodId"
WHERE "Food"."fdcId" IS NOT NULL AND "Food"."ownerId" IS NULL;
