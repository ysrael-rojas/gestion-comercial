export const GLOSSARY = {
  accounts: {
    cashBox: 'Caja',
    bank: 'Banco',
    wallet: 'Yape o Plin',
    card: 'Tarjeta',
  },
  vouchers: {
    factura: 'Factura',
    boleta: 'Boleta de venta',
    creditNote: 'Nota de crédito',
    debitNote: 'Nota de débito',
    ticket: 'Ticket',
    voided: 'Anulado',
  },
  operations: {
    movements: 'Movimientos',
    collection: 'Cobro',
    payment: 'Pago',
    credit: 'Fiado',
    transfer: 'Transferencia',
    total: 'Total',
    customers: 'Clientes',
    suppliers: 'Proveedores',
    receivable: 'Por cobrar',
    payable: 'Por pagar',
  },
} as const;

export const ROLE_LABELS = {
  admin: 'Administrador',
  cashier: 'Cajero',
  seller: 'Vendedor',
  accountant: 'Contador',
} as const;

export const TAX_REGIME_LABELS = {
  nrus: 'Nuevo RUS (NRUS)',
  rer: 'Régimen Especial (RER)',
  mype_tributario: 'Régimen MYPE Tributario',
  general: 'Régimen General',
} as const;

export const VOUCHER_TYPE_LABELS = {
  '01': 'Factura',
  '03': 'Boleta de venta',
  '07': 'Nota de crédito',
  '08': 'Nota de débito',
  '12': 'Ticket',
} as const;

export const NUMBERING_MODE_LABELS = {
  auto: 'Automática (en este sistema)',
  manual: 'Manual (viene de otro sistema o talonario)',
} as const;

export const LEGAL_THRESHOLD_LABELS = {
  banking_law: 'Bancarización obligatoria',
  unidentified_boleta: 'Boleta con DNI obligatorio',
} as const;

export const UI_COPY = {
  appName: 'Gestión Comercial',
  appSubtitle: 'Control simple de ventas, cobros y caja para tu negocio',
  nav: {
    home: 'Inicio',
    config: 'Configuración',
    company: 'Mi empresa',
    vouchers: 'Comprobantes',
    taxes: 'Impuestos y límites',
  },
  auth: {
    title: 'Inicia sesión',
    subtitle: 'Ingresa con tu correo y contraseña para continuar.',
    emailLabel: 'Correo electrónico',
    emailPlaceholder: 'nombre@tuempresa.pe',
    passwordLabel: 'Contraseña',
    passwordPlaceholder: 'Tu contraseña',
    submitButton: 'Entrar al sistema',
    submittingButton: 'Entrando...',
    logoutButton: 'Cerrar sesión',
    invalidCredentials:
      'El correo o la contraseña no coinciden. Revisa tus datos e inténtalo de nuevo.',
    connectionError: 'No pudimos conectarnos ahora. Revisa tu conexión e inténtalo de nuevo.',
    sessionExpired: 'Tu sesión terminó. Vuelve a iniciar sesión para continuar.',
  },
  home: {
    loadingProfile: 'Cargando tus datos y tu empresa...',
    welcomePrefix: 'Hola,',
    companyLabel: 'Empresa',
    roleLabel: 'Perfil',
    connectionOk: 'Conectado y listo para trabajar',
    loadError: 'No pudimos cargar tu información en este momento. Puedes volver a intentarlo.',
    retryButton: 'Reintentar',
    configCardTitle: 'Configuración de tu negocio',
    configCardDescription:
      'Revisa los datos fiscales de tu empresa, tus series de comprobantes y los topes legales.',
    configCardButton: 'Ir a Configuración',
  },
  config: {
    title: 'Configuración',
    subtitle: 'Administra los datos fiscales, tus series de comprobantes y las reglas legales.',
    readOnlyBanner:
      'Tienes acceso de solo lectura. Puedes consultar todos los ajustes y el historial de cambios, pero solo el administrador puede modificarlos.',
    accessDeniedTitle: 'No tienes acceso a Configuración',
    accessDeniedDescription:
      'Tu perfil actual no incluye permisos para ver ni cambiar la configuración de la empresa.',
    backHomeButton: 'Volver al inicio',
    overview: {
      companyDescription: 'Razón social, nombre comercial, RUC y régimen tributario de tu empresa.',
      vouchersDescription:
        'Configura tus series de facturas, boletas y notas, y decide desde qué número continuar.',
      taxesDescription:
        'Consulta el IGV vigente y los montos límite de bancarización y boletas sin DNI.',
      openSectionButton: 'Abrir sección',
    },
    company: {
      title: 'Mi empresa',
      subtitle: 'Estos datos aparecen en tus comprobantes y reportes del negocio.',
      legalNameLabel: 'Razón social',
      tradeNameLabel: 'Nombre comercial',
      rucLabel: 'RUC (11 dígitos)',
      rucValidHint: 'RUC válido según dígito verificador SUNAT.',
      rucInvalidHint: 'Revisa el número: debe tener 11 dígitos válidos según SUNAT.',
      taxRegimeLabel: 'Régimen tributario',
      establishmentCodeLabel: 'Código de establecimiento',
      economicActivityLabel: 'Actividad económica',
      defaultVoucherTypeLabel: 'Comprobante predeterminado en ventas',
      addressLabel: 'Dirección fiscal',
      phoneLabel: 'Teléfono',
      emailLabel: 'Correo de contacto',
      saveButton: 'Guardar datos de mi empresa',
      savingButton: 'Guardando...',
      saveSuccess: 'Listo, guardamos los datos de tu empresa.',
    },
    vouchers: {
      title: 'Comprobantes y series',
      subtitle:
        'Organiza las series activas e históricas por tipo de documento sin perder tu numeración anterior.',
      newSeriesTitle: 'Nueva serie de comprobante',
      newSeriesHint:
        'Si ya emitías comprobantes antes, indícanos en qué número te quedaste para continuar desde el siguiente sin saltos ni duplicados.',
      voucherTypeLabel: 'Tipo de comprobante',
      seriesLabel: 'Código de serie (4 caracteres)',
      seriesPlaceholder: 'Ej. F001 o B001',
      numberingModeLabel: '¿Cómo se numerarán estos comprobantes?',
      startingQuestionLabel: '¿En qué número te quedaste en el sistema anterior?',
      startingQuestionHint:
        'Déjalo en 0 si empiezas una serie nueva desde el número 1. Si te quedaste en el 42, el próximo comprobante será el 43.',
      startingNumberLabel: 'Empezar numeración mínima en',
      validFromLabel: 'Vigente desde',
      externalSystemLabel: 'Sistema anterior o externo (opcional)',
      externalSystemPlaceholder: 'Ej. Alegra, Nubefact o talonario impreso',
      isDefaultLabel: 'Usar como serie predeterminada para este tipo de comprobante',
      previewNextLabel: 'Próximo número a emitir',
      createButton: 'Agregar serie',
      creatingButton: 'Guardando serie...',
      createSuccess: 'Serie creada correctamente.',
      emptyTitle: 'Aún no tienes series configuradas',
      emptyDescription:
        'Agrega al menos una serie de Factura o Boleta de venta antes de emitir comprobantes.',
      activeBadge: 'Activa',
      closedBadge: 'Cerrada',
      defaultBadge: 'Predeterminada',
      lastUsedLabel: 'Último número usado',
      nextNumberLabel: 'Próximo número',
      validityLabel: 'Vigencia',
      setDefaultButton: 'Usar como predeterminada',
      adjustNumberButton: 'Ajustar último número',
      closeSeriesButton: 'Cerrar serie',
      adjustDialogTitle: 'Ajustar último número usado',
      adjustNumberInputLabel: 'Nuevo último número usado',
      reasonLabel: 'Motivo del cambio (obligatorio)',
      reasonPlaceholder: 'Ej. Migración desde sistema anterior o corrección de talonario',
      closeDialogTitle: 'Cerrar serie de comprobantes',
      closeDateLabel: 'Fecha de cierre',
      confirmButton: 'Confirmar cambio',
      cancelButton: 'Cancelar',
    },
    taxes: {
      title: 'Impuestos y límites legales',
      subtitle:
        'Tasas tributarias y topes legales vigentes en el Perú con historial por fecha de vigencia.',
      taxRatesSectionTitle: 'Tasas de IGV registradas',
      thresholdsSectionTitle: 'Límites legales vigentes e históricos',
      newTaxRateTitle: 'Registrar nueva tasa de IGV',
      newThresholdTitle: 'Registrar nuevo tope legal',
      rateLabel: 'Tasa en decimal (ej. 0.1800 para 18%)',
      amountLabel: 'Monto límite',
      currencyLabel: 'Moneda',
      thresholdKindLabel: 'Regla legal',
      validFromLabel: 'Vigente desde',
      legalReferenceLabel: 'Norma legal o motivo (obligatorio)',
      saveRuleButton: 'Registrar vigencia',
    },
    audit: {
      title: 'Cambios recientes',
      subtitle: 'Registro inmutable de todo lo que se ha modificado en la configuración.',
      empty: 'Todavía no hay cambios registrados en esta sección.',
      undoButton: 'Deshacer',
      undoingButton: 'Deshaciendo...',
      undoSuccess: 'Listo, revertimos el cambio anterior y quedó registrado en el historial.',
      actionLabels: {
        create: 'Creado',
        update: 'Actualizado',
        delete: 'Eliminado',
        revert: 'Revertido',
      },
    },
  },
} as const;
