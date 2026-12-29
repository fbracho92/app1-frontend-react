// backend/src/services/digitalInvoicing/index.js
const hkaAdapter = require('./adapters/hka.adapter');
const customRestAdapter = require('./adapters/customRest.adapter');
const sandboxAdapter = require('./adapters/sandbox.adapter');

const getAdapter = (provider) => {
  switch (String(provider || '').toUpperCase()) {
    case 'THE_FACTORY_HKA':
      return hkaAdapter;
    case 'CUSTOM_REST':
      return customRestAdapter;
    case 'SANDBOX':
    default:
      return sandboxAdapter;
  }
};

module.exports = { getAdapter };