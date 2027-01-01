// backend/src/services/purchase.service.js
const pool = require('../config/db');

// 🚨 SAAS: Recibimos el empresaId desde el controlador
const createPurchase = async (data, empresaId) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN'); // Iniciar Transacción

        const {
            provider_id,
            invoice_number,
            control_number,
            purchase_date,
            items,
            exchange_rate,
            bcv_rate_snapshot,
            document_type,
            affected_invoice_number,
            retention_number,
            retention_date,
            retention_percent,
            iva_retained_ves
        } = data;

        if (!items || items.length === 0) throw new Error("La compra no tiene ítems");

        const providerCheck = await client.query(
            'SELECT id FROM providers WHERE id = $1 AND empresa_id = $2',
            [provider_id, empresaId]
        );
        if (providerCheck.rows.length === 0) {
            throw new Error("Proveedor no válido o no pertenece a su empresa");
        }

        const rateSnapshot = Number(bcv_rate_snapshot ?? exchange_rate ?? 0) || 0;
        const docType = String(document_type || 'FACTURA').toUpperCase().trim();
        const retPct = Number(retention_percent || 0) || 0;
        const retVes = Number(iva_retained_ves || 0) || 0;

        let totalUsd = 0;
        let subtotalExemptUsd = 0;
        let baseTaxableUsd = 0;
        let ivaUsd = 0;

        const enrichedItems = [];
        const kardexWarnings = [];
        for (const item of items) {
            const qty = parseFloat(item.quantity) || 0;
            const costUsd = parseFloat(item.cost_usd) || 0;
            if (qty <= 0 || costUsd < 0) throw new Error("Cantidad o costo inválido en la compra");

            const prodRes = await client.query(
                'SELECT id, is_taxable FROM products WHERE id = $1 AND empresa_id = $2',
                [item.product_id, empresaId]
            );
            if (prodRes.rows.length === 0) {
                throw new Error(`El producto con ID ${item.product_id} no pertenece a su empresa.`);
            }

            const lineUsd = qty * costUsd;
            const isTaxable = prodRes.rows[0].is_taxable === true;
            totalUsd += lineUsd;
            if (isTaxable) {
                baseTaxableUsd += lineUsd;
                ivaUsd += lineUsd * 0.16;
            } else {
                subtotalExemptUsd += lineUsd;
            }

            const costBs = rateSnapshot > 0
                ? Number((costUsd * rateSnapshot).toFixed(4))
                : (parseFloat(item.cost_bs) || 0);

            enrichedItems.push({ ...item, qty, costUsd, costBs });
        }

        const totalBs = rateSnapshot > 0
            ? Number((totalUsd * rateSnapshot).toFixed(2))
            : Number(enrichedItems.reduce((a, i) => a + (i.costBs * i.qty), 0).toFixed(2));
        const subtotalExemptVes = Number((subtotalExemptUsd * rateSnapshot).toFixed(2));
        const baseTaxableVes = Number((baseTaxableUsd * rateSnapshot).toFixed(2));
        const ivaVes = Number((ivaUsd * rateSnapshot).toFixed(2));

        const purchaseRes = await client.query(`
            INSERT INTO purchases
            (
                provider_id, invoice_number, control_number, purchase_date,
                total_amount_usd, total_amount_bs, exchange_rate, empresa_id,
                document_type, affected_invoice_number, bcv_rate_snapshot,
                subtotal_exempt_usd, base_taxable_usd, iva_usd, total_ves,
                subtotal_exempt_ves, base_taxable_ves, iva_ves,
                retention_number, retention_date, retention_percent, iva_retained_ves
            )
            VALUES (
                $1, $2, $3, $4,
                $5, $6, $7, $8,
                $9, $10, $11,
                $12, $13, $14, $15,
                $16, $17, $18,
                $19, $20, $21, $22
            )
            RETURNING id
        `, [
            provider_id, invoice_number, control_number, purchase_date,
            totalUsd.toFixed(2), totalBs.toFixed(2), rateSnapshot, empresaId,
            docType, affected_invoice_number || null, rateSnapshot,
            subtotalExemptUsd.toFixed(2), baseTaxableUsd.toFixed(2), ivaUsd.toFixed(2), totalBs.toFixed(2),
            subtotalExemptVes.toFixed(2), baseTaxableVes.toFixed(2), ivaVes.toFixed(2),
            retention_number || null, retention_date || null, retPct, retVes
        ]);

        const purchaseId = purchaseRes.rows[0].id;

        // 3. Procesar cada ítem con Blindaje Senior (Optimizado para FEFO)
        for (const item of enrichedItems) {
            const { qty, costUsd, costBs } = item;

            // A. Insertar Detalle
            // 🚨 SAAS: Inyectamos el empresa_id ($6)
            await client.query(`
                INSERT INTO purchase_items (purchase_id, product_id, quantity, cost_usd, cost_bs, empresa_id)
                VALUES ($1, $2, $3, $4, $5, $6)
            `, [purchaseId, item.product_id, qty, costUsd, costBs, empresaId]);

            // B. BLINDAJE SENIOR: Registrar Lote para permitir salida por vencimiento (FEFO)
            // 🚨 SAAS: Inyectamos el empresa_id ($5)
            await client.query(`
                INSERT INTO product_batches (product_id, stock, cost_usd, batch_code, empresa_id)
                VALUES ($1, $2, $3, $4, $5)
            `, [item.product_id, qty, costUsd, `COMPRA FACT #${invoice_number}`, empresaId]);

            // C. AUMENTAR INVENTARIO (Lógica Quirúrgica idéntica al original)
            // 🚨 SAAS: Validamos con AND empresa_id = $3
            const updateRes = await client.query(
                `UPDATE products SET stock = stock + $1, last_stock_update = CURRENT_TIMESTAMP WHERE id = $2 AND empresa_id = $3 RETURNING stock`, 
                [qty, item.product_id, empresaId]
            );
            if (updateRes.rowCount === 0) {
                throw new Error(`No se pudo actualizar el stock del producto ID ${item.product_id}.`);
            }
            const finalStock = parseFloat(updateRes.rows[0].stock);

            // 🛡️ BLINDAJE KARDEX: Detectar quiebre histórico en la cadena de saldos
            const lastMovRes = await client.query(
                `SELECT new_stock FROM inventory_movements WHERE product_id = $1 AND empresa_id = $2 ORDER BY id DESC LIMIT 1`,
                [item.product_id, empresaId]
            );
            const prevNewStock = lastMovRes.rowCount > 0 ? parseFloat(lastMovRes.rows[0].new_stock) : null;
            const expectedPrevStock = Number((finalStock - qty).toFixed(3));
            if (prevNewStock !== null && Math.abs(prevNewStock - expectedPrevStock) > 0.001) {
                kardexWarnings.push({
                    product_id: item.product_id,
                    previous_kardex_balance: prevNewStock,
                    expected_previous_balance: expectedPrevStock,
                    new_stock: finalStock
                });
            }

            // D. Registrar Movimiento en Kardex con integridad total (Incluyendo costo y nuevo stock)
            // 🚨 SAAS: Inyectamos el empresa_id ($6)
            await client.query(`
                INSERT INTO inventory_movements (product_id, type, quantity, reason, document_ref, new_stock, cost_usd, empresa_id)
                VALUES ($1, 'IN', $2, 'COMPRA', $3, $4, $5, $6)
            `, [item.product_id, qty, `COMPRA FACT #${invoice_number}`, finalStock, costUsd, empresaId]);
        }

        await client.query('COMMIT');
        return {
            success: true,
            message: 'Compra registrada e inventario actualizado',
            kardex_warnings: kardexWarnings
        };

    } catch (err) {
        await client.query('ROLLBACK');
        console.error("Error en compra:", err);
        throw err;
    } finally {
        client.release();
    }
};

// 🚨 SAAS: Recibimos el empresaId desde el controlador
const getPurchases = async (empresaId) => {
    // Optimización: LEFT JOIN para evitar errores si el proveedor fue eliminado
    // 🚨 SAAS: Agregamos WHERE p.empresa_id = $1
    const result = await pool.query(`
        SELECT p.*, pr.name as provider_name 
        FROM purchases p
        LEFT JOIN providers pr ON p.provider_id = pr.id
        WHERE p.empresa_id = $1
        ORDER BY p.purchase_date DESC, p.id DESC LIMIT 100
    `, [empresaId]);
    return result.rows;
};

module.exports = { createPurchase, getPurchases };