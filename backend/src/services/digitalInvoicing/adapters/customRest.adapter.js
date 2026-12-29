// backend/src/services/digitalInvoicing/adapters/customRest.adapter.js
const axios = require('axios');

const getHeaders = (config) => {
  const headers = { 'Content-Type': 'application/json' };
  if (config.credentials?.apiKey) {
    headers.Authorization = `Bearer ${config.credentials.apiKey}`;
  }
  return headers;
};

module.exports = {
  async testConnection(config) {
    if (!config.apiUrl) {
      throw new Error('Debe indicar la URL base de la imprenta digital.');
    }
    const baseUrl = config.apiUrl.replace(/\/+$/, '');
    const { data } = await axios.get(`${baseUrl}/status`, {
      headers: getHeaders(config),
      timeout: 10000
    });

    return {
      ok: true,
      message: data?.message || 'Conectado exitosamente a la imprenta REST.',
      foliosRemaining: data?.foliosRemaining ?? null,
      printerName: data?.printerName || 'Imprenta Autorizada API',
      printerRif: data?.printerRif || null,
      providence: data?.providence || null
    };
  },

  async emitDocument(config, invoice) {
    if (!config.apiUrl) {
      throw new Error('URL base de la imprenta REST no configurada.');
    }
    const baseUrl = config.apiUrl.replace(/\/+$/, '');
    const { data } = await axios.post(`${baseUrl}/emit`, invoice, {
      headers: getHeaders(config),
      timeout: 15000
    });
    return {
      ok: true,
      invoiceNumber: data?.invoiceNumber,
      controlNumber: data?.controlNumber,
      uuid: data?.uuid || null,
      pdfUrl: data?.pdfUrl || null,
      rawResponse: data
    };
  },

  async voidDocument(config, docRef, reason) {
    const baseUrl = config.apiUrl.replace(/\/+$/, '');
    const { data } = await axios.post(
      `${baseUrl}/void`,
      { ...docRef, reason },
      { headers: getHeaders(config), timeout: 10000 }
    );
    return { ok: true, rawResponse: data };
  },

  async downloadPdf(config, docRef) {
    const baseUrl = config.apiUrl.replace(/\/+$/, '');
    const { data } = await axios.post(
      `${baseUrl}/pdf`,
      docRef,
      { headers: getHeaders(config), timeout: 15000 }
    );
    return {
      ok: true,
      pdfBase64: data?.pdfBase64 || null,
      pdfUrl: data?.pdfUrl || null
    };
  }
};