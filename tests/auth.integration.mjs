import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { decodeQuotedPrintable, startMockSmtp } from "./mock-smtp.mjs";

test("accounts and database-backed sessions work end to end", { timeout: 60000 }, async (t) => {
  const file = join(process.cwd(), "prisma", `auth-test-${randomUUID()}.db`);
  const databaseUrl = `file:${file}`;
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const baseUrl = `http://localhost:${port}`;
  const smtp = await startMockSmtp();
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_URL: baseUrl,
    BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
    USDA_API_KEY: "test-usda-key",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.smtpPort),
    SMTP_SECURE: "false",
    SMTP_USER: "test-user",
    SMTP_PASSWORD: "test-password",
    EMAIL_FROM: "NutriMetrics <test@example.test>",
  };
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  let server;
  let output = "";
  t.after(async () => {
    if (server && server.exitCode === null) {
      server.kill();
      await new Promise((resolve) => server.once("exit", resolve));
    }
    await prisma.$disconnect();
    await smtp.close();
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      if (existsSync(file + suffix)) unlinkSync(file + suffix);
    }
  });

  const migration = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env,
    encoding: "utf8",
  });
  assert.equal(migration.status, 0, `Migration failed: ${migration.stderr}`);

  server = spawn(process.execPath, ["--require", join(process.cwd(), "tests", "mock-usda.cjs"), "node_modules/next/dist/bin/next", "start", "-p", String(port)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });

  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (server.exitCode !== null) break;
    try {
      const response = await fetch(baseUrl);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // The server may not be listening yet.
    }
    await delay(250);
  }
  assert.ok(ready, `Server failed to start: ${output}`);

  async function request(path, { body, cookie, redirect = "follow", method, origin = baseUrl } = {}) {
    const headers = {};
    if (origin !== null) headers.origin = origin;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (cookie) headers.cookie = cookie;
    return fetch(`${baseUrl}${path}`, {
      method: method ?? (body !== undefined ? "POST" : "GET"),
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect,
    });
  }

  const cookieFrom = (response) => response.headers.getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  async function emailUrl(subject, previousCount = 0) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const email = smtp.emails.slice(previousCount).map(decodeQuotedPrintable).find((message) =>
        message.toLowerCase().includes(`subject: ${subject.toLowerCase()}`));
      const url = email?.match(/https?:\/\/[^\s<>]+/)?.[0];
      if (url) return url;
      await delay(50);
    }
    assert.fail(`Timed out waiting for email: ${subject}`);
  }
  async function followEmailLink(url, cookie) {
    const target = new URL(url);
    return request(`${target.pathname}${target.search}`, { cookie, redirect: "manual" });
  }
  const homeHtml = await (await request("/")).text();
  assert.match(homeHtml, /<title>NutriMetrics<\/title>/);
  assert.match(homeHtml, /<span>nutrimetrics<span class="brand-dot">\.<\/span><\/span>/);
  assert.doesNotMatch(homeHtml, /nutrimetrics macro tracker/i);
  for (const path of ["/sign-in", "/sign-up"]) {
    const authHtml = await (await request(path)).text();
    assert.match(authHtml, /Back to NutriMetrics<\/a>/);
    assert.doesNotMatch(authHtml, /NutriMetrics Macro Tracker/i);
  }
  const password = "test-password-12345";
  const signup = await request("/api/auth/sign-up/email", {
    body: { name: "Test User", email: "test@example.com", password },
  });
  const signupBody = await signup.text();
  assert.equal(signup.status, 200, `${signupBody}\n${output}`);
  assert.equal(cookieFrom(signup), "");
  const verificationUrl = await emailUrl("Verify your NutriMetrics email");
  const verified = await followEmailLink(verificationUrl);
  assert.ok(verified.status >= 300 && verified.status < 400,
    `Verification link failed: ${verified.status} ${await verified.text()} (${verificationUrl})`);
  const cookie = cookieFrom(verified);
  assert.ok(cookie);

  const account = await prisma.account.findFirstOrThrow({ where: { providerId: "credential" } });
  assert.ok(account.password && account.password !== password);
  const session = await request("/api/auth/get-session", { cookie });
  assert.equal((await session.json()).user.email, "test@example.com");
  const dashboard = await request("/dashboard", { cookie });
  assert.equal(dashboard.status, 200);
  const dashboardHtml = await dashboard.text();
  assert.match(dashboardHtml, /<span>nutrimetrics<span class="brand-dot">\.<\/span><\/span>/);
  assert.doesNotMatch(dashboardHtml, /nutrimetrics macro tracker/i);
  assert.doesNotMatch(dashboardHtml, /Your plans\./);
  assert.doesNotMatch(dashboardHtml, /Your meals\./);
  assert.doesNotMatch(dashboardHtml, /Explore foods and their reported nutrients/);
  assert.match(dashboardHtml, /href="\/plans"/);
  assert.match(dashboardHtml, /href="\/meals"/);
  assert.match(dashboardHtml, /href="\/custom-foods"/);
  assert.match(dashboardHtml, /href="\/foods"/);
  const foodsPage = await request("/foods", { cookie });
  assert.equal(foodsPage.status, 200);
  const foodsHtml = await foodsPage.text();
  assert.match(foodsHtml, /Explore foods and their reported nutrients/);
  assert.doesNotMatch(foodsHtml, /Your plans\./);
  assert.match(foodsHtml, /href="\/dashboard"/);
  for (const path of ["/plans", "/meals", "/custom-foods", "/custom-foods/new", "/options"]) {
    const response = await request(path, { redirect: "manual" });
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "/sign-in");
  }
  const anonymousFoods = await request("/foods", { redirect: "manual" });
  assert.equal(anonymousFoods.status, 307);
  assert.equal(anonymousFoods.headers.get("location"), "/sign-in");
  assert.equal((await request("/api/foods/search?q=apple")).status, 401);
  assert.equal((await request("/api/foods/search?q=%20", { cookie })).status, 400);
  assert.equal((await request("/api/foods/search?q=apple&page=0", { cookie })).status, 400);
  const search = await request("/api/foods/search?q=apple", { cookie });
  assert.equal(search.status, 200);
  assert.equal(search.headers.get("cache-control"), "no-store");
  const results = await search.json();
  assert.equal(results.totalHits, 21);
  assert.equal(results.foods[0].description, "Test apple");
  assert.deepEqual(results.foods[0].nutrients, [
    { id: 1003, name: "Protein", unit: "G", value: 0.26, derivation: null },
    { id: 1004, name: "Fat", unit: "G", value: 0, derivation: "Calculated from a less than value per serving size measure" },
  ]);
  assert.ok(!JSON.stringify(results).includes("test-usda-key"));
  const secondPage = await request("/api/foods/search?q=apple&page=2", { cookie });
  const secondPageResults = await secondPage.json();
  assert.equal(secondPageResults.currentPage, 2);
  assert.equal(secondPageResults.totalPages, 2);
  assert.equal(secondPageResults.foods[0].description, "Test pear");
  const noResults = await request("/api/foods/search?q=no%20results", { cookie });
  assert.deepEqual((await noResults.json()).foods, []);
  const yogurtQuery = "/api/foods/search?q=greek%20yogurt%20nonfat%20plain";
  const yogurt = await request(yogurtQuery, { cookie });
  assert.equal(yogurt.status, 200);
  assert.equal((await yogurt.json()).totalHits, 130);
  for (const suffix of ["", "&all=1"]) {
    const raw = await (await request(`/api/foods/search?q=RAW%20%2B%20Brocc${suffix}`, { cookie })).json();
    assert.deepEqual(raw.foods.map((food) => food.description), ["Cheese"]);
    const egg = await (await request(`/api/foods/search?q=egg${suffix}`, { cookie })).json();
    assert.deepEqual(egg.foods.map((food) => food.description), ["Cheese"]);
  }
  assert.equal((await request("/api/foods/search?q=rate%20limit", { cookie })).status, 429);
  assert.equal((await request("/api/foods/search?q=page%20error&page=2", { cookie })).status, 429);
  const retryStart = Date.now();
  assert.equal((await request("/api/foods/search?q=retry%20network", { cookie })).status, 200);
  assert.ok(Date.now() - retryStart >= 10000, "DNS retries should allow time for cached failures to clear");
  assert.equal((await request("/api/foods/search?q=retry%20unavailable", { cookie })).status, 200);
  const dnsFailure = await request("/api/foods/search?q=persistent%20network", { cookie });
  assert.equal(dnsFailure.status, 502);
  assert.match((await dnsFailure.json()).error, /DNS/);
  assert.equal((await request("/api/foods/search?q=persistent%20network", { cookie })).status, 200);
  assert.match((await (await request("/api/foods/search?q=bad%20key", { cookie })).json()).error, /API key/);
  assert.equal((await request("/api/foods/search?q=bad%20response", { cookie })).status, 502);
  const anonymous = await request("/dashboard", { redirect: "manual" });
  assert.equal(anonymous.status, 307);
  assert.equal(anonymous.headers.get("location"), "/sign-in");

  const secondSignup = await request("/api/auth/sign-up/email", {
    body: { name: "Second User", email: "second@example.com", password },
  });
  assert.equal(secondSignup.status, 200);
  const secondVerified = await followEmailLink(await emailUrl("Verify your NutriMetrics email", 1));
  const secondCookie = cookieFrom(secondVerified);
  assert.ok(secondCookie);
  for (const [path, label] of [["/meals", "meals"], ["/plans", "plans"], ["/custom-foods", "custom foods"]]) {
    const emptyHtml = await (await request(path, { cookie })).text();
    assert.ok(emptyHtml.includes(`You don&#x27;t have any ${label} yet.`));
    const noMatches = await (await request(`${path}?q=missing`, { cookie })).text();
    assert.ok(noMatches.includes(`No ${label} match your search.`));
  }
  const typesPath = "/api/foods/preferences";
  const allTypes = ["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"];
  assert.equal((await request(typesPath)).status, 401);
  assert.equal((await request(typesPath, { method: "PUT", body: { types: [] } })).status, 401);
  assert.equal((await request(typesPath, { cookie, method: "PUT", origin: "https://evil.example", body: { types: [] } })).status, 403);
  const initialTypes = await request(typesPath, { cookie });
  assert.equal(initialTypes.headers.get("cache-control"), "no-store");
  assert.deepEqual((await initialTypes.json()).types, allTypes);
  for (const types of [["Experimental"], ["Foundation", "Foundation"], ["invalid"], null, "Branded"]) {
    assert.equal((await request(typesPath, { cookie, method: "PUT", body: { types } })).status, 400);
  }
  const selectedTypes = ["SR Legacy", "Branded"];
  const savedTypes = await request(typesPath, { cookie, method: "PUT", body: { types: selectedTypes } });
  assert.equal(savedTypes.status, 200);
  assert.equal(savedTypes.headers.get("cache-control"), "no-store");
  assert.deepEqual((await (await request(typesPath, { cookie })).json()).types, selectedTypes);
  assert.equal((await (await request(yogurtQuery, { cookie })).json()).totalHits, 128);
  assert.deepEqual((await (await request(typesPath, { cookie: secondCookie })).json()).types, allTypes);
  for (const path of ["/options", "/meals/new", "/foods"]) {
    const html = (await (await request(path, { cookie })).text()).replaceAll("<!-- -->", "");
    assert.match(html, /<input type="checkbox"\/>Foundation/);
    assert.match(html, /<input type="checkbox" checked=""\/>SR Legacy/);
    assert.match(html, /<input type="checkbox" checked=""\/>Branded/);
    assert.doesNotMatch(html, /Experimental/);
  }
  for (const path of ["/api/foods/search?q=filter%20check", "/api/foods/search?q=filter%20check&all=1&page=2"]) {
    const filtered = await (await request(path, { cookie })).json();
    assert.deepEqual(filtered.foods.map((food) => food.dataType), selectedTypes);
  }
  assert.deepEqual((await (await request("/api/foods/search?q=filter%20check", { cookie: secondCookie })).json()).foods.map((food) => food.dataType), allTypes);
  assert.equal((await request(typesPath, { cookie, method: "PUT", body: { types: [] } })).status, 200);
  const none = await request("/api/foods/search?q=rate%20limit", { cookie });
  assert.equal(none.status, 200);
  assert.deepEqual((await none.json()).foods, []);
  assert.deepEqual((await (await request(typesPath, { cookie })).json()).types, []);
  assert.equal((await request(typesPath, { cookie, method: "PUT", body: { types: allTypes } })).status, 200);
  const options = await request("/options", { cookie });
  assert.equal(options.status, 200);
  const optionsHtml = (await options.text()).replaceAll("<!-- -->", "");
  assert.match(optionsHtml, /Vitamin C/);
  assert.match(optionsHtml, /Fiber \(g\)/);
  assert.match(optionsHtml, /Saturated Fat \(g\)/);
  assert.match(optionsHtml, /Vitamin E \(mg\)/);
  const groups = [...optionsHtml.matchAll(/<fieldset class="nutrient-group"><legend>([^<]+)<\/legend>(.*?)<\/fieldset>/g)];
  assert.deepEqual(groups.map((group) => group[1]), ["Macros", "Vitamins", "Minerals"]);
  assert.match(groups[0][2], /Protein \(g\)/);
  assert.match(groups[0][2], /Fiber \(g\)/);
  assert.match(groups[1][2], /Vitamin C \(mg\)/);
  assert.match(groups[2][2], /Calcium \(mg\)/);
  assert.doesNotMatch(optionsHtml, /Fatty acids, total saturated|Fiber, total dietary|Vitamin E, added|Serine|Cryptoxanthin/);
  assert.match(optionsHtml, /href="\/options"/);
  assert.equal((await request("/api/options", { method: "PUT", body: { nutrientIds: [] } })).status, 401);
  assert.equal((await request("/api/options", { cookie, origin: "https://evil.example", method: "PUT", body: { nutrientIds: [] } })).status, 403);
  for (const nutrientIds of [[1003, 1003], [999999], ["1003"], [0]]) {
    assert.equal((await request("/api/options", { cookie, method: "PUT", body: { nutrientIds } })).status, 400);
  }
  assert.equal((await request("/api/meal-plans")).status, 401);
  assert.equal((await request("/api/meal-plans", { body: { name: "Plan" } })).status, 401);
  assert.equal((await request("/api/meal-plans", { cookie, origin: "https://evil.example", body: { name: "Plan" } })).status, 403);
  assert.equal((await request("/api/meal-plans", { cookie, origin: null, body: { name: "Plan" } })).status, 403);
  assert.equal((await request("/api/meal-plans", { cookie, body: { name: "   " } })).status, 400);
  assert.equal((await request("/api/meal-plans", { cookie, body: { name: "a".repeat(101) } })).status, 400);
  assert.equal((await request("/api/meal-plans", { cookie, body: { name: "Empty", mealIds: [] } })).status, 400);
  const mealsPath = "/api/meals";
  assert.equal((await request("/api/foods/import", { body: { fdcId: 123 } })).status, 401);
  assert.equal((await request("/api/foods/import", { cookie, origin: "https://evil.example", body: { fdcId: 123 } })).status, 403);
  const retriedImport = await request("/api/foods/import", { cookie, body: { fdcId: 909 } });
  assert.equal(retriedImport.status, 200);
  assert.equal((await retriedImport.json()).fdcId, 909);
  const imported = await request("/api/foods/import", { cookie, body: { fdcId: 123 } });
  assert.equal(imported.status, 200);
  const apple = await imported.json();
  assert.equal(apple.basis, "g");
  assert.deepEqual(apple.portions, [{ label: "1 apple (150 g)", basis: "g", amount: 150 }]);
  assert.equal(apple.nutrients.find((n) => n.id === 1004).derivation, "Calculated from a less than value");
  assert.equal((await (await request("/api/foods/import", { cookie, body: { fdcId: 123 } })).json()).id, apple.id);
  const drink = await (await request("/api/foods/import", { cookie, body: { fdcId: 456 } })).json();
  assert.equal(drink.basis, "ml");
  assert.equal(drink.portions[0].amount, 250);
  const unknown = await (await request("/api/foods/import", { cookie, body: { fdcId: 789 } })).json();
  assert.equal(unknown.basis, "unknown");
  assert.equal((await request("/api/foods/import", { cookie, body: { fdcId: 999 } })).status, 404);

  const cachedPath = "/api/foods/cached?q=test";
  assert.equal((await request(cachedPath)).status, 401);
  assert.equal((await request("/api/foods/cached?q=%20", { cookie })).status, 400);
  assert.equal((await request("/api/foods/cached?q=test&page=0", { cookie })).status, 400);
  const cachedResponse = await request(cachedPath, { cookie });
  assert.equal(cachedResponse.headers.get("cache-control"), "no-store");
  const cached = await cachedResponse.json();
  assert.deepEqual(cached.foods.map(({ food }) => food.name), ["Test apple", "Test drink"]);
  assert.deepEqual(cached.foods.map(({ dataType }) => dataType), ["Foundation", "Branded"]);
  assert.equal(cached.foods[0].food.nutrients.find((nutrient) => nutrient.id === 1003).value, 2);
  assert.ok(!Number.isNaN(Date.parse(cached.foods[0].cachedAt)));
  assert.deepEqual((await (await request("/api/foods/cached?q=APPLE%20TEST", { cookie })).json()).foods.map(({ food }) => food.name), ["Test apple"]);
  const liveFailure = await request("/api/foods/search?q=test%20apple", { cookie });
  assert.equal(liveFailure.status, 429);
  assert.match((await liveFailure.json()).error, /limit/i);
  assert.equal((await (await request("/api/foods/cached?q=test%20apple", { cookie })).json()).foods[0].food.id, apple.id);
  assert.deepEqual((await (await request(cachedPath, { cookie: secondCookie })).json()).foods, []);
  await prisma.food.update({ where: { id: drink.id }, data: { usdaDataType: null } });
  assert.equal((await request(typesPath, { cookie, method: "PUT", body: { types: ["SR Legacy"] } })).status, 200);
  const unknownType = await (await request(cachedPath, { cookie })).json();
  assert.deepEqual(unknownType.foods.map(({ food, dataType }) => ({ name: food.name, dataType })), [{ name: "Test drink", dataType: null }]);
  assert.equal((await request(typesPath, { cookie, method: "PUT", body: { types: [] } })).status, 200);
  assert.deepEqual((await (await request(cachedPath, { cookie })).json()).foods, []);
  assert.equal((await request(typesPath, { cookie, method: "PUT", body: { types: allTypes } })).status, 200);
  assert.equal((await request("/api/foods/import", { cookie: secondCookie, body: { fdcId: 123 } })).status, 200);
  assert.deepEqual((await (await request(cachedPath, { cookie: secondCookie })).json()).foods.map(({ food }) => food.name), ["Test apple"]);
  const cachedUser = await prisma.user.findUniqueOrThrow({ where: { email: "test@example.com" } });
  for (let index = 0; index < 21; index++) {
    await prisma.food.create({ data: {
      name: `Paging USDA ${String(index).padStart(2, "0")}`, fdcId: 9000000 + index,
      usdaDataType: "Foundation", savedBy: { create: { userId: cachedUser.id } },
    } });
  }
  const firstCachedPage = await (await request("/api/foods/cached?q=paging", { cookie })).json();
  const secondCachedPage = await (await request("/api/foods/cached?q=paging&page=2", { cookie })).json();
  assert.equal(firstCachedPage.foods.length, 20);
  assert.equal(firstCachedPage.hasMore, true);
  assert.equal(secondCachedPage.foods.length, 1);
  assert.equal(secondCachedPage.hasMore, false);
  await prisma.food.deleteMany({ where: { fdcId: { gte: 9000000, lte: 9000020 } } });

  const zeroDrink = { foodId: drink.id, quantity: 0, unitLabel: "ml", basisPerUnit: 1, basis: "ml" };
  const appleEntry = { foodId: apple.id, quantity: 100, unitLabel: "g", basisPerUnit: 1, basis: "g" };
  const createTestMeal = async (name, entries) => {
    const response = await request(mealsPath, { cookie, body: { name, entries } });
    assert.equal(response.status, 201);
    return response.json();
  };
  const refreshPath = "/api/foods/import";
  const refreshInput = { fdcId: 124, refresh: true };
  assert.equal((await request(refreshPath, { body: refreshInput })).status, 401);
  assert.equal((await request(refreshPath, { cookie, origin: "https://evil.example", body: refreshInput })).status, 403);
  assert.equal((await request(refreshPath, { cookie, body: { fdcId: 124, refresh: "yes" } })).status, 400);
  assert.equal((await request(refreshPath, { cookie, body: refreshInput })).status, 404);
  const refreshFood = await (await request(refreshPath, { cookie, body: { fdcId: 124 } })).json();
  assert.equal(refreshFood.nutrients.find(({ id }) => id === 1003).value, 2);
  assert.ok(!Number.isNaN(Date.parse((await (await request("/api/foods/cached?q=refreshable", { cookie })).json()).foods[0].lastFetchedAt)));
  assert.equal((await request(refreshPath, { cookie: secondCookie, body: refreshInput })).status, 404);
  await prisma.food.update({ where: { id: refreshFood.id }, data: { usdaFetchedAt: null } });
  let freshness = (await (await request("/api/foods/cached?q=refreshable", { cookie })).json()).foods[0];
  assert.equal(freshness.lastFetchedAt, null);
  assert.ok(!Number.isNaN(Date.parse(freshness.cachedAt)));
  const refreshMeal = await createTestMeal("Refresh snapshot meal", [{
    foodId: refreshFood.id, quantity: 100, unitLabel: "g", basisPerUnit: 1, basis: "g",
  }]);
  const refreshLog = await (await request("/api/daily-log", { cookie, body: {
    date: "2024-01-03", kind: "meal", id: refreshMeal.id, servings: 1,
  } })).json();
  const beforeRefreshLog = (await (await request("/api/daily-log?date=2024-01-03", { cookie })).json()).items;
  await prisma.foodNutrientOverride.create({ data: {
    userId: cachedUser.id, foodId: refreshFood.id, nutrientId: 1003, per100Unit: 42,
  } });
  assert.equal((await request(refreshPath, { cookie: secondCookie, body: { fdcId: 124 } })).status, 200);
  const refreshed = await request(refreshPath, { cookie, body: refreshInput });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.headers.get("cache-control"), "no-store");
  const refreshedFood = await refreshed.json();
  assert.equal(refreshedFood.id, refreshFood.id);
  assert.equal(refreshedFood.nutrients.find(({ id }) => id === 1003).value, 7);
  assert.equal(refreshedFood.nutrients.find(({ id }) => id === 1005), undefined);
  assert.equal(refreshedFood.nutrients.find(({ id }) => id === 1004).value, 1);
  freshness = (await (await request("/api/foods/cached?q=refreshable", { cookie: secondCookie })).json()).foods[0];
  assert.ok(!Number.isNaN(Date.parse(freshness.lastFetchedAt)));
  assert.equal(freshness.food.nutrients.find(({ id }) => id === 1003).value, 7);
  const refreshExport = await (await request("/api/account/export", { cookie })).json();
  assert.equal(refreshExport.savedUsdaFoods.find(({ id }) => id === refreshFood.id).lastFetchedAt, freshness.lastFetchedAt);
  assert.equal(refreshExport.meals.find(({ id }) => id === refreshMeal.id).entries[0].food.nutrients.find(({ id }) => id === 1003).value, 7);
  assert.deepEqual((await (await request("/api/daily-log?date=2024-01-03", { cookie })).json()).items, beforeRefreshLog);
  assert.equal((await prisma.foodNutrientOverride.findUniqueOrThrow({
    where: { userId_foodId_nutrientId: { userId: cachedUser.id, foodId: refreshFood.id, nutrientId: 1003 } },
  })).per100Unit, 42);
  const failedFood = await (await request(refreshPath, { cookie, body: { fdcId: 125 } })).json();
  const failedBefore = await prisma.food.findUniqueOrThrow({ where: { id: failedFood.id }, include: { nutrients: true } });
  assert.equal((await request(refreshPath, { cookie, body: { fdcId: 125, refresh: true } })).status, 404);
  assert.deepEqual(await prisma.food.findUniqueOrThrow({ where: { id: failedFood.id }, include: { nutrients: true } }), failedBefore);
  const changingFood = await (await request(refreshPath, { cookie, body: { fdcId: 126 } })).json();
  const basisMeal = await createTestMeal("Basis conflict meal", [{
    foodId: changingFood.id, quantity: 100, unitLabel: "g", basisPerUnit: 1, basis: "g",
  }]);
  const basisBefore = await prisma.food.findUniqueOrThrow({ where: { id: changingFood.id }, include: { nutrients: true } });
  const blockedRefresh = await request(refreshPath, { cookie, body: { fdcId: 126, refresh: true } });
  assert.equal(blockedRefresh.status, 409);
  assert.match((await blockedRefresh.json()).error, /basis/i);
  assert.deepEqual(await prisma.food.findUniqueOrThrow({ where: { id: changingFood.id }, include: { nutrients: true } }), basisBefore);
  assert.equal((await request(`/api/meals/${basisMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await (await request(refreshPath, { cookie, body: { fdcId: 126, refresh: true } })).json()).basis, "ml");
  assert.equal((await request(`/api/meals/${refreshMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/daily-log/${refreshLog.id}`, { cookie, method: "DELETE" })).status, 204);
  await prisma.foodNutrientOverride.deleteMany({ where: { foodId: refreshFood.id } });
  await prisma.food.deleteMany({ where: { id: { in: [refreshFood.id, failedFood.id, changingFood.id] } } });
  const zeroMeal = await createTestMeal("Zero quantity meal", [zeroDrink]);
  const mixedMeal = await createTestMeal("Mixed quantity meal", [appleEntry, zeroDrink]);
  const partialMeal = await createTestMeal("Missing nutrient meal", [
    { ...appleEntry, quantity: 0 }, { ...zeroDrink, quantity: 100 },
  ]);
  const missingMeal = await createTestMeal("Unavailable nutrient meal", [{ ...zeroDrink, quantity: 100 }]);
  const mealCards = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  const card = (html, name) => {
    const result = html.match(new RegExp(`<article class="plan-card"[^>]*>(?:(?!<\\/article>).)*<h2>${name}<\\/h2>.*?<\\/article>`))?.[0];
    assert.ok(result, `Could not find ${name}`);
    return result;
  };
  assert.match(card(mealCards, "Zero quantity meal"), /<dt>Fat \(g\)<\/dt><dd>0\.0<\/dd>/);
  assert.match(card(mealCards, "Mixed quantity meal"), /<dt>Fat \(g\)<\/dt><dd>0\.0<\/dd>/);
  assert.match(card(mealCards, "Missing nutrient meal"), /<dt>Fat \(g\)<\/dt><dd>0\.0 \(partial\)<\/dd>/);
  assert.match(card(mealCards, "Unavailable nutrient meal"), /<dt>Fat \(g\)<\/dt><dd>—<\/dd>/);
  const zeroEditor = (await (await request(`/meals/${zeroMeal.id}/edit`, { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(zeroEditor, /<th scope="row">Total<\/th><td><\/td><td>0\.0<\/td><td>0\.0<\/td><td>0\.0<\/td><td>0\.0<\/td>/);
  const mixedEditor = (await (await request(`/meals/${mixedMeal.id}/edit`, { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(mixedEditor, /<th scope="row">Total<\/th><td><\/td><td>0\.0 \(partial\)<\/td><td>2\.0<\/td><td>0\.0 \(partial\)<\/td><td>0\.0<\/td>/);
  const zeroPlanResponse = await request("/api/meal-plans", { cookie, body: {
    name: "Zero quantity plan", meals: [{ mealId: mixedMeal.id, quantity: 2 }],
  } });
  assert.equal(zeroPlanResponse.status, 201);
  const zeroPlan = await zeroPlanResponse.json();
  const planCards = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(card(planCards, "Zero quantity plan"), /<dt>Fat \(g\)<\/dt><dd>0\.0<\/dd>/);

  assert.ok(card(mealCards, "Mixed quantity meal").includes(`/meals/new?copy=${mixedMeal.id}`));
  assert.ok(card(planCards, "Zero quantity plan").includes(`/plans/new?copy=${zeroPlan.id}`));
  for (const [path, id] of [["/meals/new", mixedMeal.id], ["/plans/new", zeroPlan.id]]) {
    assert.equal((await request(`${path}?copy=${id}`, { redirect: "manual" })).status, 307);
    assert.equal((await request(`${path}?copy=${id}`, { cookie: secondCookie })).status, 404);
    for (const query of ["?copy=missing", "?copy=", "?copy=one&copy=two"]) {
      assert.equal((await request(`${path}${query}`, { cookie })).status, 404);
    }
  }
  const mealCopy = (await (await request(`/meals/new?copy=${mixedMeal.id}`, { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(mealCopy, /Duplicate your meal\./);
  assert.match(mealCopy, /value="Mixed quantity meal \(copy\)"/);
  assert.match(mealCopy, /Test apple/);
  assert.match(mealCopy, /Test drink/);
  assert.match(mealCopy, /Saving creates a new meal without changing the original/);
  const planCopy = (await (await request(`/plans/new?copy=${zeroPlan.id}`, { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(planCopy, /Duplicate your plan\./);
  assert.match(planCopy, /value="Zero quantity plan \(copy\)"/);
  assert.match(planCopy, /Servings of Mixed quantity meal[^>]*value="2\.0"/);
  assert.match(planCopy, /Both plans use the same reusable meals/);
  assert.equal(await prisma.meal.count({ where: { userId: cachedUser.id } }), 4);
  assert.equal(await prisma.mealPlan.count({ where: { userId: cachedUser.id } }), 1);
  const existingCopy = await createTestMeal("Mixed quantity meal (copy)", [appleEntry]);
  const nextCopy = await (await request(`/meals/new?copy=${mixedMeal.id}`, { cookie })).text();
  assert.match(nextCopy, /value="Mixed quantity meal \(copy 2\)"/);
  const longName = `${"a".repeat(92)}😀${"b".repeat(6)}`;
  const longMeal = await createTestMeal(longName, []);
  const longCopy = await (await request(`/meals/new?copy=${longMeal.id}`, { cookie })).text();
  assert.ok(longCopy.includes(`value="${"a".repeat(92)} (copy)"`));
  const preciseServings = 1.2345678901234567;
  const originalPlanResponse = await request("/api/meal-plans", { cookie, body: {
    name: "Precision copy plan", meals: [{ mealId: mixedMeal.id, quantity: preciseServings }, { mealId: zeroMeal.id, quantity: 0.5 }],
  } });
  assert.equal(originalPlanResponse.status, 201);
  const originalPlan = await originalPlanResponse.json();
  const rawPlanMeals = async (id) => prisma.$queryRaw`SELECT "mealId", "quantity" FROM "MealPlanMeal" WHERE "mealPlanId" = ${id} ORDER BY "position"`;
  const originalPlanMeals = await rawPlanMeals(originalPlan.id);
  assert.deepEqual(originalPlanMeals, [{ mealId: mixedMeal.id, quantity: preciseServings }, { mealId: zeroMeal.id, quantity: 0.5 }]);
  for (const url of [`/plans/new?copy=${originalPlan.id}`, `/plans/${originalPlan.id}/edit`]) {
    assert.ok((await (await request(url, { cookie })).text()).includes(String(preciseServings)));
  }
  const savedCopyResponse = await request("/api/meal-plans", { cookie, body: { name: "Precision copy plan (copy)", meals: originalPlanMeals } });
  assert.equal(savedCopyResponse.status, 201);
  const savedCopy = await savedCopyResponse.json();
  assert.deepEqual(await rawPlanMeals(savedCopy.id), originalPlanMeals);
  assert.equal((await request(`/api/meal-plans/${savedCopy.id}`, { cookie, method: "PUT", body: {
    name: "Changed copy", meals: [{ mealId: mixedMeal.id, quantity: preciseServings }, { mealId: zeroMeal.id, quantity: 2 }],
  } })).status, 200);
  assert.deepEqual(await rawPlanMeals(originalPlan.id), originalPlanMeals);
  assert.deepEqual(await rawPlanMeals(savedCopy.id), [{ mealId: mixedMeal.id, quantity: preciseServings }, { mealId: zeroMeal.id, quantity: 2 }]);
  for (const id of [savedCopy.id, originalPlan.id]) {
    assert.equal((await request(`/api/meal-plans/${id}`, { cookie, method: "DELETE" })).status, 204);
  }
  for (const item of [existingCopy, longMeal]) {
    assert.equal((await request(`/api/meals/${item.id}`, { cookie, method: "DELETE" })).status, 204);
  }
  assert.equal((await request(`/api/meal-plans/${zeroPlan.id}`, { cookie, method: "DELETE" })).status, 204);
  for (const testMeal of [zeroMeal, mixedMeal, partialMeal, missingMeal]) {
    assert.equal((await request(`/api/meals/${testMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  }

  const maxAmount = Number.MAX_VALUE;
  const extremeEntry = { ...appleEntry, quantity: maxAmount, basisPerUnit: 1 };
  const finiteExtreme = await createTestMeal("Finite extreme", [extremeEntry]);
  const overflowingEntry = await createTestMeal("Overflowing entry", [{ ...extremeEntry, basisPerUnit: 100 }, zeroDrink]);
  const overflowingPartial = await createTestMeal("Overflowing partial", [
    { ...extremeEntry, basisPerUnit: 1000 }, { ...zeroDrink, quantity: 100 },
  ]);
  const halfMaxEntry = { ...extremeEntry, quantity: maxAmount / 2, basisPerUnit: 100 };
  const overflowingSum = await createTestMeal("Overflowing sum", [halfMaxEntry, halfMaxEntry]);
  const preciseAmounts = async (mealId) => (await prisma.$queryRaw`SELECT "quantity", "basisPerUnit" FROM "MealEntry" WHERE "mealId" = ${mealId}`)[0];
  const savedExtreme = await preciseAmounts(finiteExtreme.id);
  assert.equal(savedExtreme.quantity, maxAmount);
  const extremeLogResponse = await request("/api/daily-log", { cookie, body: {
    date: "2024-01-01", kind: "meal", id: finiteExtreme.id, servings: 1,
  } });
  assert.equal(extremeLogResponse.status, 201);
  const extremeLogId = (await extremeLogResponse.json()).id;
  const extremeLog = await (await request("/api/daily-log?date=2024-01-01", { cookie })).json();
  assert.equal(extremeLog.items[0].snapshot.meal.entries[0].quantity, maxAmount);
  assert.equal((await request(`/api/daily-log/${extremeLogId}`, { cookie, method: "DELETE" })).status, 204);
  const preciseEntry = { ...appleEntry, quantity: 1.2345678901234567, basisPerUnit: maxAmount };
  const precisionMeal = await createTestMeal("Precision meal", [preciseEntry]);
  let savedPrecision = await preciseAmounts(precisionMeal.id);
  assert.equal(savedPrecision.quantity, preciseEntry.quantity);
  assert.equal(savedPrecision.basisPerUnit, maxAmount);
  const updatedPrecision = { ...preciseEntry, quantity: Number.MIN_VALUE, basisPerUnit: 1.2345678901234567 };
  assert.equal((await request(`/api/meals/${precisionMeal.id}`, { cookie, method: "PUT", body: { name: "Precision meal", entries: [updatedPrecision] } })).status, 200);
  savedPrecision = await preciseAmounts(precisionMeal.id);
  assert.equal(savedPrecision.quantity, updatedPrecision.quantity);
  assert.equal(savedPrecision.basisPerUnit, updatedPrecision.basisPerUnit);
  const precisionCopy = await (await request(`/meals/new?copy=${precisionMeal.id}`, { cookie })).text();
  assert.ok(precisionCopy.includes(String(updatedPrecision.quantity)));
  assert.ok(precisionCopy.includes(String(updatedPrecision.basisPerUnit)));

  const libraryOtherUser = await prisma.user.findUniqueOrThrow({ where: { email: "second@example.com" } });
  const names = Array.from({ length: 21 }, (_, index) => `Library Check ${String(index).padStart(2, "0")}`);
  await prisma.meal.createMany({ data: names.map((name, index) => ({
    id: `library-meal-${index}`, name, nameKey: name.toLowerCase(), userId: cachedUser.id,
  })) });
  await prisma.food.createMany({ data: names.map((name, index) => ({
    id: `library-food-${index}`, name, ownerId: cachedUser.id, nutrientBasis: "g", defaultAmount: 100, defaultUnit: "g",
  })) });
  await prisma.mealPlan.createMany({ data: names.map((name, index) => ({
    id: `library-plan-${index}`, name, userId: cachedUser.id, createdAt: new Date(Date.UTC(2020, 0, index + 1)),
  })) });
  await prisma.meal.create({ data: { id: "library-private-meal", name: "Library Check Private", nameKey: "library check private", userId: libraryOtherUser.id } });
  await prisma.food.create({ data: { id: "library-private-food", name: "Library Check Private", ownerId: libraryOtherUser.id } });
  await prisma.mealPlan.create({ data: { id: "library-private-plan", name: "Library Check Private", userId: libraryOtherUser.id } });
  await prisma.$executeRaw`
    INSERT INTO "MealEntry" ("id", "mealId", "foodId", "quantity", "unitLabel", "basisPerUnit", "basis", "position")
    SELECT 'library-precision-entry', 'library-meal-20', "foodId", "quantity", "unitLabel", "basisPerUnit", "basis", "position"
    FROM "MealEntry" WHERE "mealId" = ${finiteExtreme.id}
  `;
  await prisma.mealPlanMeal.create({ data: { mealPlanId: "library-plan-0", mealId: "library-meal-20", userId: cachedUser.id } });
  for (const [path, label, firstName, lastName, deletePath] of [
    ["/plans", "plans", names[20], names[0], "/api/meal-plans/library-plan-0"],
    ["/custom-foods", "custom foods", names[0], names[20], "/api/custom-foods/library-food-20"],
    ["/meals", "meals", names[0], names[20], "/api/meals/library-meal-20"],
  ]) {
    const query = "?q=CHECK%20library";
    const first = (await (await request(`${path}${query}`, { cookie })).text()).replaceAll("<!-- -->", "");
    assert.equal((first.match(/<article class="plan-card"/g) ?? []).length, 20);
    assert.ok(first.includes(`Showing 1–20 of 21 ${label}.`));
    assert.ok(first.includes(`<h2>${firstName}</h2>`));
    assert.ok(!first.includes(`<h2>${lastName}</h2>`));
    assert.ok(first.includes(`href="${path}?q=CHECK+library&amp;page=2"`));
    assert.ok(!first.includes("Library Check Private"));
    const last = (await (await request(`${path}${query}&page=2`, { cookie })).text()).replaceAll("<!-- -->", "");
    assert.equal((last.match(/<article class="plan-card"/g) ?? []).length, 1);
    assert.ok(last.includes(`<h2>${lastName}</h2>`));
    assert.ok(last.includes(`href="${path}?q=CHECK+library"`));
    if (path !== "/custom-foods") {
      const protein = card(last, lastName).match(/<dt>Protein \(g\)<\/dt><dd>([^<]+)<\/dd>/)?.[1];
      assert.ok(protein && Math.abs(Number(protein.replaceAll(",", "")) / (maxAmount / 50) - 1) < 1e-14);
    }
    const other = await (await request(`${path}${query}`, { cookie: secondCookie })).text();
    assert.ok(other.includes("<h2>Library Check Private</h2>"));
    assert.ok(!other.includes(`<h2>${firstName}</h2>`));
    for (const invalid of ["?page=0", "?page=1.5", "?page=999999999999999999999", "?q=a&q=b", `?q=${"a".repeat(101)}`]) {
      const html = await (await request(`${path}${invalid}`, { cookie })).text();
      assert.match(html, /role="alert"/);
      assert.ok(!html.includes("<article class=\"plan-card\""));
    }
    const outOfRange = await request(`${path}${query}&page=999999999`, { cookie });
    assert.ok((await outOfRange.text()).includes(`<h2>${lastName}</h2>`));
    assert.equal((await request(deletePath, { cookie, method: "DELETE" })).status, 204);
    const afterDelete = await request(`${path}${query}&page=2`, { cookie });
    const afterDeleteHtml = await afterDelete.text();
    assert.ok(afterDeleteHtml.includes(`Showing 1<!-- -->–<!-- -->20<!-- --> of <!-- -->20<!-- --> ${label}.`) ||
      afterDeleteHtml.replaceAll("<!-- -->", "").includes(`Showing 1–20 of 20 ${label}.`));
    assert.ok(!afterDeleteHtml.includes("<h2>Library Check Private</h2>"));
  }
  await prisma.mealPlan.deleteMany({ where: { id: { startsWith: "library-" } } });
  await prisma.meal.deleteMany({ where: { id: { startsWith: "library-" } } });
  await prisma.food.deleteMany({ where: { id: { startsWith: "library-" } } });
  const extremeHtml = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  const finiteProtein = card(extremeHtml, "Finite extreme").match(/<dt>Protein \(g\)<\/dt><dd>([^<]+)<\/dd>/)?.[1];
  assert.ok(finiteProtein);
  assert.ok(Math.abs(Number(finiteProtein.replaceAll(",", "")) / (maxAmount / 50) - 1) < 1e-14);
  assert.match(card(extremeHtml, "Overflowing entry"), /<dt>Protein \(g\)<\/dt><dd>Too large to calculate<\/dd>/);
  assert.match(card(extremeHtml, "Overflowing entry"), /<dt>Fat \(g\)<\/dt><dd>0\.0<\/dd>/);
  assert.match(card(extremeHtml, "Overflowing sum"), /<dt>Protein \(g\)<\/dt><dd>Too large to calculate<\/dd>/);
  assert.equal((await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [1109] } })).status, 200);
  const partialExtremeHtml = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(card(partialExtremeHtml, "Overflowing partial"), /Too large to calculate \(partial\)/);
  assert.equal((await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [1008, 1003, 1005, 1004] } })).status, 200);
  const extremeEditor = (await (await request(`/meals/${overflowingEntry.id}/edit`, { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(extremeEditor, /Too large to calculate/);
  assert.doesNotMatch(extremeEditor, /Infinity|NaN/);
  const halfPlanResponse = await request("/api/meal-plans", { cookie, body: {
    name: "Scaled extreme plan", meals: [{ mealId: overflowingSum.id, quantity: 0.5 }],
  } });
  assert.equal(halfPlanResponse.status, 201);
  const halfPlan = await halfPlanResponse.json();
  const extremePlanHtml = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  const scaledProtein = card(extremePlanHtml, "Scaled extreme plan").match(/<dt>Protein \(g\)<\/dt><dd>([^<]+)<\/dd>/)?.[1];
  assert.ok(scaledProtein);
  assert.ok(Math.abs(Number(scaledProtein.replaceAll(",", "")) / maxAmount - 1) < 1e-14);
  const scalingResponse = await request("/api/meal-plans", { cookie, body: {
    name: "Overflow scaling plan", meals: [{ mealId: finiteExtreme.id, quantity: 1000 }],
  } });
  assert.equal(scalingResponse.status, 201);
  const scalingPlan = await scalingResponse.json();
  const scalingHtml = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(card(scalingHtml, "Overflow scaling plan"), /<dt>Protein \(g\)<\/dt><dd>Too large to calculate<\/dd>/);
  const sumPlanResponse = await request("/api/meal-plans", { cookie, body: {
    name: "Overflow sum plan", meals: [{ mealId: overflowingSum.id, quantity: 0.5 }, { mealId: finiteExtreme.id, quantity: 1 }],
  } });
  assert.equal(sumPlanResponse.status, 201);
  const sumPlan = await sumPlanResponse.json();
  const sumPlanHtml = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(card(sumPlanHtml, "Overflow sum plan"), /<dt>Protein \(g\)<\/dt><dd>Too large to calculate<\/dd>/);
  for (const plan of [halfPlan, scalingPlan, sumPlan]) {
    assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie, method: "DELETE" })).status, 204);
  }
  for (const meal of [finiteExtreme, overflowingEntry, overflowingPartial, overflowingSum, precisionMeal]) {
    assert.equal((await request(`/api/meals/${meal.id}`, { cookie, method: "DELETE" })).status, 204);
  }

  const logDate = "2024-02-29";
  const logUrl = `/api/daily-log?date=${logDate}`;
  const logFoodResponse = await request("/api/custom-foods", { cookie, body: {
    name: "Log snapshot food", amount: 100, unit: "g", nutrients: [{ id: 1003, value: 10 }],
  } });
  assert.equal(logFoodResponse.status, 201);
  const logFood = await logFoodResponse.json();
  const loggedMealEntry = { foodId: logFood.id, quantity: 1.2345678901234567, basis: "g", unitLabel: "portion", basisPerUnit: 100 };
  const logMeal = await createTestMeal("Log snapshot meal", [loggedMealEntry]);
  const logPlanResponse = await request("/api/meal-plans", { cookie, body: {
    name: "Live snapshot plan", meals: [{ mealId: logMeal.id, quantity: 1 }],
  } });
  assert.equal(logPlanResponse.status, 201);
  const logPlan = await logPlanResponse.json();
  const mealLogInput = { date: logDate, kind: "meal", id: logMeal.id, servings: 1.5 };
  const foodLogInput = { date: logDate, kind: "food", id: logFood.id, quantity: 25, basis: "g", unitLabel: "g", basisPerUnit: 1 };
  assert.equal((await request(logUrl)).status, 401);
  assert.equal((await request("/api/daily-log?date=2023-02-29", { cookie })).status, 400);
  assert.equal((await request("/api/daily-log", { cookie, origin: "https://evil.example", body: mealLogInput })).status, 403);
  assert.equal((await request("/api/daily-log", { cookie: secondCookie, body: mealLogInput })).status, 404);
  assert.equal((await request("/api/daily-log", { cookie: secondCookie, body: foodLogInput })).status, 404);
  for (const input of [
    { ...mealLogInput, date: "2024-02-30" }, { ...mealLogInput, servings: 0 },
    { ...foodLogInput, quantity: -1 }, { ...foodLogInput, basisPerUnit: 0 }, { ...foodLogInput, basis: "ml" },
  ]) assert.equal((await request("/api/daily-log", { cookie, body: input })).status, 400);
  const goals = { 1008: 2000, 1003: 120.5, 1005: null, 1004: 80 };
  assert.equal((await request("/api/daily-goals", { method: "PUT", cookie, body: { ...goals, 1003: -1 } })).status, 400);
  assert.equal((await request("/api/daily-goals", { method: "PUT", body: goals })).status, 401);
  assert.equal((await request("/api/daily-goals", { method: "PUT", cookie: secondCookie, origin: "https://evil.example", body: goals })).status, 403);
  assert.equal((await request("/api/daily-goals", { method: "PUT", cookie, body: goals })).status, 200);
  const savedMealLog = await request("/api/daily-log", { cookie, body: mealLogInput });
  const savedFoodLog = await request("/api/daily-log", { cookie, body: foodLogInput });
  assert.equal(savedMealLog.status, 201);
  assert.equal(savedFoodLog.status, 201);
  const mealLogId = (await savedMealLog.json()).id;
  const foodLogId = (await savedFoodLog.json()).id;
  for (const id of [mealLogId, foodLogId]) {
    assert.equal(JSON.parse((await prisma.foodLog.findUniqueOrThrow({ where: { id } })).snapshot).schemaVersion, 1);
  }
  const logResponse = await request(logUrl, { cookie });
  assert.equal(logResponse.headers.get("cache-control"), "no-store");
  const logged = await logResponse.json();
  assert.deepEqual(logged.goals, goals);
  assert.equal(logged.items.length, 2);
  assert.equal(logged.items.find(({ id }) => id === mealLogId).snapshot.meal.entries[0].quantity, 1.2345678901234567);
  assert.equal(logged.items.find(({ id }) => id === mealLogId).snapshot.meal.entries[0].basisPerUnit, 100);
  assert.equal(logged.items.find(({ id }) => id === mealLogId).snapshot.servings, 1.5);
  assert.equal(logged.items.find(({ id }) => id === foodLogId).snapshot.meal.entries[0].food.nutrients[0].value, 10);
  assert.deepEqual((await (await request(logUrl, { cookie: secondCookie })).json()).items, []);
  assert.equal((await (await request(logUrl, { cookie: secondCookie })).json()).goals[1003], null);
  assert.deepEqual((await (await request("/api/daily-log?date=2024-03-01", { cookie })).json()).items, []);
  assert.equal((await request(`/api/daily-log/${mealLogId}`, { cookie: secondCookie, method: "DELETE" })).status, 404);
  assert.match(card((await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", ""), "Live snapshot plan"), /<dt>Protein \(g\)<\/dt><dd>12\.3<\/dd>/);
  await prisma.foodNutrient.update({ where: { foodId_nutrientId: { foodId: logFood.id, nutrientId: 1003 } }, data: { per100Unit: 20 } });
  assert.match(card((await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", ""), "Live snapshot plan"), /<dt>Protein \(g\)<\/dt><dd>24\.7<\/dd>/);
  assert.deepEqual((await (await request(logUrl, { cookie })).json()).items, logged.items);
  const revisedLogEntry = { ...loggedMealEntry, quantity: 50, unitLabel: "g", basisPerUnit: 1 };
  assert.equal((await request(`/api/meals/${logMeal.id}`, { cookie, method: "PUT", body: { name: "Changed after logging", entries: [revisedLogEntry] } })).status, 200);
  assert.match(card((await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", ""), "Live snapshot plan"), /<dt>Protein \(g\)<\/dt><dd>10\.0<\/dd>/);
  assert.deepEqual((await (await request(logUrl, { cookie })).json()).items, logged.items);
  const revisedLogResponse = await request("/api/daily-log", { cookie, body: mealLogInput });
  assert.equal(revisedLogResponse.status, 201);
  const revisedLogId = (await revisedLogResponse.json()).id;
  const revisedLog = (await (await request(logUrl, { cookie })).json()).items.find(({ id }) => id === revisedLogId);
  assert.equal(revisedLog.snapshot.meal.name, "Changed after logging");
  assert.equal(revisedLog.snapshot.meal.entries[0].quantity, 50);
  assert.equal(revisedLog.snapshot.meal.entries[0].food.nutrients[0].value, 20);
  assert.equal((await request(`/api/meal-plans/${logPlan.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/meals/${logMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/custom-foods/${logFood.id}`, { cookie, method: "DELETE" })).status, 204);
  const afterDeletion = (await (await request(logUrl, { cookie })).json()).items;
  assert.deepEqual(afterDeletion.filter(({ id }) => id !== revisedLogId), logged.items);
  assert.deepEqual(afterDeletion.find(({ id }) => id === revisedLogId), revisedLog);

  const copyPath = `/api/daily-log/${foodLogId}/copy`;
  const targetDate = "2024-03-01";
  assert.equal((await request(copyPath, { body: { date: targetDate } })).status, 401);
  assert.equal((await request(copyPath, { cookie: secondCookie, body: { date: targetDate } })).status, 404);
  assert.equal((await request(copyPath, { cookie, origin: "https://evil.example", body: { date: targetDate } })).status, 403);
  assert.equal((await request(copyPath, { cookie, body: { date: "2024-02-30" } })).status, 400);
  const duplicateFood = await request(copyPath, { cookie, body: { date: targetDate } });
  assert.equal(duplicateFood.status, 201);
  const duplicateFoodId = (await duplicateFood.json()).id;
  assert.notEqual(duplicateFoodId, foodLogId);
  const copiedFood = (await (await request(`/api/daily-log?date=${targetDate}`, { cookie })).json()).items[0];
  assert.deepEqual(copiedFood.snapshot, logged.items.find(({ id }) => id === foodLogId).snapshot);

  assert.equal((await request(`/api/daily-log/${mealLogId}`, { method: "PUT", body: { value: 2 } })).status, 401);
  assert.equal((await request(`/api/daily-log/${mealLogId}`, { cookie: secondCookie, method: "PUT", body: { value: 2 } })).status, 404);
  assert.equal((await request(`/api/daily-log/${mealLogId}`, { cookie, origin: "https://evil.example", method: "PUT", body: { value: 2 } })).status, 403);
  for (const value of [-1, 0, 0.0000001, 100000001]) {
    assert.equal((await request(`/api/daily-log/${mealLogId}`, { cookie, method: "PUT", body: { value } })).status, 400);
  }
  assert.equal((await request(`/api/daily-log/${foodLogId}`, { cookie, method: "PUT", body: { value: -1 } })).status, 400);
  const preciseLogAmount = 1.2345678901234567;
  assert.equal((await request(`/api/daily-log/${mealLogId}`, { cookie, method: "PUT", body: { value: preciseLogAmount } })).status, 204);
  assert.equal((await request(`/api/daily-log/${foodLogId}`, { cookie, method: "PUT", body: { value: preciseLogAmount } })).status, 204);
  assert.equal((await (await request(logUrl, { cookie })).json()).items.find(({ id }) => id === foodLogId).snapshot.meal.entries[0].quantity, preciseLogAmount);
  assert.equal((await request(`/api/daily-log/${foodLogId}`, { cookie, method: "PUT", body: { value: 0 } })).status, 204);
  const edited = (await (await request(logUrl, { cookie })).json()).items;
  assert.deepEqual(edited.find(({ id }) => id === mealLogId).snapshot, {
    ...logged.items.find(({ id }) => id === mealLogId).snapshot, servings: preciseLogAmount,
  });
  const editedFood = edited.find(({ id }) => id === foodLogId).snapshot;
  assert.equal(editedFood.meal.entries[0].quantity, 0);
  assert.equal(editedFood.meal.entries[0].food.nutrients[0].value, 10);
  assert.deepEqual((await (await request(`/api/daily-log?date=${targetDate}`, { cookie })).json()).items[0].snapshot, copiedFood.snapshot);

  const copyDayPath = "/api/daily-log/copy-previous";
  assert.equal((await request(copyDayPath, { body: { date: targetDate } })).status, 401);
  assert.equal((await request(copyDayPath, { cookie, origin: "https://evil.example", body: { date: targetDate } })).status, 403);
  assert.equal((await request(copyDayPath, { cookie, body: { date: "0001-01-01" } })).status, 400);
  assert.deepEqual(await (await request(copyDayPath, { cookie, body: { date: "0001-01-02" } })).json(), { count: 0 });
  assert.deepEqual(await (await request(copyDayPath, { cookie, body: { date: "2023-03-01" } })).json(), { count: 0 });
  assert.deepEqual(await (await request(copyDayPath, { cookie: secondCookie, body: { date: targetDate } })).json(), { count: 0 });
  const copiedDay = await request(copyDayPath, { cookie, body: { date: targetDate } });
  assert.equal(copiedDay.status, 200);
  assert.deepEqual(await copiedDay.json(), { count: 3 });
  const targetLog = await (await request(`/api/daily-log?date=${targetDate}`, { cookie })).json();
  assert.equal(targetLog.items.length, 4);
  assert.deepEqual(targetLog.items.find(({ id }) => id === duplicateFoodId).snapshot, copiedFood.snapshot);
  for (const original of edited) {
    assert.ok(targetLog.items.some((item) => item.id !== original.id &&
      JSON.stringify(item.snapshot) === JSON.stringify(original.snapshot)));
  }
  assert.equal(targetLog.recentFoods.length, 1);
  assert.equal(targetLog.recentFoods[0].snapshot.meal.entries[0].food.id, logFood.id);
  assert.deepEqual((await (await request(`/api/daily-log?date=${targetDate}`, { cookie: secondCookie })).json()).recentFoods, []);
  for (const item of targetLog.items) {
    assert.equal((await request(`/api/daily-log/${item.id}`, { cookie, method: "DELETE" })).status, 204);
  }

  const { userId: logUserId } = await prisma.foodLog.findUniqueOrThrow({ where: { id: foodLogId }, select: { userId: true } });
  const recentIds = Array.from({ length: 12 }, () => randomUUID());
  const recentLogs = recentIds.map((id, index) => {
    const snapshot = structuredClone(copiedFood.snapshot);
    snapshot.meal.entries[0].food.id = `recent-food-${index}`;
    snapshot.meal.entries[0].quantity = index;
    return { id, userId: logUserId, date: "2024-01-01", snapshot: JSON.stringify(snapshot), createdAt: new Date(Date.UTC(2099, 0, index + 1)) };
  });
  const latestSnapshot = structuredClone(copiedFood.snapshot);
  latestSnapshot.meal.entries[0].food.id = "recent-food-0";
  latestSnapshot.meal.entries[0].quantity = 99;
  const latestId = randomUUID();
  await prisma.foodLog.createMany({ data: [...recentLogs, {
    id: latestId, userId: logUserId, date: "2024-01-01",
    snapshot: JSON.stringify(latestSnapshot), createdAt: new Date(Date.UTC(2099, 1, 1)),
  }] });
  const recent = (await (await request(logUrl, { cookie })).json()).recentFoods;
  assert.equal(recent.length, 10);
  assert.equal(recent[0].id, latestId);
  assert.equal(recent[0].snapshot.meal.entries[0].quantity, 99);
  assert.deepEqual(recent.slice(1).map(({ id }) => id), recentIds.slice(3).reverse());
  await prisma.foodLog.deleteMany({ where: { id: { in: [...recentIds, latestId] } } });

  assert.equal((await request(`/api/daily-log/${mealLogId}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/daily-log/${foodLogId}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/daily-log/${revisedLogId}`, { cookie, method: "DELETE" })).status, 204);
  assert.deepEqual((await (await request(logUrl, { cookie })).json()).items, []);

  const legacyFood = {
    kind: "food",
    servings: 1,
    meal: {
      id: "legacy-food", name: "Legacy food", entries: [{
        key: "legacy-food", quantity: 1.2345678901234567, unitLabel: "g", basisPerUnit: 1, basis: "g",
        food: {
          id: "legacy-food", fdcId: null, name: "Legacy food", basis: "g", portions: [],
          defaultAmount: 100, defaultUnit: "g",
          nutrients: [{ id: 1003, name: "Protein", unit: "g", value: 12.345678901234567, derivation: null }],
        },
      }],
    },
  };
  const legacyMeal = {
    kind: "meal", servings: 1.5,
    meal: { ...legacyFood.meal, id: "legacy-meal", name: "Legacy meal" },
  };
  const legacyDate = "2020-05-01";
  const legacyFoodId = randomUUID();
  const legacyMealId = randomUUID();
  const legacyFoodJson = JSON.stringify(legacyFood);
  const legacyMealJson = JSON.stringify(legacyMeal);
  await prisma.foodLog.createMany({ data: [
    { id: legacyFoodId, userId: logUserId, date: legacyDate, snapshot: legacyFoodJson },
    { id: legacyMealId, userId: logUserId, date: legacyDate, snapshot: legacyMealJson },
  ] });
  const legacyResult = await (await request(`/api/daily-log?date=${legacyDate}`, { cookie })).json();
  assert.deepEqual(legacyResult.items.find(({ id }) => id === legacyFoodId).snapshot, { ...legacyFood, schemaVersion: 1 });
  assert.deepEqual(legacyResult.items.find(({ id }) => id === legacyMealId).snapshot, { ...legacyMeal, schemaVersion: 1 });
  assert.deepEqual(legacyResult.recentFoods.find(({ id }) => id === legacyFoodId).snapshot, { ...legacyFood, schemaVersion: 1 });
  const legacyExport = await (await request("/api/account/export", { cookie })).json();
  assert.deepEqual(legacyExport.foodLog.find(({ id }) => id === legacyFoodId).snapshot, { ...legacyFood, schemaVersion: 1 });
  assert.equal((await prisma.foodLog.findUniqueOrThrow({ where: { id: legacyFoodId } })).snapshot, legacyFoodJson);
  assert.equal((await prisma.foodLog.findUniqueOrThrow({ where: { id: legacyMealId } })).snapshot, legacyMealJson);

  const legacyTarget = "2020-05-02";
  const legacyDuplicate = await request(`/api/daily-log/${legacyFoodId}/copy`, { cookie, body: { date: legacyTarget } });
  assert.equal(legacyDuplicate.status, 201);
  const legacyDuplicateId = (await legacyDuplicate.json()).id;
  assert.equal((await prisma.foodLog.findUniqueOrThrow({ where: { id: legacyDuplicateId } })).snapshot, legacyFoodJson);
  assert.deepEqual(await (await request(copyDayPath, { cookie, body: { date: legacyTarget } })).json(), { count: 2 });
  const legacyCopies = await prisma.foodLog.findMany({ where: { userId: logUserId, date: legacyTarget } });
  assert.equal(legacyCopies.length, 3);
  assert.equal(legacyCopies.filter(({ snapshot }) => snapshot === legacyFoodJson).length, 2);
  assert.equal(legacyCopies.filter(({ snapshot }) => snapshot === legacyMealJson).length, 1);
  const legacyCopiedResult = await (await request(`/api/daily-log?date=${legacyTarget}`, { cookie })).json();
  assert.ok(legacyCopiedResult.items.every(({ snapshot }) => snapshot.schemaVersion === 1));
  const editedLegacyAmount = 7.654321098765432;
  assert.equal((await request(`/api/daily-log/${legacyFoodId}`, { cookie, method: "PUT", body: { value: editedLegacyAmount } })).status, 204);
  assert.equal((await request(`/api/daily-log/${legacyMealId}`, { cookie, method: "PUT", body: { value: 2 } })).status, 204);
  const upgradedFood = JSON.parse((await prisma.foodLog.findUniqueOrThrow({ where: { id: legacyFoodId } })).snapshot);
  const upgradedMeal = JSON.parse((await prisma.foodLog.findUniqueOrThrow({ where: { id: legacyMealId } })).snapshot);
  assert.deepEqual(upgradedFood, {
    ...legacyFood, schemaVersion: 1,
    meal: { ...legacyFood.meal, entries: [{ ...legacyFood.meal.entries[0], quantity: editedLegacyAmount }] },
  });
  assert.deepEqual(upgradedMeal, { ...legacyMeal, schemaVersion: 1, servings: 2 });
  assert.equal((await prisma.foodLog.findUniqueOrThrow({ where: { id: legacyDuplicateId } })).snapshot, legacyFoodJson);
  await prisma.foodLog.deleteMany({ where: { userId: logUserId, date: { in: [legacyDate, legacyTarget] } } });

  const invalidDate = "2030-01-01";
  const invalidId = randomUUID();
  await prisma.foodLog.createMany({ data: [
    { id: invalidId, userId: logUserId, date: invalidDate, snapshot: JSON.stringify({ ...legacyMeal, schemaVersion: 2 }) },
    { id: randomUUID(), userId: logUserId, date: invalidDate, snapshot: legacyMealJson },
  ] });
  assert.equal((await request(`/api/daily-log?date=${invalidDate}`, { cookie })).status, 500);
  assert.equal((await request("/api/account/export", { cookie })).status, 500);
  assert.equal((await request(`/api/daily-log/${invalidId}`, { cookie, method: "PUT", body: { value: 2 } })).status, 500);
  assert.equal((await request(`/api/daily-log/${invalidId}/copy`, { cookie, body: { date: "2030-01-02" } })).status, 500);
  assert.equal((await request(copyDayPath, { cookie, body: { date: "2030-01-02" } })).status, 500);
  assert.equal(await prisma.foodLog.count({ where: { userId: logUserId, date: "2030-01-02" } }), 0);
  for (const schemaVersion of [0, null, "1"]) {
    await prisma.foodLog.update({ where: { id: invalidId }, data: { snapshot: JSON.stringify({ ...legacyMeal, schemaVersion }) } });
    assert.equal((await request(`/api/daily-log?date=${invalidDate}`, { cookie })).status, 500);
  }
  await prisma.foodLog.update({ where: { id: invalidId }, data: {
    snapshot: JSON.stringify({ ...legacyMeal, schemaVersion: 1, meal: { ...legacyMeal.meal, entries: [] } }),
  } });
  assert.equal((await request(`/api/daily-log?date=${invalidDate}`, { cookie })).status, 500);
  await prisma.foodLog.update({ where: { id: invalidId }, data: { snapshot: "{invalid json" } });
  assert.equal((await request(`/api/daily-log/${invalidId}/copy`, { cookie, body: { date: "2030-01-02" } })).status, 500);
  await prisma.foodLog.deleteMany({ where: { userId: logUserId, date: invalidDate } });

  const customPath = "/api/custom-foods";
  const customInput = { name: "Test custom bread", amount: 2, unit: "slice", nutrients: [{ id: 1003, value: 6 }, { id: 1004, value: 0 }] };
  assert.equal((await request(customPath, { body: customInput })).status, 401);
  assert.equal((await request(customPath, { cookie, origin: "https://evil.example", body: customInput })).status, 403);
  for (const invalid of [
    { ...customInput, amount: 0 },
    { ...customInput, unit: " " },
    { ...customInput, nutrients: [{ id: 1003, value: -1 }] },
    { ...customInput, nutrients: [{ id: 1003, value: 1 }, { id: 1003, value: 2 }] },
    { ...customInput, nutrients: [{ id: 99999, value: 1 }] },
  ]) assert.equal((await request(customPath, { cookie, body: invalid })).status, 400);
  const createdCustom = await request(customPath, { cookie, body: customInput });
  assert.equal(createdCustom.status, 201);
  const customFood = await createdCustom.json();
  assert.equal(customFood.basis, "unit");
  assert.equal(customFood.defaultAmount, 2);
  assert.equal(customFood.defaultUnit, "slice");
  assert.equal(customFood.nutrients.find((n) => n.id === 1003).value, 300);
  assert.equal(customFood.nutrients.find((n) => n.id === 1004).value, 0);
  assert.equal(customFood.nutrients.find((n) => n.id === 1005), undefined);
  assert.deepEqual((await (await request(`${customPath}?q=custom%20bread`, { cookie })).json()).foods.map((food) => food.id), [customFood.id]);
  assert.deepEqual((await (await request(`${customPath}?q=custom%20bread`, { cookie: secondCookie })).json()).foods, []);
  assert.equal((await request(customPath)).status, 401);
  assert.equal((await request(`${customPath}?page=0`, { cookie })).status, 400);
  assert.equal((await request(`${customPath}?q=%20`, { cookie })).status, 400);
  const customOwner = await prisma.user.findUniqueOrThrow({ where: { email: "test@example.com" } });
  await prisma.food.createMany({ data: Array.from({ length: 20 }, (_, i) => ({
    name: `Browse food ${String(i).padStart(2, "0")}`, ownerId: customOwner.id, nutrientBasis: "g", defaultAmount: 100, defaultUnit: "g",
  })) });
  const browseFirst = await (await request(customPath, { cookie })).json();
  assert.equal(browseFirst.foods.length, 20);
  assert.equal(browseFirst.hasMore, true);
  const browseSecond = await (await request(`${customPath}?page=2`, { cookie })).json();
  assert.deepEqual(browseSecond.foods.map((food) => food.id), [customFood.id]);
  assert.equal(browseSecond.hasMore, false);
  assert.deepEqual((await (await request(customPath, { cookie: secondCookie })).json()).foods, []);
  await prisma.food.deleteMany({ where: { ownerId: customOwner.id, name: { startsWith: "Browse food " } } });
  assert.equal((await request(`/custom-foods/${customFood.id}/copy`, { cookie: secondCookie })).status, 404);
  assert.equal((await request(`/api/custom-foods/${customFood.id}`, { cookie: secondCookie, method: "DELETE" })).status, 404);
  const customEntry = { foodId: customFood.id, quantity: 4, unitLabel: "slice", basisPerUnit: 1, basis: "unit" };
  assert.equal((await request(mealsPath, { cookie: secondCookie, body: { name: "Private custom", entries: [customEntry] } })).status, 400);
  const customMealResponse = await request(mealsPath, { cookie, body: { name: "Custom meal", entries: [customEntry] } });
  assert.equal(customMealResponse.status, 201);
  const customMeal = await customMealResponse.json();
  const customEditPage = await request(`/meals/${customMeal.id}/edit`, { cookie });
  assert.equal(customEditPage.status, 200);
  assert.match(await customEditPage.text(), /Browse custom foods/);
  assert.equal((await request(`/api/meals/${customMeal.id}`, { cookie, method: "PUT", body: { name: "Custom meal", entries: [customEntry] } })).status, 200);
  const customMealPage = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(customMealPage, /Test custom bread/);
  assert.match(customMealPage, />12\.0</);
  assert.match(customMealPage, /Chart and percentages are unavailable because one or more macro values are missing or partial/);
  const customPlanResponse = await request("/api/meal-plans", { cookie, body: { name: "Custom plan", meals: [{ mealId: customMeal.id, quantity: 1.5 }] } });
  assert.equal(customPlanResponse.status, 201);
  const customPlan = await customPlanResponse.json();
  assert.equal((await prisma.mealPlanMeal.findFirstOrThrow({ where: { mealPlanId: customPlan.id } })).quantity, 1.5);
  const customPlanPage = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(customPlanPage, /Custom meal/);
  assert.match(customPlanPage, /<dt>Protein \(g\)<\/dt><dd>18\.0<\/dd>/);
  assert.equal((await request(`/api/meal-plans/${customPlan.id}`, { cookie, method: "DELETE" })).status, 204);
  const macroFoodResponse = await request(customPath, { cookie, body: {
    name: "Macro food", amount: 100, unit: "g",
    nutrients: [{ id: 1003, value: 10 }, { id: 1005, value: 20 }, { id: 1004, value: 4 }],
  } });
  assert.equal(macroFoodResponse.status, 201);
  const macroFood = await macroFoodResponse.json();
  const extremeMacroMeal = await createTestMeal("Extreme macro meal", [
    { foodId: macroFood.id, quantity: maxAmount, unitLabel: "g", basisPerUnit: 1, basis: "g" },
  ]);
  const extremeMacroHtml = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(card(extremeMacroHtml, "Extreme macro meal"), /Chart and percentages are unavailable because estimated calories exceed numeric limits/);
  assert.doesNotMatch(card(extremeMacroHtml, "Extreme macro meal"), /class="macro-pie"|Infinity|NaN/);
  assert.equal((await request(`/api/meals/${extremeMacroMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  const macroMealResponse = await request(mealsPath, { cookie, body: {
    name: "Macro meal", entries: [{ foodId: macroFood.id, quantity: 100, unitLabel: "g", basisPerUnit: 1, basis: "g" }],
  } });
  assert.equal(macroMealResponse.status, 201);
  const macroMeal = await macroMealResponse.json();
  const macroMealHtml = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  const macroMealCard = macroMealHtml.match(/<article class="plan-card"[^>]*>(?:(?!<\/article>).)*<h2>Macro meal<\/h2>.*?<\/article>/)?.[0];
  assert.ok(macroMealCard);
  assert.match(macroMealCard, /class="macro-pie"/);
  assert.match(macroMealCard, /Carbohydrates<\/th><td>20\.0 g<\/td><td>80\.0 kcal<\/td><td>51\.3%<\/td>/);
  assert.match(macroMealCard, /Protein<\/th><td>10\.0 g<\/td><td>40\.0 kcal<\/td><td>25\.6%<\/td>/);
  assert.match(macroMealCard, /Fat<\/th><td>4\.0 g<\/td><td>36\.0 kcal<\/td><td>23\.1%<\/td>/);
  const macroPlanResponse = await request("/api/meal-plans", { cookie, body: {
    name: "Macro plan", meals: [{ mealId: macroMeal.id, quantity: 1.5 }],
  } });
  assert.equal(macroPlanResponse.status, 201);
  const macroPlan = await macroPlanResponse.json();
  const macroPlanHtml = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  const macroPlanCard = macroPlanHtml.match(/<article class="plan-card"[^>]*>(?:(?!<\/article>).)*<h2>Macro plan<\/h2>.*?<\/article>/)?.[0];
  assert.ok(macroPlanCard);
  assert.match(macroPlanCard, /Carbohydrates<\/th><td>30\.0 g<\/td><td>120\.0 kcal<\/td><td>51\.3%<\/td>/);
  assert.match(macroPlanCard, /Protein<\/th><td>15\.0 g<\/td><td>60\.0 kcal<\/td><td>25\.6%<\/td>/);
  assert.equal((await request(`/api/meal-plans/${macroPlan.id}`, { cookie, method: "PUT", body: {
    name: "Macro plan", meals: [{ mealId: macroMeal.id, quantity: 1 }, { mealId: customMeal.id, quantity: 1 }],
  } })).status, 200);
  const partialHtml = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  const partialCard = partialHtml.match(/<article class="plan-card"[^>]*>(?:(?!<\/article>).)*<h2>Macro plan<\/h2>.*?<\/article>/)?.[0];
  assert.ok(partialCard);
  assert.match(partialCard, /missing or partial/);
  assert.doesNotMatch(partialCard, /class="macro-pie"/);
  assert.equal((await request(`/api/meal-plans/${macroPlan.id}`, { cookie, method: "DELETE" })).status, 204);
  await prisma.foodNutrient.updateMany({ where: { foodId: macroFood.id }, data: { per100Unit: 0 } });
  const zeroHtml = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  const zeroCard = zeroHtml.match(/<article class="plan-card"[^>]*>(?:(?!<\/article>).)*<h2>Macro meal<\/h2>.*?<\/article>/)?.[0];
  assert.ok(zeroCard);
  assert.match(zeroCard, /No macro calories to display/);
  assert.doesNotMatch(zeroCard, /class="macro-pie"/);
  assert.equal((await request(`/api/meals/${macroMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/custom-foods/${macroFood.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/custom-foods/${customFood.id}`, { cookie, method: "DELETE" })).status, 409);
  const customCopyResponse = await request(customPath, { cookie, body: { ...customInput, name: "Modified bread", nutrients: [{ id: 1003, value: 8 }] } });
  assert.equal(customCopyResponse.status, 201);
  const customCopy = await customCopyResponse.json();
  assert.notEqual(customCopy.id, customFood.id);
  assert.equal((await prisma.foodNutrient.findUniqueOrThrow({ where: { foodId_nutrientId: { foodId: customFood.id, nutrientId: 1003 } } })).per100Unit, 300);
  assert.equal((await request(`/api/custom-foods/${customCopy.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/meals/${customMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/custom-foods/${customFood.id}`, { cookie, method: "DELETE" })).status, 204);
  const metricFood = await (await request(customPath, { cookie, body: { ...customInput, name: "Metric food", amount: 50, unit: "G" } })).json();
  assert.equal(metricFood.basis, "g");
  assert.equal(metricFood.defaultUnit, "g");
  assert.equal(metricFood.nutrients.find((n) => n.id === 1003).value, 12);
  assert.equal((await request(`/api/custom-foods/${metricFood.id}`, { cookie, method: "DELETE" })).status, 204);
  const entry = { foodId: apple.id, quantity: 2, unitLabel: "whole apple", basisPerUnit: 150, basis: "g" };
  assert.equal((await request(mealsPath, { cookie, body: { name: " ", entries: [] } })).status, 400);
  assert.equal((await request(mealsPath, { cookie, body: { name: "Bad", entries: [{ ...entry, quantity: -1 }] } })).status, 400);
  for (const quantity of [0, 0.0000001, 175.0123, 100000001]) {
    const response = await request(mealsPath, { cookie, body: { name: `Amount ${quantity}`, entries: [{ ...entry, quantity }] } });
    assert.equal(response.status, 201);
    const amountMeal = await response.json();
    assert.equal((await prisma.mealEntry.findFirstOrThrow({ where: { mealId: amountMeal.id } })).quantity, quantity);
    const html = await (await request(`/meals/${amountMeal.id}/edit`, { cookie })).text();
    assert.match(html, /<label>Amount<input required="" type="number" min="0" step="any" value="/);
    assert.equal((await request(`/api/meals/${amountMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  }
  assert.equal((await request(mealsPath, { cookie, body: { name: "Bad", entries: [{ ...entry, basisPerUnit: -1 }] } })).status, 400);
  assert.equal((await request(mealsPath, { cookie, body: { name: "Bad", entries: [{ ...entry, basis: "ml" }] } })).status, 400);
  const secondUser = await prisma.user.findUniqueOrThrow({ where: { email: "second@example.com" } });
  const privateFood = await prisma.food.create({ data: { name: "Private", ownerId: secondUser.id } });
  await prisma.nutrient.create({ data: { id: 99999, name: "Private nutrient", unit: "mg", foods: { create: { foodId: privateFood.id, per100Unit: 1 } } } });
  assert.equal((await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [99999] } })).status, 400);
  assert.doesNotMatch(await (await request("/options", { cookie })).text(), /Private nutrient/);
  assert.doesNotMatch(await (await request("/options", { cookie: secondCookie })).text(), /Private nutrient/);
  assert.equal((await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [1242] } })).status, 400);
  assert.equal((await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [1227] } })).status, 400);
  assert.equal((await request(mealsPath, { cookie, body: { name: "Bad", entries: [{ ...entry, foodId: privateFood.id }] } })).status, 400);
  const createMeal = await request(mealsPath, { cookie, body: { name: "  Breakfast  ", entries: [entry] } });
  assert.equal(createMeal.status, 201);
  const meal = await createMeal.json();
  assert.equal(meal.name, "Breakfast");
  const savedEntry = await prisma.mealEntry.findFirstOrThrow({ where: { mealId: meal.id } });
  assert.equal(savedEntry.quantity * savedEntry.basisPerUnit * apple.nutrients[0].value / 100, 6);
  assert.equal((await request(mealsPath, { cookie, body: { name: "ＢＲＥＡＫＦＡＳＴ", entries: [] } })).status, 409);
  const editPath = `/api/meals/${meal.id}`;
  assert.equal((await request(editPath, { cookie: secondCookie, method: "PUT", body: { name: "Stolen", entries: [] } })).status, 404);
  assert.equal((await request(editPath, { cookie, origin: null, method: "PUT", body: { name: "Stolen", entries: [] } })).status, 403);
  const revised = { foodId: drink.id, quantity: 2, unitLabel: "serving", basisPerUnit: 250, basis: "ml" };
  assert.equal((await request(editPath, { cookie, method: "PUT", body: { name: "Brunch", entries: [revised] } })).status, 200);
  assert.equal((await prisma.mealEntry.findFirstOrThrow({ where: { mealId: meal.id } })).basis, "ml");
  const editPage = await request(`/meals/${meal.id}/edit`, { cookie });
  assert.equal(editPage.status, 200);
  assert.match(await editPage.text(), /Brunch/);
  const otherMealResponse = await request(mealsPath, { cookie, body: { name: "Dinner", entries: [entry] } });
  assert.equal(otherMealResponse.status, 201);
  const otherMeal = await otherMealResponse.json();
  assert.equal((await request(mealsPath, { cookie, body: { name: "dinner", entries: [] } })).status, 409);
  assert.equal((await request(editPath, { cookie, method: "PUT", body: { name: "Dinner", entries: [] } })).status, 409);
  assert.equal((await request("/api/meal-plans", { cookie: secondCookie, body: { name: "Stolen", mealIds: [meal.id] } })).status, 400);
  assert.equal((await request("/api/meal-plans", { cookie, body: { name: "Duplicates", mealIds: [meal.id, meal.id] } })).status, 400);
  for (const quantity of [0, -1, 0.0000001, 100000001, null, "2"]) {
    assert.equal((await request("/api/meal-plans", { cookie, body: { name: "Invalid servings", meals: [{ mealId: meal.id, quantity }] } })).status, 400);
  }
  assert.equal((await request("/api/meal-plans", { cookie, body: { name: "Duplicates", meals: [{ mealId: meal.id, quantity: 1 }, { mealId: meal.id, quantity: 2 }] } })).status, 400);
  assert.equal((await request("/api/meal-plans", { cookie: secondCookie, body: { name: "Stolen", meals: [{ mealId: meal.id, quantity: 2 }] } })).status, 400);
  const createPlan = await request("/api/meal-plans", { cookie, body: { name: "  Week one  ", mealIds: [meal.id, otherMeal.id] } });
  assert.equal(createPlan.status, 201, output);
  const plan = await createPlan.json();
  assert.equal(plan.name, "Week one");
  assert.deepEqual(await (await request("/api/meal-plans", { cookie: secondCookie })).json(), []);
  const secondPlanResponse = await request("/api/meal-plans", { cookie, body: { name: "Another plan", mealIds: [meal.id] } });
  assert.equal(secondPlanResponse.status, 201);
  const secondPlan = await secondPlanResponse.json();
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie: secondCookie, method: "PUT", body: { name: "Stolen", mealIds: [meal.id] } })).status, 404);
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie, origin: null, method: "PUT", body: { name: "Stolen", mealIds: [meal.id] } })).status, 403);
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie, method: "PUT", body: { name: "Invalid", mealIds: [] } })).status, 400);
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie, method: "PUT", body: { name: "Renamed", mealIds: [otherMeal.id, meal.id] } })).status, 200);
  const planPage = await request(`/plans/${plan.id}/edit`, { cookie });
  assert.equal(planPage.status, 200);
  assert.match(await planPage.text(), /Renamed/);
  assert.equal((await request(`/plans/${plan.id}/edit`, { cookie: secondCookie })).status, 404);
  const plansList = await request("/plans", { cookie });
  assert.equal(plansList.status, 200);
  const plansHtml = (await plansList.text()).replaceAll("<!-- -->", "");
  assert.match(plansHtml, /<dt>Protein \(g\)<\/dt><dd>11\.0<\/dd>/);
  assert.match(plansHtml, /<dt>Fat \(g\)<\/dt><dd>0\.0 \(partial\)<\/dd>/);
  assert.match(plansHtml, /<dt>Calories \(kcal\)<\/dt><dd>—<\/dd>/);
  assert.match(plansHtml, /<caption class="visually-hidden">Renamed nutrient breakdown<\/caption>/);
  assert.match(plansHtml, /<th scope="row">Dinner<\/th><td>1\.0<\/td><td>—<\/td><td>6\.0<\/td><td>—<\/td><td>0\.0<\/td>/);
  assert.match(plansHtml, /<th scope="row">Brunch<\/th><td>1\.0<\/td><td>—<\/td><td>5\.0<\/td><td>—<\/td><td>—<\/td>/);
  assert.match(plansHtml, /<th scope="row">Total<\/th><td><\/td><td>—<\/td><td>11\.0<\/td><td>—<\/td><td>0\.0 \(partial\)<\/td>/);
  const scaledItems = [{ mealId: otherMeal.id, quantity: 2.5 }, { mealId: meal.id, quantity: 0.5 }];
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie, method: "PUT", body: { name: "Renamed", meals: scaledItems } })).status, 200);
  const scaledPlan = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(scaledPlan, /<dt>Protein \(g\)<\/dt><dd>17.5<\/dd>/);
  assert.match(scaledPlan, /<th scope="row">Dinner<\/th><td>2\.5<\/td><td>—<\/td><td>15\.0<\/td>/);
  assert.match(scaledPlan, /<th scope="row">Total<\/th><td><\/td><td>—<\/td><td>17\.5<\/td><td>—<\/td><td>0\.0 \(partial\)<\/td>/);
  const savedPlanItems = (await (await request("/api/meal-plans", { cookie })).json()).find((item) => item.id === plan.id).meals;
  assert.deepEqual(savedPlanItems.map(({ id, quantity }) => ({ mealId: id, quantity })), scaledItems);
  assert.match(await (await request(`/plans/${plan.id}/edit`, { cookie })).text(), /2\.5/);
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie, method: "PUT", body: { name: "Bad update", meals: [{ mealId: meal.id, quantity: 0 }] } })).status, 400);
  assert.equal((await prisma.mealPlanMeal.findFirstOrThrow({ where: { mealPlanId: plan.id, mealId: otherMeal.id } })).quantity, 2.5);
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie, method: "PUT", body: { name: "Renamed", mealIds: [otherMeal.id, meal.id] } })).status, 200);
  assert.doesNotMatch(plansHtml, /Choose nutrient columns/);
  assert.doesNotMatch(plansHtml, /Your meals\./);
  const mealsList = await request("/meals", { cookie });
  assert.equal(mealsList.status, 200);
  const mealsHtml = (await mealsList.text()).replaceAll("<!-- -->", "");
  assert.match(mealsHtml, /<dt>Protein \(g\)<\/dt><dd>5\.0<\/dd>/);
  assert.match(mealsHtml, /<dt>Protein \(g\)<\/dt><dd>6\.0<\/dd>/);
  assert.match(mealsHtml, /<caption class="visually-hidden">Dinner nutrient breakdown<\/caption>/);
  assert.match(mealsHtml, /<th scope="col">Food<\/th><th scope="col">Amount<\/th><th scope="col">Unit<\/th>/);
  assert.match(mealsHtml, /<th scope="row">Test apple<\/th><td>2\.0<\/td><td>whole apple<\/td><td>—<\/td><td>6\.0<\/td><td>—<\/td><td>0\.0<\/td>/);
  assert.match(mealsHtml, /<th scope="row">Total<\/th><td><\/td><td><\/td><td>—<\/td><td>6\.0<\/td><td>—<\/td><td>0\.0<\/td>/);
  assert.doesNotMatch(mealsHtml, /Your plans\./);
  assert.doesNotMatch(await (await request("/meals", { cookie: secondCookie })).text(), /Brunch|Dinner/);
  assert.doesNotMatch(await (await request("/plans", { cookie: secondCookie })).text(), /Renamed/);
  const firstUser = await prisma.user.findUniqueOrThrow({ where: { email: "test@example.com" } });
  const legacyPreferences = [
    { id: 1079, name: "Fiber, total dietary", unit: "g" },
    { id: 1258, name: "Fatty acids, total saturated", unit: "g" },
    { id: 1109, name: "Vitamin E", unit: "mg" },
    { id: 1106, name: "Vitamin A, RAE", unit: "µg" },
    { id: 1242, name: "Vitamin E, added", unit: "mg" },
    { id: 1227, name: "Serine", unit: "g" },
  ];
  await prisma.user.update({ where: { id: firstUser.id }, data: { nutrientPreferences: JSON.stringify(legacyPreferences) } });
  const revisedOptions = await (await request("/options", { cookie })).text();
  assert.match(revisedOptions, /Previously selected nutrients outside this list are hidden/);
  assert.doesNotMatch(revisedOptions, /Vitamin E, added|Serine|Fatty acids, total saturated|Fiber, total dietary/);
  const revisedMeals = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(revisedMeals, /<th scope="col">Fiber \(g\)<\/th><th scope="col">Saturated Fat \(g\)<\/th><th scope="col">Vitamin E \(mg\)<\/th><th scope="col">Vitamin A, RAE \(µg\)<\/th>/);
  assert.match(revisedMeals, /<th scope="row">Test apple<\/th><td>2\.0<\/td><td>whole apple<\/td><td>6\.0<\/td><td>1\.5<\/td><td>0\.5<\/td><td>9\.0<\/td>/);
  assert.match(revisedMeals, /<th scope="row">Test drink<\/th><td>2\.0<\/td><td>serving<\/td><td>—<\/td><td>—<\/td><td>—<\/td><td>—<\/td>/);
  const revisedPlans = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(revisedPlans, /<th scope="row">Total<\/th><td><\/td><td>6\.0 \(partial\)<\/td><td>1\.5 \(partial\)<\/td><td>0\.5 \(partial\)<\/td><td>9\.0 \(partial\)<\/td>/);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: firstUser.id } })).nutrientPreferences, JSON.stringify(legacyPreferences));
  const cleanedOptions = await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [1079, 1258, 1109, 1106] } });
  assert.deepEqual((await cleanedOptions.json()).nutrients.map(({ id, name }) => [id, name]),
    [[1079, "Fiber"], [1258, "Saturated Fat"], [1109, "Vitamin E"], [1106, "Vitamin A, RAE"]]);
  assert.doesNotMatch(await (await request("/options", { cookie })).text(), /Previously selected nutrients outside this list are hidden/);
  assert.equal((await prisma.foodNutrient.findUniqueOrThrow({ where: { foodId_nutrientId: { foodId: apple.id, nutrientId: 1242 } } })).per100Unit, 9);
  const saveOptions = await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [1087, 1003] } });
  assert.equal(saveOptions.status, 200);
  assert.equal(saveOptions.headers.get("cache-control"), "no-store");
  assert.deepEqual((await saveOptions.json()).nutrients.map((item) => item.id), [1087, 1003]);
  const selectedPlans = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(selectedPlans, /<th scope="col">Calcium \(mg\)<\/th><th scope="col">Protein \(g\)<\/th>/);
  assert.match(selectedPlans, /<th scope="row">Brunch<\/th><td>1\.0<\/td><td>—<\/td><td>5\.0<\/td>/);
  const selectedMeals = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(selectedMeals, /<th scope="row">Test apple<\/th><td>2\.0<\/td><td>whole apple<\/td><td>30\.0<\/td><td>6\.0<\/td>/);
  for (const path of ["/meals/new", `/meals/${meal.id}/edit`, "/plans/new", `/plans/${plan.id}/edit`, "/foods"]) {
    const html = await (await request(path, { cookie })).text();
    assert.match(html, /Calcium/);
    assert.doesNotMatch(html, /Choose nutrient columns/);
  }
  const secondOptions = await prisma.user.findUniqueOrThrow({ where: { id: secondUser.id } });
  assert.equal(secondOptions.nutrientPreferences, null);
  assert.equal((await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [] } })).status, 200);
  const emptyPlans = (await (await request("/plans", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(emptyPlans, /<th scope="col">Meal<\/th><th scope="col">Servings<\/th><\/tr>/);
  const emptyMeals = (await (await request("/meals", { cookie })).text()).replaceAll("<!-- -->", "");
  assert.match(emptyMeals, /<th scope="col">Food<\/th><th scope="col">Amount<\/th><th scope="col">Unit<\/th><\/tr>/);
  assert.match(emptyMeals, /<th scope="row">Total<\/th><td><\/td><td><\/td><\/tr>/);
  assert.match(await (await request("/options", { cookie })).text(), /No nutrients selected/);
  assert.equal((await request("/api/options", { cookie, method: "PUT", body: { nutrientIds: [1008, 1003, 1005, 1004] } })).status, 200);
  const plansResponse = await request("/api/meal-plans", { cookie });
  assert.equal(plansResponse.headers.get("cache-control"), "no-store");
  const plans = await plansResponse.json();
  assert.deepEqual(new Set(plans.find((item) => item.id === plan.id).meals.map((item) => item.id)), new Set([otherMeal.id, meal.id]));
  assert.equal((await request(`/api/meals/${meal.id}`, { cookie: secondCookie, method: "DELETE" })).status, 404);
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie: secondCookie, method: "DELETE" })).status, 404);
  assert.ok(await prisma.meal.findUnique({ where: { id: meal.id } }));
  assert.equal((await request(`/api/meals/${meal.id}`, { cookie, method: "DELETE" })).status, 409);
  assert.equal((await request(`/api/meal-plans/${plan.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.ok(await prisma.meal.findUnique({ where: { id: otherMeal.id } }));
  assert.equal((await request(`/api/meals/${meal.id}`, { cookie, method: "DELETE" })).status, 409);
  assert.equal((await request(`/api/meal-plans/${secondPlan.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/meals/${meal.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.equal((await request(`/api/meals/${otherMeal.id}`, { cookie, method: "DELETE" })).status, 204);
  assert.deepEqual(await (await request("/api/meal-plans", { cookie })).json(), []);

  const exportFoodResponse = await request(customPath, { cookie, body: { ...customInput, name: "Export food" } });
  assert.equal(exportFoodResponse.status, 201);
  const exportFood = await exportFoodResponse.json();
  const preciseAmount = 1.2345678901234567;
  const exportMeal = await createTestMeal("Export meal", [{
    foodId: exportFood.id, quantity: preciseAmount, unitLabel: "slice", basisPerUnit: preciseAmount, basis: "unit",
  }]);
  const exportPlanResponse = await request("/api/meal-plans", { cookie, body: {
    name: "Export plan", meals: [{ mealId: exportMeal.id, quantity: preciseAmount }],
  } });
  assert.equal(exportPlanResponse.status, 201);
  const exportPlan = await exportPlanResponse.json();
  const exportLogResponse = await request("/api/daily-log", { cookie, body: {
    date: "2024-02-29", kind: "meal", id: exportMeal.id, servings: 2,
  } });
  assert.equal(exportLogResponse.status, 201);
  const exportLog = await exportLogResponse.json();
  await prisma.$executeRaw`UPDATE "Food" SET "defaultAmount" = CAST(${String(preciseAmount)} AS REAL) WHERE "id" = ${exportFood.id}`;
  await prisma.$executeRaw`UPDATE "FoodNutrient" SET "per100g" = CAST(${String(preciseAmount)} AS REAL)
    WHERE "foodId" = ${exportFood.id} AND "nutrientId" = 1003`;
  await prisma.foodNutrientOverride.create({ data: {
    userId: firstUser.id, foodId: apple.id, nutrientId: 1003, per100Unit: 4,
  } });

  assert.equal((await request("/api/account/export")).status, 401);
  const exportResponse = await request("/api/account/export", { cookie });
  assert.equal(exportResponse.status, 200);
  assert.equal(exportResponse.headers.get("cache-control"), "no-store");
  assert.match(exportResponse.headers.get("content-disposition"), /attachment;.*nutrimetrics-export\.json/);
  const exported = await exportResponse.json();
  assert.equal(exported.formatVersion, 1);
  assert.equal(exported.profile.email, "test@example.com");
  assert.equal(exported.preferences.dailyGoals["1003"], goals[1003]);
  assert.ok(exported.preferences.nutrients.some((nutrient) => nutrient.id === 1003));
  assert.deepEqual(exported.preferences.foodTypes, allTypes);
  const exportedFood = exported.customFoods.find((food) => food.id === exportFood.id);
  assert.equal(exportedFood.defaultAmount, preciseAmount);
  assert.equal(exportedFood.nutrients.find((nutrient) => nutrient.id === 1003).value, preciseAmount);
  assert.ok(exported.savedUsdaFoods.some((food) => food.id === apple.id));
  assert.deepEqual(exported.nutrientOverrides.map(({ foodId, nutrientId, per100Unit }) =>
    ({ foodId, nutrientId, per100Unit })), [{ foodId: apple.id, nutrientId: 1003, per100Unit: 4 }]);
  const exportedMeal = exported.meals.find((item) => item.id === exportMeal.id);
  assert.equal(exportedMeal.entries[0].quantity, preciseAmount);
  assert.equal(exportedMeal.entries[0].basisPerUnit, preciseAmount);
  assert.equal(exportedMeal.entries[0].food.nutrients.find((nutrient) => nutrient.id === 1003).value, preciseAmount);
  assert.deepEqual(exported.plans.find((item) => item.id === exportPlan.id).meals,
    [{ mealId: exportMeal.id, quantity: preciseAmount }]);
  const exportedSnapshot = exported.foodLog.find((item) => item.id === exportLog.id).snapshot;
  assert.equal(exportedSnapshot.meal.name, "Export meal");
  assert.equal(exportedSnapshot.meal.entries[0].food.nutrients.find((nutrient) => nutrient.id === 1003).value, 300);
  assert.doesNotMatch(JSON.stringify(exported), /"password"|"passwordHash"|"sessions"|"accounts"/);
  assert.ok(!JSON.stringify(exported).includes("Private"));
  const secondExport = await (await request("/api/account/export", { cookie: secondCookie })).json();
  assert.equal(secondExport.profile.email, "second@example.com");
  assert.ok(secondExport.customFoods.some((food) => food.id === privateFood.id));
  assert.ok(!JSON.stringify(secondExport).includes("Export food"));

  const duplicate = await request("/api/auth/sign-up/email", {
    body: { name: "Other", email: "test@example.com", password },
  });

  assert.equal(duplicate.status, 200);
  assert.equal(cookieFrom(duplicate), "");
  const shortPassword = await request("/api/auth/sign-up/email", {
    body: { name: "Other", email: "other@example.com", password: "short" },
  });
  assert.notEqual(shortPassword.status, 200);
  const wrongPassword = await request("/api/auth/sign-in/email", {
    body: { email: "test@example.com", password: "wrong-password-12345" },
  });
  assert.notEqual(wrongPassword.status, 200);
  const signout = await request("/api/auth/sign-out", { body: {}, cookie });
  assert.equal(signout.status, 200);
  assert.equal(await (await request("/api/auth/get-session", { cookie })).json(), null);
  assert.equal((await request("/dashboard", { cookie, redirect: "manual" })).status, 307);

  const signin = await request("/api/auth/sign-in/email", {
    body: { email: "test@example.com", password },
  });
  assert.equal(signin.status, 200, await signin.text());
  assert.equal((await (await request("/api/auth/get-session", { cookie: cookieFrom(signin) })).json()).user.email, "test@example.com");

  const resetStart = smtp.emails.length;
  assert.equal((await request("/api/auth/request-password-reset", {
    body: { email: "test@example.com", redirectTo: `${baseUrl}/reset-password` },
  })).status, 200);
  const resetUrl = await emailUrl("Reset your NutriMetrics password", resetStart);
  const resetRedirect = await followEmailLink(resetUrl);
  assert.ok(resetRedirect.status >= 300 && resetRedirect.status < 400);
  const resetDestination = new URL(resetRedirect.headers.get("location"));
  const resetToken = resetDestination.searchParams.get("token");
  assert.ok(resetToken);
  const newPassword = "replacement-password-67890";
  assert.equal((await request("/api/auth/reset-password", {
    body: { newPassword, token: resetToken },
  })).status, 200);
  const updatedSignIn = await request("/api/auth/sign-in/email", {
    body: { email: "test@example.com", password: newPassword },
  });
  assert.equal(updatedSignIn.status, 200);
  const deletionStart = smtp.emails.length;
  const deletion = await request("/api/auth/delete-user", {
    cookie: cookieFrom(updatedSignIn),
    body: { password: newPassword, callbackURL: "/" },
  });
  const deletionBody = await deletion.json();
  assert.equal(deletion.status, 200, JSON.stringify(deletionBody));
  assert.equal(deletionBody.message, "Verification email sent");
  const deletionUrl = await emailUrl("Confirm NutriMetrics account deletion", deletionStart);
  const deleted = await followEmailLink(deletionUrl, cookieFrom(updatedSignIn));
  assert.ok(deleted.status >= 300 && deleted.status < 400,
    `Account deletion link failed: ${deleted.status} ${await deleted.text()} (${deletionUrl})`);
  assert.equal(await prisma.user.findUnique({ where: { email: "test@example.com" } }), null);
  assert.equal(await prisma.food.findUnique({ where: { id: exportFood.id } }), null);
  assert.equal(await prisma.meal.findUnique({ where: { id: exportMeal.id } }), null);
  assert.equal(await prisma.mealPlan.findUnique({ where: { id: exportPlan.id } }), null);
  assert.equal(await prisma.foodLog.findUnique({ where: { id: exportLog.id } }), null);
  assert.equal(await prisma.foodNutrientOverride.count({ where: { userId: firstUser.id } }), 0);
  assert.equal(await prisma.session.count({ where: { userId: firstUser.id } }), 0);
  assert.ok(await prisma.food.findUnique({ where: { id: privateFood.id } }));
  assert.ok(await prisma.food.findUnique({ where: { id: apple.id } }));
});

test("meal migration rolls back when legacy names conflict", { timeout: 60000 }, async (t) => {
  const file = join(process.cwd(), "prisma", `auth-test-${randomUUID()}.db`);
  const databaseUrl = `file:${file}`;
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  t.after(async () => {
    await prisma.$disconnect();
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      if (existsSync(file + suffix)) unlinkSync(file + suffix);
    }
  });
  function run(args) {
    return spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], { env, encoding: "utf8" });
  }
  for (const migration of ["20261122200445_init", "20261122202913_add_authentication"]) {
    assert.equal(run(["db", "execute", "--url", databaseUrl, "--file", `prisma/migrations/${migration}/migration.sql`]).status, 0);
    assert.equal(run(["migrate", "resolve", "--applied", migration]).status, 0);
  }
  await prisma.$executeRaw`INSERT INTO "User" ("id", "email", "updatedAt") VALUES ('user', 'migration@example.com', CURRENT_TIMESTAMP)`;
  await prisma.$executeRaw`INSERT INTO "MealPlan" ("id", "name", "userId", "updatedAt") VALUES ('plan', 'Plan', 'user', CURRENT_TIMESTAMP)`;
  await prisma.$executeRaw`INSERT INTO "Meal" ("id", "name", "date", "mealPlanId") VALUES ('one', 'Lunch', '2028-01-01', 'plan'), ('two', ' lunch ', '2028-01-02', 'plan')`;
  assert.notEqual(run(["migrate", "deploy"]).status, 0);
  const meals = await prisma.$queryRaw`SELECT "id", "date" FROM "Meal" ORDER BY "id"`;
  assert.deepEqual(meals.map((meal) => meal.date), ["2028-01-01", "2028-01-02"]);
  const columns = await prisma.$queryRaw`PRAGMA table_info("Food")`;
  assert.ok(!columns.some((column) => column.name === "nutrientBasis"));
});

test("authentication migration preserves existing records", { timeout: 60000 }, async (t) => {
  const file = join(process.cwd(), "prisma", `auth-test-${randomUUID()}.db`);
  const databaseUrl = `file:${file}`;
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  t.after(async () => {
    await prisma.$disconnect();
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      if (existsSync(file + suffix)) unlinkSync(file + suffix);
    }
  });

  function runPrisma(args) {
    const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], {
      env,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `Prisma command failed: ${result.stderr}`);
  }

  runPrisma(["db", "execute", "--url", databaseUrl, "--file", "prisma/migrations/20261122200445_init/migration.sql"]);
  runPrisma(["migrate", "resolve", "--applied", "20261122200445_init"]);
  await prisma.$executeRaw`INSERT INTO "User" ("id", "email", "passwordHash", "updatedAt") VALUES ('old-user', 'old@example.com', 'old-hash', CURRENT_TIMESTAMP)`;
  await prisma.$executeRaw`INSERT INTO "Session" ("id", "userId", "tokenHash", "expiresAt") VALUES ('old-session', 'old-user', 'old-token-hash', CURRENT_TIMESTAMP)`;
  await prisma.$executeRaw`INSERT INTO "Food" ("id", "name", "ownerId", "updatedAt") VALUES ('old-food', 'Old food', 'old-user', CURRENT_TIMESTAMP)`;
  await prisma.$executeRaw`INSERT INTO "Food" ("id", "name", "fdcId", "updatedAt") VALUES ('old-usda', 'Old USDA food', 12345, CURRENT_TIMESTAMP), ('unused-usda', 'Unused USDA food', 12346, CURRENT_TIMESTAMP)`;
  await prisma.$executeRaw`INSERT INTO "MealPlan" ("id", "name", "userId", "updatedAt") VALUES ('old-plan', 'Old plan', 'old-user', CURRENT_TIMESTAMP)`;
  await prisma.$executeRaw`INSERT INTO "Meal" ("id", "name", "date", "mealPlanId") VALUES ('old-meal', 'Old meal', '2028-01-02', 'old-plan')`;
  await prisma.$executeRaw`INSERT INTO "MealEntry" ("id", "mealId", "foodId", "grams") VALUES ('old-entry', 'old-meal', 'old-food', 150)`;
  await prisma.$executeRaw`INSERT INTO "MealEntry" ("id", "mealId", "foodId", "grams") VALUES ('old-usda-entry', 'old-meal', 'old-usda', 100)`;

  runPrisma(["migrate", "deploy"]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: "old-user" } })).passwordHash, "old-hash");
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: "old-user" } })).nutrientPreferences, null);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: "old-user" } })).foodTypePreferences, null);
  assert.equal((await prisma.session.findUniqueOrThrow({ where: { id: "old-session" } })).token, "old-token-hash");
  assert.equal((await prisma.food.findUniqueOrThrow({ where: { id: "old-food" } })).ownerId, "old-user");
  assert.equal((await prisma.mealPlan.findUniqueOrThrow({ where: { id: "old-plan" } })).userId, "old-user");
  assert.equal((await prisma.meal.findUniqueOrThrow({ where: { id: "old-meal" } })).name, "Old meal");
  const entry = await prisma.mealEntry.findUniqueOrThrow({ where: { id: "old-entry" } });
  assert.equal(entry.quantity, 150);
  assert.equal(entry.unitLabel, "g");
  assert.equal(entry.basisPerUnit, 1);
  assert.equal(entry.basis, "g");
  const membership = await prisma.mealPlanMeal.findFirstOrThrow({ where: { mealPlanId: "old-plan" } });
  assert.equal(membership.mealId, "old-meal");
  assert.equal(membership.userId, "old-user");
  assert.equal(membership.quantity, 1);
  assert.deepEqual(await prisma.userUsdaFood.findMany({ select: { userId: true, foodId: true } }), [{ userId: "old-user", foodId: "old-usda" }]);
  assert.equal((await prisma.food.findUniqueOrThrow({ where: { id: "old-usda" } })).usdaDataType, null);
  assert.equal((await prisma.food.findUniqueOrThrow({ where: { id: "old-usda" } })).usdaFetchedAt, null);
  assert.deepEqual(await prisma.$queryRaw`PRAGMA foreign_key_check`, []);
});
