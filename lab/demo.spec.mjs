import { test, expect } from '@playwright/test';
test('public demo end-to-end; no outbound data requests', async ({ page }) => {
  const external=[];
  page.on('request',req=>{if(!req.url().startsWith('http://127.0.0.1:8765/')) external.push(req.url());});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8765/lab/');
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'02 Sources'}).click();
  await page.getByRole('checkbox',{name:'figure outを選択'}).check();
  await page.getByRole('button',{name:'選択候補を取り込む（模擬）'}).click();
  await expect(page.getByText('1件を模擬取り込みしました。')).toBeVisible();
  await page.getByRole('link',{name:'03 Pipeline'}).click();
  await page.getByRole('button',{name:'模擬ジョブを実行'}).click();
  await expect(page.getByRole('cell',{name:'正常終了'})).toBeVisible();
  await page.getByRole('link',{name:'04 Data Quality'}).click();
  await page.getByLabel('表示対象').selectOption('selected');
  await expect(page.getByRole('cell',{name:'figure out',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'05 Review Workspace'}).click();
  await page.getByLabel('日本語の意味').fill('解明する');
  await page.getByLabel('判断理由').fill('合成例を確認');
  await page.getByRole('checkbox',{name:'合成データに対する模擬レビューであることを確認しました。'}).check();
  await page.getByRole('button',{name:'模擬承認'}).click();
  await expect(page.getByText('承認済み · 合成例を確認')).toBeVisible();
  await page.getByRole('link',{name:'06 Experiment Lab'}).click();
  await page.getByLabel('閾値を選択').selectOption('0');
  await expect(page.locator('#threshold-result')).toContainText('0.800');
  await page.getByRole('link',{name:'07 Releases'}).click();
  await page.getByRole('button',{name:'Goldプレビューを生成'}).click();
  await expect(page.locator('pre')).toContainText('"publication": false');
  await expect(page.locator('pre')).toContainText('解明する');
  await page.reload();
  await expect(page.getByText('承認された候補はありません。')).toBeVisible();
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});
test('mobile layout and direct routes',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  for(const [key,title] of Object.entries({overview:'Overview',sources:'Sources',pipeline:'Pipeline',quality:'Data Quality',review:'Review Workspace',experiments:'Experiment Lab',releases:'Releases'})){
    await page.goto('http://127.0.0.1:8765/lab/#'+key);
    await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    expect(await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,overflows:[...document.querySelectorAll('body *')].filter(x=>x.getBoundingClientRect().right>innerWidth+1 && !x.closest('.table-wrap,.sidebar nav')).map(x=>x.tagName+'.'+x.className).slice(0,10)})),key).toMatchObject({width:390});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),key).toBeTruthy();
  }
});
