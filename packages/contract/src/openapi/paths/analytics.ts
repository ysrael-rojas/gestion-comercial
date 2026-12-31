import {
  DashboardTodayResponseSchema,
  ListDashboardMovementsQuerySchema,
  ListDashboardMovementsResponseSchema,
} from '../../dashboard.js';
import {
  GetReportQuerySchema,
  ReportDataResponseSchema,
  ReportJobStatusResponseSchema,
  StartReportExportBodySchema,
  StartReportExportResponseSchema,
} from '../../reports.js';
import {
  commonErrorResponses,
  jobIdPathParam,
  jsonResponse,
  problemResponse,
  reportTypePathParam,
  secured,
} from '../helpers.js';

export const analyticsPaths = {
  '/api/v1/dashboard/today': {
    get: {
      operationId: 'getDashboardToday',
      tags: ['Resumen'],
      summary: 'Obtener las 5 tarjetas accionables del Resumen del día con hora de corte',
      security: secured,
      responses: {
        '200': jsonResponse('Resumen del día', DashboardTodayResponseSchema),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
  },
  '/api/v1/dashboard/movements': {
    get: {
      operationId: 'listDashboardMovements',
      tags: ['Resumen'],
      summary: 'Listar el feed plano de movimientos recientes en lenguaje humano',
      security: secured,
      requestParams: { query: ListDashboardMovementsQuerySchema },
      responses: {
        '200': jsonResponse(
          'Movimientos recientes del Resumen del día',
          ListDashboardMovementsResponseSchema,
        ),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
  },
  '/api/v1/reports/{reportType}': {
    get: {
      operationId: 'getReport',
      tags: ['Reportes'],
      summary: 'Obtener datos estructurados de uno de los 9 reportes fijos para un rango de fechas',
      security: secured,
      requestParams: {
        path: reportTypePathParam,
        query: GetReportQuerySchema,
      },
      responses: {
        '200': jsonResponse('Datos estructurados del reporte', ReportDataResponseSchema),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/reports/{reportType}/export': {
    post: {
      operationId: 'startReportExport',
      tags: ['Reportes'],
      summary: 'Encolar exportación asíncrona de un reporte en PDF o Excel mediante pg-boss',
      security: secured,
      requestParams: { path: reportTypePathParam },
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: StartReportExportBodySchema,
          },
        },
      },
      responses: {
        '202': jsonResponse('Exportación encolada', StartReportExportResponseSchema),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/reports/jobs/{jobId}': {
    get: {
      operationId: 'getReportJobStatus',
      tags: ['Reportes'],
      summary: 'Consultar el estado de un job de exportación de reporte validando organización',
      security: secured,
      requestParams: { path: jobIdPathParam },
      responses: {
        '200': jsonResponse('Estado del job de exportación', ReportJobStatusResponseSchema),
        '404': problemResponse('Exportación no encontrada'),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/reports/jobs/{jobId}/download': {
    get: {
      operationId: 'downloadReportJob',
      tags: ['Reportes'],
      summary: 'Descargar el archivo PDF o Excel generado por un job de exportación',
      security: secured,
      requestParams: { path: jobIdPathParam },
      responses: {
        '200': {
          description: 'Archivo PDF o Excel generado',
          content: {
            'application/pdf': {
              schema: { type: 'string' as const, format: 'binary' as const },
            },
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
              schema: { type: 'string' as const, format: 'binary' as const },
            },
          },
        },
        '404': problemResponse('Exportación no encontrada'),
        ...commonErrorResponses,
      },
    },
  },
};
