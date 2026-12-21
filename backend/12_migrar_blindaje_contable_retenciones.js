// backend/12_migrar_blindaje_contable_retenciones.js
const path = require('path');
const dotenv = require('dotenv');
const { Pool } = require('pg');

// Carga backend/.env sin importar desde qué carpeta ejecutes el comando
dotenv.config({ path: path.join(__dirname, '.env') });
if (!process.env.DATABASE_URL) {
    dotenv.config({ path: path.join(__dirname, '..', '.env') });
}

if (!process.env.DATABASE_URL) {
    console.error('❌ No se encontró DATABASE_URL en backend/.env ni en .env de la raíz.');
    process.exit(1);
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

async function run() {
    const client = await pool.connect();
    try {
        console.log('🚀 Conectado a:', new URL(process.env.DATABASE_URL).host);
        console.log('🚀 Ejecutando migración de blindaje contable y retenciones...');

        await client.query('BEGIN');

        // 1. Campos SPE en Clientes
        await client.query(`
            ALTER TABLE customers
            ADD COLUMN IF NOT EXISTS is_retention_agent BOOLEAN DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS default_retention_pct NUMERIC(5,2) DEFAULT 75;
        `);

        // 2. Columnas completas en Ventas (idempotente respecto a 11_migrar_retenciones_iva.js)
        await client.query(`
            ALTER TABLE sales
            ADD COLUMN IF NOT EXISTS iva_retention_voucher VARCHAR(30) DEFAULT NULL,
            ADD COLUMN IF NOT EXISTS iva_retention_date DATE DEFAULT NULL,
            ADD COLUMN IF NOT EXISTS iva_retention_pct NUMERIC(5,2) DEFAULT 0,
            ADD COLUMN IF NOT EXISTS iva_retention_usd NUMERIC(12,2) DEFAULT 0,
            ADD COLUMN IF NOT EXISTS iva_retention_ves NUMERIC(14,2) DEFAULT 0,
            ADD COLUMN IF NOT EXISTS iva_retention_file_url TEXT DEFAULT NULL,
            ADD COLUMN IF NOT EXISTS iva_retention_notes TEXT DEFAULT NULL;
        `);

        // 3. Índices para acelerar Libro de Ventas cruzado y búsquedas por comprobante
        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_sales_iva_ret_date
            ON sales (empresa_id, iva_retention_date)
            WHERE iva_retention_date IS NOT NULL;
        `);
        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_sales_iva_ret_voucher
            ON sales (empresa_id, iva_retention_voucher)
            WHERE iva_retention_voucher IS NOT NULL;
        `);

        await client.query('COMMIT');

        // 4. Verificación de columnas en customers y sales
        const check = await client.query(`
            SELECT table_name, column_name, data_type, column_default
            FROM information_schema.columns
            WHERE (table_name = 'sales' AND column_name LIKE 'iva_retention_%')
               OR (table_name = 'customers' AND column_name IN ('is_retention_agent', 'default_retention_pct'))
            ORDER BY table_name, column_name;
        `);

        console.log('✅ Migración completada. Columnas verificadas:');
        console.table(check.rows);

        // 5. Auditoría de solo lectura: ventas a crédito previas con retención y abonos
        const audit = await client.query(`
            SELECT id, empresa_id, status, total_usd, amount_paid_usd, iva_retention_usd, iva_retention_voucher
            FROM sales
            WHERE due_date IS NOT NULL
              AND COALESCE(iva_retention_usd, 0) > 0
              AND COALESCE(amount_paid_usd, 0) > 0
            ORDER BY id DESC;
        `);

        if (audit.rows.length > 0) {
            console.log('⚠️ REVISAR MANUALMENTE (ventas a crédito con retención y abonos):');
            console.table(audit.rows);
        } else {
            console.log('✅ Sin ventas a crédito previas afectadas.');
        }
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('❌ Error en migración:', err.message);
    } finally {
        client.release();
        await pool.end();
    }
}

run();