const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function run() {
    const client = await pool.connect();
    try {
        console.log('🛡️ Aplicando migración aditiva en purchases...\n');
        await client.query('BEGIN');

        await client.query(`
            ALTER TABLE purchases
                ADD COLUMN IF NOT EXISTS document_type VARCHAR(20) DEFAULT 'FACTURA',
                ADD COLUMN IF NOT EXISTS affected_invoice_number VARCHAR(50),
                ADD COLUMN IF NOT EXISTS bcv_rate_snapshot NUMERIC(14,4) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS subtotal_exempt_usd NUMERIC(14,2) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS base_taxable_usd NUMERIC(14,2) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS iva_usd NUMERIC(14,2) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS total_ves NUMERIC(18,2) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS subtotal_exempt_ves NUMERIC(18,2) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS base_taxable_ves NUMERIC(18,2) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS iva_ves NUMERIC(18,2) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS retention_number VARCHAR(30),
                ADD COLUMN IF NOT EXISTS retention_date DATE,
                ADD COLUMN IF NOT EXISTS retention_percent NUMERIC(5,2) DEFAULT 0,
                ADD COLUMN IF NOT EXISTS iva_retained_ves NUMERIC(18,2) DEFAULT 0;
        `);

        await client.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_unique_invoice
                ON purchases (empresa_id, provider_id, invoice_number)
                WHERE invoice_number IS NOT NULL AND TRIM(invoice_number) <> '';
        `);

        await client.query('COMMIT');
        console.log('✅ Migración completada sin pérdida de datos.');
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('❌ Rollback aplicado. Error:', err.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

run();