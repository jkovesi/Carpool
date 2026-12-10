import { test, expect } from '@playwright/test';

test('has title carpool', async ({ page }) => {
  await page.goto('/');

  // Expect a title "to contain" a substring.
  await expect(page).toHaveTitle(/Telekocsi/);
});

test('titles', async ({ page }) => {
  await page.goto('/');

  // Expect a title "to contain" a substring.
  await expect(page).toHaveTitle(/Telekocsi/);
  await expect(page.getByRole('heading', { name: 'Utazz együtt' })).toBeVisible();
  await expect(page.getByText('Csatlakozz sofőrökhöz')).toBeVisible();
  await expect(page.getByText('Csatlakozz sofőrökhöz, akik épp oda tartanak, ahova te is', { exact: true })).toBeVisible();
});

test('kezdőlap betölti a hirdetéseket', async ({ page }) => {
  const rides = page.waitForResponse(r => r.url().includes('/rest/v1/ride_details'));
  await page.goto('/');
  await expect(page).toHaveTitle(/Telekocsi/);

  const resp = await rides;
  expect(resp.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 2 }))
    .toHaveText(/\d+ elérhető út/, { timeout: 10_000 });
  
  const img = page.locator('.grid button img').first();
await expect(img).toBeVisible();
await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0),
  { timeout: 10_000 }).toBe(true);
});

// KAN-60: lapozás — a lista legfeljebb 24 kártyát mutat elsőre, a számláló a teljes találatszámot írja ki.
test('főoldal: lapozás és találatszám (KAN-60)', async ({ page }) => {
  await page.goto('/');
  const heading = page.getByRole('heading', { level: 2 });
  await expect(heading).toHaveText(/\d+ elérhető út/, { timeout: 10_000 });
  const total = Number((await heading.textContent())!.match(/(\d+)/)![1]);
  const loadMore = page.getByTestId('rides-load-more');
  if (total > 24) {
    await expect(page.getByTestId('rides-shown')).toHaveText(`24 / ${total} út megjelenítve`);
    await loadMore.click();
    await expect(page.getByTestId('rides-shown')).toHaveText(`${Math.min(48, total)} / ${total} út megjelenítve`);
  } else {
    await expect(loadMore).toHaveCount(0);
  }
});

// Település-választó (KAN-58): irányítószámra is javasol.
test('település-választó: irányítószám → település (KAN-58)', async ({ page }) => {
  await page.goto('/');
  const from = page.getByRole('combobox').first();
  await from.fill('2230');
  await expect(page.getByRole('option', { name: /Gyömrő/ })).toBeVisible({ timeout: 10_000 });
});
