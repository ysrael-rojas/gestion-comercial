import { expect, type Page, test } from '@playwright/test';

async function loginAs(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar al sistema' }).click();
  await expect(page).toHaveURL(/\/resumen$/, { timeout: 15_000 });
}

test.describe('DataTable unificado: paginación numerada, ordenamiento, densidad, columnas y URL sync', () => {
  test('renders range/total, pageSize selector, sorting, density toggle, column visibility popover and persists URL state', async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(90_000);
    await loginAs(page, 'admin@elsol.pe', 'Admin1234!');

    // Ensure at least 11 customers exist via API for pagination checks
    const existingRes = await page.request.get('/api/v1/counterparties?role=customer&limit=100');
    expect(existingRes.status()).toBe(200);
    const existingData = (await existingRes.json()) as {
      items: Array<{ documentNumber: string }>;
      totalCount: number;
    };
    const existingDocs = new Set(existingData.items.map((item) => item.documentNumber));
    const needed = Math.max(0, 12 - existingData.totalCount);

    for (let i = 0; i < needed; i += 1) {
      let dni = '';
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const candidate = String(50000000 + i * 200 + attempt);
        if (!existingDocs.has(candidate)) {
          dni = candidate;
          existingDocs.add(candidate);
          break;
        }
      }
      const createRes = await page.request.post('/api/v1/counterparties', {
        data: {
          isCustomer: true,
          isSupplier: false,
          documentType: '1',
          documentNumber: dni,
          legalName: `Cliente Tabla Demo ${i + 1}`,
        },
      });
      expect([200, 201]).toContain(createRes.status());
    }

    await page.goto('/clientes');
    const table = page.getByTestId('data-table-counterparties-customer');
    await expect(table).toBeVisible({ timeout: 15_000 });

    const pagination = page.getByTestId('data-table-pagination-counterparties-customer');
    await expect(pagination).toBeVisible();
    await expect(pagination).toContainText('Mostrando');
    await expect(pagination).toContainText('de');

    // Change page size to 10
    await page.getByTestId('data-table-pagesize-counterparties-customer').selectOption('10');
    await expect(page).toHaveURL(/limit=10/);
    await expect(pagination).toContainText('1–10');

    // Navigate to page 2 and verify URL persistence on reload
    if (isMobile) {
      await pagination.getByRole('button', { name: 'Siguiente' }).click();
    } else {
      await pagination.getByRole('button', { name: 'Página 2' }).click();
    }
    await expect(page).toHaveURL(/page=2/);
    await page.reload();
    await expect(page.getByTestId('data-table-pagination-counterparties-customer')).toContainText(
      /11–/,
    );

    if (!isMobile) {
      // Sorting by Documento updates aria-sort and URL
      const docHeaderBtn = table.getByRole('button', { name: 'Documento' });
      await docHeaderBtn.click();
      await expect(page).toHaveURL(/sortBy=documentNumber/);
      await expect(table.locator('th', { hasText: 'Documento' })).toHaveAttribute(
        'aria-sort',
        /ascending|descending/,
      );

      // Toggle density to compact
      const densityGroup = page.getByTestId('data-table-density-counterparties-customer');
      await densityGroup.getByRole('button', { name: 'Compacta' }).click();
      await expect(table).toHaveAttribute('data-density', 'compact');

      // Toggle density back to normal
      await densityGroup.getByRole('button', { name: 'Normal' }).click();
      await expect(table).toHaveAttribute('data-density', 'normal');

      // Open Columns popover and hide/show Documento
      await page.getByTestId('data-table-columns-counterparties-customer').click();
      const docCheckbox = page.getByRole('menuitemcheckbox', { name: 'Documento' });
      await expect(docCheckbox).toHaveAttribute('aria-checked', 'true');
      await docCheckbox.click();
      await expect(docCheckbox).toHaveAttribute('aria-checked', 'false');
      await expect(table.locator('th', { hasText: 'Documento' })).toHaveCount(0);

      // Restore column visibility
      await page.getByRole('button', { name: 'Restablecer' }).click();
      await expect(table.locator('th', { hasText: 'Documento' })).toHaveCount(1);
      await page.keyboard.press('Escape');
    }
  });
});
