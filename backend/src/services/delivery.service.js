// backend/src/services/delivery.service.js
const pool = require('../config/db');

// 1. OBTENER MOTORIZADOS / TRANSPORTE (Adaptado para el Directorio Unificado)
// 🚨 SAAS: Recibimos empresaId y filtramos
const getDrivers = async (empresaId) => {
    // 🚀 FIX: Quitamos el "WHERE status = 'ACTIVO'" para que el Directorio pueda ver a los inactivos y permitir editarlos.
    const res = await pool.query(
        "SELECT * FROM delivery_drivers WHERE empresa_id = $1 ORDER BY name ASC",
        [empresaId]
    );
    return res.rows;
};

const checkDuplicateDocument = async (empresaId, rawDoc, excludeId = null) => {
    const cleanDoc = String(rawDoc || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanDoc || cleanDoc === 'SI') return;

    const checks = [
        { table: 'customers', col: 'id_number', nameCol: 'full_name', label: 'CLIENTE' },
        { table: 'providers', col: 'rif', nameCol: 'name', label: 'PROVEEDOR' },
        { table: 'delivery_drivers', col: 'id_number', nameCol: 'name', label: 'TRANSPORTE' }
    ];

    for (const chk of checks) {
        const params = [empresaId, cleanDoc];
        let sql = `
            SELECT id, ${chk.nameCol} AS nombre
            FROM ${chk.table}
            WHERE empresa_id = $1
              AND REGEXP_REPLACE(UPPER(COALESCE(${chk.col}, '')), '[^A-Z0-9]', '', 'g') = $2
        `;
        if (chk.table === 'delivery_drivers' && excludeId) {
            sql += ` AND id <> $3`;
            params.push(excludeId);
        }
        sql += ` LIMIT 1`;

        const res = await pool.query(sql, params);
        if (res.rows.length > 0) {
            const err = new Error(`El documento ${rawDoc} ya está registrado para ${res.rows[0].nombre} (${chk.label}).`);
            err.status = 409;
            err.statusCode = 409;
            throw err;
        }
    }
};

// 🚀 Crear Motorizado / Transporte (Con blindaje anti-duplicados)
const createDriver = async (data, empresaId) => {
    const { id_number, name, phone, vehicle_info, status } = data;
    await checkDuplicateDocument(empresaId, id_number, null);

    const res = await pool.query(
        `INSERT INTO delivery_drivers (id_number, name, phone, vehicle_info, status, empresa_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [id_number || null, name, phone || null, vehicle_info || null, status || 'ACTIVO', empresaId]
    );
    return res.rows[0];
};

// 🚀 Actualizar Motorizado / Transporte (Con blindaje anti-duplicados)
const updateDriver = async (id, data, empresaId) => {
    const { id_number, name, phone, vehicle_info, status } = data;
    await checkDuplicateDocument(empresaId, id_number, id);

    const res = await pool.query(
        `UPDATE delivery_drivers
         SET id_number = $1, name = $2, phone = $3, vehicle_info = $4, status = $5
         WHERE id = $6 AND empresa_id = $7 RETURNING *`,
        [id_number || null, name, phone || null, vehicle_info || null, status || 'ACTIVO', id, empresaId]
    );

    if (res.rowCount === 0) throw new Error('Transportista no encontrado en la base de datos o sin permisos.');
    return res.rows[0];
};

// 2. ENTREGAS ACTIVAS (Vuelo de Datos para el Dashboard de Despachos y Guías Legales)
// 🚨 SAAS: Filtramos ventas por empresaId
const getActiveDeliveries = async (empresaId) => {
    // 🚀 FIX: Cruce total con 'delivery_drivers' y limpieza matemática de decimales (1.000 -> 1)
    const res = await pool.query(`
        SELECT s.id as sale_id, s.total_ves, s.total_usd, s.status as sale_status, s.payment_method, s.created_at, 
               s.delivery_info, 
               c.full_name as customer_name, 
               c.phone as customer_phone,
               c.id_number,
               dd.id_number as driver_id_number,     -- 👈 Cédula real del motorizado
               dd.vehicle_info as driver_vehicle_info, -- 👈 Vehículo real del motorizado
               (SELECT STRING_AGG(CONCAT(p.name, ' (', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(si.quantity AS TEXT))), ')'), ', ') 
                FROM sale_items si 
                JOIN products p ON si.product_id = p.id 
                WHERE si.sale_id = s.id) as items_comprados
        FROM sales s
        LEFT JOIN customers c ON s.customer_id = c.id
        -- 🛡️ BLINDAJE: Buscamos al motorizado por su ID o por su Nombre para garantizar que aparezca
        LEFT JOIN delivery_drivers dd ON dd.empresa_id = s.empresa_id AND (
            CASE
                WHEN COALESCE(s.delivery_info->>'driver_id', '') ~ '^[0-9]+$'
                    THEN dd.id = (s.delivery_info->>'driver_id')::int
                ELSE dd.name = s.delivery_info->>'driver_name'
            END
        )
        WHERE s.is_delivery = true 
          AND (s.delivery_info->>'status' = 'PENDIENTE' OR s.delivery_info->>'status' = 'EN_RUTA')
          AND s.empresa_id = $1
        ORDER BY s.created_at DESC
    `, [empresaId]);
    return res.rows;
};

// 3. VINCULAR VENTA A DELIVERY (Blindaje de Integridad JSON)
// 🚨 SAAS: Validamos propiedad de la venta
const linkSaleToDelivery = async (saleId, deliveryInfo, empresaId) => {
    // Se mantiene tu lógica de vinculación.
    // Se añade un blindaje para asegurar que deliveryInfo sea siempre un JSON válido antes de enviarlo a PostgreSQL.
    const res = await pool.query(
        `UPDATE sales SET is_delivery = true, delivery_info = $1 WHERE id = $2 AND empresa_id = $3 RETURNING *`,
        [typeof deliveryInfo === 'string' ? deliveryInfo : JSON.stringify(deliveryInfo), saleId, empresaId]
    );
    return res.rows[0];
};

const ALLOWED_DELIVERY_STATUSES = ['PENDIENTE', 'EN_RUTA', 'ENTREGADO', 'DEVUELTO', 'CANCELADO'];

// 4. ACTUALIZAR ESTADO (Blindaje de Trazabilidad JSONB + Bloqueo Fiscal)
// 🚨 SAAS: Validamos propiedad de la venta
const updateDeliveryStatus = async (saleId, status, empresaId) => {
    const normalizedStatus = String(status || '').toUpperCase().trim();
    if (!ALLOWED_DELIVERY_STATUSES.includes(normalizedStatus)) {
        throw new Error(`Estado de despacho no válido: ${status}`);
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const currentRes = await client.query(
            `SELECT id, status, delivery_info FROM sales WHERE id = $1 AND empresa_id = $2 FOR UPDATE`,
            [saleId, empresaId]
        );

        if (currentRes.rowCount === 0) {
            throw new Error('Venta no encontrada o sin permisos en la empresa.');
        }

        const currentSale = currentRes.rows[0];
        const prevInfo = (currentSale.delivery_info && typeof currentSale.delivery_info === 'object')
            ? currentSale.delivery_info
            : {};
        const prevStatus = String(prevInfo.status || 'PENDIENTE').toUpperCase();

        // 🛡️ Bloqueo fiscal: no re-despachar ni reactivar ventas ya anuladas con Nota de Crédito
        if (currentSale.status === 'ANULADO' && normalizedStatus !== 'CANCELADO') {
            throw new Error('Esta venta está ANULADA (Nota de Crédito). No puede re-despacharse.');
        }

        const isRedispatch = prevStatus === 'DEVUELTO' && normalizedStatus === 'PENDIENTE';
        const nextInfo = {
            ...prevInfo,
            status: normalizedStatus,
            last_status_at: new Date().toISOString(),
            ...(normalizedStatus === 'EN_RUTA' ? { dispatched_at: new Date().toISOString() } : {}),
            ...(normalizedStatus === 'ENTREGADO' ? { delivered_at: new Date().toISOString() } : {}),
            ...(normalizedStatus === 'DEVUELTO' ? { returned_at: new Date().toISOString() } : {}),
            ...(normalizedStatus === 'CANCELADO' ? { cancelled_at: new Date().toISOString() } : {}),
            ...(isRedispatch ? {
                redispatched_at: new Date().toISOString(),
                redispatch_count: (parseInt(prevInfo.redispatch_count, 10) || 0) + 1
            } : {})
        };

        const res = await client.query(`
            UPDATE sales
            SET delivery_info = $1::jsonb,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $2 AND empresa_id = $3
            RETURNING *
        `, [JSON.stringify(nextInfo), saleId, empresaId]);

        await client.query('COMMIT');
        return res.rows[0];
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
};

// 5. HISTORIAL DE DESPACHOS (Trazabilidad y Auditoría Providencia 0071)
const getDeliveryHistory = async (empresaId, limit = 50) => {
    const res = await pool.query(`
        SELECT s.id as sale_id, s.total_ves, s.total_usd, s.status as sale_status, s.payment_method, s.created_at, 
               s.delivery_info, 
               c.full_name as customer_name, 
               c.phone as customer_phone,
               c.id_number,
               dd.id_number as driver_id_number,
               dd.vehicle_info as driver_vehicle_info,
               (SELECT STRING_AGG(CONCAT(p.name, ' (', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(si.quantity AS TEXT))), ')'), ', ') 
                FROM sale_items si 
                JOIN products p ON si.product_id = p.id 
                WHERE si.sale_id = s.id) as items_comprados
        FROM sales s
        LEFT JOIN customers c ON s.customer_id = c.id
        LEFT JOIN delivery_drivers dd ON dd.empresa_id = s.empresa_id AND (
            CASE
                WHEN COALESCE(s.delivery_info->>'driver_id', '') ~ '^[0-9]+$'
                    THEN dd.id = (s.delivery_info->>'driver_id')::int
                ELSE dd.name = s.delivery_info->>'driver_name'
            END
        )
        WHERE s.is_delivery = true 
          AND s.empresa_id = $1
        ORDER BY s.created_at DESC
        LIMIT $2
    `, [empresaId, limit]);
    return res.rows;
};

// 6. REASIGNAR MOTORIZADO ACTIVO (Con trazabilidad en JSONB y bloqueo fiscal)
const reassignDriver = async (saleId, driverId, empresaId, reason = '') => {
    const cleanDriverId = parseInt(driverId, 10);
    if (!cleanDriverId) {
        const err = new Error('Debe seleccionar un motorizado válido.');
        err.status = 400;
        throw err;
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const driverRes = await client.query(
            `SELECT id, name, status FROM delivery_drivers WHERE id = $1 AND empresa_id = $2`,
            [cleanDriverId, empresaId]
        );
        if (driverRes.rowCount === 0) {
            const err = new Error('Motorizado no encontrado en su empresa.');
            err.status = 404;
            throw err;
        }
        const newDriver = driverRes.rows[0];
        if (String(newDriver.status || '').toUpperCase() !== 'ACTIVO') {
            const err = new Error('Solo puede reasignar a un motorizado con estatus ACTIVO.');
            err.status = 409;
            throw err;
        }

        const saleRes = await client.query(
            `SELECT id, status, delivery_info FROM sales WHERE id = $1 AND empresa_id = $2 FOR UPDATE`,
            [saleId, empresaId]
        );
        if (saleRes.rowCount === 0) {
            const err = new Error('Venta no encontrada o sin permisos en la empresa.');
            err.status = 404;
            throw err;
        }

        const sale = saleRes.rows[0];
        if (sale.status === 'ANULADO') {
            const err = new Error('No se puede reasignar motorizado a una venta ANULADA (Nota de Crédito).');
            err.status = 409;
            throw err;
        }

        const prevInfo = (sale.delivery_info && typeof sale.delivery_info === 'object') ? sale.delivery_info : {};
        const prevStatus = String(prevInfo.status || 'PENDIENTE').toUpperCase();
        if (!['PENDIENTE', 'EN_RUTA', 'DEVUELTO'].includes(prevStatus)) {
            const err = new Error(`No se puede reasignar un despacho en estado ${prevStatus}.`);
            err.status = 409;
            throw err;
        }

        const historyEntry = {
            from_driver_id: prevInfo.driver_id || null,
            from_driver_name: prevInfo.driver_name || 'POR ASIGNAR',
            to_driver_id: newDriver.id,
            to_driver_name: newDriver.name,
            reason: String(reason || '').trim() || 'Cambio operativo de transporte',
            at: new Date().toISOString()
        };

        const nextInfo = {
            ...prevInfo,
            driver_id: String(newDriver.id),
            driver_name: newDriver.name,
            reassigned_at: new Date().toISOString(),
            reassign_history: [...(Array.isArray(prevInfo.reassign_history) ? prevInfo.reassign_history : []), historyEntry]
        };

        const updatedRes = await client.query(
            `UPDATE sales SET delivery_info = $1::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND empresa_id = $3 RETURNING *`,
            [JSON.stringify(nextInfo), saleId, empresaId]
        );

        await client.query('COMMIT');
        return updatedRes.rows[0];
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
};

// 🚀 FIX EXPORTACIONES: Se agregan createDriver, updateDriver y reassignDriver al final
module.exports = { 
    getDrivers, 
    createDriver, 
    updateDriver, 
    getActiveDeliveries, 
    linkSaleToDelivery, 
    updateDeliveryStatus,
    reassignDriver,
    getDeliveryHistory    
};