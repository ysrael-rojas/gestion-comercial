import { execFileSync } from 'node:child_process';
import { expect, type Page, test } from '@playwright/test';

function computeValidRuc(seedNumber: number): string {
  const eightDigits = String(10000000 + (seedNumber % 89999999));
  const firstTen = `20${eightDigits}`;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number.parseInt(firstTen.charAt(i), 10) * (weights[i] ?? 0);
  }
  const remainder = 11 - (sum % 11);
  const checkDigit = remainder === 10 ? 0 : remainder === 11 ? 1 : remainder;
  return `${firstTen}${checkDigit}`;
}

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function runPsql(sql: string): void {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  if (adminUrl) {
    try {
      execFileSync('psql', [adminUrl, '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (process.env.GITHUB_ACTIONS || code !== 'ENOENT') {
        throw err;
      }
    }
  }

  execFileSync(
    'docker',
    [
      'exec',
      '-i',
      'gc-postgres',
      'psql',
      '-U',
      'postgres',
      '-d',
      'gestion_comercial',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      sql,
    ],
    { encoding: 'utf8' },
  );
}

function provisionFreshOrganization(suffix: string) {
  const adminEmail = `admin.w${suffix}@demo-peru.pe`;
  const adminPassword = 'Admin1234!';
  const adminName = `Admin Demo ${suffix}`;
  const ruc = computeValidRuc(Number.parseInt(suffix.replace(/\D/g, '') || '123456', 10));
  const slug = `demo-org-${suffix.toLowerCase()}`;
  const legalName = `Bodega Demo ${suffix} S.A.C.`;
  const tradeName = `Bodega Demo ${suffix}`;

  runPsql(`
    WITH new_user AS (
      INSERT INTO "user" ("name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${escapeSqlLiteral(adminName)}', '${escapeSqlLiteral(adminEmail)}', true, NOW(), NOW())
      RETURNING id
    ),
    new_account AS (
      INSERT INTO "account" ("account_id", "provider_id", "user_id", "password", "created_at", "updated_at")
      SELECT
        nu.id::text,
        'credential',
        nu.id,
        (
          SELECT a.password
          FROM "account" a
          JOIN "user" su ON su.id = a.user_id
          WHERE su.email = 'admin@elsol.pe' AND a.provider_id = 'credential'
          LIMIT 1
        ),
        NOW(),
        NOW()
      FROM new_user nu
    ),
    new_auth_org AS (
      INSERT INTO "organization" ("name", "slug", "created_at")
      VALUES ('${escapeSqlLiteral(tradeName)}', '${escapeSqlLiteral(slug)}', NOW())
      RETURNING id
    ),
    new_member AS (
      INSERT INTO "member" ("organization_id", "user_id", "role", "created_at")
      SELECT nao.id, nu.id, 'owner', NOW()
      FROM new_auth_org nao
      CROSS JOIN new_user nu
      RETURNING organization_id
    ),
    new_biz_org AS (
      INSERT INTO "organizations" (
        "auth_organization_id",
        "legal_name",
        "trade_name",
        "ruc",
        "tax_regime",
        "establishment_code",
        "default_voucher_type",
        "is_setup_complete",
        "is_active",
        "created_by"
      )
      SELECT
        nao.id,
        '${escapeSqlLiteral(legalName)}',
        '${escapeSqlLiteral(tradeName)}',
        '${ruc}',
        'mype_tributario',
        '0000',
        '03',
        false,
        true,
        nu.id
      FROM new_auth_org nao
      CROSS JOIN new_user nu
      RETURNING id
    ),
    seed_tax_rate AS (
      INSERT INTO "tax_rates" (
        "organization_id",
        "kind",
        "rate",
        "valid_from",
        "valid_to",
        "legal_reference",
        "created_by"
      )
      SELECT
        nbo.id,
        'igv',
        0.1800,
        '2011-03-01',
        NULL,
        'Ley N.° 29666 — IGV vigente 18% (16% IGV + 2% IPM)',
        nu.id
      FROM new_biz_org nbo
      CROSS JOIN new_user nu
    ),
    seed_thresholds AS (
      INSERT INTO "legal_thresholds" (
        "organization_id",
        "kind",
        "amount",
        "currency",
        "valid_from",
        "valid_to",
        "legal_reference",
        "created_by"
      )
      SELECT nbo.id, v.kind::legal_threshold_kind, v.amount, v.currency, v.valid_from::date, NULL, v.legal_reference, nu.id
      FROM new_biz_org nbo
      CROSS JOIN new_user nu
      CROSS JOIN (
        VALUES
          ('banking_law', 2000.00, 'PEN', '2022-04-01', 'Ley N.° 28194 / D.S. N.° 047-2004-EF — Bancarización desde S/ 2,000'),
          ('banking_law', 500.00, 'USD', '2022-04-01', 'Ley N.° 28194 / D.S. N.° 047-2004-EF — Bancarización desde US$ 500'),
          ('unidentified_boleta', 700.00, 'PEN', '2018-01-01', 'R.S. N.° 007-99/SUNAT — Boleta con DNI o RUC desde S/ 700'),
          ('uit', 5500.00, 'PEN', '2026-01-01', 'D.S. N.° 301-2025-EF — UIT vigente 2026: S/ 5,500')
      ) AS v(kind, amount, currency, valid_from, legal_reference)
    )
    INSERT INTO "counterparties" (
      "organization_id",
      "is_customer",
      "is_supplier",
      "document_type",
      "document_number",
      "legal_name",
      "created_by"
    )
    SELECT
      nbo.id,
      true,
      false,
      '0',
      '00000000',
      'Sin identificar',
      nu.id
    FROM new_biz_org nbo
    CROSS JOIN new_user nu;
  `);

  return {
    adminEmail,
    adminPassword,
    legalName,
    tradeName,
    ruc,
  };
}

async function assertNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasOverflow).toBe(false);
}

test.describe('Slice 11 E2E: Asistente de primera vez, Usuarios y perfiles, Bloqueo amable y Flujo completo', () => {
  test('walks through 5-step setup wizard, config/users, missing cash box CTA, and full operational flow on desktop & mobile', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const suffix = `${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 89)}`;
    const org = provisionFreshOrganization(suffix);
    const sellerEmail = `vendedor.${suffix}@demo-peru.pe`;

    // 1. Admin logs in -> automatically routed to /asistente while is_setup_complete = false
    await page.goto('/login');
    await page.getByLabel('Correo electrónico').fill(org.adminEmail);
    await page.getByLabel('Contraseña').fill(org.adminPassword);
    await page.getByRole('button', { name: 'Entrar al sistema' }).click();
    await expect(page).toHaveURL(/\/asistente$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Asistente de primera vez' })).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Attempting operational routes redirects back to /asistente
    await page.goto('/ventas');
    await expect(page).toHaveURL(/\/asistente$/, { timeout: 15_000 });
    await page.goto('/resumen');
    await expect(page).toHaveURL(/\/asistente$/, { timeout: 15_000 });

    // 2. Step 1 — Mi empresa
    await expect(page.getByRole('heading', { name: 'Paso 1 — Mi empresa' })).toBeVisible();
    await page.getByLabel('Dirección fiscal').fill('Jr. Comercio 450, Lima');
    await page.getByRole('button', { name: 'Guardar datos de mi empresa' }).click();
    await expect(page.getByText('Listo, guardamos los datos de tu empresa.')).toBeVisible();
    await page.getByTestId('wizard-next-button').click();

    // 3. Step 2 — Tu caja
    await expect(page.getByRole('heading', { name: 'Paso 2 — Tu caja' })).toBeVisible();
    await page.getByLabel('Tipo de cuenta').selectOption('cash_box');
    await page.getByLabel('Nombre para identificarla').fill('Caja Principal');
    await page.getByLabel('Saldo inicial').fill('100.00');
    await page.getByRole('button', { name: 'Agregar cuenta' }).click();
    await expect(page.getByText('Listo, agregamos la cuenta.')).toBeVisible();
    await page.getByTestId('wizard-next-button').click();

    // 4. Step 3 — Tus comprobantes
    await expect(page.getByRole('heading', { name: 'Paso 3 — Tus comprobantes' })).toBeVisible();
    await expect(
      page.getByText('¿Los numeras tú o vienen numerados de otro sistema?'),
    ).toBeVisible();
    await page.getByTestId('wizard-voucher-mode-auto').click();
    await page.getByLabel('Tipo de comprobante', { exact: true }).selectOption('03');
    await page.getByLabel('Código de serie (4 caracteres)').fill('B001');
    await page.getByLabel('¿En qué número te quedaste en el sistema anterior?').fill('0');
    await page.getByLabel('Usar como serie predeterminada para este tipo de comprobante').check();
    await page.getByRole('button', { name: 'Agregar serie' }).click();
    await expect(page.getByText('Serie creada correctamente.')).toBeVisible();
    await page.getByTestId('wizard-next-button').click();

    // 5. Step 4 — Cómo cobras
    await expect(page.getByRole('heading', { name: 'Paso 4 — Cómo cobras' })).toBeVisible();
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
    await page.getByTestId('wizard-next-button').click();

    // 6. Step 5 — Quién entra (create Vendedor) & complete setup
    await expect(page.getByRole('heading', { name: 'Paso 5 — Quién entra' })).toBeVisible();
    await page.getByLabel('Nombre completo').fill('Luis Vendedor');
    await page.getByLabel('Correo electrónico').fill(sellerEmail);
    await page.getByLabel('Contraseña inicial').fill('Vendedor1234!');
    await page.getByLabel('Perfil de acceso').selectOption('seller');
    await page.getByTestId('create-user-submit').click();
    await expect(
      page.getByText('Listo, agregamos el usuario y ya puede entrar con su correo y contraseña.'),
    ).toBeVisible();

    await page.getByTestId('wizard-finish-button').click();
    await expect(page.getByTestId('setup-wizard-complete')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: '✓ Listo.' })).toBeVisible();
    await page.getByTestId('wizard-go-to-collect').click();
    await expect(page).toHaveURL(/\/ventas\/nueva$/, { timeout: 15_000 });

    // 7. Configuración -> Usuarios y perfiles (6 tabs + role change + audit log)
    await page.goto('/configuracion/usuarios');
    await expect(page).toHaveURL(/\/configuracion\/usuarios$/);
    const configTabsNav = page.getByRole('navigation', { name: 'Secciones de configuración' });
    for (const tabLabel of [
      'Mi empresa',
      'Cajas y bancos',
      'Formas de pago',
      'Usuarios y perfiles',
      'Comprobantes',
      'Impuestos y límites',
    ]) {
      await expect(configTabsNav.getByRole('link', { name: tabLabel })).toBeVisible();
    }
    await assertNoHorizontalOverflow(page);

    const sellerRow = page.getByTestId(`user-row-${sellerEmail}`);
    await expect(sellerRow).toBeVisible();
    await page.getByTestId(`change-role-${sellerEmail}`).click();
    await page.locator('#user-edit-role').selectOption('cashier');
    await page.getByTestId('save-user-role-button').click();
    await expect(page.getByText('Listo, actualizamos el acceso del usuario.')).toBeVisible();
    await expect(sellerRow.getByText('Cajero', { exact: true })).toBeVisible();
    await page.getByTestId('toggle-recent-changes-button').click();
    await expect(page.getByText('Perfil: Vendedor → Cajero')).toBeVisible();

    // 8. Missing cash box guided CTA ("Te falta crear tu caja para poder cobrar. [Crear caja]")
    await page.goto('/configuracion/cuentas');
    const cashRow = page.getByTestId('account-row-Caja Principal');
    await expect(cashRow).toBeVisible();
    await cashRow.getByRole('button', { name: 'Desactivar' }).click();
    await expect(cashRow.getByText('Inactiva', { exact: true })).toBeVisible();

    await page.goto('/caja');
    await expect(page.getByText('Te falta crear una caja física')).toBeVisible();
    await page.getByTestId('cash-missing-box-cta').click();
    await expect(page).toHaveURL(/\/configuracion\/cuentas$/);
    await page
      .getByTestId('account-row-Caja Principal')
      .getByRole('button', { name: 'Activar' })
      .click();
    await expect(
      page.getByTestId('account-row-Caja Principal').getByText('Activa', { exact: true }),
    ).toBeVisible();

    // 9. End-to-end operational flow: open cash -> collect sale -> close cash -> summary -> report
    await page.goto('/caja');
    await page.getByTestId('opening-amount-input').fill('100.00');
    await page.getByTestId('open-cash-submit-button').click();
    await expect(page.getByTestId('open-cash-session-card')).toBeVisible({ timeout: 15_000 });
    await assertNoHorizontalOverflow(page);

    await page.goto('/ventas/nueva');
    await page.getByLabel('Total', { exact: true }).fill('50.00');
    await page.getByTestId('quick-generic-customer-btn').click();
    await page.getByTestId('sale-submit-button').click();
    await expect(page).toHaveURL(/\/ventas\/[0-9a-f-]+\?created=1$/, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Registrar pago' }).click();
    await page.getByTestId('detail-collect-method-008').click();
    await page.getByTestId('detail-collect-submit').click();
    await expect(page.getByTestId('payment-receipt-dialog')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByText('Cobrado', { exact: true })).toBeVisible({ timeout: 15_000 });
    await assertNoHorizontalOverflow(page);

    await page.goto('/caja');
    await expect(page.getByTestId('expected-amount-value')).toContainText('S/ 150.00');
    await page.getByTestId('continue-open-cash-button').click();
    await page.getByTestId('denom-bill-100').fill('1');
    await page.getByTestId('denom-bill-50').fill('1');
    await expect(page.getByTestId('counted-total-value')).toContainText('S/ 150.00');
    await page.getByTestId('close-cash-submit-button').click();
    await expect(page.getByText('Listo, cerramos la caja con S/ 150.00.')).toBeVisible({
      timeout: 15_000,
    });

    await page.goto('/resumen');
    await expect(page.getByRole('heading', { name: 'Resumen del día' })).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await page.goto('/reportes');
    await expect(page.getByRole('heading', { name: 'Reportes' })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await page.getByTestId('report-view-btn-cash-today').click();
    await expect(page).toHaveURL(/\/reportes\/cash-today/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Caja de hoy' })).toBeVisible();
  });
});
