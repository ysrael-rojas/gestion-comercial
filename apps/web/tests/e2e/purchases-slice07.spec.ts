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
    sum += Number.parseInt(baseTen[i] ?? '0', 10) * (weights[i] ?? 0);
  }
  const mod = 11 - (sum % 11);
  const digit = mod === 10 ? 0 : mod === 11 ? 1 : mod;
  return `${baseTen}${digit}`;
}

test.describe('Slice 07 E2E: Registrar una compra y pagarla (desktop y móvil)', () => {
  test('executes full Slice 07 demo across desktop and mobile viewports', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(120_000);
    const tag = String(Math.floor(100 + Math.random() * 899));
    const supAName = `Proveedor Alfa ${tag} S.A.C.`;
    const supBName = `Proveedor Beta ${tag} E.I.R.L.`;
    const supARuc = makeRucWithValidDigit(`2051${tag}111`);
    const supBRuc = makeRucWithValidDigit(`2052${tag}222`);

    // 1. Verify Seller is denied access on /compras
    await loginAs(page, 'vendedor@elsol.pe', 'Vendedor1234!');
    await page.goto('/compras');
    await expect(page.getByRole('heading', { name: 'No tienes acceso a Compras' })).toBeVisible();

    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });

    // 2. Admin login + ensure active Bank and Cash Box accounts + payment methods + 2 distinct suppliers
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    const accountsRes = await page.request.get('/api/v1/accounts');
    expect(accountsRes.status()).toBe(200);
    const accountsJson = (await accountsRes.json()) as {
      items: Array<{ id: string; kind: string; name: string; currency: string; isActive: boolean }>;
    };

    let bankAccount = accountsJson.items.find(
      (a) => a.kind === 'bank' && a.currency === 'PEN' && a.isActive,
    );
    if (!bankAccount) {
      const createBankRes = await page.request.post('/api/v1/accounts', {
        data: {
          kind: 'bank',
          name: `BCP Compras ${tag}`,
          bankName: 'BCP',
          currency: 'PEN',
          openingBalance: '3000.00',
        },
      });
      expect(createBankRes.status()).toBe(201);
      bankAccount = (await createBankRes.json()) as typeof bankAccount;
    }

    let cashAccount = accountsJson.items.find(
      (a) => a.kind === 'cash_box' && a.currency === 'PEN' && a.isActive,
    );
    if (!cashAccount) {
      const createCashRes = await page.request.post('/api/v1/accounts', {
        data: {
          kind: 'cash_box',
          name: `Caja Compras ${tag}`,
          currency: 'PEN',
          openingBalance: '1000.00',
        },
      });
      expect(createCashRes.status()).toBe(201);
      cashAccount = (await createCashRes.json()) as typeof cashAccount;
    }
    expect(bankAccount?.id).toBeTruthy();
    expect(cashAccount?.id).toBeTruthy();

    // Ensure Efectivo ('008') and Transferencia ('003') are enabled without requiring ref for 008
    await page.goto('/configuracion/formas-de-pago');
    const cashActive = page.getByLabel('Activa Efectivo', { exact: true });
    if (!(await cashActive.isChecked())) await cashActive.check();
    const cashRef = page.getByLabel('Pedir número de operación Efectivo', { exact: true });
    if (await cashRef.isChecked()) await cashRef.uncheck();
    const transferActive = page.getByLabel('Activa Transferencia', { exact: true });
    if (!(await transferActive.isChecked())) await transferActive.check();
    await page.getByRole('button', { name: 'Guardar formas de pago' }).click();
    await expect(page.getByText('Listo, guardamos el orden y las formas de pago.')).toBeVisible();

    // Create Supplier A and Supplier B via API
    const supARes = await page.request.post('/api/v1/counterparties', {
      data: {
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: supARuc,
        legalName: supAName,
        paymentTermsDays: 15,
      },
    });
    expect(supARes.status()).toBe(201);

    const supBRes = await page.request.post('/api/v1/counterparties', {
      data: {
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: supBRuc,
        legalName: supBName,
        paymentTermsDays: 0,
      },
    });
    expect(supBRes.status()).toBe(201);

    const initialBankRes = await page.request.get('/api/v1/accounts');
    const initialBankList = (await initialBankRes.json()) as {
      items: Array<{ id: string; balance: string }>;
    };
    const initialBankBalance = Number.parseFloat(
      initialBankList.items.find((a) => a.id === bankAccount?.id)?.balance ?? '0',
    );

    // 3. Demo 1: Go to Compras -> Nueva compra, select Supplier A, load F001-45 for S/ 236.00 (Pendiente), then pay explicitly from Bank
    await page.goto('/compras');
    await page.getByTestId('new-purchase-link').click();
    await expect(page).toHaveURL(/\/compras\/nueva$/);

    await page.locator('#selector-supplier').fill(supAName);
    await page
      .getByRole('listbox')
      .getByRole('button', { name: new RegExp(supAName) })
      .click();

    await page.getByTestId('purchase-series-input').fill('F001');
    await page.getByTestId('purchase-number-input').fill('45');
    await page.getByTestId('purchase-total-input').fill('236.00');

    const creditFiscalCheckbox = page.getByTestId('purchase-credit-fiscal-checkbox');
    await expect(creditFiscalCheckbox).toBeChecked();
    await expect(page.getByTestId('cash-condition-notice')).toBeVisible();

    await page.getByTestId('purchase-submit-button').click();
    await expect(page).toHaveURL(/\/compras\/[^/]+\?created=1/, { timeout: 15_000 });
    await expect(page.getByTestId('purchase-detail-heading')).toHaveText('F001-00000045');
    await expect(page.getByText('Pendiente', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Sirve para descontar IGV', { exact: true })).toBeVisible();

    await page.getByTestId('purchase-pay-button').click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Transferencia/i })
      .click();
    await page.getByTestId('pay-purchase-account').selectOption(bankAccount?.id ?? '');
    const refInput = page.locator('#pay-purchase-ref');
    if (await refInput.isVisible()) {
      await refInput.fill(`OP-${tag}`);
    }
    await page.getByTestId('confirm-pay-purchase-button').click();
    await expect(page.getByTestId('payment-receipt-dialog')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Pagada', { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });

    // 4. Demo 2: Go back to Nueva compra, select Supplier A, check F001 suggestion, enter F001-47 -> non-blocking gap warning
    await page.goto('/compras/nueva');
    await page.locator('#selector-supplier').fill(supAName);
    await page
      .getByRole('listbox')
      .getByRole('button', { name: new RegExp(supAName) })
      .click();

    await expect(page.getByTestId('series-suggestion-F001')).toBeVisible();
    await page.getByTestId('series-suggestion-F001').click();
    await page.getByTestId('purchase-number-input').fill('47');

    await expect(page.getByTestId('purchase-gap-warning')).toContainText(
      'De este proveedor tienes F001-45 y F001-47. ¿Falta la 46?',
    );

    await page.getByTestId('purchase-total-input').fill('118.00');
    await page.getByTestId('purchase-submit-button').click();
    await expect(page).toHaveURL(/\/compras\/[^/]+\?created=1/, { timeout: 15_000 });
    await expect(page.getByTestId('purchase-detail-heading')).toHaveText('F001-00000047');

    // 5. Demo 3: Attempt F001-45 again for SAME Supplier A -> hard block
    await page.goto('/compras/nueva');
    await page.locator('#selector-supplier').fill(supAName);
    await page
      .getByRole('listbox')
      .getByRole('button', { name: new RegExp(supAName) })
      .click();
    await page.getByTestId('purchase-series-input').fill('F001');
    await page.getByTestId('purchase-number-input').fill('45');

    await expect(page.getByTestId('purchase-duplicate-error')).toContainText(
      'Ya tienes cargada la factura F001-00000045 de este proveedor.',
    );
    await expect(page.getByTestId('purchase-submit-button')).toBeDisabled();

    // 6. Demo 4: Switch to Supplier B and load F001-45 -> allowed without conflict
    await page.getByRole('button', { name: 'Cambiar' }).click();
    await page.locator('#selector-supplier').fill(supBName);
    await page
      .getByRole('listbox')
      .getByRole('button', { name: new RegExp(supBName) })
      .click();

    await expect(page.getByTestId('purchase-duplicate-error')).not.toBeVisible();
    await expect(page.getByTestId('purchase-submit-button')).toBeEnabled();

    await page.getByTestId('purchase-total-input').fill('118.00');
    await page.getByTestId('purchase-submit-button').click();
    await expect(page).toHaveURL(/\/compras\/[^/]+\?created=1/, { timeout: 15_000 });
    await expect(page.getByTestId('purchase-detail-heading')).toHaveText('F001-00000045');

    // 7. Demo 5: Check Movimientos shows outgoing payment ('Salió', '- S/ 236.00', 'Pago de compra') & discounted balance
    await page.goto('/movimientos');
    await expect(page.getByText(`Pago compra F001-00000045 - ${supAName}`)).toBeVisible();
    await expect(page.getByText('Pago de compra').first()).toBeVisible();
    await expect(page.getByText('- S/ 236.00').first()).toBeVisible();

    const updatedBankRes = await page.request.get('/api/v1/accounts');
    const updatedBankList = (await updatedBankRes.json()) as {
      items: Array<{ id: string; balance: string }>;
    };
    const updatedBankBalance = Number.parseFloat(
      updatedBankList.items.find((a) => a.id === bankAccount?.id)?.balance ?? '0',
    );
    expect(updatedBankBalance).toBeCloseTo(initialBankBalance - 236, 2);

    // Responsive check: verify /compras renders cleanly without horizontal overflow in mobile & desktop
    await page.goto('/compras');
    if (isMobile) {
      await expect(page.getByTestId('purchase-card-F001-00000045').first()).toBeVisible();
    } else {
      await expect(page.getByTestId('purchase-row-F001-00000045').first()).toBeVisible();
    }
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalOverflow).toBe(false);
  });
});
