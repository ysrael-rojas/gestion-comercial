import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { clickNavLink } from './helpers/nav';

async function loginAs(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar al sistema' }).click();
  const expectedUrl =
    email.startsWith('admin@') || email.startsWith('contador@') ? /\/resumen$/ : /\/$/;
  await expect(page).toHaveURL(expectedUrl, { timeout: 15_000 });
}

test.describe('Slice 10 E2E: Reportes (tarjetas fijas, PDF, Excel, pg-boss y permisos)', () => {
  test('verifies 9 report cards, date shortcuts, PDF & Excel async downloads, Accountant read-only, and Seller 403 on desktop & mobile', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    // 1. Admin logs in and opens Reportes
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');
    await clickNavLink(page, 'Reportes');
    await expect(page).toHaveURL(/\/reportes$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Reportes' })).toBeVisible();
    await expect(page.getByTestId('reports-cards-grid')).toBeVisible();

    const slugs = [
      'cash-today',
      'cash-flow',
      'receivables-aging',
      'payables-aging',
      'sales-period',
      'purchases-period',
      'igv-monthly',
      'rent-advance',
      'income-statement',
    ];
    for (const slug of slugs) {
      await expect(page.getByTestId(`report-card-${slug}`)).toBeVisible();
    }

    // Zero horizontal overflow on hub
    const hubOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hubOverflow).toBe(false);

    // 2. Date shortcuts work cleanly
    await page.getByTestId('report-preset-yesterday').click();
    await page.getByTestId('report-preset-last_month').click();
    await page.getByTestId('report-preset-today').click();

    // 3. Open Caja de hoy and download PDF via pg-boss async worker
    await page.getByTestId('report-view-btn-cash-today').click();
    await expect(page).toHaveURL(/\/reportes\/cash-today/, { timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Caja de hoy' })).toBeVisible({
      timeout: 30_000,
    });

    const detailOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(detailOverflow).toBe(false);

    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.getByTestId('report-detail-pdf').click(),
    ]);
    const pdfPath = await pdfDownload.path();
    expect(pdfPath).toBeTruthy();
    if (!pdfPath) throw new Error('Missing PDF download path');
    const pdfBytes = readFileSync(pdfPath);
    expect(pdfBytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(1000);
    await expect(page.getByTestId('report-export-status')).toContainText('Archivo listo');

    // 4. Open Lo que me deben and download Excel via pg-boss async worker
    await page.goto('/reportes/receivables-aging');
    await expect(page.getByRole('heading', { name: 'Lo que me deben' })).toBeVisible();
    const [xlsxDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.getByTestId('report-detail-xlsx').click(),
    ]);
    const xlsxPath = await xlsxDownload.path();
    expect(xlsxPath).toBeTruthy();
    if (!xlsxPath) throw new Error('Missing Excel download path');
    const xlsxBytes = readFileSync(xlsxPath);
    expect(xlsxBytes.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(xlsxBytes.byteLength).toBeGreaterThan(1500);

    // 5. Check IGV del mes, Pago a cuenta de Renta (UIT S/ 5,500), and Estado de resultados simplificado
    await page.goto('/reportes/igv-monthly');
    await expect(page.getByRole('heading', { name: 'IGV del mes' })).toBeVisible();

    await page.goto('/reportes/rent-advance');
    await expect(page.getByRole('heading', { name: 'Pago a cuenta de Renta' })).toBeVisible();
    await expect(page.getByTestId('rent-advance-uit-card')).toContainText('5,500.00');

    await page.goto('/reportes/income-statement');
    await expect(
      page.getByRole('heading', { name: 'Estado de resultados simplificado' }),
    ).toBeVisible();

    // 6. Contador sees read-only banner and can view + export
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'contador@elsol.pe', 'Contador1234!');
    await clickNavLink(page, 'Reportes');
    await expect(page).toHaveURL(/\/reportes$/, { timeout: 15_000 });
    await expect(page.getByText(/Tienes acceso de solo lectura/i)).toBeVisible();

    const [accPdfDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.getByTestId('report-export-btn-igv-monthly').click(),
    ]);
    const accPdfPath = await accPdfDownload.path();
    expect(accPdfPath).toBeTruthy();
    if (!accPdfPath) throw new Error('Missing Accountant PDF download path');
    expect(readFileSync(accPdfPath).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // 7. Vendedor has hidden nav link and sees access denied on /reportes
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');
    await expect(page.getByRole('link', { name: 'Reportes' })).toHaveCount(0);

    await page.goto('/reportes');
    await expect(page.getByTestId('reports-access-denied')).toBeVisible();
    await expect(page.getByText('No tienes acceso a Reportes')).toBeVisible();
  });
});
