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

function makeUniqueTag(): string {
  return Math.random().toString(36).slice(2, 4).toUpperCase().padEnd(2, 'X');
}

test.describe('Slice 01 E2E: Configuración, Comprobantes, Impuestos y Auditoría', () => {
  test('admin manages company info, voucher series lifecycle, undo, and taxes without mobile overflow', async ({
    page,
  }) => {
    const tag = makeUniqueTag();
    const manualSeries = `FA${tag}`;
    const autoSeries = `FB${tag}`;

    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    const configButton = page.getByRole('link', { name: 'Configuración', exact: true });
    await expect(configButton).toBeVisible();
    await configButton.click();
    await expect(page).toHaveURL(/\/configuracion$/);

    // 1. Mi empresa: invalid RUC feedback then valid save
    await page.getByRole('link', { name: 'Mi empresa' }).click();
    await expect(page).toHaveURL(/\/configuracion\/empresa$/);

    const rucInput = page.getByLabel('RUC (11 dígitos)');
    await expect(rucInput).toHaveValue('20100070970');
    await rucInput.fill('20100070971');
    await expect(
      page.getByText('Revisa el número: debe tener 11 dígitos válidos según SUNAT.'),
    ).toBeVisible();

    await rucInput.fill('20100070970');
    await expect(page.getByText('RUC válido según dígito verificador SUNAT.')).toBeVisible();
    await page.getByLabel('Dirección fiscal').fill('Av. Los Olivos 123, Lima');
    await page.getByRole('button', { name: 'Guardar datos de mi empresa' }).click();
    await expect(page.getByText('Listo, guardamos los datos de tu empresa.')).toBeVisible();

    // 2. Comprobantes: create manual series stayed at 42 -> next 43, close, create auto series, adjust + undo
    await page.getByRole('link', { name: 'Comprobantes' }).click();
    await expect(page).toHaveURL(/\/configuracion\/comprobantes$/);

    await page.getByTestId('open-new-series-button').click();
    let seriesDialog = page.getByRole('dialog');
    await expect(seriesDialog).toBeVisible();
    await seriesDialog.getByLabel('Tipo de comprobante', { exact: true }).selectOption('01');
    await seriesDialog.getByLabel('Código de serie (4 caracteres)').fill(manualSeries);
    await seriesDialog.getByLabel('¿Cómo se numerarán estos comprobantes?').selectOption('manual');
    await seriesDialog.getByLabel('¿En qué número te quedaste en el sistema anterior?').fill('42');
    await expect(seriesDialog.getByText(`${manualSeries}-00000043`)).toBeVisible();
    await seriesDialog.getByLabel('Sistema anterior o externo (opcional)').fill('Alegra');
    await seriesDialog.getByRole('button', { name: 'Agregar serie' }).click();
    await expect(seriesDialog).toBeHidden();

    const manualRow = page.getByTestId(`series-row-${manualSeries}`);
    await expect(manualRow).toBeVisible();
    await expect(manualRow.getByText(`${manualSeries}-00000043`)).toBeVisible();

    // Close manual series
    await manualRow.getByRole('button', { name: 'Cerrar serie' }).click();
    await page.getByLabel('Motivo del cambio (obligatorio)').fill('Paso a emisión directa');
    await page.getByRole('button', { name: 'Confirmar cambio' }).click();
    await expect(manualRow.getByText('Cerrada', { exact: true })).toBeVisible();

    // Create auto default series starting at 0
    await page.getByTestId('open-new-series-button').click();
    seriesDialog = page.getByRole('dialog');
    await expect(seriesDialog).toBeVisible();
    await seriesDialog.getByLabel('Código de serie (4 caracteres)').fill(autoSeries);
    await seriesDialog.getByLabel('¿Cómo se numerarán estos comprobantes?').selectOption('auto');
    await seriesDialog.getByLabel('¿En qué número te quedaste en el sistema anterior?').fill('0');
    await seriesDialog.getByRole('button', { name: 'Agregar serie' }).click();
    await expect(seriesDialog).toBeHidden();

    const autoRow = page.getByTestId(`series-row-${autoSeries}`);
    await expect(autoRow).toBeVisible();
    await expect(autoRow.getByText(`${autoSeries}-00000001`)).toBeVisible();

    // Adjust last number to 15 with reason
    await autoRow.getByRole('button', { name: 'Ajustar último número' }).click();
    await page.getByLabel('Nuevo último número usado').fill('15');
    await page.getByLabel('Motivo del cambio (obligatorio)').fill('Talonario previo de respaldo');
    await page.getByRole('button', { name: 'Confirmar cambio' }).click();
    await expect(autoRow.getByText(`${autoSeries}-00000016`)).toBeVisible();

    // Undo the adjustment entry in Cambios recientes -> restores 00000001
    await page.getByTestId('toggle-recent-changes-button').click();
    const adjustAuditRow = page.locator('li', { hasText: 'Talonario previo de respaldo' }).first();
    await expect(adjustAuditRow).toBeVisible();
    await adjustAuditRow.getByRole('button', { name: 'Deshacer' }).click();
    await expect(
      page.getByText('Listo, revertimos el cambio anterior y quedó registrado en el historial.'),
    ).toBeVisible();
    await expect(autoRow.getByText(`${autoSeries}-00000001`)).toBeVisible();

    // Check Impuestos y límites
    await page.getByRole('link', { name: 'Impuestos y límites' }).click();
    await expect(page).toHaveURL(/\/configuracion\/impuestos$/, { timeout: 15_000 });
    await expect(page.getByText('IGV 18%')).toBeVisible();
    await expect(page.getByText('S/ 2000.00')).toBeVisible();
    await expect(page.getByText('US$ 500.00')).toBeVisible();
    await expect(page.getByText('S/ 700.00')).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);
  });

  test('accountant sees configuration read-only without edit or undo controls', async ({
    page,
  }) => {
    await loginAs(page, 'contador@elsol.pe', 'Contador1234!');

    await page.getByRole('link', { name: 'Configuración', exact: true }).click();
    await expect(page).toHaveURL(/\/configuracion$/);
    await expect(page.getByText('Tienes acceso de solo lectura.', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Deshacer' })).toHaveCount(0);

    await page.getByRole('link', { name: 'Comprobantes' }).click();
    await expect(page.getByRole('button', { name: 'Agregar serie' })).toHaveCount(0);
    await page.getByTestId('toggle-recent-changes-button').click();
    await expect(page.getByRole('button', { name: 'Deshacer' })).toHaveCount(0);
  });

  test('seller does not see configuration link and gets blocked on direct visit', async ({
    page,
  }) => {
    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');

    await expect(page.getByRole('link', { name: 'Configuración' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Ir a Configuración' })).toHaveCount(0);

    await page.goto('/configuracion/comprobantes');
    await expect(
      page.getByRole('heading', { name: 'No tienes acceso a Configuración' }),
    ).toBeVisible();
  });
});
