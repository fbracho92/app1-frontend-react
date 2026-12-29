// backend/src/services/digitalInvoicing/adapters/sandbox.adapter.js
const crypto = require('crypto');

module.exports = {
  async testConnection() {
    return {
      ok: true,
      message: 'Conexión Sandbox verificada (Modo Pruebas BMS)',
      foliosRemaining: 9999,
      printerName: 'IMPRENTA DIGITAL DEMO BMS (SANDBOX)',
      printerRif: 'J-00000000-0',
      providence: 'SNAT/PRUEBAS/2026'
    };
  },

  async emitDocument(config) {
    const seq = String(Math.floor(100000 + Math.random() * 900000));
    const serie = config.serie || 'A';
    return {
      ok: true,
      invoiceNumber: `${serie}-${seq}`,
      controlNumber: `00-${seq}`,
      uuid: crypto.randomUUID(),
      pdfUrl: null,
      rawResponse: { mode: 'SANDBOX', simulatedAt: new Date().toISOString() }
    };
  },

  async voidDocument() {
    return { ok: true, message: 'Anulado en Sandbox' };
  },

  async downloadPdf() {
    return { ok: true, pdfUrl: null, pdfBase64: null };
  }
};