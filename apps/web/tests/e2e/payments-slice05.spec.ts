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
    await page.getByLabel('Tipo de cuenta').selectOption('cash_box');
    await page.getByLabel('Nombre para identificarla').fill(cashName);
    await page.getByLabel('Saldo inicial').fill('100.00');
    await page.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.getByLabel('Tipo de cuenta').selectOption('wallet');
    await page.getByLabel('Nombre para identificarla').fill(yapeName);
    await page.getByLabel('Saldo inicial').fill('0.00');
    await page.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.getByLabel('Tipo de cuenta').selectOption('bank');
    await page.getByLabel('Nombre para identificarla').fill(bankName);
    await page.getByLabel('Banco (opcional)').fill('BCP');
    await page.getByLabel('Saldo inicial').fill('0.00');
    await page.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();

    await page.goto('/configuracion/comprobantes');
    await page.getByLabel('Tipo de comprobante', { exact: true }).selectOption('03');
    await page.getByLabel('Código de serie (4 caracteres)').fill(boletaSeries);
    await page.getByLabel('¿Cómo se numerarán estos comprobantes?').selectOption('auto');
    await page.getByLabel('Usar como serie predeterminada para este tipo de comprobante').check();
    await page.getByRole('button', { name: 'Agregar serie' }).click();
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

    // Demo 3: Cobro en 3 toques (S/ 118.00 en Yape con referencia)
    await cobrarCta.click();
    await expect(page).toHaveURL(/\/cobrar$/);

    const totalInput = page.getByLabel('Total (S/)');
    await expect(totalInput).toBeFocused();
    await expect(totalInput).toHaveAttribute('inputmode', 'decimal');
    await expect(page.getByTestId('collect-customer-summary')).toContainText('Sin identificar');

    // Verify order (Yape first) and >= 44x44px buttons
    const yapeBtn = page.getByTestId('collect-method-yape');
    const efectivoBtn = page.getByTestId('collect-method-008');
    const yapeBox = await yapeBtn.boundingBox();
    const cashBox = await efectivoBtn.boundingBox();
    expect(yapeBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(yapeBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(cashBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    const firstMethodTestId = await page
      .locator('[data-testid^="collect-method-"]')
      .first()
      .getAttribute('data-testid');
    expect(firstMethodTestId).toBe('collect-method-yape');

    await totalInput.fill('118');
    await yapeBtn.click();

    const refInput = page.getByLabel(/Número de operación/i);
    await expect(refInput).toBeFocused();
    await refInput.fill(`OP-${tag}-118`);
    await page.getByRole('button', { name: /Confirmar cobro en Yape/i }).click();

    await expect(page.getByTestId('collect-success-card')).toBeVisible();
    await expect(page.getByText(/Listo\. Cobraste S\/ 118\.00 en Yape/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Ver boleta' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Nueva venta' })).toBeVisible();

    // Capture created sale URL for later Admin reversal verification
    const createdSaleHref = await page
      .getByRole('link', { name: 'Ver boleta' })
      .getAttribute('href');
    expect(createdSaleHref).toMatch(/^\/ventas\/[0-9a-f-]+$/);

    // Desktop keyboard-only Enter flow
    if (!isMobile) {
      await page.getByRole('button', { name: 'Nueva venta' }).click();
      await expect(totalInput).toBeFocused();
      await page.keyboard.type('45');
      await page.keyboard.press('Enter');
      await expect(yapeBtn).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(refInput).toBeFocused();
      await page.keyboard.type(`OP-${tag}-KB`);
      await page.keyboard.press('Enter');
      await expect(page.getByText(/Listo\. Cobraste S\/ 45\.00 en Yape/)).toBeVisible();
    }

    // Demo 4a: Prevención de bancarización en S/ 2,500 + enlace [¿Por qué?] alcanzable por teclado
    await page.getByRole('button', { name: 'Nueva venta' }).click();
    await totalInput.fill('2500');

    await expect(efectivoBtn).toBeDisabled();
    await expect(page.getByTestId('banking-law-prevention')).toContainText('S/ 2,000.00');
    const whyLink = page.getByTestId('banking-law-why-link');
    await whyLink.focus();
    await expect(whyLink).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { name: '¿Por qué no puedes cobrar en efectivo este monto?' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Entendido' }).click();

    await expect(page.getByTestId('unidentified-boleta-prevention')).toContainText('S/ 700.00');

    // Demo 4b: Simular fallo de red, preservar entrada + Idempotency-Key y reintentar una sola vez
    await page.goto('/cobrar');
    await expect(totalInput).toBeFocused();
    await totalInput.fill('85');

    const sentKeys: string[] = [];
    let shouldAbort = true;
    await page.route('**/api/v1/sales/collect', async (route) => {
      const key = route.request().headers()['idempotency-key'];
      if (key) sentKeys.push(key);
      if (shouldAbort) {
        shouldAbort = false;
        await route.abort('failed');
        return;
      }
      await route.continue();
    });

    await yapeBtn.click();
    await refInput.fill(`OP-${tag}-NET`);
    await page.getByRole('button', { name: /Confirmar cobro en Yape/i }).click();

    await expect(page.getByTestId('collect-network-error')).toContainText(
      'El pago no se guardó. Puedes reintentar tranquilo: no se va a cobrar dos veces.',
    );
    await expect(totalInput).toHaveValue('85');
    await expect(refInput).toHaveValue(`OP-${tag}-NET`);

    await page.getByRole('button', { name: 'Reintentar cobro' }).click();
    await expect(page.getByText(/Listo\. Cobraste S\/ 85\.00 en Yape/)).toBeVisible();
    await page.unroute('**/api/v1/sales/collect');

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
