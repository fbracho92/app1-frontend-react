const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL
});

const REQUIRED_PURCHASE_COLUMNS = [
    'document_type',
    'affected_invoice_number',
    'bcv_rate_snapshot',
    'subtotal_exempt_usd',
    'base_taxable_usd',
    'iva_usd',
    'total_ves',
    'subtotal_exempt_ves',
    'base_taxable_ves',
    'iva_ves',
    'retention_number',
    'retention_date',
    'retention_percent',
    'iva_retained_ves'
];

async function verificarEstatus() {
    const client = await pool.connect();
    try {
        console.clear();
        console.log('📡 Conectando para auditar PostgreSQL (modo lectura)...\n');

        const resTablas = await client.query(`
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public'
            ORDER BY table_name;
        `);

        if (resTablas.rows.length === 0) {
            console.log('⚠️ No se encontraron tablas en el esquema public.');
            return;
        }

        console.log(`✅ Tablas detectadas: ${resTablas.rows.length}\n`);

        for (const { table_name: tableName } of resTablas.rows) {
            const resCount = await client.query(
                `SELECT COUNT(*)::bigint AS total FROM ${client.escapeIdentifier ? client.escapeIdentifier(tableName) : `"${tableName.replace(/"/g, '""')}"`}`
            );
            const resCols = await client.query(
                `SELECT column_name, data_type
                 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = $1
                 ORDER BY ordinal_position;`,
                [tableName]
            );

            console.log(`📂 ${tableName.toUpperCase()} (${resCount.rows[0].total} filas)`);
            resCols.rows.forEach((col) => {
                const tags = [];
                if (col.column_name === 'empresa_id') tags.push('SAAS');
                if (col.column_name === 'rif' || col.column_name === 'control_number') tags.push('SENIAT');
                if (REQUIRED_PURCHASE_COLUMNS.includes(col.column_name)) tags.push('LIBRO_COMPRAS');
                const suffix = tags.length ? ` [${tags.join(', ')}]` : '';
                console.log(`   - ${col.column_name.padEnd(26)} ${col.data_type}${suffix}`);
            });
            console.log('--------------------------------------------------');
        }

        const existingPurchaseColsRes = await client.query(
            `SELECT column_name
             FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'purchases';`
        );
        const existingCols = new Set(existingPurchaseColsRes.rows.map((r) => r.column_name));
        const missingCols = REQUIRED_PURCHASE_COLUMNS.filter((c) => !existingCols.has(c));

        const idxRes = await client.query(
            `SELECT indexname
             FROM pg_indexes
             WHERE schemaname = 'public'
               AND tablename = 'purchases'
               AND indexname = 'idx_purchases_unique_invoice';`
        );

        console.log('\n🛡️ CHECKLIST MIGRACIÓN ADITIVA (PURCHASES / LIBRO DE COMPRAS)');
        console.log(`   - Índice único anti-duplicados: ${idxRes.rowCount > 0 ? 'OK' : 'PENDIENTE'}`);
        console.log(
            `   - Columnas faltantes (${missingCols.length}): ${missingCols.length ? missingCols.join(', ') : 'NINGUNA (100% LISTO)'}`
        );
    } catch (err) {
        console.error('❌ Error al auditar la base de datos:', err.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
        console.log('\n🏁 Auditoría finalizada.');
    }
}

verificarEstatus();