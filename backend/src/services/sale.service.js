const pool = require('../config/db');
const { getRate } = require('../utils/bcvState');
const { getTenantDigitalConfig } = require('../utils/digitalInvoicingConfig');
const { getAdapter } = require('./digitalInvoicing');

// Helper interno para clientes
// 🚨 SAAS: Recibimos empresaId
async function findOrCreateCustomer(client, customerData, empresaId) {
    const { full_name, id_number, phone, institution, email } = customerData;
    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    let result = await client.query("SELECT id FROM customers WHERE id_number = $1 AND empresa_id = $2 AND status = 'ACTIVO'", [id_number, empresaId]);
    if (result.rows.length > 0) {
        if (cleanEmail) {
            await client.query('UPDATE customers SET email = $1 WHERE id = $2 AND empresa_id = $3', [cleanEmail, result.rows[0].id, empresaId]);
        }
        return result.rows[0].id;
    }

    const insertQuery = `
        INSERT INTO customers (full_name, id_number, phone, institution, email, status, empresa_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (empresa_id, id_number)
        DO UPDATE SET full_name = $1, phone = $3, institution = $4, email = COALESCE($5, customers.email), status = $6
        RETURNING id
    `;
    const insertValues = [full_name, id_number, phone || null, institution || null, cleanEmail, 'ACTIVO', empresaId];
    result = await client.query(insertQuery, insertValues);
    return result.rows[0].id;
}

// 🚨 SAAS: Recibimos empresaId
const createSale = async (data, empresaId) => {
    const { 
        items, payment_method, customer_data, customer_id, 
        is_credit, due_days, invoice_type, bcv_rate_snapshot, amount_paid,
        discount, is_delivery, delivery_info,
        fiscal_invoice_number, fiscal_control_number, fiscal_machine_serial, igtf_usd,
        register_id
    } = data;

    const client = await pool.connect();
    
    try {
        await client.query('BEGIN');

        // 1. Gestión de Cliente
        let finalCustomerId = customer_id;
        if (!finalCustomerId && customer_data) {
             if (customer_data.id) finalCustomerId = customer_data.id;
             else finalCustomerId = await findOrCreateCustomer(client, customer_data, empresaId); // 🚨 SAAS
        }

        const globalRate = getRate();
        const rateToUse = bcv_rate_snapshot ? parseFloat(bcv_rate_snapshot) : globalRate;
        let subtotalTaxableUsd = 0;
        let subtotalExemptUsd = 0;
        let capitalTags = "";

        // 2. Pre-procesamiento
        const processedItems = [];
        for (const item of items) {
            let finalProductId = item.product_id;
            let isService = item.is_service === true;
            // Definimos inventoryQty usando la cantidad base enviada por el frontend
            let inventoryQty = parseFloat(item.quantity) || 1;

            // 🚨 BLINDAJE 1000% UOM: Desempaquetamos el peso desde el ID.
            // Si el frontend envía "15-UOM-0.350-1724785231"
            if (typeof finalProductId === 'string' && finalProductId.includes('-UOM-')) {
                const parts = finalProductId.split('-UOM-');
                finalProductId = parseInt(parts[0], 10); // Rescata el ID real en BD (Ej: 15)
                
                // Extrae el peso físico exacto (Ej: 0.350)
                const fraction = parseFloat(parts[1].split('-')[0]); 
                if (!isNaN(fraction)) {
                    // Multiplica el peso por la cantidad de veces que el producto esté en el carrito
                    inventoryQty = fraction * (parseFloat(item.quantity) || 1);
                }
            }

            if (item.name && item.name.includes('[CAP:')) {
                const match = item.name.match(/\[CAP:([\d\.]+)\]/);
                if (match) capitalTags += ` ${match[0]}`; 
            }

            // 🚨 BLINDAJE AVANCE: Quitamos el isNaN traicionero. 
            // Ahora SOLO creará/buscará "Avance de Efectivo" si el ID original empieza estrictamente con 'ADV'.
            if (typeof item.product_id === 'string' && item.product_id.startsWith('ADV')) {
                // 🚨 SAAS: Validamos la existencia del servicio POR EMPRESA
                const serviceCheck = await client.query("SELECT id FROM products WHERE name = 'AVANCE DE EFECTIVO' AND empresa_id = $1 LIMIT 1", [empresaId]);
                if (serviceCheck.rows.length > 0) {
                    finalProductId = serviceCheck.rows[0].id;
                } else {
                    const newService = await client.query(`INSERT INTO products (name, category, price_usd, stock, is_taxable, status, is_service, empresa_id) VALUES ('AVANCE DE EFECTIVO', 'SERVICIOS', 0, 999999, false, 'ACTIVE', true, $1) RETURNING id`, [empresaId]);
                    finalProductId = newService.rows[0].id;
                }
                isService = true; 
                item.is_taxable = false;
            }
            
            // Empaquetamos el ítem limpio, con su ID nativo restaurado y su variable inventoryQty inyectada
            processedItems.push({ ...item, product_id: finalProductId, is_service: isService, inventoryQty: inventoryQty });
        }

        // 3. Procesar Inventario y Totales
        for (const item of processedItems) {
            // 1. CANTIDAD FINANCIERA (Lo que multiplica el precio cobrado en caja)
            // Se usa parseFloat por seguridad, aunque el carrito suele enviar números enteros aquí
            const financialQty = parseFloat(item.quantity); 
            const itemTotalBase = parseFloat(item.price_usd) * financialQty;

            if (item.is_taxable) subtotalTaxableUsd += itemTotalBase;
            else subtotalExemptUsd += itemTotalBase;

            if (item.is_service) continue; 

            const productId = item.product_id;
            
            // 🚨 EL FIX 1000%: Usamos EXACTAMENTE la cantidad física que rescatamos del ID en el paso anterior.
            // Borramos el condicional con "is_fractioned" porque el frontend lo destruye.
            const inventoryQty = item.inventoryQty; 

            // 🚨 SAAS: Buscamos lotes específicos de la empresa
            const batchesRes = await client.query(`SELECT id, stock FROM product_batches WHERE product_id = $1 AND empresa_id = $2 AND stock > 0 ORDER BY expiration_date ASC NULLS LAST`, [productId, empresaId]);
            
            // Usamos inventoryQty para descontar decimales reales
            let remainingQty = inventoryQty; 
            
            for (let batch of batchesRes.rows) {
                if (remainingQty <= 0) break;
                // BLINDAJE: Forzamos parseFloat en batch.stock porque Postgres devuelve los DECIMAL como strings
                const take = Math.min(parseFloat(batch.stock), remainingQty);
                
                // 🚨 SAAS: Validamos empresa_id al actualizar stock
                await client.query('UPDATE product_batches SET stock = stock - $1 WHERE id = $2 AND empresa_id = $3', [take, batch.id, empresaId]);
                remainingQty -= take;
            }

            if (batchesRes.rows.length > 0) {
                 const finalStockRes = await client.query('SELECT COALESCE(SUM(stock), 0) as total FROM product_batches WHERE product_id = $1 AND empresa_id = $2', [productId, empresaId]);
                 await client.query('UPDATE products SET stock = $1, last_stock_update = CURRENT_TIMESTAMP WHERE id = $2 AND empresa_id = $3', [finalStockRes.rows[0].total, productId, empresaId]);
            } else {
                 await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2 AND empresa_id = $3', [inventoryQty, productId, empresaId]);
            }
            
            // Nota: La variable item.inventoryQty ya está lista, pasará al Paso 7 para guardarse en el Kardex
        }
        
        // ========================================================================
        // 4. Cálculos Financieros, Prorrateo de Descuentos e IGTF (Dinámico por Empresa)
        // ========================================================================
        const empFiscalRes = await client.query('SELECT config_fiscal FROM empresas WHERE id = $1 LIMIT 1', [empresaId]);
        const rawFiscal = empFiscalRes.rows[0]?.config_fiscal;
        const configFiscal = typeof rawFiscal === 'string' ? JSON.parse(rawFiscal) : (rawFiscal || {});

        const parsedIva = (configFiscal.defaultTaxRate !== undefined && configFiscal.defaultTaxRate !== null)
            ? Number(configFiscal.defaultTaxRate)
            : 0.16;
        const IVA_RATE = [0, 0.08, 0.16, 0.31].includes(parsedIva) ? parsedIva : 0.16;

        const parsedIgtf = (configFiscal.igtfRate !== undefined && configFiscal.igtfRate !== null)
            ? Number(configFiscal.igtfRate)
            : 0.03;
        const IGTF_RATE = parsedIgtf === 0.03 ? 0.03 : 0;

        // 🛡️ REGLA FISCAL SENIAT (COMERCIO EXENTO 0%): Toda la venta pasa automáticamente a Exento
        if (IVA_RATE === 0) {
            subtotalExemptUsd += subtotalTaxableUsd;
            subtotalTaxableUsd = 0;
        }

        const rawTotalBaseCheck = subtotalTaxableUsd + subtotalExemptUsd;
        const parsedDiscount = discount ? parseFloat(discount) : 0;
        if (isNaN(parsedDiscount) || parsedDiscount < 0) {
            throw new Error('El descuento no puede ser negativo.');
        }
        const discountUsd = Math.min(parsedDiscount, rawTotalBaseCheck);

        // 🛡️ CORRECCIÓN CRÍTICA: Prorrateo del descuento sobre las bases
        let finalTaxableUsd = subtotalTaxableUsd;
        let finalExemptUsd = subtotalExemptUsd;

        if (discountUsd > 0) {
            const rawTotalBaseUsd = subtotalTaxableUsd + subtotalExemptUsd;
            if (rawTotalBaseUsd > 0) {
                const proportionTaxable = subtotalTaxableUsd / rawTotalBaseUsd;

                finalTaxableUsd = parseFloat((subtotalTaxableUsd - (discountUsd * proportionTaxable)).toFixed(2));
                finalExemptUsd = parseFloat(((rawTotalBaseUsd - discountUsd) - finalTaxableUsd).toFixed(2));
            }
        }

        // Calculamos el IVA con la alícuota oficial de esta empresa
        const ivaUsd = finalTaxableUsd * IVA_RATE;
        const finalTotalUsd = finalTaxableUsd + finalExemptUsd + ivaUsd;
        const totalVes = finalTotalUsd * rateToUse;

        // 🛡️ BLINDAJE FISCAL IGTF: Solo aplica si la empresa es Sujeto Pasivo Especial (IGTF_RATE > 0)
        let calculatedIgtfUsd = 0;
        const isFiscalSale = (invoice_type === 'FORMA_LIBRE' || invoice_type === 'FISCAL' || invoice_type === 'ELECTRONIC');
        const payMethodStr = (payment_method || '').toUpperCase();
        const usesForeignCurrency = payMethodStr.includes('USD') ||
                                    payMethodStr.includes('DIVISA') ||
                                    payMethodStr.includes('ZELLE') ||
                                    payMethodStr.includes('REF');

        if (IGTF_RATE > 0) {
            if (igtf_usd !== undefined && igtf_usd !== null && parseFloat(igtf_usd) > 0) {
                calculatedIgtfUsd = parseFloat(parseFloat(igtf_usd).toFixed(2));
            } else if (isFiscalSale && usesForeignCurrency && !payMethodStr.includes('CREDITO') && !payMethodStr.includes('DONACI')) {
                calculatedIgtfUsd = parseFloat((finalTotalUsd * IGTF_RATE).toFixed(2));
            }
        }

        const finalIgtfUsd = calculatedIgtfUsd;
        const finalIgtfVes = finalIgtfUsd * rateToUse;

        // 5. Estado de Pago
        let saleStatus = 'PAGADO';
        let dueDate = null;
        let amountPaidUsd = finalTotalUsd; 
        
        if (is_credit) {
            if (!finalCustomerId) throw new Error("No se puede procesar venta a CRÉDITO sin seleccionar un Cliente.");
            const initialPayment = amount_paid ? parseFloat(amount_paid) : 0;
            if (initialPayment > 0 && initialPayment < finalTotalUsd) {
                saleStatus = 'PARCIAL';
                amountPaidUsd = initialPayment;
            } else {
                saleStatus = 'PENDIENTE';
                amountPaidUsd = 0; 
            }
            const days = due_days ? parseInt(due_days) : 15;
            const date = new Date();
            date.setDate(date.getDate() + days);
            dueDate = date;
        }

        const finalPaymentMethod = (payment_method || 'CONTADO') + capitalTags;

        // ====================================================================================
        // 🚀 FASE 2: BLINDAJE ATÓMICO DE SECUENCIAS MULTI-EMPRESA
        // ====================================================================================
        let finalInvoiceNumber = fiscal_invoice_number || null;
        let finalFiscalControl = fiscal_control_number || null;
        let internalControlNumber = null;

        // 1. Identificar la Caja Activa de la Empresa (Evita el hardcode cruzado)
        let activeRegisterId = data.register_id;
        if (!activeRegisterId) {
            const shiftCheck = await client.query(`
                SELECT register_id FROM cash_shifts 
                WHERE status = 'ABIERTA' AND empresa_id = $1
                ORDER BY opened_at DESC LIMIT 1
            `, [empresaId]);
            
            if (shiftCheck.rows.length > 0) {
                activeRegisterId = shiftCheck.rows[0].register_id;
            } else {
                const regCheck = await client.query('SELECT id FROM cash_registers WHERE empresa_id = $1 ORDER BY id ASC LIMIT 1', [empresaId]);
                if (regCheck.rows.length === 0) throw new Error("No existen cajas registradas para esta empresa.");
                activeRegisterId = regCheck.rows[0].id; 
            }
        }

        // 2. Determinar el Tipo de Secuencia a Usar
        let seqDocType = 'TICKET';
        if (invoice_type === 'FORMA_LIBRE' || invoice_type === 'FISCAL' || invoice_type === 'ELECTRONIC' || invoice_type === 'ELECTRONIC_BILLING') {
            seqDocType = 'FACTURA';
        } else if (invoice_type === 'NOTA_ENTREGA') {
            seqDocType = 'NOTA_ENTREGA';
        }

        // 3. Generar el Correlativo SI NO VIENE de un spooler fiscal (impresora física)
        if (!finalInvoiceNumber) {
            // A. Obtener la serie configurada para la caja que está operando
            const cajaRes = await client.query("SELECT serie FROM cash_registers WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [activeRegisterId, empresaId]);
            const serie = cajaRes.rows.length > 0 ? cajaRes.rows[0].serie : 'A';
            
            let defaultPrefix = '';
            if (seqDocType === 'FACTURA') defaultPrefix = `FL-${serie}`;
            else if (seqDocType === 'NOTA_ENTREGA') defaultPrefix = `NE-${serie}`;
            else if (seqDocType === 'TICKET') defaultPrefix = `T-${serie}`;

            // B. JUGADA PROFESIONAL: UPSERT Atómico.
            const seqRes = await client.query(`
                INSERT INTO document_sequences (document_type, prefix, current_number, empresa_id, is_active)
                VALUES ($1, $2, 1, $3, TRUE)
                ON CONFLICT (empresa_id, document_type, prefix)
                DO UPDATE SET 
                    current_number = document_sequences.current_number + 1, 
                    updated_at = CURRENT_TIMESTAMP
                RETURNING prefix, current_number
            `, [seqDocType, defaultPrefix, empresaId]);

            const { prefix, current_number } = seqRes.rows[0];
            const paddedNum = current_number.toString().padStart(8, '0');
            
            internalControlNumber = `${prefix}${paddedNum}`;

            if (seqDocType === 'FACTURA') {
                finalInvoiceNumber = paddedNum;
                finalFiscalControl = finalFiscalControl || internalControlNumber;
            }
        } else {
            internalControlNumber = finalFiscalControl || `${invoice_type}-${finalInvoiceNumber}`;
        }
        // ====================================================================================

        // 6. Insertar Venta con Datos Fiscales
        const saleQuery = `
            INSERT INTO sales (
                total_usd, total_ves, bcv_rate_snapshot, payment_method, status, customer_id, due_date,
                subtotal_taxable_usd, subtotal_exempt_usd, iva_rate, iva_usd, amount_paid_usd, invoice_type, discount_usd,
                is_delivery, delivery_info,
                fiscal_invoice_number, fiscal_control_number, fiscal_machine_serial, igtf_usd, igtf_ves, register_id, empresa_id,
                control_number,
                created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, NOW() AT TIME ZONE 'America/Caracas') RETURNING id, created_at`;
            
        // 🛡️ REFUERZO: SE ASEGURAN LAS BASES DESCONTADAS
        const saleValues = [
            finalTotalUsd.toFixed(2), totalVes.toFixed(2), rateToUse, finalPaymentMethod, saleStatus, finalCustomerId, dueDate,
            finalTaxableUsd.toFixed(2), finalExemptUsd.toFixed(2), IVA_RATE, ivaUsd.toFixed(2), amountPaidUsd.toFixed(2), invoice_type || 'TICKET',
            discountUsd.toFixed(2), !!is_delivery, is_delivery && delivery_info ? delivery_info : null,
            finalInvoiceNumber, finalFiscalControl, fiscal_machine_serial || null, finalIgtfUsd.toFixed(2), finalIgtfVes.toFixed(2),
            activeRegisterId, empresaId, 
            internalControlNumber 
        ];
        
        const saleResult = await client.query(saleQuery, saleValues);
        const saleId = saleResult.rows[0].id;
        const officialCreatedAt = saleResult.rows[0].created_at; 

        // 7. Insert Masivo de Detalles y Kardex
        const itemValues = [];
        const itemParams = [];
        const movementValues = [];
        const movementParams = [];

        processedItems.forEach((item, index) => {
            // --- 1. BLOQUE FINANCIERO (FACTURA/TICKET) ---
            const offset = index * 5;
            itemValues.push(`($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5})`);
            
            // Usamos parseFloat(item.quantity) que representa los "renglones" cobrados en caja
            const financialQty = parseFloat(item.quantity);
            itemParams.push(saleId, item.product_id, financialQty, item.price_usd, empresaId);

            // --- 2. BLOQUE DE INVENTARIO FÍSICO (KARDEX) ---
            if (!item.is_service) {
                const mOffset = movementParams.length;
                movementValues.push(`($${mOffset + 1}, 'OUT', $${mOffset + 2}, 'VENTA', $${mOffset + 3}, (SELECT stock FROM products WHERE id = $${mOffset + 1} AND empresa_id = $${mOffset + 4}), $${mOffset + 4})`);
                
                // Usamos item.inventoryQty calculado en el paso anterior (El peso/volumen real descontado)
                movementParams.push(item.product_id, item.inventoryQty, `VENTA #${saleId}`, empresaId);
            }
        });

        if (itemValues.length > 0) {
            await client.query(`INSERT INTO sale_items (sale_id, product_id, quantity, price_at_moment_usd, empresa_id) VALUES ${itemValues.join(',')}`, itemParams);
        }

        if (movementValues.length > 0) {
            await client.query(`INSERT INTO inventory_movements (product_id, type, quantity, reason, document_ref, new_stock, empresa_id) VALUES ${movementValues.join(',')}`, movementParams);
        }
		
		// ====================================================================================
        // 🌐 EMISIÓN DIGITAL (Solo si el inquilino usa ELECTRONIC y la venta es fiscal)
        // ====================================================================================
        let digitalUuid = null;
        let digitalPdfUrl = null;
        let digitalProviderUsed = null;

        const isDigitalSale = configFiscal.invoiceMode === 'ELECTRONIC' &&
            (invoice_type === 'ELECTRONIC' || invoice_type === 'ELECTRONIC_BILLING' || invoice_type === 'FORMA_LIBRE' || invoice_type === 'FISCAL');

        if (isDigitalSale) {
            const digitalConfig = await getTenantDigitalConfig(client, empresaId);
            const adapter = getAdapter(digitalConfig.provider);

            // Buscar datos completos del comprador (incluyendo el nuevo campo email)
            let buyer = customer_data || {};
            if (finalCustomerId) {
                const cRes = await client.query(
                    'SELECT full_name, id_number, institution, email FROM customers WHERE id = $1 AND empresa_id = $2 LIMIT 1',
                    [finalCustomerId, empresaId]
                );
                if (cRes.rows.length > 0) buyer = { ...buyer, ...cRes.rows[0] };
            }

            const cleanBuyerEmail = String(buyer.email || '').trim().toLowerCase();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanBuyerEmail)) {
                throw new Error('La facturación digital requiere un correo electrónico válido del cliente.');
            }

            const baseVesExact = parseFloat((finalTaxableUsd * rateToUse).toFixed(2));
            const exemptVesExact = parseFloat((finalExemptUsd * rateToUse).toFixed(2));
            const ivaVesExact = parseFloat((baseVesExact * IVA_RATE).toFixed(2));
            const discountVesExact = parseFloat((discountUsd * rateToUse).toFixed(2));
            const totalVesExact = parseFloat((baseVesExact + exemptVesExact + ivaVesExact).toFixed(2));

            const rawId = String(buyer.id_number || 'V00000000').trim().toUpperCase();
            const emission = await adapter.emitDocument(digitalConfig, {
                internalNumber: internalControlNumber || saleId,
                date: new Date().toISOString().split('T')[0],
                customerIdType: ['V', 'E', 'J', 'G', 'P'].includes(rawId.charAt(0)) ? rawId.charAt(0) : 'V',
                customerIdNumber: rawId.replace(/[^0-9]/g, ''),
                customerName: buyer.full_name || 'Consumidor Final',
                customerAddress: buyer.institution || 'Venezuela',
                customerEmail: cleanBuyerEmail,
                discountVes: discountVesExact,
                baseVes: baseVesExact,
                exemptVes: exemptVesExact,
                ivaVes: ivaVesExact,
                totalVes: totalVesExact,
                items: processedItems.map((it) => {
                    const qty = parseFloat(it.quantity) || 1;
                    const priceVes = parseFloat((parseFloat(it.price_usd || 0) * rateToUse).toFixed(2));
                    return {
                        name: it.name || 'Producto',
                        qty,
                        priceVes,
                        taxCode: it.is_taxable ? (IVA_RATE === 0.08 ? 'R' : (IVA_RATE === 0 ? 'E' : 'G')) : 'E',
                        taxRate: it.is_taxable ? IVA_RATE * 100 : 0,
                        totalVes: parseFloat((priceVes * qty).toFixed(2))
                    };
                })
            });

            if (!emission?.ok) {
                throw new Error('La imprenta digital rechazó la emisión del documento.');
            }

            finalInvoiceNumber = emission.invoiceNumber || finalInvoiceNumber;
            finalFiscalControl = emission.controlNumber || finalFiscalControl;
            digitalUuid = emission.uuid || null;
            digitalPdfUrl = emission.pdfUrl || null;
            digitalProviderUsed = digitalConfig.provider;

            await client.query(
                `UPDATE sales
                 SET fiscal_invoice_number = $1,
                     fiscal_control_number = $2,
                     digital_uuid = $3,
                     digital_pdf_url = $4,
                     digital_provider_used = $5
                 WHERE id = $6 AND empresa_id = $7`,
                [
                    finalInvoiceNumber,
                    finalFiscalControl,
                    digitalUuid,
                    digitalPdfUrl,
                    digitalProviderUsed,
                    saleId,
                    empresaId
                ]
            );

            // Descontar folio solo si es imprenta real (no Sandbox)
            if (digitalConfig.provider !== 'SANDBOX') {
                await client.query(
                    `UPDATE empresas
                     SET digital_folios_remaining = GREATEST(0, COALESCE(digital_folios_remaining, 0) - 1)
                     WHERE id = $1`,
                    [empresaId]
                );
            }
        }

        await client.query('COMMIT');
        
        return { 
            success: true, 
            saleId, 
            created_at: officialCreatedAt, 
            fiscal_invoice_number: finalInvoiceNumber, 
            fiscal_control_number: finalFiscalControl,
            control_number: internalControlNumber,
			igtf_usd: finalIgtfUsd,
			igtf_ves: finalIgtfVes,
            message: 'Venta exitosa', 
            status: saleStatus 
        };

    } catch (error) {
        await client.query('ROLLBACK');
        throw error; 
    } finally {
        client.release();
    }
};

const getSaleById = async (id, empresaId) => {
    const client = await pool.connect();
    try {
        const saleResult = await client.query(`
            SELECT s.*, 
                GREATEST(0, s.total_usd - s.amount_paid_usd - COALESCE(s.iva_retention_usd, 0)) as remaining_balance_usd,
                c.full_name, c.id_number, c.phone, c.institution, c.email,
                COALESCE(c.is_retention_agent, FALSE) as is_retention_agent,
                COALESCE(c.default_retention_pct, 75) as default_retention_pct,
                cr.serie as register_serie
            FROM sales s
            LEFT JOIN customers c ON s.customer_id = c.id
            LEFT JOIN cash_registers cr ON s.register_id = cr.id
            WHERE s.id = $1 AND s.empresa_id = $2
        `, [id, empresaId]);

        if (saleResult.rows.length === 0) return null;
        const sale = saleResult.rows[0];

        const itemsResult = await client.query(`
            SELECT si.product_id, si.quantity, si.price_at_moment_usd, 
                   p.name, p.category, p.is_taxable, p.icon_emoji
            FROM sale_items si
            LEFT JOIN products p ON si.product_id = p.id
            WHERE si.sale_id = $1 AND si.empresa_id = $2
        `, [id, empresaId]);

        sale.items = itemsResult.rows.map(item => ({
            ...item,
            quantity: parseFloat(item.quantity),
            price_at_moment_usd: parseFloat(item.price_at_moment_usd)
        }));

        return sale;
    } catch (err) {
        console.error("Error al obtener venta por ID:", err);
        throw err;
    } finally {
        client.release();
    }
};

const payCredit = async (saleId, { paymentDetails, amountUSD }, empresaId) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const saleRes = await client.query(
         "SELECT total_usd, amount_paid_usd, COALESCE(iva_retention_usd, 0) as iva_retention_usd, status FROM sales WHERE id = $1 AND empresa_id = $2 FOR UPDATE",
         [saleId, empresaId]
     );
     if (saleRes.rows.length === 0) throw new Error('Venta no encontrada');

     const sale = saleRes.rows[0];
     if (sale.status === 'ANULADO') throw new Error('No se puede abonar a una venta anulada.');
     if (sale.status === 'PAGADO') throw new Error('Esta venta ya está solvente.');

     const total = parseFloat(sale.total_usd);
     const currentPaid = parseFloat(sale.amount_paid_usd || 0);
     const retentionUsd = parseFloat(sale.iva_retention_usd || 0);
     const remainingDebt = Math.max(0, total - currentPaid - retentionUsd);
     const payAmount = amountUSD ? parseFloat(amountUSD) : remainingDebt;

     if (isNaN(payAmount) || payAmount <= 0) throw new Error('Monto inválido');
     if (payAmount > remainingDebt + 0.05) {
         throw new Error(`El monto ($${payAmount.toFixed(2)}) excede la deuda restante tras retención ($${remainingDebt.toFixed(2)}).`);
     }

     const newPaid = currentPaid + payAmount;
     const newRemaining = Math.max(0, total - newPaid - retentionUsd);
     const newStatus = newRemaining <= 0.05 ? 'PAGADO' : 'PARCIAL';

        await client.query(`
            UPDATE sales SET status = $1, amount_paid_usd = $2, payment_method = payment_method || ' || ' || $3 
            WHERE id = $4 AND empresa_id = $5`, [newStatus, newPaid.toFixed(2), `[Abono: $${payAmount.toFixed(2)} - ${paymentDetails}]`, saleId, empresaId]);

        await client.query(`INSERT INTO credit_payments (sale_id, amount_usd, payment_method, empresa_id) VALUES ($1, $2, $3, $4)`, 
            [saleId, payAmount.toFixed(2), paymentDetails, empresaId]);

        await client.query('COMMIT');
        return { success: true, newStatus, remaining: total - newPaid };
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
};

const payAllCustomerCredits = async (customerId, { paymentDetails, amountUSD }, empresaId) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        
        // 1. ORDEN FIFO: Seleccionamos deudas cruzando empresa_id
        const pendingSales = await client.query(`
         SELECT id, total_usd, amount_paid_usd, COALESCE(iva_retention_usd, 0) as iva_retention_usd
         FROM sales 
         WHERE customer_id = $1 AND empresa_id = $2 AND status IN ('PENDIENTE', 'PARCIAL') AND status != 'ANULADO'
         ORDER BY created_at ASC FOR UPDATE`, [customerId, empresaId]);

        if (pendingSales.rows.length === 0) { 
            await client.query('ROLLBACK'); 
            return { message: 'Cliente solvente' }; 
        }

        let totalProcessed = 0;
        let remainingAbono = (amountUSD !== undefined && amountUSD !== null && amountUSD !== '') ? parseFloat(amountUSD) : null;

        for (const sale of pendingSales.rows) {
            if (remainingAbono !== null && remainingAbono <= 0.005) break; 

            const retentionUsd = parseFloat(sale.iva_retention_usd || 0);
         const debt = Math.max(0, parseFloat(sale.total_usd) - parseFloat(sale.amount_paid_usd || 0) - retentionUsd);

         if (debt > 0.005) {
             let payAmount = debt;

             if (remainingAbono !== null) {
                 payAmount = Math.min(debt, remainingAbono);
                 remainingAbono -= payAmount;
             }

             const newPaid = parseFloat(sale.amount_paid_usd || 0) + payAmount;
             const newRemaining = Math.max(0, parseFloat(sale.total_usd) - newPaid - retentionUsd);
             const newStatus = newRemaining <= 0.05 ? 'PAGADO' : 'PARCIAL';

                await client.query(`
                    UPDATE sales 
                    SET status = $1, 
                        amount_paid_usd = $2, 
                        payment_method = COALESCE(payment_method, '') || ' || ' || $3, 
                        updated_at = NOW() 
                    WHERE id = $4 AND empresa_id = $5`, 
                    [newStatus, newPaid.toFixed(2), `[ABONO GLOBAL: $${payAmount.toFixed(2)} - ${paymentDetails}]`, sale.id, empresaId]);
                
                await client.query(`
                    INSERT INTO credit_payments (sale_id, amount_usd, payment_method, empresa_id) 
                    VALUES ($1, $2, $3, $4)`, 
                    [sale.id, payAmount.toFixed(2), `ABONO GLOBAL: ${paymentDetails}`, empresaId]);
                
                totalProcessed += payAmount;
            }
        }
        
        await client.query('COMMIT');
        return { success: true, total_paid: totalProcessed };
    } catch (e) { 
        await client.query('ROLLBACK'); 
        throw e; 
    } finally { 
        client.release(); 
    }
};

const voidSale = async (saleId, payloadData, empresaId) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        
        const reason = typeof payloadData === 'object' ? payloadData.reason : payloadData;
        const creditNoteNumber = typeof payloadData === 'object' ? payloadData.credit_note_number : null;
        const creditNoteControl = typeof payloadData === 'object' ? payloadData.credit_note_control : null;

        // 🚨 OBTENEMOS DATOS DEL CLIENTE JUNTO CON LA VENTA (AGREGADO: OF s para evitar error FOR UPDATE)
        const saleCheck = await client.query(`
         SELECT s.status, s.invoice_type, s.register_id,
                s.fiscal_invoice_number, s.fiscal_control_number,
                COALESCE(s.iva_retention_usd, 0) as iva_retention_usd, c.id_number 
         FROM sales s 
         LEFT JOIN customers c ON s.customer_id = c.id 
         WHERE s.id = $1 AND s.empresa_id = $2 FOR UPDATE OF s
     `, [saleId, empresaId]);

     if (saleCheck.rows.length === 0) throw new Error('Venta no encontrada');
     if (saleCheck.rows[0].status === 'ANULADO') throw new Error('Ya está anulada');
     if (saleCheck.rows[0].status === 'PARCIAL') {
         const cpRes = await client.query(
             'SELECT COUNT(*)::int as cnt FROM credit_payments WHERE sale_id = $1 AND empresa_id = $2',
             [saleId, empresaId]
         );
         if (cpRes.rows[0].cnt > 0) {
             throw new Error('No se puede anular una venta PARCIAL con abonos en efectivo registrados.');
         }
         if (parseFloat(saleCheck.rows[0].iva_retention_usd || 0) > 0) {
             throw new Error('Esta factura tiene un comprobante de retención IVA aplicado. Desvincúlelo primero antes de anular (o coordine el ajuste fiscal con su contador).');
         }
         throw new Error('No se puede anular venta PARCIAL.');
     }

        const invoiceType = saleCheck.rows[0].invoice_type;
        const customerIdNumber = saleCheck.rows[0].id_number;
        let originalRegisterId = saleCheck.rows[0].register_id; 
        
        if (!originalRegisterId) {
            const regCheck = await client.query('SELECT id FROM cash_registers WHERE empresa_id = $1 ORDER BY id ASC LIMIT 1', [empresaId]);
            originalRegisterId = regCheck.rows.length > 0 ? regCheck.rows[0].id : 1; 
        }

        // 🚨 SAAS: Obtenemos el stock físico REAL consultando el Kardex (inventory_movements), NO los tickets (sale_items).
        // El Kardex guarda el valor decimal exacto que se descontó originalmente (Ej: 0.350).
        const itemsRes = await client.query(`
            SELECT im.product_id, im.quantity, p.name, p.category, p.price_usd, p.is_service 
            FROM inventory_movements im 
            JOIN products p ON im.product_id = p.id 
            WHERE im.document_ref = $1 AND im.type = 'OUT' AND im.empresa_id = $2
        `, [`VENTA #${saleId}`, empresaId]);
        
        for (const item of itemsRes.rows) {
            // 🔥 BLINDAJE CERTIFICADO: Identificación exacta de servicios
            const isService = item.is_service === true || 
                              (item.name && item.name.toUpperCase().includes('AVANCE')) || 
                              (item.category && item.category.toUpperCase() === 'SERVICIOS') || 
                              item.product_id.toString().startsWith('ADV');

            // Solo reingresamos stock y Kardex si NO es un servicio
            if (!isService) {
                await client.query('SELECT id FROM products WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [item.product_id, empresaId]); 
                
                const targetBatch = await client.query(`SELECT id FROM product_batches WHERE product_id = $1 AND empresa_id = $2 ORDER BY expiration_date DESC NULLS FIRST LIMIT 1 FOR UPDATE`, [item.product_id, empresaId]);
                if (targetBatch.rows.length > 0) {
                    await client.query('UPDATE product_batches SET stock = stock + $1 WHERE id = $2 AND empresa_id = $3', [item.quantity, targetBatch.rows[0].id, empresaId]);
                } else {
                    await client.query(`INSERT INTO product_batches (product_id, stock, batch_code, cost_usd, empresa_id) VALUES ($1, $2, 'REINGRESO-ANULACION', $3, $4)`, [item.product_id, item.quantity, item.price_usd, empresaId]);
                }
                const updateMaster = await client.query('UPDATE products SET stock = stock + $1, last_stock_update = CURRENT_TIMESTAMP WHERE id = $2 AND empresa_id = $3 RETURNING stock', [item.quantity, item.product_id, empresaId]);
                await client.query(`INSERT INTO inventory_movements (product_id, type, quantity, reason, document_ref, new_stock, empresa_id) VALUES ($1, 'IN', $2, 'ANULACION_VENTA', $3, $4, $5)`, 
                    [item.product_id, item.quantity, `ANULACION VENTA #${saleId}`, updateMaster.rows[0].stock, empresaId]);
            }
        }
        
        let finalNcNumber = creditNoteNumber;
        let finalNcControl = creditNoteControl;

        // 🟢 FLEXIBILIDAD EN ANULACIONES A CONSUMIDOR FINAL
        const isConsumidorFinal = !customerIdNumber || customerIdNumber === 'S/I' || customerIdNumber.includes('00000000');

        if (!finalNcNumber && invoiceType === 'FORMA_LIBRE' && !isConsumidorFinal) {
            const cajaRes = await client.query("SELECT serie FROM cash_registers WHERE id = $1 AND empresa_id = $2", [originalRegisterId, empresaId]);
            const serie = cajaRes.rows.length > 0 ? cajaRes.rows[0].serie : 'A';
            const defaultPrefix = `NC-${serie}`;

            const seqRes = await client.query(`
                INSERT INTO document_sequences (document_type, prefix, current_number, empresa_id, is_active)
                VALUES ('NOTA_CREDITO', $1, 1, $2, TRUE)
                ON CONFLICT (empresa_id, document_type, prefix)
                DO UPDATE SET 
                    current_number = document_sequences.current_number + 1, 
                    updated_at = CURRENT_TIMESTAMP
                RETURNING prefix, current_number
            `, [defaultPrefix, empresaId]);

            const { prefix, current_number } = seqRes.rows[0];
            const paddedNum = current_number.toString().padStart(8, '0');
            
            finalNcNumber = paddedNum;
            finalNcControl = creditNoteControl ? creditNoteControl : `${prefix}${paddedNum}`; 
        }
        
        if (invoiceType === 'ELECTRONIC' || invoiceType === 'ELECTRONIC_BILLING') {
            const digitalConfig = await getTenantDigitalConfig(client, empresaId);
            const adapter = getAdapter(digitalConfig.provider);

            const baseInvoiceNum = saleCheck.rows[0].fiscal_invoice_number || `INT-${saleId}`;
            const baseControlNum = saleCheck.rows[0].fiscal_control_number || baseInvoiceNum;

            const voidRes = await adapter.voidDocument(
                digitalConfig,
                {
                    invoiceNumber: baseInvoiceNum,
                    controlNumber: baseControlNum
                },
                reason
            );

            if (!voidRes?.ok) {
                throw new Error('La imprenta digital rechazó la anulación (Nota de Crédito).');
            }

            finalNcNumber = voidRes.rawResponse?.resultado?.numeroDocumento || finalNcNumber || `NC-${baseInvoiceNum}`;
            finalNcControl = voidRes.rawResponse?.resultado?.numeroControl || finalNcControl || baseControlNum;
        }

        await client.query(`
            UPDATE sales 
            SET status = 'ANULADO', 
                payment_method = payment_method || ' [ANULADO: ' || $1 || ']',
                credit_note_number = $3,
                credit_note_control = $4
            WHERE id = $2 AND empresa_id = $5`, 
        [reason, saleId, finalNcNumber, finalNcControl, empresaId]);
        
        await client.query('COMMIT');
        
        return { 
            success: true, 
            message: 'Venta anulada correctamente',
            credit_note_number: finalNcNumber,
            credit_note_control: finalNcControl
        };
    } catch (e) { 
        await client.query('ROLLBACK'); 
        console.error("Error en voidSale:", e);
        throw e; 
    } finally { 
        client.release(); 
    }
};

const billDeliveryNote = async (saleId, fiscalData, empresaId) => {
    const { invoice_type, fiscal_invoice_number, fiscal_control_number, fiscal_machine_serial } = fiscalData;
    const client = await pool.connect();
    
    try {
        await client.query('BEGIN'); 

        const saleCheck = await client.query(`
            SELECT s.id, s.invoice_type, s.status, s.total_usd, s.register_id, c.id_number 
            FROM sales s
            LEFT JOIN customers c ON s.customer_id = c.id
            WHERE s.id = $1 AND s.empresa_id = $2 FOR UPDATE OF s
        `, [saleId, empresaId]);

        if (saleCheck.rows.length === 0) throw new Error('Documento no encontrado.');
        if (saleCheck.rows[0].status === 'ANULADO') throw new Error('No se puede facturar una Nota de Entrega anulada.');
        
        const dbInvoiceType = saleCheck.rows[0].invoice_type || 'TICKET';
        
        if (dbInvoiceType !== 'NOTA_ENTREGA' && dbInvoiceType !== 'TICKET') {
            throw new Error(`Este documento ya ha sido fiscalizado (${dbInvoiceType}) o no es de control interno.`);
        }

        let originalRegisterId = saleCheck.rows[0].register_id;
        if (!originalRegisterId) {
            const regCheck = await client.query('SELECT id FROM cash_registers WHERE empresa_id = $1 ORDER BY id ASC LIMIT 1', [empresaId]);
            originalRegisterId = regCheck.rows.length > 0 ? regCheck.rows[0].id : 1; 
        }

        let finalInvoiceNumber = fiscal_invoice_number || null;
        let finalControlNumber = fiscal_control_number || null;
        let finalMachineSerial = fiscal_machine_serial || null;

        if (invoice_type === 'FORMA_LIBRE' && !finalInvoiceNumber) {
            const regCheck = await client.query("SELECT serie FROM cash_registers WHERE id = $1 AND empresa_id = $2", [originalRegisterId, empresaId]);
            const serie = regCheck.rows.length > 0 ? regCheck.rows[0].serie : 'A'; 
            const defaultPrefix = `FL-${serie}`;

            const seqRes = await client.query(`
                INSERT INTO document_sequences (document_type, prefix, current_number, empresa_id, is_active)
                VALUES ('FACTURA', $1, 1, $2, TRUE)
                ON CONFLICT (empresa_id, document_type, prefix)
                DO UPDATE SET 
                    current_number = document_sequences.current_number + 1, 
                    updated_at = CURRENT_TIMESTAMP
                RETURNING prefix, current_number
            `, [defaultPrefix, empresaId]);

            const { prefix, current_number } = seqRes.rows[0];
            const paddedNum = current_number.toString().padStart(8, '0'); 
            finalInvoiceNumber = paddedNum;
            finalControlNumber = `${prefix}${paddedNum}`;
        }
        
        const formalizationNote = ` [FORMALIZADO: ${invoice_type} ref NE#${saleId}]`;

        const updateQuery = `
            UPDATE sales 
            SET 
                invoice_type = $1,
                fiscal_invoice_number = $2,
                fiscal_control_number = $3,
                fiscal_machine_serial = $4,
                payment_method = payment_method || $5,
                created_at = (NOW() AT TIME ZONE 'America/Caracas'), 
             updated_at = (NOW() AT TIME ZONE 'America/Caracas')
            WHERE id = $6 AND empresa_id = $7
            RETURNING *
        `;
        
        const result = await client.query(updateQuery, [
            invoice_type, 
            finalInvoiceNumber, 
            finalControlNumber, 
            finalMachineSerial, 
            formalizationNote, 
            saleId,             
            empresaId 
        ]);

        await client.query('COMMIT'); 
        
        return {
            success: true,
            message: 'Nota de Entrega formalizada a Factura Fiscal exitosamente',
            data: result.rows[0]
        };

    } catch (error) {
        await client.query('ROLLBACK'); 
        throw error;
    } finally {
        client.release();
    }
};

// 🛡️ REGISTRO DE RETENCIÓN DE IVA SUFRIDA (AGENTE DE RETENCIÓN SENIAT)
// amount_paid_usd se mantiene PURO (solo efectivo/banco real); la retención se controla aparte
const registerIvaRetention = async (saleId, payload, empresaId) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const voucher = String(payload.voucher || '').trim();
        const retentionDate = String(payload.date || new Date().toISOString().split('T')[0]).trim();
        const percentage = parseFloat(payload.percentage);
        const notes = payload.notes ? String(payload.notes).trim().slice(0, 250) : null;

        if (!/^\d{14}$/.test(voucher)) {
            throw new Error('El N° de comprobante debe tener exactamente 14 dígitos numéricos (AAAAMMSSSSSSSS).');
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(retentionDate)) {
            throw new Error('La fecha del comprobante no es válida.');
        }
        const expectedPeriod = retentionDate.replace(/-/g, '').slice(0, 6);
        if (voucher.slice(0, 6) !== expectedPeriod) {
            throw new Error(`El comprobante (${voucher.slice(0, 6)}) no coincide con el mes/año de la fecha seleccionada (${expectedPeriod}).`);
        }
        if (![75, 100].includes(percentage)) {
            throw new Error('El porcentaje de retención legal del SENIAT debe ser 75% o 100%.');
        }

        const saleRes = await client.query(
            `SELECT s.id, s.customer_id, TO_CHAR(s.created_at, 'YYYY-MM-DD') as invoice_date,
                    s.invoice_type, s.status, s.due_date,
                    s.subtotal_taxable_usd, s.iva_rate, s.iva_usd,
                    s.total_usd, s.amount_paid_usd, s.bcv_rate_snapshot,
                    c.id_number as customer_id_number
             FROM sales s
             LEFT JOIN customers c ON s.customer_id = c.id
             WHERE s.id = $1 AND s.empresa_id = $2
             FOR UPDATE OF s`,
            [saleId, empresaId]
        );

        if (saleRes.rows.length === 0) throw new Error('Factura no encontrada.');
        const sale = saleRes.rows[0];

        if (!['FISCAL', 'FORMA_LIBRE', 'ELECTRONIC', 'ELECTRONIC_BILLING'].includes(sale.invoice_type)) {
            throw new Error('Solo se puede registrar retención de IVA a facturas fiscales legales.');
        }
        if (sale.status === 'ANULADO') {
            throw new Error('No se puede registrar retención a una factura anulada.');
        }

        const cleanIdNum = String(sale.customer_id_number || '').trim().toUpperCase();
        if (!cleanIdNum || cleanIdNum === 'S/I' || cleanIdNum.includes('00000000')) {
            throw new Error('Un consumidor final sin RIF legal no puede emitir comprobantes de retención de IVA.');
        }

        if (retentionDate < sale.invoice_date) {
            throw new Error(`La fecha del comprobante (${retentionDate}) no puede ser anterior a la emisión de la factura (${sale.invoice_date}).`);
        }

        const dupCheck = await client.query(
            `SELECT id FROM sales
             WHERE empresa_id = $1
               AND iva_retention_voucher = $2
               AND id != $3
               AND status != 'ANULADO'
               AND customer_id IS DISTINCT FROM $4
             LIMIT 1`,
            [empresaId, voucher, saleId, sale.customer_id]
        );
        if (dupCheck.rows.length > 0) {
            throw new Error(`El comprobante ${voucher} ya está registrado en una factura de otro cliente (#${dupCheck.rows[0].id}).`);
        }

        const rate = parseFloat(sale.bcv_rate_snapshot || 1);
        const rowIvaRate = (sale.iva_rate !== null && sale.iva_rate !== undefined && sale.iva_rate !== '') ? parseFloat(sale.iva_rate) : 0.16;
        const baseVes = parseFloat((parseFloat(sale.subtotal_taxable_usd || 0) * rate).toFixed(2));
        const ivaVesExact = parseFloat((baseVes * rowIvaRate).toFixed(2));

        if (ivaVesExact <= 0) {
            throw new Error('Esta factura no tiene IVA gravado (0%) para retener.');
        }

        const customVes = (payload.amount_ves !== undefined && payload.amount_ves !== null && payload.amount_ves !== '')
            ? parseFloat(payload.amount_ves)
            : null;

        if (customVes !== null && (isNaN(customVes) || customVes <= 0 || customVes > ivaVesExact + 0.05)) {
            throw new Error(`El monto retenido en Bs debe ser mayor a 0 y no superar el IVA de la factura (Bs ${ivaVesExact.toFixed(2)}).`);
        }

        const retentionVes = customVes !== null
            ? parseFloat(customVes.toFixed(2))
            : parseFloat((ivaVesExact * (percentage / 100)).toFixed(2));
        const retentionUsd = parseFloat((retentionVes / rate).toFixed(2));

        // Solo recalcula estatus si la operación fue a crédito o mantiene saldo pendiente (sin tocar amount_paid_usd)
        const totalUsd = parseFloat(sale.total_usd || 0);
        const currentPaid = parseFloat(sale.amount_paid_usd || 0);
        const isCreditOrUnpaid = (sale.status === 'PENDIENTE' || sale.status === 'PARCIAL' || sale.due_date !== null || (totalUsd - currentPaid) > 0.05);
        let newStatus = sale.status;

        if (isCreditOrUnpaid) {
            const remainingAfterRet = totalUsd - currentPaid - retentionUsd;
            newStatus = remainingAfterRet <= 0.05 ? 'PAGADO' : ((currentPaid > 0 || retentionUsd > 0) ? 'PARCIAL' : 'PENDIENTE');
        }

        const updated = await client.query(
            `UPDATE sales
             SET iva_retention_voucher = $1,
                 iva_retention_date = $2,
                 iva_retention_pct = $3,
                 iva_retention_usd = $4,
                 iva_retention_ves = $5,
                 iva_retention_notes = $6,
                 status = $7
             WHERE id = $8 AND empresa_id = $9
             RETURNING id, status, amount_paid_usd, iva_retention_voucher, iva_retention_date,
                       iva_retention_pct, iva_retention_usd, iva_retention_ves, iva_retention_notes,
                       GREATEST(0, total_usd - amount_paid_usd - COALESCE(iva_retention_usd, 0)) as remaining_balance_usd`,
            [voucher, retentionDate, percentage, retentionUsd, retentionVes, notes, newStatus, saleId, empresaId]
        );

        await client.query('COMMIT');
        return {
            success: true,
            message: 'Comprobante de retención de IVA registrado correctamente.',
            data: updated.rows[0]
        };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
};

// 🧹 DESVINCULAR COMPROBANTE DE RETENCIÓN IVA (POR ERROR DE CARGA)
const removeIvaRetention = async (saleId, empresaId) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const saleRes = await client.query(
            `SELECT id, status, due_date, total_usd, amount_paid_usd, iva_retention_voucher, COALESCE(iva_retention_usd, 0) as iva_retention_usd
             FROM sales
             WHERE id = $1 AND empresa_id = $2
             FOR UPDATE`,
            [saleId, empresaId]
        );
        if (saleRes.rows.length === 0) throw new Error('Factura no encontrada.');
        const sale = saleRes.rows[0];
        if (sale.status === 'ANULADO') throw new Error('No se puede modificar una factura anulada.');
        if (!sale.iva_retention_voucher && parseFloat(sale.iva_retention_usd || 0) <= 0) {
            throw new Error('Esta factura no tiene ninguna retención registrada.');
        }

        const totalUsd = parseFloat(sale.total_usd || 0);
        const currentPaid = parseFloat(sale.amount_paid_usd || 0);
        const isCreditOrUnpaid = (sale.status === 'PENDIENTE' || sale.status === 'PARCIAL' || sale.due_date !== null || (totalUsd - currentPaid) > 0.05);
        let newStatus = sale.status;

        if (isCreditOrUnpaid) {
            const remaining = totalUsd - currentPaid;
            newStatus = remaining <= 0.05 ? 'PAGADO' : (currentPaid > 0 ? 'PARCIAL' : 'PENDIENTE');
        }

        const updated = await client.query(
            `UPDATE sales
             SET iva_retention_voucher = NULL,
                 iva_retention_date = NULL,
                 iva_retention_pct = NULL,
                 iva_retention_usd = 0,
                 iva_retention_ves = 0,
                 iva_retention_file_url = NULL,
                 iva_retention_notes = NULL,
                 status = $1
             WHERE id = $2 AND empresa_id = $3
             RETURNING id, status, amount_paid_usd, iva_retention_voucher, iva_retention_date,
                       iva_retention_pct, iva_retention_usd, iva_retention_ves, iva_retention_notes,
                       GREATEST(0, total_usd - amount_paid_usd) as remaining_balance_usd`,
            [newStatus, saleId, empresaId]
        );

        await client.query('COMMIT');
        return {
            success: true,
            message: 'Comprobante de retención desvinculado correctamente.',
            data: updated.rows[0]
        };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
};

module.exports = { createSale, getSaleById, payCredit, payAllCustomerCredits, voidSale, billDeliveryNote, registerIvaRetention, removeIvaRetention };