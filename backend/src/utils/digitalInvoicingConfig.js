// backend/utils/digitalInvoicingConfig.js
const { decryptJSON } = require('./cryptoHelper');

async function getTenantDigitalConfig(pool, empresaId) {
  const { rows } = await pool.query(
    `SELECT
       id,
       nombre,
       rif,
       telefono,
       direccion,
       config_fiscal,
       digital_provider,
       digital_env,
       digital_api_url,
       digital_serie,
       digital_credentials_enc,
       digital_folios_remaining,
       digital_printer_name,
       digital_printer_rif,
       digital_printer_providence,
       digital_last_check_at
     FROM empresas
     WHERE id = $1
     LIMIT 1`,
    [empresaId]
  );

  if (!rows.length) throw new Error('Empresa no encontrada.');
  const emp = rows[0];

  return {
    empresaId: emp.id,
    empresaNombre: emp.nombre,
    empresaRif: emp.rif,
    empresaDireccion: emp.direccion,
    configFiscal: emp.config_fiscal || {},
    provider: emp.digital_provider || 'SANDBOX',
    env: emp.digital_env || 'TEST',
    apiUrl: emp.digital_api_url || null,
    serie: emp.digital_serie || 'A',
    credentials: emp.digital_credentials_enc ? decryptJSON(emp.digital_credentials_enc) : null,
    foliosRemaining: Number(emp.digital_folios_remaining || 0),
    printerName: emp.digital_printer_name || null,
    printerRif: emp.digital_printer_rif || null,
    providence: emp.digital_printer_providence || null,
    lastCheckAt: emp.digital_last_check_at || null
  };
}

module.exports = { getTenantDigitalConfig };