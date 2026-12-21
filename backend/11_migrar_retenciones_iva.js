// backend/migrar_retenciones_iva.js
const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

async function migrarRetenciones() {
    try {
        console.log('🚀 Ejecutando migración segura de Retenciones de IVA en tabla sales...');

        await pool.query(`
            ALTER TABLE sales
            ADD COLUMN IF NOT EXISTS iva_retention_voucher VARCHAR(30) DEFAULT NULL,
            ADD COLUMN IF NOT EXISTS iva_retention_date DATE DEFAULT NULL,
            ADD COLUMN IF NOT EXISTS iva_retention_pct NUMERIC(5,2) DEFAULT 0,
            ADD COLUMN IF NOT EXISTS iva_retention_usd NUMERIC(12,2) DEFAULT 0,
            ADD COLUMN IF NOT EXISTS iva_retention_ves NUMERIC(14,2) DEFAULT 0;
        `);

        const check = await pool.query(`
            SELECT column_name, data_type, column_default
            FROM information_schema.columns
            WHERE table_name = 'sales'
              AND column_name LIKE 'iva_retention_%'
            ORDER BY column_name;
        `);

        console.log('✅ Migración completada. Columnas verificadas:');
        console.table(check.rows);
    } catch (e) {
        console.error('❌ Error en migración:', e.message);
    } finally {
        await pool.end();
    }
}

migrarRetenciones();