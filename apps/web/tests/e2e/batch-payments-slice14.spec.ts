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

test.describe('Slice 14 E2E: Pago multi-comprobante por cliente y proveedor', () => {
  test('collects 2 customer invoices via FIFO, pays 2 supplier invoices manually, verifies RP receipt & PDF, and reverses cleanly on desktop & mobile', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(120_000);
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    const [seriesRes, accountsRes] = await Promise.all([
      page.request.get('/api/v1/config/voucher-series'),
      page.request.get('/api/v1/accounts'),
    ]);
    expect(seriesRes.status()).toBe(200);
    expect(accountsRes.status()).toBe(200);
    const seriesJson = (await seriesRes.json()) as {
      items: Array<{ series: string }>;
    };
    const accountsJson = (await accountsRes.json()) as {
      items: Array<{ name: string }>;
    };
    const usedSeries = new Set(seriesJson.items.map((s) => s.series.toUpperCase()));
    const usedAccountNames = new Set(accountsJson.items.map((a) => a.name));

    let numTag = '';
    for (let attempt = 0; attempt < 900; attempt += 1) {
      const candidate = String(100 + ((Math.floor(Math.random() * 900) + attempt) % 900));
      if (!usedSeries.has(`B${candidate}`) && !usedAccountNames.has(`Caja Multi ${candidate}`)) {
        numTag = candidate;
        break;
      }
    }
    expect(numTag).not.toBe('');

    const uniq4 = String(Math.floor(1000 + Math.random() * 9000));
    const boletaSeries = `B${numTag}`;
    const cashName = `Caja Multi ${numTag}-${uniq4}`;
    const customerName = `Rosa Multi ${numTag}-${uniq4}`;
    const customerDni = `4${uniq4}876`;
    const supplierName = `Distribuidora Multi ${numTag}-${uniq4}`;
    const supplierRuc = makeRucWithValidDigit(`20${uniq4}5432`);

    // 1. Setup active cash box, Efectivo without ref, auto Boleta series, 1 customer, 1 supplier
    await page.goto('/configuracion/cuentas');
    await page.getByTestId('open-new-account-button').click();
    const accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('cash_box');
    await accountDialog.getByLabel('Nombre para identificarla').fill(cashName);
    await accountDialog.getByLabel('Saldo inicial').fill('500.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.goto('/configuracion/formas-de-pago');
    const cashActive = page.getByLabel('Activa Efectivo', { exact: true });
    if (!(await cashActive.isChecked())) {
      await cashActive.check();
    }
    const cashRef = page.getByLabel('Pedir número de operación Efectivo', { exact: true });
    if (await cashRef.isChecked()) {
      await cashRef.uncheck();
    }
    await page.getByRole('button', { name: 'Guardar formas de pago' }).click();
    await expect(page.getByText('Listo, guardamos el orden y las formas de pago.')).toBeVisible();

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

    // 2. Create 2 credit sales for same customer: S/ 100.00 and S/ 80.00
    for (const amount of ['100.00', '80.00']) {
      await page.goto('/ventas/nueva');
      await page.getByLabel('Total', { exact: true }).fill(amount);
      await page.locator('#selector-customer').fill(customerDni);
      await page
        .getByRole('button', { name: new RegExp(customerName) })
        .first()
        .click();
      await page.getByTestId('payment-condition-credit').click();
      await page.getByTestId('credit-preset-1').click();
      await page.getByTestId('sale-submit-button').click();
      await expect(page).toHaveURL(/\/ventas\/[^/]+\?created=1$/, { timeout: 15_000 });
    }

    // 3. Collect both sales in a single FIFO batch payment (S/ 130.00, tendered S/ 150.00 -> Vuelto S/ 20.00)
    await page.goto('/por-cobrar');
    await page.getByTestId('open-batch-payment-btn').click();
    await expect(page.getByTestId('batch-payment-dialog')).toBeVisible();

    const cpOptionVal = await page
      .locator('#batch-counterparty-select option', { hasText: customerName })
      .first()
      .getAttribute('value');
    expect(cpOptionVal).toBeTruthy();
    await page.getByTestId('batch-counterparty-select').selectOption(cpOptionVal ?? '');

    await page.getByTestId('batch-part-amount-0').fill('130.00');
    await page.getByTestId('batch-method-008').click();
    await page.getByTestId('batch-cash-tendered-input').fill('150.00');
    await expect(page.getByTestId('batch-cash-change-display')).toContainText('20.00');
    await page.getByTestId('batch-payment-submit').click();

    const receiptDialog = page.getByTestId('payment-receipt-dialog');
    await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
    const receiptNum =
      (await page.getByTestId('payment-receipt-number').textContent())?.trim() ?? '';
    expect(receiptNum).toMatch(/^RP-\d{6}$/);
    await expect(receiptDialog).toContainText(`${boletaSeries}-00000001`);
    await expect(receiptDialog).toContainText(`${boletaSeries}-00000002`);
    await expect(receiptDialog).toContainText('Vuelto');
    await expect(receiptDialog).toContainText('20.00');

    const pdfRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/payment-receipts/') &&
        res.url().includes('/pdf') &&
        res.request().method() === 'GET',
    );
    await page.getByTestId('download-receipt-pdf-button').click();
    const pdfResp = await pdfRespPromise;
    expect(pdfResp.status()).toBe(200);
    expect(pdfResp.headers()['content-type']).toContain('application/pdf');

    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Listo, registramos el cobro multi-comprobante.')).toBeVisible();

    // Verify sale #1 is Pagado and sale #2 is Abonado parcial
    await page.getByRole('searchbox', { name: 'Buscar' }).fill(customerName);
    await page.getByTestId('obligations-filter-settled').click();
    const settledCustomerCard = page
      .getByTestId('obligation-card')
      .filter({ hasText: customerName })
      .first();
    await expect(settledCustomerCard).toBeVisible();
    await expect(settledCustomerCard).toContainText(`${boletaSeries}-00000001`);

    await page.getByTestId('obligations-filter-partial').click();
    const partialCustomerCard = page
      .getByTestId('obligation-card')
      .filter({ hasText: customerName })
      .first();
    await expect(partialCustomerCard).toBeVisible();
    await expect(partialCustomerCard).toContainText(`${boletaSeries}-00000002`);

    // 4. Create 2 credit purchases for same supplier and pay manually across both
    for (const [corr, amt] of [
      ['101', '200.00'],
      ['102', '150.00'],
    ] as const) {
      await page.goto('/compras/nueva');
      await page.locator('#selector-supplier').fill(supplierRuc);
      await page
        .getByRole('button', { name: new RegExp(supplierName) })
        .first()
        .click();
      await page.getByTestId('purchase-series-input').fill(`F${numTag}`);
      await page.getByTestId('purchase-number-input').fill(corr);
      await page.getByTestId('purchase-total-input').fill(amt);
      await page.getByTestId('payment-condition-credit').click();
      await page.getByTestId('credit-preset-1').click();
      await page.getByTestId('purchase-submit-button').click();
      await expect(page).toHaveURL(/\/compras\/[^/]+\?created=1$/, { timeout: 15_000 });
    }

    await page.goto('/por-pagar');
    await page.getByTestId('open-batch-payment-btn').click();
    await expect(page.getByTestId('batch-payment-dialog')).toBeVisible();

    const supOptionVal = await page
      .locator('#batch-counterparty-select option', { hasText: supplierName })
      .first()
      .getAttribute('value');
    expect(supOptionVal).toBeTruthy();
    await page.getByTestId('batch-counterparty-select').selectOption(supOptionVal ?? '');

    await page.getByTestId('batch-mode-manual').click();
    const manualInputs = page.locator('[data-testid^="batch-manual-amount-"]');
    await expect(manualInputs).toHaveCount(2);
    await manualInputs.nth(0).fill('40.00');
    await manualInputs.nth(1).fill('60.00');
    await expect(page.getByTestId('batch-part-amount-0')).toHaveValue('100.00');
    await page.getByTestId('batch-method-008').click();
    await page.getByTestId('batch-payment-submit').click();

    await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
    await expect(receiptDialog).toContainText(`F${numTag}-00000101`);
    await expect(receiptDialog).toContainText(`F${numTag}-00000102`);
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Listo, registramos el pago multi-comprobante.')).toBeVisible();

    // 5. Reverse the multi-voucher receivable payment -> warns & voids receipt
    await page.goto('/por-cobrar');
    await page.getByRole('searchbox', { name: 'Buscar' }).fill(customerName);
    await page.getByTestId('obligations-filter-settled').click();
    const cardToReverse = page
      .getByTestId('obligation-card')
      .filter({ hasText: customerName })
      .first();
    await cardToReverse.getByTestId('reverse-allocation-btn').click();
    await expect(page.getByTestId('reverse-multi-voucher-warning')).toBeVisible();
    await page.getByRole('button', { name: 'Confirmar reversión' }).click();
    await expect(
      page.getByText('Listo, revertimos el abono y actualizamos el estado de la cuota.'),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('obligations-filter-open').click();
    const reopenedCard = page
      .getByTestId('obligation-card')
      .filter({ hasText: customerName })
      .first();
    await expect(reopenedCard).toBeVisible();
    await reopenedCard.locator('[data-testid^="view-receipt-"]').first().click();
    await expect(page.getByTestId('payment-receipt-voided-badge')).toContainText('ANULADO');
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow).toBe(false);
    expect(typeof isMobile).toBe('boolean');
  });
});
