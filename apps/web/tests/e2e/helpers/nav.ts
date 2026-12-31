import type { Page } from '@playwright/test';

export async function clickNavLink(page: Page, name: string): Promise<void> {
  const mobileToggle = page.getByTestId('mobile-menu-open');
  const isMobileViewport = (page.viewportSize()?.width ?? 1280) < 1024;
  if (isMobileViewport) {
    await mobileToggle.waitFor({ state: 'visible', timeout: 15_000 });
    await mobileToggle.click();
    const drawer = page.getByTestId('mobile-menu-drawer');
    await drawer.waitFor({ state: 'visible', timeout: 15_000 });
    await drawer.getByRole('link', { name, exact: true }).click();
    return;
  }
  await page.getByRole('link', { name, exact: true }).click();
}
