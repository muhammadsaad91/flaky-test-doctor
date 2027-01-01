const { test, expect } = require('@playwright/test');

test('stable: product page has a title', async ({ page }) => {
  await page.goto('/product');
  await expect(page.getByRole('heading')).toHaveText('Keyboard');
});


// Cause: the discount is sometimes slower than the fixed wait.
test('pays the discounted price', async ({ page }) => {
  await page.goto('/checkout');
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page.getByRole('status')).toHaveText('Paid $90');
});

// Cause: the reviews API sometimes answers 503.
test('shows two reviews', async ({ page }) => {
  await page.goto('/product');
  await expect(page.getByRole('listitem')).toHaveCount(2);
});

// Cause: two requests race and the last answer wins.
test('shows results for the full search', async ({ page }) => {
  await page.goto('/search');
  await page.waitForTimeout(400);
  await expect(page.getByTestId('result')).toHaveText('Results for keyboard');
});

test('adds to the cart', async ({ page }) => {
  await page.goto('/cart');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByTestId('count')).not.toHaveText('0');
});

// Cause: the test above leaves an item in the shared cart.
test('cart starts empty', async ({ page }) => {
  await page.goto('/cart');
  await expect(page.getByTestId('count')).toHaveText('0');
});

// Cause: random in the page. The doctor should admit it cannot tell.
test('shows the sale banner', async ({ page }) => {
  await page.goto('/banner');
  await expect(page.getByText('Sale')).toBeVisible();
});
