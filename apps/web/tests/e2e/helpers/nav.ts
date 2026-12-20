import type { Page } from '@playwright/test';

export async function clickNavLink(page: Page, name: string): Promise<void> {
  const mobileToggle = page.getByTestId('mobile-menu-open');
  if (await mobileToggle.isVisible()) {
    await mobileToggle.click();
    const drawer = page.getByTestId('mobile-menu-drawer');
    await drawer.waitFor({ state: 'visible' });
    await drawer.getByRole('link', { name, exact: true }).click();
    return;
  }
  await page.getByRole('link', { name, exact: true }).click();
}
