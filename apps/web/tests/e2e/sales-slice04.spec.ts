import { expect, type Page, test } from '@playwright/test';

const RUC_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

function makeValidRucFromSeed(seedNum: number): string {
  const eightDigits = String(seedNum % 100_000_000).padStart(8, '0');
  const base = `20${eightDigits}`;
  let sum = 0;
  for (let i = 0; i < RUC_WEIGHTS.length; i += 1) {
    sum += Number.parseInt(base.charAt(i), 10) * (RUC_WEIGHTS[i] ?? 0);
  }
  const rem = 11 - (sum % 11);
  const check = rem === 10 ? 0 : rem === 11 ? 1 : rem;
  return `${base}${check}`;
}

function makeUniqueRunData() {
  const rand = Math.floor(100 + Math.random() * 899);
  const big = Math.floor(10_000_000 + Math.random() * 80_000_000);
  const code = String(rand).padStart(3, '0');
  return {
    tag: String(big).slice(-4),
    boletaSeries: `B${code}`,
    facturaSeries: `F${code}`,
    customerRuc: makeValidRucFromSeed(big),
    customerDni: String(big).slice(0, 8),
  };
}

async function loginAs(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar al sistema' }).click();
  const expectedUrl =
    email.startsWith('admin@') || email.startsWith('contador@') ? /\/resumen$/ : /\/$/;
  await expect(page).toHaveURL(expectedUrl, { timeout: 15_000 });
}

test.describe('Slice 04 E2E: Registrar ventas, IGV derivado, USD e históricos', () => {
  test('registers normal PEN sale with breakdown, USD sale with live PEN equivalent, historical invoices with gap void-gap and duplicate block, voids a sale, and checks RBAC & layout on desktop & mobile', async ({
    page,
    isMobile,
  }) => {
    const run = makeUniqueRunData();
    const customerRucName = `Empresa Demo ${run.tag} S.A.C.`;
    const customerDniName = `Camila Rojas ${run.tag}`;

    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    // 1. Ensure active auto Boleta series & customer with RUC + customer with DNI
    await page.goto('/configuracion/comprobantes');
    await page.getByTestId('open-new-series-button').click();
    const seriesDialog = page.getByRole('dialog');
    await expect(seriesDialog).toBeVisible();
    await seriesDialog.getByLabel('Tipo de comprobante', { exact: true }).selectOption('03');
    await seriesDialog.getByLabel('Código de serie (4 caracteres)').fill(run.boletaSeries);
    await seriesDialog.getByLabel('¿Cómo se numerarán estos comprobantes?').selectOption('auto');
    await seriesDialog
      .getByLabel('Usar como serie predeterminada para este tipo de comprobante')
      .check();
    await seriesDialog.getByRole('button', { name: 'Agregar serie' }).click();
    await expect(seriesDialog).toBeHidden();
    await expect(page.getByText('Serie creada correctamente.')).toBeVisible();

    await page.goto('/clientes/nuevo');
    await page.getByLabel('Tipo de documento').selectOption('6');
    await page.getByLabel('Número de documento').fill(run.customerRuc);
    await page.getByLabel('Nombre o razón social').fill(customerRucName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();
    await expect(page).toHaveURL(/\/clientes(?:\?.*)?$/, { timeout: 15_000 });
    await expect(page.getByTestId(`counterparty-row-${run.customerRuc}`)).toBeVisible();

    await page.goto('/clientes/nuevo');
    await page.getByLabel('Tipo de documento').selectOption('1');
    await page.getByLabel('Número de documento').fill(run.customerDni);
    await page.getByLabel('Nombre o razón social').fill(customerDniName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();
    await expect(page).toHaveURL(/\/clientes(?:\?.*)?$/, { timeout: 15_000 });
    await expect(page.getByTestId(`counterparty-row-${run.customerDni}`)).toBeVisible();

    // 2. Demo 1: Venta normal 118.00 with Ver desglose
    await page.goto('/ventas/nueva');
    await page.getByLabel('Total').fill('118.00');
    await expect(page.getByLabel('¿Incluye IGV?')).toBeChecked();

    await page.getByRole('button', { name: 'Ver desglose' }).click();
    await expect(page.getByTestId('breakdown-subtotal')).toHaveText('100.00');
    await expect(page.getByTestId('breakdown-igv')).toHaveText('18.00');
    await expect(page.getByTestId('breakdown-total')).toHaveText('118.00');

    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill(run.customerDni);
    await page.getByRole('button', { name: new RegExp(customerDniName) }).click();
    await page.getByRole('button', { name: 'Confirmar venta' }).click();

    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });
    await expect(page.getByText('Listo, registramos la venta.')).toBeVisible();
    await expect(page.getByTestId('sale-detail-heading')).toHaveText(
      `${run.boletaSeries}-00000001`,
    );
    await expect(page.getByText(/internal_number|internalNumber/i)).toHaveCount(0);

    // 3. Demo 2: Venta en USD 100.00 con TC 3.7500 -> S/ 375.00 en vivo
    await page.goto('/ventas/nueva');
    await page.getByLabel('Moneda').selectOption('USD');
    await page.getByLabel('Total').fill('100.00');
    await page.getByLabel('Tipo de cambio (S/ por US$ 1)').fill('3.7500');
    await expect(page.getByTestId('pen-equivalent')).toHaveText('S/ 375.00');

    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill(run.customerDni);
    await page.getByRole('button', { name: new RegExp(customerDniName) }).click();
    await page.getByRole('button', { name: 'Confirmar venta' }).click();

    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });
    await expect(page.getByTestId('sale-detail-heading')).toHaveText(
      `${run.boletaSeries}-00000002`,
    );
    await expect(page.getByText(/S\/ 375\.00/)).toBeVisible();

    // 4. Demo 3: Carga histórica (Fxxx-45, luego Fxxx-47 con hueco 46 -> Marcar como anulado -> Fxxx-47 -> duplicado Fxxx-45)
    await page.goto('/ventas/nueva');
    await page.getByRole('button', { name: 'Cargar histórico (otro sistema)' }).click();
    await page.getByLabel('Total', { exact: true }).fill('236.00');
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill(run.customerRuc);
    await page.getByRole('button', { name: new RegExp(customerRucName) }).click();
    await page.getByLabel('Tipo de comprobante', { exact: true }).selectOption('01');
    await page.getByLabel('Serie', { exact: true }).fill(run.facturaSeries);
    await page.getByLabel('Número', { exact: true }).fill('45');
    await page.getByLabel('Fecha de emisión').fill('2025-05-10');
    await page.getByLabel('Estado en SUNAT').selectOption('accepted');
    await page.getByRole('button', { name: 'Confirmar venta' }).click();

    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });
    await expect(page.getByTestId('sale-detail-heading')).toHaveText(
      `${run.facturaSeries}-00000045`,
    );

    // Load 47 -> gap warning for 46 -> [Marcar como anulado] -> register 47
    await page.goto('/ventas/nueva');
    await page.getByRole('button', { name: 'Cargar histórico (otro sistema)' }).click();
    await page.getByLabel('Total', { exact: true }).fill('590.00');
    await page.getByPlaceholder('Buscar cliente por nombre, RUC o DNI').fill(run.customerRuc);
    await page.getByRole('button', { name: new RegExp(customerRucName) }).click();
    await page.getByLabel('Tipo de comprobante', { exact: true }).selectOption('01');
    await page.getByLabel('Serie', { exact: true }).fill(run.facturaSeries);
    await page.getByLabel('Número', { exact: true }).fill('47');
    await page.getByLabel('Fecha de emisión').fill('2025-05-12');
    await page.getByLabel('Estado en SUNAT').selectOption('accepted');

    await expect(page.getByTestId('number-warnings-alert')).toContainText(
      `${run.facturaSeries}-00000046 no está registrado.`,
    );
    await expect(page.getByRole('button', { name: 'Cargar igual' })).toBeVisible();
    await page.getByRole('button', { name: 'Marcar como anulado' }).click();

    await expect(
      page.getByText(`Listo, marcamos como anulado el comprobante ${run.facturaSeries}-00000046.`),
    ).toBeVisible();
    await expect(page.getByTestId('number-warnings-alert')).toHaveCount(0);

    await page.getByRole('button', { name: 'Confirmar venta' }).click();
    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });
    await expect(page.getByTestId('sale-detail-heading')).toHaveText(
      `${run.facturaSeries}-00000047`,
    );

    // Void Fxxx-47 from detail view
    await page.getByRole('button', { name: 'Anular comprobante' }).click();
    await page.getByLabel('Motivo de anulación (opcional)').fill('Prueba E2E de anulación');
    await page.getByRole('button', { name: 'Confirmar anulación' }).click();
    await expect(page.getByText('Listo, el comprobante quedó anulado.')).toBeVisible();
    await expect(page.getByText('Anulada', { exact: true })).toBeVisible();

    // Try duplicate Fxxx-45 -> hard blocking error
    await page.goto('/ventas/nueva');
    await page.getByRole('button', { name: 'Cargar histórico (otro sistema)' }).click();
    await page.getByLabel('Tipo de comprobante', { exact: true }).selectOption('01');
    await page.getByLabel('Serie', { exact: true }).fill(run.facturaSeries);
    await page.getByLabel('Número', { exact: true }).fill('45');
    await expect(page.getByTestId('duplicate-blocking-alert')).toContainText(
      `Ya existe una factura ${run.facturaSeries}-00000045`,
    );
    await expect(page.getByRole('button', { name: 'Confirmar venta' })).toBeDisabled();

    // Verify /ventas list, search with preserved input, and zero horizontal overflow
    await page.goto('/ventas');
    await page.getByLabel('Buscar venta o cliente').fill(`${run.facturaSeries}-00000045`);
    const targetTestId = isMobile
      ? `sale-card-${run.facturaSeries}-00000045`
      : `sale-row-${run.facturaSeries}-00000045`;
    await expect(page.getByTestId(targetTestId)).toBeVisible();

    const missingSearch = `SinVenta${run.tag}`;
    await page.getByLabel('Buscar venta o cliente').fill(missingSearch);
    await expect(page.getByText(`Ninguna venta coincide con “${missingSearch}”.`)).toBeVisible();
    await expect(page.getByLabel('Buscar venta o cliente')).toHaveValue(missingSearch);
    await page.getByRole('button', { name: 'Borrar búsqueda' }).click();

    const overflowVentas = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflowVentas).toBe(false);

    // 5. Verify Accountant is read-only and Seller only sees own sales & cannot load historical
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    await loginAs(page, 'contador@elsol.pe', 'Contador1234!');
    await page.goto('/ventas');
    await expect(
      page.getByText(
        'Tienes acceso de solo lectura. Puedes consultar las ventas registradas y su desglose.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Nueva venta' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');
    await page.goto('/ventas');
    await expect(
      page.getByText('Por tu perfil de Vendedor, ves únicamente las ventas que registraste.'),
    ).toBeVisible();
    await expect(page.getByText(`${run.facturaSeries}-00000045`)).toHaveCount(0);
    await page.goto('/ventas/nueva');
    await expect(page.getByRole('button', { name: 'Cargar histórico (otro sistema)' })).toHaveCount(
      0,
    );
  });
});
