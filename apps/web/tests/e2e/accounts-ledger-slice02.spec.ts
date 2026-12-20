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
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

test.describe('Slice 02 E2E: Cajas, bancos y movimientos', () => {
  test('admin creates cash box, bank with CCI, wallet, posts expense, sees S/ 150.00 and cutoff without mobile overflow', async ({
    page,
  }) => {
    const tag = makeUniqueTag();
    const cajaName = `Caja principal ${tag}`;
    const bcpName = `BCP Soles ${tag}`;
    const yapeName = `Yape ${tag}`;

    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    await page.getByRole('link', { name: 'Configuración', exact: true }).click();
    await expect(page).toHaveURL(/\/configuracion$/);

    await page.getByRole('link', { name: 'Cajas y bancos' }).click();
    await expect(page).toHaveURL(/\/configuracion\/cuentas$/);

    // 1. Create Caja principal (cash_box, PEN, opening 200.00)
    await page.getByTestId('open-new-account-button').click();
    let accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('cash_box');
    await accountDialog.getByLabel('Nombre para identificarla').fill(cajaName);
    await accountDialog.getByLabel('Moneda').selectOption('PEN');
    await accountDialog.getByLabel('Saldo inicial').fill('200.00');
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();

    const cajaRow = page.getByTestId(`account-row-${cajaName}`);
    await expect(cajaRow).toBeVisible();
    await expect(cajaRow.getByText('S/ 200.00').first()).toBeVisible();

    // 2. Test CCI validation and create BCP bank account
    await page.getByTestId('open-new-account-button').click();
    accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('bank');
    await accountDialog.getByLabel('Nombre para identificarla').fill(bcpName);
    await accountDialog.getByLabel('Banco (opcional)').fill('BCP');
    await accountDialog.getByLabel('CCI de 20 dígitos (opcional)').fill('1234');
    await expect(
      accountDialog.getByText('Revisa el CCI: debe tener exactamente 20 dígitos numéricos.'),
    ).toBeVisible();

    await accountDialog.getByLabel('CCI de 20 dígitos (opcional)').fill('00219100123456789012');
    await expect(accountDialog.getByText('CCI válido (20 dígitos).')).toBeVisible();
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();

    const bcpRow = page.getByTestId(`account-row-${bcpName}`);
    await expect(bcpRow).toBeVisible();
    await expect(bcpRow.getByText('00219100123456789012')).toBeVisible();

    // 3. Create Yape wallet
    await page.getByTestId('open-new-account-button').click();
    accountDialog = page.getByRole('dialog');
    await expect(accountDialog).toBeVisible();
    await accountDialog.getByLabel('Tipo de cuenta').selectOption('wallet');
    await accountDialog.getByLabel('Nombre para identificarla').fill(yapeName);
    await accountDialog.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByTestId(`account-row-${yapeName}`)).toBeVisible();

    // 4. Go to Movimientos and record S/ 50.00 expense in Caja principal
    await page.getByRole('link', { name: 'Movimientos', exact: true }).click();
    await expect(page).toHaveURL(/\/movimientos$/);

    await page.getByTestId('open-new-movement-button').click();
    const movementDialog = page.getByRole('dialog');
    await expect(movementDialog).toBeVisible();

    const accountSelect = movementDialog.getByLabel('Cuenta o caja', { exact: true });
    const cajaOptionValue = await accountSelect
      .locator('option', { hasText: cajaName })
      .getAttribute('value');
    expect(cajaOptionValue).toBeTruthy();
    await accountSelect.selectOption(cajaOptionValue ?? '');

    await movementDialog.getByLabel('Tipo de movimiento').selectOption('out');
    await movementDialog.getByLabel('Importe').fill('50.00');
    await movementDialog
      .getByLabel('Descripción o motivo (opcional)')
      .fill(`Compra de agua ${tag}`);
    await movementDialog.getByRole('button', { name: 'Registrar movimiento' }).click();

    await expect(movementDialog).toBeHidden();
    await expect(page.getByText('Listo, registramos el movimiento.')).toBeVisible();

    const balanceCard = page.getByTestId(`balance-card-${cajaName}`);
    await expect(balanceCard.getByText('S/ 150.00')).toBeVisible();
    await expect(page.getByTestId('movements-as-of')).toHaveText(/actualizado \d{2}:\d{2}/);
    await expect(page.getByText(`Compra de agua ${tag}`)).toBeVisible();
    await expect(page.getByText('Carlos Mendoza').first()).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    // 5. Cashier sees only cash_box on /movimientos and does not see Configuración
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await loginAs(page, 'cajero@elsol.pe', 'Cajero1234!');

    await expect(page.getByRole('link', { name: 'Configuración' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Movimientos', exact: true }).click();
    await expect(page).toHaveURL(/\/movimientos$/);
    await expect(
      page.getByText(
        'Por tu perfil de Cajero, ves y registras movimientos únicamente en cajas físicas.',
      ),
    ).toBeVisible();
    await expect(page.getByTestId(`balance-card-${cajaName}`)).toBeVisible();
    await expect(page.getByTestId(`balance-card-${bcpName}`)).toHaveCount(0);

    // 6. Accountant sees all accounts read-only (no Registrar movimiento button)
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await loginAs(page, 'contador@elsol.pe', 'Contador1234!');

    await page.getByRole('link', { name: 'Movimientos', exact: true }).click();
    await expect(page).toHaveURL(/\/movimientos$/);
    await expect(
      page.getByText('Tienes acceso de solo lectura. Puedes consultar saldos y movimientos'),
    ).toBeVisible();
    await expect(page.getByTestId(`balance-card-${bcpName}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Registrar movimiento' })).toHaveCount(0);

    // 7. Seller has no Movimientos nav and gets blocked on direct visit
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');

    await expect(page.getByRole('link', { name: 'Movimientos' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Ir a Movimientos' })).toHaveCount(0);
    await page.goto('/movimientos');
    await expect(
      page.getByRole('heading', { name: 'No tienes acceso a Movimientos' }),
    ).toBeVisible();
  });
});
