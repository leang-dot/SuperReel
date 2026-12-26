import "dotenv/config";
import { chromium } from "playwright";

const BASE = process.env.SUPERREEL_UI || "http://127.0.0.1:5173/#/";
const results = [];
function check(name, ok, detail="") { results.push({name, ok:!!ok, detail}); console.log(`${ok?"PASS":"FAIL"} ${name}${detail?` :: ${detail}`:""}`); }

const executablePath = process.env.CHROME_PATH || 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage();
try {
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.getByRole("link", { name: "Scheduler", exact: true }).click();
  await page.waitForTimeout(1000);
  check("Scheduler page loads", await page.locator("text=Create scheduled post").isVisible().catch(()=>false));

  // month/week/day toggles
  for (const label of ["Day","Week","Month"]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.waitForTimeout(200);
  }
  check("Calendar view toggles render", await page.locator("text=Calendar").isVisible().catch(()=>false));

  // create a scheduled post via UI
  // select account
  const accountSelect = page.locator("select").nth(0);
  await accountSelect.waitFor({ timeout: 10000 });
  const options = await accountSelect.locator("option").allTextContents();
  const acct = options.find((o) => o && o.includes('UI Scheduler QA')) || options.find((o) => o && !o.includes("Select account"));
  if (acct) await accountSelect.selectOption({ label: acct });

  await page.locator('label:has-text("Content type") select').selectOption("picture");
  await page.waitForTimeout(500);
  // select first page checkbox
  const pageCheckbox = page.locator('label:has-text("QA Page") input[type="checkbox"]').first();
  if (await pageCheckbox.count()) {
    await pageCheckbox.check();
  } else {
    const anyPage = page.locator('label:has-text("Page") input[type="checkbox"]').first();
    if (await anyPage.count()) await anyPage.check();
    else {
      const fallback = page.locator('input[type="checkbox"]').first();
      await fallback.waitFor({ timeout: 10000 });
      await fallback.check();
    }
  }
  // select first media
  const mediaBtn = page.locator('button:has-text("MB")').first();
  await mediaBtn.waitFor({ timeout: 10000 });
  await mediaBtn.click();

  const when = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  const pad=(n)=>String(n).padStart(2,"0");
  const local = `${when.getFullYear()}-${pad(when.getMonth()+1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}`;
  await page.locator('input[type="datetime-local"]').fill(local);
  const createdCaption = `UI Phase6 ${Date.now()}`;
  await page.getByPlaceholder("Write a caption...").fill(createdCaption);
  await page.getByRole("button", { name: "Schedule post" }).click();
  await page.waitForTimeout(1200);
  check("UI can create scheduled post", await page.locator("text=Post scheduled.").isVisible().catch(()=>false));

  // edit the scheduled item created above (avoid stale past-dated jobs from other tests)
  let rowCaption = createdCaption;
  const createdRow = () => page.getByTestId("schedule-item").filter({ hasText: rowCaption });
  const editBtn = createdRow().getByRole("button", { name: "Edit" }).first();
  if (await editBtn.count()) {
    await editBtn.click();
    await page.waitForTimeout(300);
    const editedCaption = `UI Phase6 Edited ${Date.now()}`;
    await page.getByPlaceholder("Write a caption...").fill(editedCaption);
    await page.getByRole("button", { name: "Update schedule" }).click();
    await page.waitForTimeout(1000);
    check("UI can edit scheduled post", await page.locator("text=Scheduled post updated.").isVisible().catch(()=>false));
    rowCaption = editedCaption;
  } else {
    check("UI can edit scheduled post", false, "No Edit button found for created scheduled item");
  }

  // cancel the same scheduled item
  page.once('dialog', d => d.accept());
  const cancelBtn = createdRow().getByRole("button", { name: "Cancel" }).first();
  if (await cancelBtn.count()) {
    await cancelBtn.click();
    await page.waitForTimeout(1000);
    check("UI can cancel scheduled post", await page.locator("text=Scheduled post cancelled.").isVisible().catch(()=>false));
  } else {
    check("UI can cancel scheduled post", false, "No Cancel button found for created scheduled item");
  }

  // dashboard shortcuts visible
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForTimeout(1000);
  check("Dashboard shows scheduler shortcut", await page.getByRole("button", { name: "Open calendar" }).isVisible().catch(()=>false));
  check("Dashboard shows scheduled failed card", await page.locator("text=Scheduled failed").isVisible().catch(()=>false));

  const pass = results.filter(r=>r.ok).length;
  const fail = results.length-pass;
  console.log(`RESULT ${pass}/${results.length} passed, ${fail} failed`);
  if (fail) process.exit(1);
} finally {
  await context.close();
  await browser.close();
}
