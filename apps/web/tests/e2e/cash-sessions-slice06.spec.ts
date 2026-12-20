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

test.describe('Slice 06 E2E: Abrir, continuar, contar billetes y monedas, diferencia Cajero/Admin, Movimientos', () => {
  test('executes full Slice 06 demo across desktop and mobile viewports', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(120_000);
    const tag = String(Math.floor(100 + Math.random() * 899));
    const boletaSeries = `B${tag}`;

    // 1. Admin login + ensure active cash_box, Efectivo enabled without ref, active auto Boleta series
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    const accountsRes = await page.request.get('/api/v1/accounts');
    expect(accountsRes.status()).toBe(200);
    const accountsJson = (await accountsRes.json()) as {
      items: Array<{ id: string; kind: string; name: string; isActive: boolean }>;
    };
    const activeCashBoxes = accountsJson.items
      .filter((a) => a.kind === 'cash_box' && a.isActive)
      .sort((a, b) => a.name.localeCompare(b.name));

    let targetCashBoxName = activeCashBoxes[0]?.name;
    let targetCashBoxId = activeCashBoxes[0]?.id;

    if (!targetCashBoxId || !targetCashBoxName) {
      targetCashBoxName = `Caja ${tag}`;
      await page.goto('/configuracion/cuentas');
      await page.getByTestId('open-new-account-button').click();
      const accountDialog = page.getByRole('dialog');
      await expect(accountDialog).toBeVisible();
      await accountDialog.getByLabel('Tipo de cuenta').selectOption('cash_box');
      await accountDialog.getByLabel('Nombre para identificarla').fill(targetCashBoxName);
      await accountDialog.getByLabel('Saldo inicial').fill('0.00');
      await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
      await expect(accountDialog).toBeHidden();
      await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

      const updatedAccRes = await page.request.get('/api/v1/accounts');
      const updatedAccJson = (await updatedAccRes.json()) as {
        items: Array<{ id: string; kind: string; name: string; isActive: boolean }>;
      };
      const created = updatedAccJson.items.find(
        (a) => a.kind === 'cash_box' && a.isActive && a.name === targetCashBoxName,
      );
      expect(created?.id).toBeTruthy();
      targetCashBoxId = created?.id ?? '';
    }

    // Ensure Efectivo ('008') is enabled and does not require operation reference
    await page.goto('/configuracion/formas-de-pago');
    const cashActiveCheckbox = page.getByLabel('Activa Efectivo', { exact: true });
    if (!(await cashActiveCheckbox.isChecked())) {
      await cashActiveCheckbox.check();
    }
    const cashRefCheckbox = page.getByLabel('Pedir número de operación Efectivo', { exact: true });
    if (await cashRefCheckbox.isChecked()) {
      await cashRefCheckbox.uncheck();
    }
    await page.getByRole('button', { name: 'Guardar formas de pago' }).click();
    await expect(page.getByText('Listo, guardamos el orden y las formas de pago.')).toBeVisible();

    // Ensure an active auto Boleta series exists
    await page.goto('/configuracion/comprobantes');
    await page.getByTestId('open-new-series-button').click();
    const seriesDialog = page.getByRole('dialog');
    await expect(seriesDialog).toBeVisible();
    await seriesDialog.getByLabel('Tipo de comprobante', { exact: true }).selectOption('03');
    await seriesDialog.getByLabel('Código de serie (4 caracteres)').fill(boletaSeries);
    await seriesDialog.getByLabel('¿Cómo se numerarán estos comprobantes?').selectOption('auto');
    await seriesDialog
      .getByLabel('Usar como serie predeterminada para este tipo de comprobante')
      .check();
    await seriesDialog.getByRole('button', { name: 'Agregar serie' }).click();
    await expect(seriesDialog).toBeHidden();
    await expect(page.getByText('Serie creada correctamente.')).toBeVisible();

    // Verify Seller is denied access on /caja
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');
    await page.goto('/caja');
    await expect(page.getByRole('heading', { name: 'No tienes acceso a Caja' })).toBeVisible();

    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    // 2. Demo 1: Admin opens cash box with S/ 200.00 & verifies Continuar con la caja abierta
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');
    await page.goto('/caja');

    // Close any pre-existing open session from a crashed run just in case
    await expect(
      page.getByTestId('open-cash-session-card').or(page.getByTestId('open-cash-form-card')),
    ).toBeVisible();
    if (await page.getByTestId('open-cash-session-card').isVisible()) {
      await page.getByTestId('continue-open-cash-button').click();
      await page.getByTestId('close-cash-submit-button').click();
      await expect(page.getByTestId('open-cash-form-card')).toBeVisible({ timeout: 10_000 });
    }

    await page.getByLabel('Caja', { exact: true }).selectOption(targetCashBoxId);
    await page.getByTestId('opening-amount-input').fill('200.00');
    await page.getByTestId('open-cash-submit-button').click();
    await expect(page.getByText('Listo, abrimos la caja del día.')).toBeVisible();
    await expect(page.getByTestId('open-cash-session-card')).toBeVisible();

    // Duplicate open at API level returns 409 with openSessionId, and reloading /caja offers "Continuar con la caja abierta"
    const dupRes = await page.request.post('/api/v1/cash-sessions/open', {
      headers: { 'Idempotency-Key': `dup-${tag}` },
      data: { accountId: targetCashBoxId, openingAmount: '100.00' },
    });
    expect(dupRes.status()).toBe(409);
    const dupProblem = (await dupRes.json()) as { openSessionId?: string };
    expect(dupProblem.openSessionId).toBeTruthy();

    await page.reload();
    const continueBtn = page.getByTestId('continue-open-cash-button');
    await expect(continueBtn).toBeVisible();
    await continueBtn.click();
    await expect(page.getByTestId('denom-bill-200')).toBeFocused();

    // 3. Demo 2: Emit & collect cash sales totaling S/ 1,300.00 (2 x S/ 650.00 under S/ 700 threshold) + S/ 50.00 outflow
    for (let i = 0; i < 2; i += 1) {
      await page.goto('/ventas/nueva');
      await page.getByLabel('Total', { exact: true }).fill('650');
      await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill('Sin identificar');
      await page.getByRole('button', { name: /Sin identificar/i }).click();
      await page.getByTestId('sale-submit-button').click();
      await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });
      await page.getByRole('button', { name: 'Registrar pago' }).click();
      await page.getByTestId('detail-collect-method-008').click();
      await page.getByTestId('detail-collect-submit').click();
      await expect(page.getByTestId('payment-receipt-dialog')).toBeVisible({ timeout: 15_000 });
      await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
      await expect(page.getByText('Cobrado', { exact: true })).toBeVisible({ timeout: 15_000 });
    }

    await page.goto('/movimientos');
    await page.getByTestId('open-new-movement-button').click();
    const movementDialog = page.getByRole('dialog');
    await expect(movementDialog).toBeVisible();
    await movementDialog.getByLabel('Cuenta o caja').selectOption(targetCashBoxId);
    await movementDialog.getByLabel('Tipo de movimiento').selectOption('out');
    await movementDialog.getByLabel('Importe').fill('50.00');
    await movementDialog
      .getByLabel('Descripción o motivo (opcional)')
      .fill(`Compra de agua ${tag}`);
    await movementDialog.getByRole('button', { name: 'Registrar movimiento' }).click();
    await expect(movementDialog).toBeHidden();
    await expect(page.getByText('Listo, registramos el movimiento.')).toBeVisible();

    // Return to /caja: expected should be 200 + 1300 - 50 = 1450.00
    await page.goto('/caja');
    await expect(page.getByTestId('expected-amount-value')).toContainText('1450.00');
    await page.getByTestId('continue-open-cash-button').click();

    // Count denominations matching S/ 1,450.00: 200×2 + 100×8 + 50×3 + 20×5
    await page.getByTestId('denom-bill-200').fill('2');
    await page.getByTestId('denom-bill-100').fill('8');
    await page.getByTestId('denom-bill-50').fill('3');
    await page.getByTestId('denom-bill-20').fill('5');

    await expect(page.getByTestId('counted-total-value')).toContainText('1450.00');
    await expect(page.getByTestId('cash-difference-banner')).toContainText('Coincide');

    if (isMobile) {
      const mobileFit = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      expect(mobileFit.scrollW).toBeLessThanOrEqual(mobileFit.clientW + 1);
    }

    await page.getByTestId('close-cash-submit-button').click();
    await expect(page.getByText('Listo, cerramos la caja con S/ 1450.00.')).toBeVisible();

    // 4. Demo 3a: Cashier opens with S/ 100.00, counts S/ 80.00 -> Faltan S/ 20.00, cannot register adjustment
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    await loginAs(page, 'cajero@elsol.pe', 'Cajero1234!');
    await page.goto('/caja');

    await page.getByLabel('Caja', { exact: true }).selectOption(targetCashBoxId);
    await page.getByTestId('opening-amount-input').fill('100.00');
    await page.getByTestId('open-cash-submit-button').click();
    await expect(page.getByTestId('open-cash-session-card')).toBeVisible();
    await page.getByTestId('continue-open-cash-button').click();

    await page.getByTestId('denom-bill-20').fill('4');
    await expect(page.getByTestId('counted-total-value')).toContainText('80.00');
    await expect(page.getByTestId('cash-difference-banner')).toContainText('Faltan S/ 20.00');

    // Accessible prevention: register adjustment option is disabled with visible inline explanation
    await expect(page.getByTestId('difference-register-radio')).toBeDisabled();
    await expect(page.getByTestId('cashier-adjustment-restriction')).toBeVisible();

    await page.getByTestId('difference-leave-radio').check();
    await page.getByTestId('close-cash-submit-button').click();
    await expect(page.getByText('Listo, cerramos la caja con S/ 80.00.')).toBeVisible();

    // 5. Demo 3b: Admin opens with S/ 100.00, counts S/ 80.00 -> approves shortage adjustment
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');
    await page.goto('/caja');

    await page.getByLabel('Caja', { exact: true }).selectOption(targetCashBoxId);
    await page.getByTestId('opening-amount-input').fill('100.00');
    await page.getByTestId('open-cash-submit-button').click();
    await expect(page.getByTestId('open-cash-session-card')).toBeVisible();
    await page.getByTestId('continue-open-cash-button').click();

    await page.getByTestId('denom-bill-20').fill('4');
    await expect(page.getByTestId('cash-difference-banner')).toContainText('Faltan S/ 20.00');

    const registerRadio = page.getByTestId('difference-register-radio');
    await expect(registerRadio).toBeEnabled();
    await registerRadio.check();
    await page.getByTestId('adjustment-reason-input').fill(`Vuelto de más ${tag}`);

    await page.getByTestId('close-cash-submit-button').click();
    await expect(page.getByText('Listo, cerramos la caja con S/ 80.00.')).toBeVisible();
    await page.getByTestId('cash-tab-history').click();
    await expect(page.getByTestId('cash-sessions-history')).toContainText(`Vuelto de más ${tag}`);
    await expect(page.getByTestId('cash-sessions-history')).toContainText(
      'Aprobado por Carlos Mendoza',
    );

    // 6. Demo 4: Movimientos shows apertura, cierre, ajuste, and prior movements intact
    await page.goto('/movimientos');
    await expect(page.getByText(`Compra de agua ${tag}`)).toBeVisible();
    await expect(page.getByText('Apertura de caja').first()).toBeVisible();
    await expect(page.getByText('Cierre de caja').first()).toBeVisible();
    await expect(page.getByText(`Ajuste por faltante de caja: Vuelto de más ${tag}`)).toBeVisible();

    if (isMobile) {
      const mobileFit = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      expect(mobileFit.scrollW).toBeLessThanOrEqual(mobileFit.clientW + 1);
    }
  });
});
