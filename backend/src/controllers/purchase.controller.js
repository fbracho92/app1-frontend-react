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
        // 🚨 SAAS: Extraemos la empresa y reenviamos filtros opcionales (rango y búsqueda)
        const empresaId = req.user.empresa_id;
        const filters = {
            startDate: req.query?.startDate,
            endDate: req.query?.endDate,
            search: req.query?.search
        };

        const result = await purchaseService.getPurchases(empresaId, filters);
        res.json(result);
    } catch (error) {
        console.error('Error obteniendo historial de compras:', error);
        res.status(500).json({ error: 'Error obteniendo historial de compras' });
    }
};

const getById = async (req, res) => {
    try {
        const empresaId = req.user.empresa_id;
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'ID de compra inválido' });
        }

        const purchase = await purchaseService.getPurchaseById(id, empresaId);
        if (!purchase) {
            return res.status(404).json({ error: 'Compra no encontrada o acceso denegado' });
        }

        res.json(purchase);
    } catch (error) {
        console.error('Error obteniendo detalle de compra:', error);
        res.status(500).json({ error: 'Error obteniendo detalle de compra' });
    }
};

module.exports = { create, getAll, getById };