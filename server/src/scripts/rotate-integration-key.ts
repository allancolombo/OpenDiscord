import { pool } from '../db.js';
import { rotateIntegrationEncryption } from '../integrationSecrets.js';
try {
  console.log(await rotateIntegrationEncryption() ? 'Envelope da integração rotacionado.' : 'Nenhum envelope pendente de rotação.');
} catch {
  console.error('Falha na rotação. Confira as chaves mestras e a integridade do banco; nenhum segredo foi exibido.');
  process.exitCode = 1;
} finally { await pool.end(); }
