// backend/src/controllers/purchase.controller.js
const purchaseService = require('../services/purchase.service');

const create = async (req, res) => {
    try {
        // 🚨 SAAS: Extraemos el ID de la empresa del token de seguridad
        const empresaId = req.user.empresa_id;
        
        // Pasamos el empresaId como segundo parámetro al servicio
        const result = await purchaseService.createPurchase(req.body, empresaId);
        res.json(result);
    } catch (error) {
        console.error('Error en compra:', error);
        const status = error.status || error.statusCode || (error.code === '23505' ? 409 : 500);
        const message = error.code === '23505'
            ? 'Ya existe una compra registrada con ese número de factura para este proveedor.'
            : (error.message || 'Error al registrar la compra');
        res.status(status).json({ error: message, message });
    }
};

const getAll = async (req, res) => {
    try {
        // 🚨 SAAS: Extraemos la empresa para asegurar que solo vea sus propias compras
        const empresaId = req.user.empresa_id;
        
        const result = await purchaseService.getPurchases(empresaId);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: 'Error obteniendo historial de compras' });
    }
};

module.exports = { create, getAll };