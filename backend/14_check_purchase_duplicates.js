const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function run() {
    const client = await pool.connect();
    try {
        console.log('🔎 Buscando facturas duplicadas en purchases...\n');
        const res = await client.query(`
            SELECT empresa_id, provider_id, invoice_number, COUNT(*)::int AS total,
                   ARRAY_AGG(id ORDER BY id) AS purchase_ids
            FROM purchases
            WHERE invoice_number IS NOT NULL AND TRIM(invoice_number) <> ''
            GROUP BY 1, 2, 3
            HAVING COUNT(*) > 1
            ORDER BY empresa_id, provider_id;
        `);

        if (res.rows.length === 0) {
            console.log('✅ Sin duplicados. Seguro para crear el índice único.');
        } else {
            console.log('⚠️ Duplicados encontrados (resuelve antes de migrar):');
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