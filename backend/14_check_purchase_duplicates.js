const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function run() {
    const client = await pool.connect();
    try {
        console.log('🔎 Buscando duplicados en purchases (por empresa, proveedor, tipo y factura)...\n');
        const res = await client.query(`
            SELECT empresa_id,
                   provider_id,
                   COALESCE(UPPER(TRIM(document_type)), 'FACTURA') AS document_type,
                   invoice_number,
                   COUNT(*)::int AS total,
                   ARRAY_AGG(id ORDER BY id) AS purchase_ids
            FROM purchases
            WHERE invoice_number IS NOT NULL AND TRIM(invoice_number) <> ''
            GROUP BY 1, 2, 3, 4
            HAVING COUNT(*) > 1
            ORDER BY empresa_id, provider_id, document_type;
        `);

        if (res.rows.length === 0) {
            console.log('✅ Sin duplicados por (empresa_id, provider_id, document_type, invoice_number). Seguro para migrar.');
        } else {
            console.log('⚠️ Duplicados encontrados (resuelve antes de crear el índice único):');
            console.table(res.rows);
        }
    } catch (err) {
        console.error('❌ Error:', err.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

run();