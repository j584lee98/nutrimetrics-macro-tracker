import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

async function signUp(page: Page) {
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Browser Test");
  await page.getByLabel("Email").fill(`browser-${randomUUID()}@example.test`);
  await page.getByLabel("Password").fill("browser-test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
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
