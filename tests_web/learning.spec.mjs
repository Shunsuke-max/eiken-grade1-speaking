import {test,expect} from "@playwright/test";
const url="http://127.0.0.1:8765/";
test("daily session is separate from search, hides answer and persists rating",async({page})=>{
 await page.goto(url);await expect(page.locator("#learning-new")).toHaveText("108");
 await page.locator("#search").fill("no_such_expression_01234");
 await page.locator("#learning-start").click();
 await expect(page.locator("#learning-session")).toHaveText("DAILY PRACTICE · 1 / 5");
 await expect(page.locator("#answer")).toBeHidden();
 await page.locator("#reveal").click();
 await page.locator('[data-grade="known"]').click();
 await expect(page.locator("#learning-feedback")).toHaveText("次の復習：1日後");
 await expect(page.locator('[data-grade="known"]')).toBeDisabled();
 await expect(page.locator("#learning-scheduled")).toHaveText("1");
 await page.locator("#next").click();
 await expect(page.locator("#learning-session")).toHaveText("DAILY PRACTICE · 2 / 5");
 await expect(page.locator("#answer")).toBeHidden();
 await page.reload();
 await expect(page.locator("#learning-scheduled")).toHaveText("1");
 await expect(page.locator("#learning-new")).toHaveText("107");
 await page.locator("#eiken").click();
 await expect(page.locator("#learning-new")).toHaveText("300");
 await expect(page.locator("#learning-comparison")).toBeHidden();
});
test("legacy rating migrates to due and existing comparison data is usable",async({page})=>{
 await page.addInitScript(()=>localStorage.setItem("expression-progress-v1",JSON.stringify({"conversation:c001":"known"})));
 await page.goto(url);
 await expect(page.locator("#learning-due")).toHaveText("1");
 await page.locator("#comparison-title").click();
 await expect(page.locator(".comparison-member")).toHaveCount(7);
 await page.locator("#comparison-group").selectOption("disagreement");
 await expect(page.locator(".comparison-member")).toHaveCount(5);
 await page.locator(".comparison-member").first().getByRole("button",{name:"この表現を練習"}).click();
 await expect(page.locator("#practice")).toBeVisible();
 await expect(page.locator("#answer")).toBeHidden();
});
test("session completion reports rated count and skips do not create records",async({page})=>{
 await page.goto(url);await expect(page.locator("#learning-new")).toHaveText("108");
 await page.locator("#learning-limit").selectOption("5");await page.locator("#learning-start").click();
 for(let i=0;i<5;i++)await page.locator("#next").click();
 await expect(page.locator("#practice")).toBeHidden();
 await expect(page.locator("#learning-summary")).toContainText("0 / 5");
 await expect(page.locator("#learning-new")).toHaveText("108");
});

test("learning home precedes search, practice progresses and returns focus",async({page})=>{
 await page.goto(url);await expect(page.locator("#learning-new")).toHaveText("108");
 expect(await page.evaluate(()=>!!(document.querySelector("#learning-start").compareDocumentPosition(document.querySelector("#search"))&Node.DOCUMENT_POSITION_FOLLOWING))).toBeTruthy();
 await page.locator("#learning-start").click();await expect(page.locator("#session-progress")).toHaveAttribute("value","1");await expect(page.locator("#next")).toHaveText("スキップ");
 await page.locator("#reveal").click();await expect(page.locator("#reveal")).toBeHidden();
 await page.locator('[data-grade="known"]').click();await expect(page.locator("#next")).toHaveText("次の問題");await expect(page.locator('[data-grade="known"]')).toHaveAttribute("aria-pressed","true");
 await page.locator("#next").click();await expect(page.locator("#session-progress")).toHaveAttribute("value","2");await expect(page.locator("#reveal")).toBeVisible();
 await page.locator("#close").click();await expect(page.locator("#practice")).toBeHidden();await expect(page.locator("#learning-start")).toBeFocused();
});
test("empty search can be reset",async({page})=>{
 await page.goto(url);await expect(page.locator("#learning-new")).toHaveText("108");
 await page.locator("#search").fill("no_such_expression_01234");await expect(page.locator("#empty")).toBeVisible();
 await page.locator("#empty-reset").click();await expect(page.locator("#search")).toHaveValue("");await expect(page.locator("#empty")).toBeHidden();await expect(page.locator("#reset-filters")).toBeHidden();
});
