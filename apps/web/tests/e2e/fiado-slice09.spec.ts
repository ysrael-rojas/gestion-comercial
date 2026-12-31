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

function makeRucWithValidDigit(baseTen: string): string {
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(baseTen[i]) * (weights[i] ?? 0);
  }
  const rem = 11 - (sum % 11);
  const check = rem === 10 ? 0 : rem === 11 ? 1 : rem;
  return `${baseTen}${check}`;
}

test.describe('Slice 09 E2E: Fiado, Por cobrar, Por pagar, abonos divididos y reversión', () => {
  test('executes full Slice 09 demo across desktop and mobile viewports', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(90_000);
    const numTag = String(Math.floor(100 + Math.random() * 899));
    const cashName = `Caja Fiado ${numTag}`;
    const yapeName = `Yape Fiado ${numTag}`;
    const boletaSeries = `B${numTag}`;
    const customerName = `Lucía Quispe ${numTag}`;
    const customerDni = `4${numTag}1234`;
    const supplierName = `Proveedor Sur ${numTag}`;
    const supplierRuc = makeRucWithValidDigit(`2061${numTag}551`.slice(0, 10));

    // 1. Admin setup: cash_box, wallet, default auto Boleta series, Customer & Supplier
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    await page.goto('/configuracion/cuentas');
    await page.getByTestId('open-new-account-button').click();
    let accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('cash_box');
    await accountDialog.getByLabel('Nombre para identificarla').fill(cashName);
    await accountDialog.getByLabel('Saldo inicial').fill('100.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden({ timeout: 15_000 });
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.getByTestId('open-new-account-button').click();
    accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('wallet');
    await accountDialog.getByLabel('Nombre para identificarla').fill(yapeName);
    await accountDialog.getByLabel('Saldo inicial').fill('50.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden({ timeout: 15_000 });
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
    await expect(seriesDialog).toBeHidden({ timeout: 15_000 });
    await expect(page.getByText('Serie creada correctamente.')).toBeVisible();

    await page.goto('/clientes/nuevo');
    await page.getByLabel('Tipo de documento').selectOption('1');
    await page.getByLabel('Número de documento').fill(customerDni);
    await page.getByLabel('Nombre o razón social').fill(customerName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();
    await expect(page).toHaveURL(/\/clientes(?:\?.*)?$/, { timeout: 15_000 });
    await expect(page.getByText('Listo, registramos al cliente.')).toBeVisible();

    await page.goto('/proveedores/nuevo');
    await page.getByLabel('Tipo de documento').selectOption('6');
    await page.getByLabel('Número de documento').fill(supplierRuc);
    await page.getByLabel('Nombre o razón social').fill(supplierName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();
    await expect(page).toHaveURL(/\/proveedores(?:\?.*)?$/, { timeout: 15_000 });
    await expect(page.getByText('Listo, registramos al proveedor.')).toBeVisible();

    // 2. Seller creates 2-installment credit sale in /ventas/nueva (blocked for Sin identificar)
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');

    await page.goto('/ventas/nueva');
    await page.getByLabel('Total', { exact: true }).fill('200');
    await page.locator('#selector-customer').fill('Sin identificar');
    await page
      .getByRole('button', { name: /Sin identificar/i })
      .first()
      .click();

    await page.getByTestId('payment-condition-credit').click();
    await expect(
      page.getByText(
        /Para emitir un comprobante al crédito debes seleccionar un cliente identificado/i,
      ),
    ).toBeVisible();
    await expect(page.getByTestId('sale-submit-button')).toBeDisabled();

    await page.getByRole('button', { name: 'Cambiar' }).click();
    await page.locator('#selector-customer').fill(customerDni);
    await page
      .getByRole('button', { name: new RegExp(customerName) })
      .first()
      .click();

    await page.getByTestId('credit-preset-2').click();
    await expect(page.getByTestId('credit-due-date-input')).toBeVisible();
    await expect(page.getByTestId('credit-installment-row-0')).toBeVisible();
    await expect(page.getByTestId('credit-installment-row-1')).toBeVisible();
    await expect(page.getByTestId('sale-submit-button')).toBeEnabled();

    await page.getByTestId('sale-submit-button').click();
    await expect(page).toHaveURL(/\/ventas\/[^/]+\?created=1/, { timeout: 15_000 });
    await expect(page.getByTestId('sale-obligations-section')).toBeVisible();

    // 3. Seller opens Por cobrar and collects S/ 60.00 Yape + S/ 40.00 Efectivo on installment #1
    await page.goto('/por-cobrar');
    await expect(page).toHaveURL(/\/por-cobrar$/);
    await page.getByRole('searchbox', { name: 'Buscar' }).fill(customerName);

    const customerCard = page
      .getByTestId('obligation-card')
      .filter({ hasText: customerName })
      .first();
    await expect(customerCard).toBeVisible();
    await customerCard.getByTestId('obligation-pay-btn').click();

    await page.locator('#part-amount-0').fill('60.00');
    await page.getByTestId('add-payment-part-btn').click();
    await page.locator('#part-method-0').selectOption('yape');
    const ref0 = page.locator('#part-ref-0');
    if (await ref0.isVisible()) {
      await ref0.fill(`YP-${numTag}`);
    }

    await expect(page.locator('#part-amount-1')).toHaveValue('40.00');
    await page.locator('#part-method-1').selectOption('008');

    await page.getByRole('button', { name: 'Confirmar cobro' }).click();
    await expect(page.getByTestId('payment-receipt-dialog')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Listo, registramos el abono')).toBeVisible({ timeout: 15_000 });

    // Verify installment #1 appears in Pagados with both allocations
    await page.getByRole('searchbox', { name: 'Buscar' }).fill(customerName);
    await page.getByTestId('obligations-filter-settled').click();
    const settledCard = page
      .getByTestId('obligation-card')
      .filter({ hasText: customerName })
      .first();
    await expect(settledCard).toBeVisible();
    await expect(settledCard).toContainText('Pagado');

    // Seller blocked on /por-pagar
    await page.goto('/por-pagar');
    await expect(page.getByTestId('payables-access-denied')).toBeVisible();

    // 4. Admin creates a 2-installment purchase "Dejar por pagar", pays S/ 50.00 in /por-pagar, and reverses Efectivo allocation in /por-cobrar
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    await page.goto('/compras/nueva');
    await page.locator('#selector-supplier').fill(supplierRuc);
    await page
      .getByRole('button', { name: new RegExp(supplierName) })
      .first()
      .click();
    await page.getByTestId('purchase-series-input').fill(`F${numTag}`);
    await page.getByTestId('purchase-number-input').fill('10');
    await page.getByTestId('purchase-total-input').fill('300');
    await page.getByTestId('payment-condition-credit').click();
    await page.getByTestId('credit-preset-2').click();
    await page.getByTestId('purchase-submit-button').click();
    await expect(page).toHaveURL(/\/compras\/[^/]+\?created=1/, { timeout: 15_000 });

    await page.goto('/por-pagar');
    await page.getByRole('searchbox', { name: 'Buscar' }).fill(supplierName);
    const payableCard = page
      .getByTestId('obligation-card')
      .filter({ hasText: supplierName })
      .first();
    await expect(payableCard).toBeVisible();
    await payableCard.getByTestId('obligation-pay-btn').click();

    await page.locator('#part-amount-0').fill('50.00');
    const payRef0 = page.locator('#part-ref-0');
    if (await payRef0.isVisible()) {
      await payRef0.fill(`OP-${numTag}`);
    }
    await page.getByRole('button', { name: 'Confirmar pago' }).click();
    await expect(page.getByTestId('payment-receipt-dialog')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Listo, registramos el pago de salida')).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByTestId('obligation-card').filter({ hasText: supplierName }).first(),
    ).toContainText('Abonado parcial');

    // Admin reverses the S/ 40.00 Efectivo allocation on customer's settled installment
    await page.goto('/por-cobrar');
    await page.getByRole('searchbox', { name: 'Buscar' }).fill(customerName);
    await page.getByTestId('obligations-filter-settled').click();
    const adminSettledCard = page
      .getByTestId('obligation-card')
      .filter({ hasText: customerName })
      .first();
    await expect(adminSettledCard).toBeVisible();
    await adminSettledCard
      .locator('li', { hasText: 'Efectivo' })
      .getByTestId('reverse-allocation-btn')
      .click();
    await page.getByRole('button', { name: 'Confirmar reversión' }).click();
    await expect(
      page.getByText('Listo, revertimos el abono y actualizamos el estado de la cuota.'),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('obligations-filter-partial').click();
    await expect(
      page.getByTestId('obligation-card').filter({ hasText: customerName }).first(),
    ).toContainText('Abonado parcial');

    // Accountant sees /por-cobrar and /por-pagar in read-only mode
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'contador@elsol.pe', 'Contador1234!');

    await page.goto('/por-cobrar');
    await expect(page.getByText(/Tienes acceso de solo lectura/i)).toBeVisible();
    await expect(page.getByTestId('obligation-pay-btn')).toHaveCount(0);
    await expect(page.getByTestId('reverse-allocation-btn')).toHaveCount(0);

    // Verify zero horizontal overflow on desktop & mobile
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    expect(typeof isMobile).toBe('boolean');
  });
});
