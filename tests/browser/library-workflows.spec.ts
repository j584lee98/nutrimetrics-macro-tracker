import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

async function findEmailUrl(email: string, subject: string) {
  const sinkUrl = process.env.MOCK_EMAILS_URL;
  if (!sinkUrl) throw new Error("MOCK_EMAILS_URL is required for browser tests.");
  for (let attempt = 0; attempt < 50; attempt++) {
    const response = await fetch(`${sinkUrl}/emails`);
    const { emails } = await response.json() as { emails: string[] };
    const message = emails.map((item) => item
      .replace(/=\r?\n/g, "")
      .replace(/=([a-f\d]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))))
      .find((item) => item.includes(email) && item.toLowerCase().includes(`subject: ${subject.toLowerCase()}`));
    const link = message?.match(/https?:\/\/[^\s<>]+/)?.[0];
    if (link) return link;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No email received for ${subject}.`);
}

async function signUp(page: Page) {
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Browser Test");
  const email = `browser-${randomUUID()}@example.test`;
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("browser-test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("verification link");
  await page.goto(await findEmailUrl(email, "Verify your NutriMetrics email"));
  await page.waitForURL("**/dashboard");
}

async function createAppleMeal(page: Page) {
  await page.goto("/meals/new");
  await page.getByLabel("Add a food").fill("apple");
  const appleResult = page.getByRole("button", { name: /Test apple/ });
  await expect(appleResult).toBeVisible({ timeout: 20_000 });
  await appleResult.click();
}

test("meal editing displays rounded amounts while retaining editable values", async ({ page }) => {
  await signUp(page);
  await createAppleMeal(page);

  const amount = page.getByLabel("Amount");
  await amount.click();
  await amount.press("Control+A");
  await amount.type("175.04");
  await amount.press("Tab");
  await expect(amount).toHaveValue("175.0");
  await page.getByRole("textbox", { name: "Meal name" }).fill("Browser rounding meal");
  await page.getByRole("button", { name: "Save meal" }).click();
  await page.waitForURL("**/meals");

  await page.getByRole("link", { name: "Edit meal Browser rounding meal" }).click();
  const editAmount = page.getByLabel("Amount");
  await expect(editAmount).toHaveValue("175.0");
  await editAmount.click();
  await editAmount.press("Control+A");
  await editAmount.type("180.06");
  await editAmount.press("Tab");
  await expect(editAmount).toHaveValue("180.1");
  await page.getByRole("button", { name: "Save meal" }).click();
  await page.waitForURL("**/meals");
  await expect(page.getByRole("heading", { name: "Browser rounding meal" })).toBeVisible();
});

test("meal and plan builders warn when navigating away from changed drafts", async ({ page }) => {
  await signUp(page);
  await page.goto("/meals/new");
  await page.getByLabel("Meal name").fill("Unsaved meal");
  const mealWarning = await page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(mealWarning).toBe(true);

  await page.goto("/plans/new");
  await page.getByLabel("Plan name").fill("Unsaved plan");
  const planWarning = await page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(planWarning).toBe(true);
});

test("USDA search explains persistent DNS failures", async ({ page }) => {
  await signUp(page);
  await page.goto("/meals/new");
  await page.getByLabel("Add a food").fill("persistent network");
  await expect(page.locator(".food-suggestions [role=alert]")).toContainText(
    "Could not resolve the USDA server. Check your internet connection and DNS, then try again.",
    { timeout: 30_000 },
  );
  await expect(page.locator(".food-suggestions").getByRole("button", { name: "Retry USDA search" })).toBeVisible();
});

test("saved food refresh and daily log shortcuts preserve snapshots", async ({ page }) => {
  await signUp(page);
  const origin = new URL(page.url()).origin;
  expect((await page.request.post("/api/foods/import", {
    headers: { origin }, data: { fdcId: 124 },
  })).status()).toBe(200);
  await page.goto("/foods");
  await page.getByLabel("Search foods").fill("refreshable");
  await page.getByRole("button", { name: "Search foods" }).click();
  const saved = page.getByRole("region", { name: "Saved USDA foods" });
  const result = saved.locator("article").filter({ hasText: "Refreshable apple" });
  await expect(result).toContainText(/last fetched \d{4}-\d{2}-\d{2} UTC/);
  await expect(saved).toContainText("Existing food-log snapshots stay unchanged");
  await result.getByText("View cached nutrients").click();
  await expect(result.getByRole("row", { name: /Protein/ })).toContainText("2.0");
  await result.getByRole("button", { name: "Refresh Refreshable apple from USDA" }).click();
  await expect(saved.getByRole("status")).toContainText("was refreshed from USDA");
  const updated = saved.locator("article").filter({ hasText: "Refreshable apple" });
  await updated.getByText("View cached nutrients").click();
  await expect(updated.getByRole("row", { name: /Protein/ })).toContainText("7.0");
  await page.goto("/dashboard");
  const foodResponse = await page.request.post("/api/custom-foods", {
    headers: { origin },
    data: { name: "Quick food", amount: 100, unit: "g", nutrients: [{ id: 1003, value: 10 }] },
  });
  expect(foodResponse.status()).toBe(201);
  const food = await foodResponse.json() as { id: string };
  const logResponse = await page.request.post("/api/daily-log", {
    headers: { origin },
    data: { date: "2024-02-29", kind: "food", id: food.id, quantity: 25, basis: "g", unitLabel: "g", basisPerUnit: 1 },
  });
  expect(logResponse.status()).toBe(201);
  expect((await page.request.delete(`/api/custom-foods/${food.id}`, { headers: { origin } })).status()).toBe(204);

  await page.getByLabel("Date").fill("2024-03-01");
  await page.getByRole("button", { name: "Log Quick food again" }).click();
  await expect(page.locator(".meal-list > li")).toHaveCount(1);
  await page.getByRole("button", { name: "Copy previous day" }).click();
  await expect(page.locator(".meal-list > li")).toHaveCount(2);
  await expect(page.getByRole("status").filter({ hasText: "Copied 1 entry" })).toBeVisible();
  const first = page.locator(".meal-list > li").first();
  await first.getByRole("button", { name: "Edit Quick food in log" }).click();
  await first.getByLabel("Amount (g)").fill("40");
  await first.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Protein \(g\)/ })).toContainText("6.5");
  await first.getByRole("button", { name: "Duplicate Quick food in log" }).click();
  await expect(page.locator(".meal-list > li")).toHaveCount(3);
  await expect(page.getByRole("row", { name: /Protein \(g\)/ })).toContainText("10.5");
});

test("password recovery and account deletion work from account settings", async ({ page }) => {
  const email = `recovery-${randomUUID()}@example.test`;
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Recovery Test");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("browser-test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("verification link");
  await page.goto(await findEmailUrl(email, "Verify your NutriMetrics email"));
  await page.waitForURL("**/dashboard");

  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText("password reset link has been sent");
  await page.goto(await findEmailUrl(email, "Reset your NutriMetrics password"));
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  await page.getByLabel("New password").fill("browser-new-password-456");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByRole("status")).toContainText("password has been updated");

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("browser-new-password-456");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
  await page.goto("/options");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download JSON" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("nutrimetrics-export.json");
  const downloadPath = await download.path();
  const exported = JSON.parse(await readFile(downloadPath, "utf8")) as { profile: { email: string } };
  expect(exported.profile.email).toBe(email);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByLabel("Confirm your password").fill("browser-new-password-456");
  await page.getByRole("button", { name: "Request account deletion" }).click();
  await expect(page.locator(".field-hint")).toContainText("confirm account deletion");
  await page.goto(await findEmailUrl(email, "Confirm NutriMetrics account deletion"));
  await page.waitForURL("**/");
  await page.goto("/dashboard");
  await page.waitForURL("**/sign-in");
});
