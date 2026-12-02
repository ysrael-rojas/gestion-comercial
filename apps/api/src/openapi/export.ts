import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildOpenApiDocument } from '@gestion-comercial/contract';

const outputPath = resolve(import.meta.dirname, '../../spec.json');
const doc = buildOpenApiDocument();
writeFileSync(outputPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
console.log(`OpenAPI spec exported to ${outputPath}`);
