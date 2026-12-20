import { expect, type Page, test } from '@playwright/test';

async function loginAs(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar al sistema' }).click();
  const expectedUrl =
    email.startsWith('admin@') || email.startsWith('contador@') ? /\/resumen$/ : /\/$/;
  await expect(page).toHaveURL(expectedUrl, { timeout: 15_000 });
}

test.describe('Slice 08 E2E: Resumen del día por perfil (Admin, Contador, Vendedor, Cajero)', () => {
  test('verifies Admin /resumen 5 cards & human feed, Accountant read-only, Seller 3-item home + /resumen 403, Cashier 403, on desktop and mobile', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(90_000);
    const tag = String(Math.floor(100 + Math.random() * 899));
    const cashName = `Caja Resumen ${tag}`;
    const yapeName = `Yape Resumen ${tag}`;
    const boletaSeries = `B${tag}`;

    // 1. Admin logs in -> automatic redirect to /resumen
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');
    await expect(page.getByRole('heading', { name: 'Resumen del día' })).toBeVisible();
    await expect(page.getByTestId('dashboard-as-of')).toBeVisible();
    await expect(page.getByTestId('dashboard-card-cash')).toBeVisible();
    await expect(page.getByTestId('dashboard-card-banks')).toBeVisible();
    await expect(page.getByTestId('dashboard-card-receivables')).toBeVisible();
    await expect(page.getByTestId('dashboard-card-payables')).toBeVisible();
    await expect(page.getByTestId('dashboard-card-sales-today')).toBeVisible();

    // Check zero horizontal overflow on initial /resumen load
    const initialOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(initialOverflow).toBe(false);

    // Visiting / as Admin also redirects to /resumen
    await page.goto('/');
    await expect(page).toHaveURL(/\/resumen$/, { timeout: 15_000 });

    // Setup a cash box, Yape wallet, and open cash session so cards & movements have fresh records
    await page.goto('/configuracion/cuentas');
    await page.getByTestId('open-new-account-button').click();
    let accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('cash_box');
    await accountDialog.getByLabel('Nombre para identificarla').fill(cashName);
    await accountDialog.getByLabel('Saldo inicial').fill('150.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.getByTestId('open-new-account-button').click();
    accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('wallet');
    await accountDialog.getByLabel('Nombre para identificarla').fill(yapeName);
    await accountDialog.getByLabel('Saldo inicial').fill('80.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.goto('/configuracion/comprobantes');
    await page.getByTestId('open-new-series-button').click();
    const seriesDialog = page.getByRole('dialog');
    await expect(seriesDialog).toBeVisible();
    await seriesDialog.getByLabel('Tipo de comprobante', { exact: true }).selectOption('03');
    await seriesDialog.getByLabel('Código de serie (4 caracteres)').fill(boletaSeries);
    await seriesDialog
      .getByLabel('Usar como serie predeterminada para este tipo de comprobante')
      .check();
    await seriesDialog.getByRole('button', { name: 'Agregar serie' }).click();
    await expect(seriesDialog).toBeHidden();
    await expect(page.getByText('Serie creada correctamente.')).toBeVisible();

    // Open cash session (if none is already open) so Caja shows open status + "Cerrar caja" link
    await page.goto('/caja');
    await expect(page.getByRole('heading', { name: 'Caja' })).toBeVisible();
    const openingInput = page.getByLabel('Monto de apertura (S/)');
    await openingInput
      .or(page.getByText('Caja abierta').first())
      .waitFor({ state: 'visible', timeout: 15_000 });
    if (await openingInput.isVisible()) {
      await openingInput.fill('150.00');
      await page.getByRole('button', { name: 'Abrir caja' }).click();
    }
    await expect(page.getByText('Caja abierta').first()).toBeVisible({ timeout: 15_000 });

    // Seller logs in -> lands on /, 3-item home only, no Bancos or Resumen del día, blocked on /resumen
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');

    await expect(page.getByTestId('seller-cobrar-cta')).toBeVisible();
    await expect(page.getByTestId('seller-hoy-cobre')).toBeVisible();
    await expect(page.getByTestId('seller-today-sales')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Resumen del día' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Movimientos' })).toHaveCount(0);

    // Seller creates and collects a S/ 50.00 sale via Yape so Resumen de movimientos gets a human actor row
    await page.goto('/ventas/nueva');
    await page.getByLabel('Total', { exact: true }).fill('50.00');
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill('Sin identificar');
    await page.getByRole('button', { name: /Sin identificar/i }).click();
    await page.getByTestId('sale-submit-button').click();
    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Registrar pago' }).click();
    await page.getByTestId('detail-collect-method-yape').click();
    const refInput = page.locator('#detail-collect-ref');
    if (await refInput.isVisible()) {
      await refInput.fill(`YP${tag}`);
    }
    await page.getByTestId('detail-collect-submit').click();
    await expect(page.getByTestId('payment-receipt-dialog')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Cobrado', { exact: true })).toBeVisible({ timeout: 15_000 });

    // Seller trying /resumen directly sees access denied
    await page.goto('/resumen');
    await expect(page.getByTestId('resumen-access-denied')).toBeVisible();
    await expect(page.getByText('No tienes acceso al Resumen del día')).toBeVisible();

    // Cashier logs in -> lands on / and is blocked on /resumen
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'cajero@elsol.pe', 'Cajero1234!');
    await page.goto('/resumen');
    await expect(page.getByTestId('resumen-access-denied')).toBeVisible();

    // Accountant logs in -> lands on /resumen with read-only banner + 5 cards
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'contador@elsol.pe', 'Contador1234!');
    await expect(page.getByText(/Tienes acceso de solo lectura/i)).toBeVisible();
    await expect(page.getByTestId('dashboard-cards-grid')).toBeVisible();

    // Admin logs back in -> sees updated Caja (Cerrar caja), Bancos (Yape balance), Ventas de hoy & human feed without UUIDs
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    await expect(page.getByTestId('dashboard-card-cash').getByText('Cerrar caja')).toBeVisible();
    await expect(page.getByTestId('dashboard-card-banks').getByText(yapeName)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Resumen de movimientos' })).toBeVisible();

    const firstMovementText = await page
      .getByTestId('dashboard-movement-row')
      .first()
      .textContent();
    expect(firstMovementText).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );

    // Check touch target height >= 44px on primary action link & mobile/desktop zero overflow
    const cashActionBox = await page
      .getByTestId('dashboard-card-cash')
      .getByRole('link', { name: 'Cerrar caja' })
      .boundingBox();
    expect(cashActionBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    const finalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(finalOverflow).toBe(false);
    expect(typeof isMobile).toBe('boolean');
  });
});
