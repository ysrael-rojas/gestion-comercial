export const GLOSSARY = {
  accounts: {
    cashBox: 'Caja',
    bank: 'Banco',
    wallet: 'Yape o Plin',
    card: 'Tarjeta',
  },
  vouchers: {
    factura: 'Factura',
    boleta: 'Boleta',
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

export const UI_COPY = {
  appName: 'Gestión Comercial',
  appSubtitle: 'Control simple de ventas, cobros y caja para tu negocio',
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
  },
} as const;
