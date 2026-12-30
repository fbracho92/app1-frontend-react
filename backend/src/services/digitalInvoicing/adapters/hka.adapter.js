// backend/src/services/digitalInvoicing/adapters/hka.adapter.js
const axios = require('axios');

// Caché de tokens aislado estrictamente por empresa_id
const tokenCache = new Map();

const getBaseUrl = (config) => {
  if (config.apiUrl) return config.apiUrl.replace(/\/+$/, '');
  return config.env === 'PROD'
    ? 'https://emisionv2.thefactoryhka.com.ve'
    : 'https://demoemisionv2.thefactoryhka.com.ve';
};

const getToken = async (config) => {
  if (!config.credentials?.usuario || !config.credentials?.password) {
    throw new Error('Debe indicar usuario y contraseña API de The Factory HKA.');
  }

  const cacheKey = `${config.empresaId}:${config.env}:${config.credentials.usuario}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const baseUrl = getBaseUrl(config);
  const { data } = await axios.post(
    `${baseUrl}/api/Autenticacion`,
    {
      usuario: config.credentials.usuario,
      clave: config.credentials.password
    },
    { timeout: 10000 }
  );

  const token = data?.token || data?.Token;
  if (!token) throw new Error('The Factory HKA no devolvió un token válido.');

  tokenCache.set(cacheKey, { token, expiresAt: Date.now() + 20 * 60 * 1000 });
  return token;
};

module.exports = {
  async testConnection(config) {
    const token = await getToken(config);
    const baseUrl = getBaseUrl(config);

    const { data } = await axios.get(`${baseUrl}/api/EstadoCuenta`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 10000
    }).catch(() => ({ data: {} }));

    return {
      ok: true,
      message: `Conectado exitosamente a The Factory HKA (${config.env})`,
      foliosRemaining: data?.timbresRestantes ?? data?.foliosDisponibles ?? null,
      printerName: 'The Factory HKA, C.A.',
      printerRif: 'J-31217119-7',
      providence: data?.providencia || 'Autorizada por el SENIAT'
    };
  },

  async emitDocument(config, invoice) {
    if (!invoice.customerEmail || !invoice.customerEmail.includes('@')) {
      throw new Error('La imprenta digital requiere un correo electrónico válido del cliente (actualiza la ficha del cliente).');
    }

    const token = await getToken(config);
    const baseUrl = getBaseUrl(config);

    const payload = {
      documentoElectronico: {
        encabezado: {
          identificacionDocumento: {
            tipoDocumento: '01',
            numeroDocumento: String(invoice.internalNumber),
            fechaEmision: invoice.date,
            moneda: 'VES',
            serieFacturaAfectada: null
          },
          comprador: {
            tipoIdentificacion: invoice.customerIdType,
            numeroIdentificacion: invoice.customerIdNumber,
            razonSocial: invoice.customerName,
            direccion: invoice.customerAddress || 'Venezuela',
            correo: invoice.customerEmail
          },
          totales: {
            nroItems: invoice.items.length,
            montoGravadoTotal: invoice.baseVes,
            montoExentoTotal: invoice.exemptVes,
            totalDescuento: invoice.discountVes || 0,
            totalIVA: invoice.ivaVes,
            totalAPagar: invoice.totalVes
          }
        },
        detallesItems: invoice.items.map((item, idx) => ({
          numeroLinea: idx + 1,
          descripcion: item.name,
          cantidad: item.qty,
          precioUnitario: item.priceVes,
          codigoImpuesto: item.taxCode,
          tasaIVA: item.taxRate,
          valorTotalItem: item.totalVes
        }))
      }
    };

    const { data } = await axios.post(`${baseUrl}/api/Emision`, payload, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15000
    });

    if (data?.codigo !== 200 && data?.resultado === false) {
      throw new Error(data?.mensaje || 'Rechazo de emisión en The Factory HKA');
    }

    return {
      ok: true,
      invoiceNumber: data?.resultado?.numeroDocumento || data?.numeroDocumento,
      controlNumber: data?.resultado?.numeroControl || data?.numeroControl,
      uuid: data?.resultado?.uuid || null,
      pdfUrl: data?.resultado?.urlPdf || null,
      rawResponse: data
    };
  },

  async voidDocument(config, docRef, reason) {
    const token = await getToken(config);
    const baseUrl = getBaseUrl(config);
    const { data } = await axios.post(
      `${baseUrl}/api/Anular`,
      {
        serie: config.serie || '',
        tipoDocumento: '01',
        numeroDocumento: docRef.invoiceNumber,
        motivoAnulacion: reason || 'Anulación desde BMS-POS'
      },
      { headers: { Authorization: `Bearer ${token}` }, timeout: 10000 }
    );
    return { ok: true, rawResponse: data };
  },

  async downloadPdf(config, docRef) {
    const token = await getToken(config);
    const baseUrl = getBaseUrl(config);
    const { data } = await axios.post(
      `${baseUrl}/api/DescargaArchivo`,
      {
        serie: config.serie || '',
        tipoDocumento: '01',
        numeroDocumento: docRef.invoiceNumber,
        tipoArchivo: 'pdf'
      },
      { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 }
    );
    return {
      ok: true,
      pdfBase64: data?.archivo || null,
      pdfUrl: data?.urlPdf || null
    };
  }
};