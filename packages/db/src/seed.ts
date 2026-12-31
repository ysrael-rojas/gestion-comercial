import { pathToFileURL } from 'node:url';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { DEFAULT_PAYMENT_METHOD_CONFIGS } from '@gestion-comercial/domain';
import { betterAuth } from 'better-auth';
import { bearer, organization } from 'better-auth/plugins';
import { and, eq } from 'drizzle-orm';
import { createDb } from './client.js';
import * as schema from './schema/index.js';

export interface SeedResult {
  orgA: {
    id: string;
    authOrganizationId: string;
    legalName: string;
    ruc: string;
  };
  orgB: {
    id: string;
    authOrganizationId: string;
    legalName: string;
    ruc: string;
  };
  users: {
    adminA: { id: string; email: string };
    sellerA: { id: string; email: string };
    cashierA: { id: string; email: string };
    accountantA: { id: string; email: string };
    adminB: { id: string; email: string };
  };
}

interface SeedAuthInstance {
  api: {
    signUpEmail: (input: {
      body: { name: string; email: string; password: string };
    }) => Promise<{ user?: { id: string; email: string } | null } | null>;
  };
}

async function ensureUser(
  authInstance: SeedAuthInstance,
  db: ReturnType<typeof createDb>['db'],
  input: { name: string; email: string; password: string },
): Promise<{ id: string; email: string }> {
  const existing = await db
    .select({ id: schema.user.id, email: schema.user.email })
    .from(schema.user)
    .where(eq(schema.user.email, input.email))
    .limit(1);

  if (existing[0]) {
    return existing[0];
  }

  const created = await authInstance.api.signUpEmail({
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
    },
  });

  if (!created?.user?.id) {
    throw new Error(`Failed to seed user ${input.email}`);
  }

  return { id: created.user.id, email: created.user.email };
}

async function ensureOrganizationAndMembership(
  db: ReturnType<typeof createDb>['db'],
  input: {
    slug: string;
    legalName: string;
    tradeName: string;
    ruc: string;
    ownerUserId: string;
    isSetupComplete?: boolean;
    extraMembers?: Array<{ userId: string; role: string }>;
  },
): Promise<{ id: string; authOrganizationId: string; legalName: string; ruc: string }> {
  let [authOrg] = await db
    .select()
    .from(schema.organization)
    .where(eq(schema.organization.slug, input.slug))
    .limit(1);

  if (!authOrg) {
    const [inserted] = await db
      .insert(schema.organization)
      .values({
        name: input.tradeName,
        slug: input.slug,
        createdAt: new Date(),
      })
      .returning();
    if (!inserted) {
      throw new Error(`Failed to insert auth organization ${input.slug}`);
    }
    authOrg = inserted;
  }

  const membersToEnsure = [
    { userId: input.ownerUserId, role: 'owner' },
    ...(input.extraMembers ?? []),
  ];

  for (const m of membersToEnsure) {
    const existingMembers = await db
      .select()
      .from(schema.member)
      .where(eq(schema.member.userId, m.userId));
    const alreadyInOrg = existingMembers.some((row) => row.organizationId === authOrg.id);
    if (!alreadyInOrg) {
      await db.insert(schema.member).values({
        organizationId: authOrg.id,
        userId: m.userId,
        role: m.role,
        createdAt: new Date(),
      });
    }
  }

  let [bizOrg] = await db
    .select()
    .from(schema.organizations)
    .where(eq(schema.organizations.authOrganizationId, authOrg.id))
    .limit(1);

  if (!bizOrg) {
    const [insertedBiz] = await db
      .insert(schema.organizations)
      .values({
        authOrganizationId: authOrg.id,
        legalName: input.legalName,
        tradeName: input.tradeName,
        ruc: input.ruc,
        taxRegime: 'mype_tributario',
        establishmentCode: '0000',
        defaultVoucherType: '03',
        isSetupComplete: input.isSetupComplete ?? false,
        isActive: true,
        createdBy: input.ownerUserId,
      })
      .returning();
    if (!insertedBiz) {
      throw new Error(`Failed to insert business organization ${input.ruc}`);
    }
    bizOrg = insertedBiz;
  } else if (input.isSetupComplete === true && !bizOrg.isSetupComplete) {
    const [updatedBiz] = await db
      .update(schema.organizations)
      .set({ isSetupComplete: true, updatedAt: new Date(), updatedBy: input.ownerUserId })
      .where(eq(schema.organizations.id, bizOrg.id))
      .returning();
    if (updatedBiz) {
      bizOrg = updatedBiz;
    }
  }

  return {
    id: bizOrg.id,
    authOrganizationId: bizOrg.authOrganizationId,
    legalName: bizOrg.legalName,
    ruc: bizOrg.ruc,
  };
}

async function ensureOrganizationTaxRates(
  db: ReturnType<typeof createDb>['db'],
  organizationId: string,
  createdBy: string,
): Promise<void> {
  const existing = await db
    .select({ id: schema.taxRates.id })
    .from(schema.taxRates)
    .where(
      and(
        eq(schema.taxRates.organizationId, organizationId),
        eq(schema.taxRates.kind, 'igv'),
        eq(schema.taxRates.validFrom, '2011-03-01'),
      ),
    )
    .limit(1);

  if (!existing[0]) {
    await db.insert(schema.taxRates).values({
      organizationId,
      kind: 'igv',
      rate: '0.1800',
      validFrom: '2011-03-01',
      validTo: null,
      legalReference: 'Ley N.° 29666 — IGV vigente 18% (16% IGV + 2% IPM)',
      createdBy,
    });
  }
}

async function ensureOrganizationLegalThresholds(
  db: ReturnType<typeof createDb>['db'],
  organizationId: string,
  createdBy: string,
): Promise<void> {
  const defaults: Array<{
    kind: 'banking_law' | 'unidentified_boleta' | 'uit';
    amount: string;
    currency: string;
    validFrom: string;
    validTo: string | null;
    legalReference: string;
  }> = [
    {
      kind: 'banking_law',
      amount: '2000.00',
      currency: 'PEN',
      validFrom: '2022-04-01',
      validTo: null,
      legalReference: 'Ley N.° 28194 / D.S. N.° 047-2004-EF — Bancarización desde S/ 2,000',
    },
    {
      kind: 'banking_law',
      amount: '500.00',
      currency: 'USD',
      validFrom: '2022-04-01',
      validTo: null,
      legalReference: 'Ley N.° 28194 / D.S. N.° 047-2004-EF — Bancarización desde US$ 500',
    },
    {
      kind: 'unidentified_boleta',
      amount: '700.00',
      currency: 'PEN',
      validFrom: '2018-01-01',
      validTo: null,
      legalReference: 'R.S. N.° 007-99/SUNAT — Boleta con DNI o RUC desde S/ 700',
    },
    {
      kind: 'uit',
      amount: '5350.00',
      currency: 'PEN',
      validFrom: '2025-01-01',
      validTo: '2025-12-31',
      legalReference: 'D.S. N.° 260-2024-EF — UIT 2025: S/ 5,350',
    },
    {
      kind: 'uit',
      amount: '5500.00',
      currency: 'PEN',
      validFrom: '2026-01-01',
      validTo: null,
      legalReference: 'D.S. N.° 301-2025-EF — UIT vigente 2026: S/ 5,500',
    },
  ];

  for (const item of defaults) {
    const existing = await db
      .select({ id: schema.legalThresholds.id })
      .from(schema.legalThresholds)
      .where(
        and(
          eq(schema.legalThresholds.organizationId, organizationId),
          eq(schema.legalThresholds.kind, item.kind),
          eq(schema.legalThresholds.currency, item.currency),
          eq(schema.legalThresholds.validFrom, item.validFrom),
        ),
      )
      .limit(1);

    if (!existing[0]) {
      await db.insert(schema.legalThresholds).values({
        organizationId,
        kind: item.kind,
        amount: item.amount,
        currency: item.currency,
        validFrom: item.validFrom,
        validTo: item.validTo,
        legalReference: item.legalReference,
        createdBy,
      });
    }
  }
}

async function ensurePaymentMethodConfigs(
  db: ReturnType<typeof createDb>['db'],
  organizationId: string,
): Promise<void> {
  const existing = await db
    .select({ method: schema.paymentMethodConfigs.method })
    .from(schema.paymentMethodConfigs)
    .where(eq(schema.paymentMethodConfigs.organizationId, organizationId));

  const existingSet = new Set(existing.map((row) => row.method));
  const missing = DEFAULT_PAYMENT_METHOD_CONFIGS.filter((cfg) => !existingSet.has(cfg.method));

  if (missing.length > 0) {
    await db
      .insert(schema.paymentMethodConfigs)
      .values(
        missing.map((cfg) => ({
          organizationId,
          method: cfg.method,
          isEnabled: cfg.isEnabled,
          displayOrder: cfg.displayOrder,
          requiresReference: cfg.requiresReference,
          labelOverride: cfg.labelOverride,
        })),
      )
      .onConflictDoNothing();
  }
}

const PRODUCTION_ENV_VALUES = new Set(['production', 'prod']);

export function assertNotProductionEnvironment(
  env: Record<string, string | undefined> = process.env,
): void {
  const envVars = ['NODE_ENV', 'APP_ENV', 'ENVIRONMENT'] as const;
  for (const key of envVars) {
    const value = env[key]?.trim().toLowerCase();
    if (value && PRODUCTION_ENV_VALUES.has(value)) {
      throw new Error(
        `Refusing to run development seed when ${key}=${env[key]}. Seeds with test data are strictly forbidden in production.`,
      );
    }
  }
}

export async function seedDatabase(adminConnectionString: string): Promise<SeedResult> {
  assertNotProductionEnvironment();
  const { pool, db } = createDb(adminConnectionString);

  try {
    const authInstance = betterAuth({
      database: drizzleAdapter(db, {
        provider: 'pg',
        schema,
      }),
      secret: process.env.BETTER_AUTH_SECRET ?? 'seed-secret-gestion-comercial-32chars',
      baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:3001',
      emailAndPassword: {
        enabled: true,
      },
      advanced: {
        database: {
          generateId: 'uuid',
        },
      },
      plugins: [organization(), bearer()],
    });

    const adminA = await ensureUser(authInstance, db, {
      name: 'Carlos Mendoza',
      email: 'admin@elsol.pe',
      password: 'Admin1234!',
    });

    const sellerA = await ensureUser(authInstance, db, {
      name: 'María Quispe',
      email: 'vendedor@elsol.pe',
      password: 'Vendedor1234!',
    });

    const accountantA = await ensureUser(authInstance, db, {
      name: 'Rosa Vargas',
      email: 'contador@elsol.pe',
      password: 'Contador1234!',
    });

    const cashierA = await ensureUser(authInstance, db, {
      name: 'Pedro Huamán',
      email: 'cajero@elsol.pe',
      password: 'Cajero1234!',
    });

    const adminB = await ensureUser(authInstance, db, {
      name: 'Lucía Paredes',
      email: 'admin@laluna.pe',
      password: 'Admin1234!',
    });

    const orgA = await ensureOrganizationAndMembership(db, {
      slug: 'bodega-el-sol',
      legalName: 'Bodega El Sol S.A.C.',
      tradeName: 'Bodega El Sol',
      ruc: '20100070970',
      ownerUserId: adminA.id,
      isSetupComplete: true,
      extraMembers: [
        { userId: sellerA.id, role: 'seller' },
        { userId: cashierA.id, role: 'cashier' },
        { userId: accountantA.id, role: 'accountant' },
      ],
    });

    const orgB = await ensureOrganizationAndMembership(db, {
      slug: 'comercial-la-luna',
      legalName: 'Comercial La Luna E.I.R.L.',
      tradeName: 'Comercial La Luna',
      ruc: '20100128056',
      ownerUserId: adminB.id,
      isSetupComplete: false,
    });

    await ensureOrganizationTaxRates(db, orgA.id, adminA.id);
    await ensureOrganizationTaxRates(db, orgB.id, adminB.id);
    await ensureOrganizationLegalThresholds(db, orgA.id, adminA.id);
    await ensureOrganizationLegalThresholds(db, orgB.id, adminB.id);
    await ensurePaymentMethodConfigs(db, orgA.id);
    await ensurePaymentMethodConfigs(db, orgB.id);

    return {
      orgA,
      orgB,
      users: {
        adminA,
        sellerA,
        cashierA,
        accountantA,
        adminB,
      },
    };
  } finally {
    await pool.end();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  const adminUrl =
    process.env.DATABASE_ADMIN_URL ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres_dev_password@localhost:55432/gestion_comercial';

  seedDatabase(adminUrl)
    .then((result) => {
      console.log('Seed completed:', JSON.stringify(result, null, 2));
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
