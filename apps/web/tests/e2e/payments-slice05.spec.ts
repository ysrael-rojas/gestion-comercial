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

test.describe('Slice 05 E2E: Formas de pago, pantalla Vendedor, cobro en 3 toques, bancarización, fallo de red y reversión', () => {
  test('executes full Slice 05 demo across desktop and mobile viewports', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(90_000);
    const tag = String(Math.floor(100 + Math.random() * 899));
    const boletaSeries = `B${tag}`;
    const cashName = `Caja ${tag}`;
    const yapeName = `Yape ${tag}`;
    const bankName = `BCP ${tag}`;

    // 1. Admin setup: accounts (Caja, Yape, BCP), active auto Boleta series, and Formas de pago order
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    await page.goto('/configuracion/cuentas');
    await page.getByTestId('open-new-account-button').click();
    let accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('cash_box');
    await accountDialog.getByLabel('Nombre para identificarla').fill(cashName);
    await accountDialog.getByLabel('Saldo inicial').fill('100.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.getByTestId('open-new-account-button').click();
    accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('wallet');
    await accountDialog.getByLabel('Nombre para identificarla').fill(yapeName);
    await accountDialog.getByLabel('Saldo inicial').fill('0.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.getByTestId('open-new-account-button').click();
    accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('bank');
    await accountDialog.getByLabel('Nombre para identificarla').fill(bankName);
    await accountDialog.getByLabel('Banco (opcional)').fill('BCP');
    await accountDialog.getByLabel('Saldo inicial').fill('0.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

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

    // Demo 1: Configurar Formas de pago -> Yape primero + requiere referencia
    await page.goto('/configuracion/formas-de-pago');
    await expect(page.getByRole('heading', { name: 'Formas de pago' })).toBeVisible();

    const yapeActive = page.getByLabel('Activa Yape');
    if (!(await yapeActive.isChecked())) {
      await yapeActive.check();
    }
    const yapeRef = page.getByLabel('Pedir número de operación Yape');
    if (!(await yapeRef.isChecked())) {
      await yapeRef.check();
    }

    // Move Yape to position 1 using keyboard-accessible Subir button if not already first
    const moveUpYape = page.getByRole('button', { name: 'Subir Yape' });
    while (await moveUpYape.isEnabled()) {
      await moveUpYape.click();
    }

    await page.getByRole('button', { name: 'Guardar formas de pago' }).click();
    await expect(page.getByText('Listo, guardamos el orden y las formas de pago.')).toBeVisible();

    const custRes = await page.request.post('/api/v1/counterparties', {
      data: {
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: String(41000000 + Number(tag)),
        legalName: `Luis Torres ${tag}`,
      },
    });
    expect(custRes.status()).toBe(201);

    // Sign out Admin and log in as Seller
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    // Demo 2: Pantalla inicial del Vendedor (3 elementos, sin scroll en 390x844)
    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');

    const cobrarCta = page.getByTestId('seller-cobrar-cta');
    await expect(cobrarCta).toBeVisible();
    await expect(page.getByTestId('seller-hoy-cobre')).toBeVisible();
    await expect(page.getByText(/actualizado/i)).toBeVisible();
    await expect(page.getByTestId('seller-today-sales')).toBeVisible();

    const ctaBox = await cobrarCta.boundingBox();
    expect(ctaBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(ctaBox?.width ?? 0).toBeGreaterThanOrEqual(44);

    if (isMobile) {
      const mobileFit = await page.evaluate(() => ({
        scrollH: document.documentElement.scrollHeight,
        innerH: window.innerHeight,
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      expect(mobileFit.scrollW).toBeLessThanOrEqual(mobileFit.clientW + 1);
      expect(mobileFit.scrollH).toBeLessThanOrEqual(mobileFit.innerH + 1);
    }

    // Demo 3: Emitir venta al contado y registrar cobro explícito con botón (S/ 118.00 en Yape con referencia)
    await cobrarCta.click();
    await expect(page).toHaveURL(/\/ventas\/nueva$/);

    await page.getByLabel('Total', { exact: true }).fill('118');
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill('Sin identificar');
    await page.getByTestId('quick-generic-customer-btn').click();
    await expect(page.getByTestId('cash-condition-notice')).toBeVisible();
    await page.getByTestId('sale-submit-button').click();

    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });
    const createdSaleHref = new URL(page.url()).pathname;

    await page.getByRole('button', { name: 'Registrar pago' }).click();

    const yapeBtn = page.getByTestId('detail-collect-method-yape');
    const efectivoBtn = page.getByTestId('detail-collect-method-008');
    const yapeBox = await yapeBtn.boundingBox();
    const cashBox = await efectivoBtn.boundingBox();
    expect(yapeBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(yapeBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(cashBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    const firstMethodTestId = await page
      .locator('[data-testid^="detail-collect-method-"]')
      .first()
      .getAttribute('data-testid');
    expect(firstMethodTestId).toBe('detail-collect-method-yape');

    await yapeBtn.click();
    const refInput = page.locator('#detail-collect-ref');
    await expect(refInput).toBeVisible();
    await refInput.fill(`OP-${tag}-118`);
    await page.getByTestId('detail-collect-submit').click();

    await expect(page.getByTestId('payment-receipt-dialog')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Listo, registramos el cobro.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Cobrado', { exact: true })).toBeVisible();

    // Demo 4a: Prevención boleta sin identificar (>= S/ 700) y bancarización (>= S/ 2,000)
    await page.goto('/ventas/nueva');
    await page.getByLabel('Total', { exact: true }).fill('2500');
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill('Sin identificar');
    await page.getByTestId('quick-generic-customer-btn').click();
    await expect(page.getByText(/700\.00/)).toBeVisible();

    await page.getByRole('button', { name: 'Cambiar' }).click();
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill(`Luis Torres ${tag}`);
    await page
      .getByRole('listbox')
      .getByRole('button', { name: new RegExp(`Luis Torres ${tag}`) })
      .click();
    await page.getByTestId('sale-submit-button').click();
    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });

    await page.getByRole('button', { name: 'Registrar pago' }).click();
    await expect(page.getByTestId('detail-collect-method-008')).toBeDisabled();
    await expect(
      page
        .getByRole('dialog')
        .getByRole('alert')
        .getByText(/2,?000\.00/),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar' }).click();

    // Demo 4b: Simular fallo de red al registrar cobro, preservar Idempotency-Key y reintentar
    await page.goto('/ventas/nueva');
    await page.getByLabel('Total', { exact: true }).fill('85');
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill('Sin identificar');
    await page.getByTestId('quick-generic-customer-btn').click();
    await page.getByTestId('sale-submit-button').click();
    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });

    await page.getByRole('button', { name: 'Registrar pago' }).click();

    const sentKeys: string[] = [];
    let shouldAbort = true;
    await page.route('**/api/v1/payments', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      const key = route.request().headers()['idempotency-key'];
      if (key) sentKeys.push(key);
      if (shouldAbort) {
        shouldAbort = false;
        await route.abort('failed');
        return;
      }
      await route.continue();
    });

    await page.getByTestId('detail-collect-method-yape').click();
    await page.locator('#detail-collect-ref').fill(`OP-${tag}-NET`);
    await page.getByTestId('detail-collect-submit').click();

    await expect(page.getByTestId('detail-collect-error')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#detail-collect-ref')).toHaveValue(`OP-${tag}-NET`);

    await page.getByTestId('detail-collect-submit').click();
    await expect(page.getByTestId('payment-receipt-dialog')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Listo, registramos el cobro.')).toBeVisible({ timeout: 15_000 });
    await page.unroute('**/api/v1/payments');

    expect(sentKeys).toHaveLength(2);
    expect(sentKeys[0]).toBe(sentKeys[1]);

    // Check Seller home reflects Hoy cobré updated
    await page.goto('/');
    await expect(page.getByTestId('seller-hoy-cobre-amount')).not.toHaveText('S/ 0.00');

    // Demo 5: Reversión por Administrador -> status = 'reversed' y contra-movimiento en Movimientos
    if (isMobile) {
      await page.getByRole('button', { name: 'Cerrar sesión' }).first().click();
    } else {
      await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    }
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');
    await page.goto(createdSaleHref ?? '/ventas');
    await expect(page.getByTestId('sale-payments-section')).toBeVisible();
    await expect(page.getByText('Cobrado', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Revertir cobro' }).click();
    await page.getByLabel('Motivo de la reversión (opcional)').fill(`Prueba reversión ${tag}`);
    await page.getByRole('button', { name: 'Confirmar reversión' }).click();

    await expect(
      page.getByText('Listo, el cobro quedó revertido y el saldo de la cuenta se actualizó.'),
    ).toBeVisible();
    await expect(page.getByText('Revertido', { exact: true })).toBeVisible();

    await page.goto('/movimientos');
    await expect(page.getByText(`Reversión de cobro: Prueba reversión ${tag}`)).toBeVisible();
  });
});
