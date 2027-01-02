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

        const roundHalfUp = (val, decimals = 2) => {
            const num = Number(val) || 0;
            const factor = Math.pow(10, decimals);
            const sign = num < 0 ? -1 : 1;
            return sign * (Math.floor(Math.abs(num) * factor + 0.5 + 1e-9) / factor);
        };

        const rateSnapshot = roundHalfUp(bcv_rate_snapshot ?? exchange_rate ?? 0, 4);
        if (rateSnapshot <= 0) {
            throw new Error("Tasa BCV inválida o en cero; no se puede registrar la compra.");
        }
        const docType = String(document_type || 'FACTURA').toUpperCase().trim();
        if (!['FACTURA', 'NOTA_CREDITO', 'NOTA_DEBITO'].includes(docType)) {
            throw new Error("Tipo de documento fiscal no válido");
        }

        const affectedInvoice = String(affected_invoice_number || '').trim() || null;
        const normalizedInv = String(invoice_number || '').trim();
        const normalizedCtrl = String(control_number || '').trim();

        if (!normalizedInv) {
            throw new Error("Debe indicar el número de documento fiscal.");
        }
        if (docType === 'NOTA_CREDITO' && !affectedInvoice) {
            throw new Error("La Nota de Crédito requiere el número de factura afectada");
        }
        if ((docType === 'NOTA_CREDITO' || docType === 'NOTA_DEBITO') && affectedInvoice) {
            const normDoc = normalizedInv.replace(/^0+/, '') || '0';
            const normAff = affectedInvoice.replace(/^0+/, '') || '0';
            if (normDoc === normAff) {
                const err = new Error("El número de Nota de Crédito/Débito no puede ser igual al de la factura afectada.");
                err.status = 409;
                throw err;
            }

            if (normalizedCtrl) {
                const refPurchase = await client.query(
                    `SELECT control_number
                     FROM purchases
                     WHERE empresa_id = $1
                       AND provider_id = $2
                       AND document_type = 'FACTURA'
                       AND LTRIM(invoice_number, '0') = LTRIM($3, '0')
                     LIMIT 1`,
                    [empresaId, provider_id, affectedInvoice]
                );
                const canonCtrl = (v) => String(v || '').replace(/\D+/g, '').replace(/^0+/, '');
                const refCtrlCanon = canonCtrl(refPurchase.rows[0]?.control_number);
                const newCtrlCanon = canonCtrl(normalizedCtrl);
                if (refCtrlCanon && newCtrlCanon && refCtrlCanon === newCtrlCanon) {
                    const err = new Error("El número de control de la Nota de Crédito/Débito no puede ser igual al de la factura afectada.");
                    err.status = 409;
                    throw err;
                }
            }
        }

        const dupPurchase = await client.query(
            `SELECT id FROM purchases
             WHERE empresa_id = $1
               AND provider_id = $2
               AND document_type = $3
               AND LTRIM(invoice_number, '0') = LTRIM($4, '0')
             LIMIT 1`,
            [empresaId, provider_id, docType, normalizedInv]
        );
        if (dupPurchase.rows.length > 0) {
            throw new Error(`Ya existe un(a) ${docType} con el número ${normalizedInv} para este proveedor.`);
        }

        const sign = docType === 'NOTA_CREDITO' ? -1 : 1;
        const retPct = roundHalfUp(retention_percent || 0, 2);
        if (retPct < 0 || retPct > 100) {
            throw new Error("El porcentaje de retención de IVA debe estar entre 0 y 100");
        }
        if (retPct > 0 && !String(retention_number || '').trim()) {
            throw new Error("Debe indicar el número de comprobante de retención de IVA");
        }

        let subtotalExemptUsdRaw = 0;
        let baseTaxableUsdRaw = 0;

        const enrichedItems = [];
        const kardexWarnings = [];
        for (const item of items) {
            const qty = parseFloat(item.quantity) || 0;
            const costUsd = parseFloat(item.cost_usd) || 0;
            if (qty <= 0 || costUsd < 0) throw new Error("Cantidad o costo inválido en la compra");

            const prodRes = await client.query(
                'SELECT id, name, stock, is_taxable FROM products WHERE id = $1 AND empresa_id = $2',
                [item.product_id, empresaId]
            );
            if (prodRes.rows.length === 0) {
                throw new Error(`El producto con ID ${item.product_id} no pertenece a su empresa.`);
            }

            if (docType === 'NOTA_CREDITO' && parseFloat(prodRes.rows[0].stock) < qty) {
                throw new Error(`Stock insuficiente en "${prodRes.rows[0].name}" para emitir Nota de Crédito`);
            }

            const lineUsd = roundHalfUp(qty * costUsd, 4);
            const isTaxable = prodRes.rows[0].is_taxable === true;
            if (isTaxable) {
                baseTaxableUsdRaw += lineUsd;
            } else {
                subtotalExemptUsdRaw += lineUsd;
            }

            const costBs = rateSnapshot > 0
                ? roundHalfUp(costUsd * rateSnapshot, 4)
                : (parseFloat(item.cost_bs) || 0);

            enrichedItems.push({ ...item, qty, costUsd, costBs });
        }

        const subtotalExemptUsd = roundHalfUp(subtotalExemptUsdRaw * sign, 2);
        const baseTaxableUsd = roundHalfUp(baseTaxableUsdRaw * sign, 2);
        const ivaUsd = roundHalfUp(baseTaxableUsd * 0.16, 2);
        const totalUsd = roundHalfUp(subtotalExemptUsd + baseTaxableUsd + ivaUsd, 2);

        const subtotalExemptVes = rateSnapshot > 0 ? roundHalfUp(subtotalExemptUsd * rateSnapshot, 2) : 0;
        const baseTaxableVes = rateSnapshot > 0 ? roundHalfUp(baseTaxableUsd * rateSnapshot, 2) : 0;
        const ivaVes = rateSnapshot > 0 ? roundHalfUp(baseTaxableVes * 0.16, 2) : 0;
        const totalBs = roundHalfUp(subtotalExemptVes + baseTaxableVes + ivaVes, 2);

        const retVes = retPct > 0
            ? (iva_retained_ves !== undefined && iva_retained_ves !== null && iva_retained_ves !== ''
                ? roundHalfUp(Math.abs(Number(iva_retained_ves)) * sign, 2)
                : roundHalfUp(ivaVes * (retPct / 100), 2))
            : 0;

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
            provider_id, normalizedInv, normalizedCtrl || null, purchase_date,
            totalUsd.toFixed(2), totalBs.toFixed(2), rateSnapshot, empresaId,
            docType, affectedInvoice, rateSnapshot,
            subtotalExemptUsd.toFixed(2), baseTaxableUsd.toFixed(2), ivaUsd.toFixed(2), totalBs.toFixed(2),
            subtotalExemptVes.toFixed(2), baseTaxableVes.toFixed(2), ivaVes.toFixed(2),
            retPct > 0 ? (String(retention_number || '').trim() || null) : null,
            retPct > 0 ? (retention_date || null) : null,
            retPct,
            retVes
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

            const deltaQty = roundHalfUp(qty * sign, 3);
            const movType = docType === 'NOTA_CREDITO' ? 'OUT' : 'IN';
            const movReason = docType === 'NOTA_CREDITO' ? 'NC_COMPRA' : (docType === 'NOTA_DEBITO' ? 'ND_COMPRA' : 'COMPRA');
            const docRef = `${docType} #${normalizedInv}`;

            // B. BLINDAJE SENIOR: Registrar Lote para permitir salida por vencimiento (FEFO)
            await client.query(`
                INSERT INTO product_batches (product_id, stock, cost_usd, batch_code, empresa_id)
                VALUES ($1, $2, $3, $4, $5)
            `, [item.product_id, deltaQty, costUsd, docRef, empresaId]);

            // C. ACTUALIZAR INVENTARIO CON SIGNO FISCAL
            const updateRes = await client.query(
                `UPDATE products SET stock = stock + $1, last_stock_update = CURRENT_TIMESTAMP WHERE id = $2 AND empresa_id = $3 RETURNING stock`, 
                [deltaQty, item.product_id, empresaId]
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
            const expectedPrevStock = Number((finalStock - deltaQty).toFixed(3));
            if (prevNewStock !== null && Math.abs(prevNewStock - expectedPrevStock) > 0.001) {
                kardexWarnings.push({
                    product_id: item.product_id,
                    previous_kardex_balance: prevNewStock,
                    expected_previous_balance: expectedPrevStock,
                    new_stock: finalStock
                });
            }

            // D. Registrar Movimiento en Kardex con integridad total
            await client.query(`
                INSERT INTO inventory_movements (product_id, type, quantity, reason, document_ref, new_stock, cost_usd, empresa_id)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            `, [item.product_id, movType, qty, movReason, docRef, finalStock, costUsd, empresaId]);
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

const getPurchases = async (empresaId, filters = {}) => {
    const params = [empresaId];
    let where = 'WHERE p.empresa_id = $1';

    if (filters.startDate) {
        params.push(filters.startDate);
        where += ` AND p.purchase_date >= $${params.length}::date`;
    }
    if (filters.endDate) {
        params.push(filters.endDate);
        where += ` AND p.purchase_date <= $${params.length}::date`;
    }
    if (filters.search && String(filters.search).trim()) {
        params.push(`%${String(filters.search).trim()}%`);
        const idx = params.length;
        where += ` AND (COALESCE(p.invoice_number,'') ILIKE $${idx} OR COALESCE(p.control_number,'') ILIKE $${idx} OR COALESCE(pr.name,'') ILIKE $${idx} OR COALESCE(pr.rif,'') ILIKE $${idx} OR COALESCE(p.retention_number,'') ILIKE $${idx})`;
    }

    const result = await pool.query(`
        SELECT p.*, pr.name AS provider_name, pr.rif AS provider_rif
        FROM purchases p
        LEFT JOIN providers pr ON p.provider_id = pr.id
        ${where}
        ORDER BY p.purchase_date DESC, p.id DESC
        LIMIT 200
    `, params);
    return result.rows;
};

const getPurchaseById = async (id, empresaId) => {
    const headerRes = await pool.query(`
        SELECT p.*, pr.name AS provider_name, pr.rif AS provider_rif, pr.address AS provider_address
        FROM purchases p
        LEFT JOIN providers pr ON p.provider_id = pr.id
        WHERE p.id = $1 AND p.empresa_id = $2
    `, [id, empresaId]);
    if (headerRes.rows.length === 0) return null;

    const itemsRes = await pool.query(`
        SELECT pi.*, prd.name AS product_name, prd.barcode, prd.unit_measure
        FROM purchase_items pi
        LEFT JOIN products prd ON pi.product_id = prd.id
        WHERE pi.purchase_id = $1 AND pi.empresa_id = $2
        ORDER BY pi.id ASC
    `, [id, empresaId]);

    return { ...headerRes.rows[0], items: itemsRes.rows };
};

module.exports = { createPurchase, getPurchases, getPurchaseById };