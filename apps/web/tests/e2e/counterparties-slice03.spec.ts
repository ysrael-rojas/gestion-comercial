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

function makeUniqueNumbers() {
  const num = Math.floor(10_000_000 + Math.random() * 80_000_000);
  const dniNum = Math.floor(10_000_000 + Math.random() * 80_000_000);
  return {
    tag: String(num).slice(-4),
    customerRuc: makeValidRucFromSeed(num),
    customerDni: String(dniNum === num ? dniNum + 1 : dniNum).slice(0, 8),
    supplierRuc: makeValidRucFromSeed(num + 777),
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

test.describe('Slice 03 E2E: Clientes y proveedores', () => {
  test('validates RUC live, registers RUC & DNI customers, unifies as supplier, handles duplicate 409 preserving input, soft-deactivates, and searches cleanly on desktop & mobile', async ({
    page,
  }) => {
    const ids = makeUniqueNumbers();
    const badCheckDigit = (Number(ids.customerRuc.slice(-1)) + 1) % 10;
    const badCustomerRuc = `${ids.customerRuc.slice(0, 10)}${badCheckDigit}`;

    const customerRucName = `Comercial San Martín ${ids.tag} S.A.C.`;
    const customerDniName = `Lucía Paredes ${ids.tag}`;
    const supplierRucName = `Importadora Pacífico ${ids.tag} S.A.C.`;

    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    // 1. Go to Clientes (directory only; form lives on /clientes/nuevo)
    await page.getByRole('link', { name: 'Clientes', exact: true }).click();
    await expect(page).toHaveURL(/\/clientes$/, { timeout: 15_000 });
    await expect(page.getByLabel('Número de documento')).toHaveCount(0);

    // Open dedicated new customer page
    await page.getByRole('link', { name: 'Nuevo cliente' }).click();
    await expect(page).toHaveURL(/\/clientes\/nuevo$/, { timeout: 15_000 });

    // Live preventive RUC check-digit validation message
    await page.getByLabel('Tipo de documento').selectOption('6');
    await page.getByLabel('Número de documento').fill(badCustomerRuc);
    await expect(
      page.getByText(
        'El RUC tiene 11 dígitos y termina en dígito verificador. Revisa el último número.',
      ),
    ).toBeVisible();

    // Register valid RUC customer
    await page.getByLabel('Número de documento').fill(ids.customerRuc);
    await expect(page.getByText('RUC válido.')).toBeVisible();
    await page.getByLabel('Nombre o razón social').fill(customerRucName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();
    await expect(page).toHaveURL(/\/clientes(?:\?.*)?$/, { timeout: 15_000 });
    await expect(page.getByText('Listo, registramos al cliente.')).toBeVisible();
    await expect(page.getByTestId(`counterparty-row-${ids.customerRuc}`)).toBeVisible();

    // Register valid DNI customer
    await page.getByRole('link', { name: 'Nuevo cliente' }).click();
    await expect(page).toHaveURL(/\/clientes\/nuevo$/, { timeout: 15_000 });
    await page.getByLabel('Tipo de documento').selectOption('1');
    await page.getByLabel('Número de documento').fill(ids.customerDni);
    await expect(page.getByText('DNI válido.')).toBeVisible();
    await page.getByLabel('Nombre o razón social').fill(customerDniName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();
    await expect(page).toHaveURL(/\/clientes(?:\?.*)?$/, { timeout: 15_000 });
    await expect(page.getByTestId(`counterparty-row-${ids.customerDni}`)).toBeVisible();

    // Search by DNI
    await page.getByLabel('Buscar').fill(ids.customerDni);
    await expect(page.getByTestId(`counterparty-row-${ids.customerDni}`)).toBeVisible();
    await expect(page.getByTestId(`counterparty-row-${ids.customerRuc}`)).toHaveCount(0);

    // Search without results preserves input and offers [Borrar búsqueda]
    const missingTerm = `NoExiste${ids.tag}`;
    await page.getByLabel('Buscar').fill(missingTerm);
    await expect(page.getByText(`Ningún cliente coincide con “${missingTerm}”.`)).toBeVisible();
    await expect(page.getByLabel('Buscar')).toHaveValue(missingTerm);
    await page.getByRole('button', { name: 'Borrar búsqueda' }).first().click();
    await expect(page.getByTestId(`counterparty-row-${ids.customerRuc}`)).toBeVisible();

    const overflowCustomers = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflowCustomers).toBe(false);

    // 2. Go to Proveedores (directory only; form lives on /proveedores/nuevo)
    await page.getByRole('link', { name: 'Proveedores', exact: true }).click();
    await expect(page).toHaveURL(/\/proveedores$/, { timeout: 15_000 });
    await expect(page.getByLabel('Número de documento')).toHaveCount(0);

    // Unify existing RUC customer also as supplier via 409 inline action
    await page.getByRole('link', { name: 'Nuevo proveedor' }).click();
    await expect(page).toHaveURL(/\/proveedores\/nuevo$/, { timeout: 15_000 });
    await page.getByLabel('Tipo de documento').selectOption('6');
    await page.getByLabel('Número de documento').fill(ids.customerRuc);
    await page.getByLabel('Nombre o razón social').fill(customerRucName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();

    await expect(page.getByText(/Ya existe como cliente/i)).toBeVisible();
    await page.getByRole('button', { name: 'Marcar también como proveedor' }).click();
    await expect(page).toHaveURL(/\/proveedores(?:\?.*)?$/, { timeout: 15_000 });
    await expect(
      page.getByText('Listo, actualizamos el registro para que también figure como proveedor.'),
    ).toBeVisible();
    await expect(page.getByTestId(`counterparty-row-${ids.customerRuc}`)).toBeVisible();

    // Create new supplier
    await page.getByRole('link', { name: 'Nuevo proveedor' }).click();
    await expect(page).toHaveURL(/\/proveedores\/nuevo$/, { timeout: 15_000 });
    await page.getByLabel('Tipo de documento').selectOption('6');
    await page.getByLabel('Número de documento').fill(ids.supplierRuc);
    await page.getByLabel('Nombre o razón social').fill(supplierRucName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();
    await expect(page).toHaveURL(/\/proveedores(?:\?.*)?$/, { timeout: 15_000 });
    await expect(page.getByText('Listo, registramos al proveedor.')).toBeVisible();

    const supplierRow = page.getByTestId(`counterparty-row-${ids.supplierRuc}`);
    await expect(supplierRow).toBeVisible();

    // Duplicate supplier document triggers RFC 9457 error and keeps typed input
    const draftName = `Intento Duplicado ${ids.tag}`;
    await page.getByRole('link', { name: 'Nuevo proveedor' }).click();
    await expect(page).toHaveURL(/\/proveedores\/nuevo$/, { timeout: 15_000 });
    await page.getByLabel('Número de documento').fill(ids.supplierRuc);
    await page.getByLabel('Nombre o razón social').fill(draftName);
    await page.getByRole('button', { name: 'Guardar registro' }).click();
    await expect(page.getByText(/Ya existe un registro con ese documento/i)).toBeVisible();
    await expect(page.getByLabel('Nombre o razón social')).toHaveValue(draftName);
    await expect(page.getByLabel('Número de documento')).toHaveValue(ids.supplierRuc);

    // Return to directory and soft deactivate supplier
    await page.getByRole('link', { name: 'Volver a Proveedores' }).click();
    await expect(page).toHaveURL(/\/proveedores$/, { timeout: 15_000 });
    await expect(supplierRow).toBeVisible();
    await supplierRow.getByRole('button', { name: 'Desactivar' }).click();
    await expect(supplierRow.getByText('Inactivo')).toBeVisible();

    const overflowSuppliers = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflowSuppliers).toBe(false);
  });
});
