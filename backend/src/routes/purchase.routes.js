const express = require('express');
const router = express.Router();
const purchaseController = require('../controllers/purchase.controller');
const { verifyToken, requireAdmin } = require('../middlewares/auth.middleware');
const { checkLicense } = require('../middlewares/license.middleware');

const requireTenant = (req, res, next) => {
    const empresaId = Number(req.user?.empresa_id);
    if (!Number.isInteger(empresaId) || empresaId <= 0) {
        return res.status(401).json({ error: 'Sesión inválida o inquilino no identificado.' });
    }
    req.empresaId = empresaId;
    next();
};

router.use(verifyToken, requireTenant, checkLicense);

// Rutas para /api/purchases
router.get('/', purchaseController.getAll);
router.get('/:id', purchaseController.getById);
router.post('/', requireAdmin, purchaseController.create);

module.exports = router;