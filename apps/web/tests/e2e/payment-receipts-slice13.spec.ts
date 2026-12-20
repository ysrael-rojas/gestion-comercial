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

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0] ?? 2026, (parts[1] ?? 1) - 1, parts[2] ?? 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

test.describe('Slice 13 E2E: Recibos de pago RP-XXXXXX, vuelto, fecha histórica, PDF y anulación', () => {
  test('issues receipt with cash change, verifies PDF, historical paymentDate, and voided status on desktop & mobile', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(90_000);
    const tag = String(Math.floor(100 + Math.random() * 899));
    const histTag = String(Math.floor(100 + Math.random() * 899));
    const boletaSeries = `B${tag}`;
    const histSeries = `B${histTag}`;
    const cashBoxName = `Caja Recibo ${tag}`;

    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    // 1. Ensure an active cash box, auto Boleta series, and Efectivo ('008') enabled without reference
    const accRes = await page.request.get('/api/v1/accounts');
    expect(accRes.status()).toBe(200);
    const accJson = (await accRes.json()) as {
      items: Array<{ id: string; kind: string; isActive: boolean }>;
    };
    if (!accJson.items.some((a) => a.kind === 'cash_box' && a.isActive)) {
      await page.goto('/configuracion/cuentas');
      await page.getByTestId('open-new-account-button').click();
      const accountDialog = page.getByRole('dialog');
      await expect(accountDialog).toBeVisible();
      await accountDialog.getByLabel('Tipo de cuenta').selectOption('cash_box');
      await accountDialog.getByLabel('Nombre para identificarla').fill(cashBoxName);
      await accountDialog.getByLabel('Saldo inicial').fill('100.00');
      await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
      await expect(accountDialog).toBeHidden();
      await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();
    }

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

    // 2. Create cash Boleta S/ 65.00, tender S/ 100.00 -> Vuelto S/ 35.00, Receipt RP-XXXXXX + PDF
    await page.goto('/ventas/nueva');
    await page.getByLabel('Total', { exact: true }).fill('65.00');
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill('Sin identificar');
    await page
      .getByRole('button', { name: /Sin identificar/i })
      .first()
      .click();
    await page.getByTestId('sale-submit-button').click();
    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });

    await page.getByTestId('sale-collect-button').click();
    await page.getByTestId('detail-collect-method-008').click();
    await page.getByTestId('cash-tendered-input').fill('100.00');
    await expect(page.getByTestId('cash-change-display')).toContainText('35.00');
    await page.getByTestId('detail-collect-submit').click();

    const receiptDialog = page.getByTestId('payment-receipt-dialog');
    await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
    const receiptNumber =
      (await page.getByTestId('payment-receipt-number').textContent())?.trim() ?? '';
    expect(receiptNumber).toMatch(/^RP-\d{6}$/);
    await expect(receiptDialog).toContainText('Efectivo recibido');
    await expect(receiptDialog).toContainText('100.00');
    await expect(receiptDialog).toContainText('Vuelto');
    await expect(receiptDialog).toContainText('35.00');
    await expect(receiptDialog).toContainText('Saldo pendiente luego del pago');
    await expect(receiptDialog).toContainText('0.00');
    await expect(page.getByTestId('print-receipt-button')).toBeVisible();
    await expect(page.getByTestId('download-receipt-pdf-button')).toBeVisible();

    // Verify PDF download button triggers HTTP 200 application/pdf response
    const pdfResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/payment-receipts/') &&
        res.url().includes('/pdf') &&
        res.request().method() === 'GET',
    );
    await page.getByTestId('download-receipt-pdf-button').click();
    const pdfResponse = await pdfResponsePromise;
    expect(pdfResponse.status()).toBe(200);
    expect(pdfResponse.headers()['content-type']).toContain('application/pdf');

    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Cobrado', { exact: true })).toBeVisible();

    // Re-open persisted receipt from the sale payment row and verify PDF bytes start with %PDF-
    const viewReceiptBtn = page.locator('[data-testid^="view-receipt-"]').first();
    await expect(viewReceiptBtn).toBeVisible();
    const viewTestId = await viewReceiptBtn.getAttribute('data-testid');
    const receiptId = viewTestId?.replace('view-receipt-', '') ?? '';
    expect(receiptId).toBeTruthy();

    const directPdfRes = await page.request.get(`/api/v1/payment-receipts/${receiptId}/pdf`);
    expect(directPdfRes.status()).toBe(200);
    const directPdfBytes = await directPdfRes.body();
    expect(directPdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await viewReceiptBtn.click();
    await expect(page.getByTestId('payment-receipt-number')).toHaveText(receiptNumber);
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();

    // 3. Historical sale + explicit historical paymentDate + reversal -> ANULADO
    const formCtxRes = await page.request.get('/api/v1/sales/form-context');
    expect(formCtxRes.status()).toBe(200);
    const formCtx = (await formCtxRes.json()) as { today: string };
    const historicalIssueDate = shiftIsoDate(formCtx.today, -5);
    const historicalPaymentDate = shiftIsoDate(formCtx.today, -2);

    await page.goto('/ventas/nueva');
    await page.getByRole('button', { name: 'Cargar histórico (otro sistema)' }).click();
    await page.getByLabel('Total', { exact: true }).fill('50.00');
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill('Sin identificar');
    await page
      .getByRole('button', { name: /Sin identificar/i })
      .first()
      .click();
    await page.getByLabel('Tipo de comprobante', { exact: true }).selectOption('03');
    await page.getByLabel('Serie', { exact: true }).fill(histSeries);
    await page.getByLabel('Número', { exact: true }).fill('1');
    await page.getByLabel('Fecha de emisión').fill(historicalIssueDate);
    await page.getByLabel('Estado en SUNAT').selectOption('accepted');
    await page.getByTestId('sale-submit-button').click();
    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });

    await page.getByTestId('sale-collect-button').click();
    await page.getByTestId('record-payment-date').fill(historicalPaymentDate);
    await page.getByTestId('detail-collect-method-008').click();
    await page.getByTestId('detail-collect-submit').click();

    await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
    await expect(receiptDialog).toContainText(historicalPaymentDate);
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Cobrado', { exact: true })).toBeVisible();

    // 4. Reverse payment as Admin -> receipt shows ANULADO + reason
    await page.getByRole('button', { name: 'Revertir cobro' }).click();
    await page.getByLabel('Motivo de la reversión (opcional)').fill(`Error de digitación ${tag}`);
    await page.getByRole('button', { name: 'Confirmar reversión' }).click();
    await expect(page.getByText('Revertido', { exact: true })).toBeVisible({ timeout: 15_000 });

    await page.locator('[data-testid^="view-receipt-"]').first().click();
    await expect(page.getByTestId('payment-receipt-voided-badge')).toContainText('ANULADO');
    await expect(receiptDialog).toContainText(`Motivo anulación: Error de digitación ${tag}`);

    // Zero horizontal overflow inside dialog & page
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow).toBe(false);
    expect(typeof isMobile).toBe('boolean');

    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
  });
});
