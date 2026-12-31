import { expect, test } from '@playwright/test';

test.describe('Slice 00 walking skeleton auth flow', () => {
  test('redirects unauthenticated root to /login, handles invalid credentials, signs in with Enter, renders profile and signs out', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);

    const emailInput = page.getByLabel('Correo electrónico');
    const passwordInput = page.getByLabel('Contraseña');
    const submitButton = page.getByRole('button', { name: 'Entrar al sistema' });

    const submitBox = await submitButton.boundingBox();
    expect(submitBox).not.toBeNull();
    expect(submitBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    await emailInput.fill('admin@elsol.pe');
    await passwordInput.fill('ClaveIncorrecta!');
    await passwordInput.press('Enter');

    await expect(
      page.getByRole('alert').filter({ hasText: 'El correo o la contraseña no coinciden' }),
    ).toBeVisible();
    await expect(emailInput).toHaveValue('admin@elsol.pe');

    await passwordInput.fill('Admin1234!');
    await passwordInput.press('Enter');

    await expect(page).toHaveURL(/\/resumen$/);
    await expect(page.getByRole('heading', { name: 'Resumen del día' })).toBeVisible();
    await expect(page.getByRole('main').getByText('Bodega El Sol')).toBeVisible();
    await expect(page.getByRole('main').getByText('Administrador')).toBeVisible();
    await expect(page.getByTestId('dashboard-as-of')).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    const logoutButton = page.getByRole('button', { name: 'Cerrar sesión' });
    const logoutBox = await logoutButton.boundingBox();
    expect(logoutBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    await logoutButton.click();

    await expect(page).toHaveURL(/\/login$/);
  });
});
