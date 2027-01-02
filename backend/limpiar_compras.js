// scripts/limpiar_compras.js
require('dotenv').config();
const { Pool } = require('pg');

const args = process.argv.slice(2);
const empresaArg = args.find((a) => a.startsWith('--empresa-id='));
const confirmed = args.includes('--confirm');
const restoreStock = args.includes('--restore-stock');

const empresaId = empresaArg ? Number(empresaArg.split('=')[1]) : NaN;

if (!Number.isInteger(empresaId) || empresaId <= 0) {
    console.error('❌ Uso: node scripts/limpiar_compras.js --empresa-id=1 [--restore-stock] [--confirm]');
    process.exit(1);
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false }
});

async function run() {
    const client = await pool.connect();
    try {
        const tenantRes = await client.query(
            'SELECT id, nombre, rif FROM empresas WHERE id = $1',
            [empresaId]
        );
        if (tenantRes.rowCount === 0) {
            throw new Error(`No existe la empresa con id=${empresaId}`);
        }

        const targetPurchasesRes = await client.query(
            `SELECT id, document_type, invoice_number
             FROM purchases
             WHERE empresa_id = $1`,
            [empresaId]
        );
        const purchaseIds = targetPurchasesRes.rows.map((r) => r.id);
        const docRefs = targetPurchasesRes.rows.map(
            (r) => `${String(r.document_type || 'FACTURA').toUpperCase().trim()} #${r.invoice_number}`
        );

        const countsRes = await client.query(
            `SELECT
                (SELECT COUNT(*)::int FROM purchases WHERE empresa_id = $1) AS purchases_cnt,
                (SELECT COUNT(*)::int FROM purchase_items WHERE empresa_id = $1 AND purchase_id = ANY($2::int[])) AS items_cnt,
                (SELECT COUNT(*)::int FROM inventory_movements WHERE empresa_id = $1 AND reason IN ('COMPRA', 'NC_COMPRA', 'ND_COMPRA') AND document_ref = ANY($3::text[])) AS movs_cnt,
                (SELECT COUNT(*)::int FROM product_batches WHERE empresa_id = $1 AND batch_code = ANY($3::text[])) AS batches_cnt`,
            [empresaId, purchaseIds, docRefs]
        );

        const tenant = tenantRes.rows[0];
        console.log(`🏢 Inquilino: #${tenant.id} - ${tenant.nombre} (${tenant.rif || 'S/R'})`);
        console.log('📊 Registros vinculados a compras del inquilino:', countsRes.rows[0]);

        if (!confirmed) {
            console.log('🛡️ Modo lectura/simulación (dry-run). Nada fue borrado.');
            console.log('   Ejecuta con --confirm para borrar en transacción (y opcionalmente --restore-stock).');
            return;
        }

        if (purchaseIds.length === 0) {
            console.log('ℹ️ No hay compras para limpiar en este inquilino.');
            return;
        }

        await client.query('BEGIN');

        if (restoreStock) {
            await client.query(
                `WITH net_delta AS (
                    SELECT
                        pi.product_id,
                        SUM(
                            CASE
                                WHEN p.document_type = 'NOTA_CREDITO' THEN -ABS(pi.quantity)
                                ELSE ABS(pi.quantity)
                            END
                        ) AS delta_qty
                    FROM purchase_items pi
                    JOIN purchases p ON p.id = pi.purchase_id AND p.empresa_id = pi.empresa_id
                    WHERE pi.empresa_id = $1 AND p.id = ANY($2::int[])
                    GROUP BY pi.product_id
                )
                UPDATE products pr
                SET stock = GREATEST(0, pr.stock - nd.delta_qty),
                    last_stock_update = CURRENT_TIMESTAMP
                FROM net_delta nd
                WHERE pr.id = nd.product_id AND pr.empresa_id = $1`,
                [empresaId, purchaseIds]
            );
        }

        await client.query(
            'DELETE FROM purchase_items WHERE empresa_id = $1 AND purchase_id = ANY($2::int[])',
            [empresaId, purchaseIds]
        );
        await client.query(
            `DELETE FROM inventory_movements
             WHERE empresa_id = $1
               AND reason IN ('COMPRA', 'NC_COMPRA', 'ND_COMPRA')
               AND document_ref = ANY($2::text[])`,
            [empresaId, docRefs]
        );
        await client.query(
            `DELETE FROM product_batches
             WHERE empresa_id = $1
               AND batch_code = ANY($2::text[])`,
            [empresaId, docRefs]
        );
        const delPurchases = await client.query(
            'DELETE FROM purchases WHERE empresa_id = $1 AND id = ANY($2::int[])',
            [empresaId, purchaseIds]
        );

        await client.query('COMMIT');
        console.log(`✅ Limpieza completada. Compras eliminadas en empresa_id=${empresaId}: ${delPurchases.rowCount}`);
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('❌ Error (ROLLBACK aplicado):', err.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

run();