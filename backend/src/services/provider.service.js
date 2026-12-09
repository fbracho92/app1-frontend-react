const pool = require('../config/db');

const getProviders = async (empresaId) => {
    const res = await pool.query('SELECT * FROM providers WHERE empresa_id = $1 ORDER BY name ASC', [empresaId]);
    return res.rows;
};

const checkDuplicateDocument = async (client, empresaId, rawDoc, excludeTable = null, excludeId = null) => {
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
        if (excludeTable === chk.table && excludeId) {
            sql += ` AND id <> $3`;
            params.push(excludeId);
        }
        sql += ` LIMIT 1`;

        const res = await client.query(sql, params);
        if (res.rows.length > 0) {
            const err = new Error(`El documento ${rawDoc} ya está registrado para ${res.rows[0].nombre} (${chk.label}).`);
            err.status = 409;
            err.statusCode = 409;
            throw err;
        }
    }
};

const upsertProvider = async (data, empresaId) => {
    const { id, name, rif, address, phone, status } = data;
    const client = await pool.connect();
    try {
        await checkDuplicateDocument(client, empresaId, rif, 'providers', id || null);

        let result;
        if (id) {
            result = await client.query(
                `UPDATE providers SET rif = $1, name = $2, address = $3, phone = $4, status = $5 WHERE id = $6 AND empresa_id = $7 RETURNING *`,
                [rif, name, address, phone, status || 'ACTIVO', id, empresaId]
            );
            if (result.rowCount === 0) throw new Error('Proveedor no encontrado o acceso denegado');
        } else {
            result = await client.query(
                `INSERT INTO providers (rif, name, address, phone, status, empresa_id)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 RETURNING *`,
                [rif, name, address, phone, status || 'ACTIVO', empresaId]
            );
        }
        return result.rows[0];
    } finally {
        client.release();
    }
};

module.exports = { getProviders, upsertProvider };