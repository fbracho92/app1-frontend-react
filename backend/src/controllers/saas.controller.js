// backend/src/controllers/saas.controller.js
const pool = require('../config/db');
const bcrypt = require('bcryptjs');

const { getRate } = require('../utils/bcvState');
const { auditLog } = require('../utils/logger');
const { generarFacturaPDF, enviarCorreoCobranza, enviarReciboPago } = require('../utils/billingCron');

// Helper: Obtiene el administrador y datos fiscales de un inquilino para correos automáticos
const getTenantAdminContact = async (empresaId) => {
    const res = await pool.query(`
        SELECT e.id, e.nombre, e.rif, e.direccion, e.telefono, e.licencia_expira_el,
               u.email AS admin_email, u.full_name AS admin_name
        FROM empresas e
        LEFT JOIN users u ON u.empresa_id = e.id
        LEFT JOIN roles r ON u.role_id = r.id
        WHERE e.id = $1 AND (r.name = 'ADMINISTRADOR' OR u.id IS NULL)
        ORDER BY u.id ASC
        LIMIT 1
    `, [empresaId]);
    return res.rows[0] || null;
};

// 🛡️ BARRERA ABSOLUTA: Solo la Empresa Matriz (BMS Digital - ID 1) Y el Usuario Creador (ID 1)
const isSuperAdmin = (req) => {
    return req.user && req.user.empresa_id === 1 && req.user.id === 1;
};

// 1. Obtener todas las empresas, estatus y telemetría operativa en vivo
const getAllTenants = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado. Exclusivo para BMS Digital.' });

    try {
        const result = await pool.query(`
            SELECT v.*, e.telefono, e.direccion, e.logo_url, e.config_fiscal,
                   (SELECT COUNT(*)::int FROM users u WHERE u.empresa_id = e.id) AS total_users,
                   (SELECT COUNT(*)::int FROM cash_registers cr WHERE cr.empresa_id = e.id AND cr.is_active = TRUE) AS total_registers,
                   (SELECT COUNT(*)::int FROM products p WHERE p.empresa_id = e.id AND p.status = 'ACTIVE') AS total_products,
                   (SELECT COUNT(*)::int FROM sales s WHERE s.empresa_id = e.id AND s.status != 'ANULADO' AND s.created_at >= NOW() - INTERVAL '30 days') AS sales_30d,
                   (SELECT COALESCE(SUM(s.total_usd), 0)::numeric(12,2) FROM sales s WHERE s.empresa_id = e.id AND s.status != 'ANULADO' AND s.created_at >= NOW() - INTERVAL '30 days') AS volume_30d_usd,
                   (SELECT MAX(s.created_at) FROM sales s WHERE s.empresa_id = e.id) AS last_sale_at
            FROM vista_empresas_estatus v
            JOIN empresas e ON v.id = e.id
            ORDER BY v.id ASC
        `);
        res.json(result.rows);
    } catch (error) {
        console.error('Error obteniendo inquilinos:', error);
        res.status(500).json({ error: 'Error obteniendo los inquilinos.' });
    }
};

// 2. Dar de alta una NUEVA EMPRESA (Inquilino)
const createTenant = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });

    const {
        nombre_empresa, rif, telefono, direccion,
        admin_username, admin_password, admin_email, meses_licencia,
        logo_url, config_fiscal
    } = req.body;

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const meses = Math.max(1, parseInt(meses_licencia, 10) || 1);

        const insertEmpresa = await client.query(`
            INSERT INTO empresas (nombre, rif, telefono, direccion, licencia_expira_el, logo_url, config_fiscal)
            VALUES ($1, $2, $3, $4, NOW() + ($5 * INTERVAL '1 month'), $6, $7)
            RETURNING id, nombre
        `, [nombre_empresa, rif, telefono, direccion, meses, logo_url || null, config_fiscal ? JSON.stringify(config_fiscal) : '{}']);

        const newEmpresaId = insertEmpresa.rows[0].id;

        const roleRes = await client.query("SELECT id FROM roles WHERE name = 'ADMINISTRADOR' LIMIT 1");
        const adminRoleId = roleRes.rows[0].id;

        const salt = await bcrypt.genSalt(10);
        const password_hash = await bcrypt.hash(admin_password, salt);

        await client.query(`
            INSERT INTO users (username, password_hash, full_name, email, role_id, empresa_id)
            VALUES ($1, $2, $3, $4, $5, $6)
        `, [admin_username, password_hash, `Admin ${nombre_empresa}`, admin_email, adminRoleId, newEmpresaId]);

        await client.query(`
            INSERT INTO cash_registers (name, serie, margin_top, is_active, empresa_id)
            VALUES ('Caja Principal', 'A', 45, true, $1) RETURNING id
        `, [newEmpresaId]);

        const secuencias = ['FACTURA', 'FORMA_LIBRE', 'NOTA_CREDITO', 'NOTA_DEBITO', 'NOTA_ENTREGA'];
        for (const tipo of secuencias) {
            const prefijo = tipo === 'FACTURA' ? 'A' : (tipo === 'FORMA_LIBRE' ? 'FL-A' : (tipo.includes('CREDITO') ? 'NC-A' : (tipo.includes('DEBITO') ? 'ND-A' : 'NE-A')));
            await client.query(`
                INSERT INTO document_sequences (document_type, prefix, current_number, is_active, empresa_id)
                VALUES ($1, $2, 0, TRUE, $3)
                ON CONFLICT (empresa_id, document_type, prefix) DO NOTHING
            `, [tipo, prefijo, newEmpresaId]);
        }

        await client.query('COMMIT');

        await auditLog(
            req.user.id,
            req.user.full_name || req.user.username || 'SuperAdmin',
            'SAAS_CREATE_TENANT',
            'SAAS_MASTER',
            `Alta de inquilino #${newEmpresaId}: ${nombre_empresa} (${rif}) - ${meses} mes(es)`,
            null,
            { empresa_id: newEmpresaId, nombre_empresa, rif, meses },
            req
        );

        res.status(201).json({ success: true, message: `Empresa ${nombre_empresa} creada con éxito y lista para operar.`, empresa_id: newEmpresaId });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Error creando inquilino:', error);
        if (error.code === '23505') return res.status(400).json({ error: 'El usuario, correo o RIF ya existe.' });
        res.status(500).json({ error: 'Error interno al aprovisionar el nuevo cliente.' });
    } finally {
        client.release();
    }
};

// 3. Renovar Licencia (Añadir tiempo de forma segura)
const renewLicense = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });
    const { id } = req.params;
    const { meses_adicionales } = req.body;

    try {
        const meses = Math.max(1, parseInt(meses_adicionales, 10) || 1);
        const result = await pool.query(`
            UPDATE empresas
            SET licencia_expira_el = CASE
                WHEN licencia_expira_el < NOW() THEN NOW() + ($1 * INTERVAL '1 month')
                ELSE licencia_expira_el + ($1 * INTERVAL '1 month')
            END,
            suspendido_manualmente = FALSE
            WHERE id = $2 RETURNING id, nombre, licencia_expira_el
        `, [meses, id]);

        if (result.rows.length === 0) return res.status(404).json({ error: 'Empresa no encontrada.' });

        await auditLog(
            req.user.id,
            req.user.full_name || req.user.username || 'SuperAdmin',
            'SAAS_RENEW_LICENSE',
            'SAAS_MASTER',
            `Renovación de licencia para ${result.rows[0].nombre} (#${id}): +${meses} mes(es)`,
            null,
            { empresa_id: id, meses, nueva_fecha: result.rows[0].licencia_expira_el },
            req
        );

        res.json({ success: true, message: 'Licencia renovada correctamente.', data: result.rows[0] });
    } catch (error) {
        console.error('Error renovando licencia:', error);
        res.status(500).json({ error: 'Error renovando licencia.' });
    }
};

// 4. El Kill-Switch (Suspender o Reactivar manualmente)
const toggleSuspension = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });
    const { id } = req.params;
    const { suspender } = req.body;

    try {
        if (parseInt(id, 10) === 1) return res.status(400).json({ error: 'No puedes suspender la cuenta maestra de BMS Digital.' });

        const result = await pool.query(`
            UPDATE empresas SET suspendido_manualmente = $1 WHERE id = $2 RETURNING nombre, suspendido_manualmente
        `, [!!suspender, id]);

        if (result.rows.length === 0) return res.status(404).json({ error: 'Empresa no encontrada.' });

        await auditLog(
            req.user.id,
            req.user.full_name || req.user.username || 'SuperAdmin',
            suspender ? 'SAAS_KILL_SWITCH_ON' : 'SAAS_KILL_SWITCH_OFF',
            'SAAS_MASTER',
            `${suspender ? 'Suspensión manual' : 'Reactivación'} de ${result.rows[0].nombre} (#${id})`,
            null,
            { empresa_id: id, suspendido: !!suspender },
            req
        );

        res.json({ success: true, message: suspender ? 'Empresa SUSPENDIDA con éxito.' : 'Empresa REACTIVADA con éxito.', data: result.rows[0] });
    } catch (error) {
        console.error('Error en Kill-Switch:', error);
        res.status(500).json({ error: 'Error al cambiar estatus de suspensión.' });
    }
};

// 5. Actualizar Empresa Existente (Merge JSONB seguro)
const updateTenant = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });
    const { id } = req.params;
    const { nombre_empresa, rif, telefono, direccion, logo_url, config_fiscal } = req.body;

    try {
        const result = await pool.query(`
            UPDATE empresas
            SET nombre = $1,
                rif = $2,
                telefono = $3,
                direccion = $4,
                logo_url = $5,
                config_fiscal = COALESCE(config_fiscal, '{}'::jsonb) || $6::jsonb
            WHERE id = $7 RETURNING *
        `, [nombre_empresa, rif, telefono, direccion, logo_url || null, config_fiscal ? JSON.stringify(config_fiscal) : '{}', id]);

        if (result.rows.length === 0) return res.status(404).json({ error: 'Empresa no encontrada.' });

        await auditLog(
            req.user.id,
            req.user.full_name || req.user.username || 'SuperAdmin',
            'SAAS_UPDATE_TENANT',
            'SAAS_MASTER',
            `Actualización de configuración para ${nombre_empresa} (#${id})`,
            null,
            { empresa_id: id, config_fiscal },
            req
        );

        res.json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('Error actualizando inquilino:', error);
        res.status(500).json({ error: 'Error actualizando empresa.' });
    }
};

// 6. Obtener todas las facturas SaaS con datos del cliente y referencia de pago
const getAllInvoices = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });

    try {
        const result = await pool.query(`
            SELECT i.*,
                   e.nombre AS empresa,
                   e.rif AS empresa_rif,
                   e.telefono AS empresa_telefono,
                   p.payment_method AS last_payment_method,
                   p.reference_number AS last_payment_reference
            FROM saas_invoices i
            JOIN empresas e ON i.empresa_id = e.id
            LEFT JOIN LATERAL (
                SELECT payment_method, reference_number
                FROM saas_payments sp
                WHERE sp.invoice_id = i.id
                ORDER BY sp.id DESC
                LIMIT 1
            ) p ON TRUE
            ORDER BY i.due_date DESC, i.id DESC
        `);
        res.json(result.rows);
    } catch (error) {
        console.error('Error obteniendo facturas SaaS:', error);
        res.status(500).json({ error: 'Error al cargar las facturas.' });
    }
};

// 7. Emitir Factura Manual desde el Panel Maestro (sin esperar al Cron)
const createManualInvoice = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });
    const { empresa_id, amount_usd, due_days } = req.body;

    try {
        const empId = parseInt(empresa_id, 10);
        const amtUsd = parseFloat(amount_usd);
        if (!empId || isNaN(amtUsd) || amtUsd <= 0) {
            return res.status(400).json({ error: 'Debe seleccionar una empresa y un monto USD válido.' });
        }

        const empCheck = await pool.query('SELECT id, nombre FROM empresas WHERE id = $1', [empId]);
        if (empCheck.rows.length === 0) return res.status(404).json({ error: 'Empresa no encontrada.' });

        const currentRate = parseFloat(getRate()) || 40;
        const amtVes = parseFloat((amtUsd * currentRate).toFixed(2));
        const days = Math.max(0, parseInt(due_days, 10) || 5);
        const controlNumber = `BMS-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;

        const insertRes = await pool.query(`
            INSERT INTO saas_invoices (empresa_id, control_number, amount_usd, amount_ves, bcv_rate, due_date, status)
            VALUES ($1, $2, $3, $4, $5, NOW() + ($6 * INTERVAL '1 day'), 'PENDIENTE')
            RETURNING *
        `, [empId, controlNumber, amtUsd.toFixed(2), amtVes.toFixed(2), currentRate.toFixed(4), days]);

        let emailSent = false;
        try {
            const tenantContact = await getTenantAdminContact(empId);
            if (tenantContact?.admin_email) {
                const tenantForPdf = { ...tenantContact, licencia_expira_el: insertRes.rows[0].due_date };
                const pdfBuffer = await generarFacturaPDF(tenantForPdf, controlNumber, amtUsd, amtVes, currentRate, days);
                await enviarCorreoCobranza(tenantForPdf, controlNumber, amtUsd, amtVes, days, pdfBuffer);
                emailSent = true;
            }
        } catch (mailErr) {
            console.error('⚠️ Factura creada pero falló el envío SMTP:', mailErr.message);
        }

        await auditLog(
            req.user.id,
            req.user.full_name || req.user.username || 'SuperAdmin',
            'SAAS_CREATE_INVOICE',
            'SAAS_MASTER',
            `Emisión manual de factura ${controlNumber} para ${empCheck.rows[0].nombre} por $${amtUsd.toFixed(2)}${emailSent ? ' (Correo + PDF enviado)' : ''}`,
            null,
            { invoice_id: insertRes.rows[0].id, empresa_id: empId, amount_usd: amtUsd, rate: currentRate, emailSent },
            req
        );

        res.status(201).json({
            success: true,
            email_sent: emailSent,
            message: emailSent ? 'Factura emitida y enviada al correo del cliente.' : 'Factura emitida (cliente sin correo o SMTP no disponible).',
            data: insertRes.rows[0]
        });
    } catch (error) {
        console.error('Error creando factura manual SaaS:', error);
        res.status(500).json({ error: 'No se pudo emitir la factura manual.' });
    }
};

// 8. Registrar Pago, Liquidar Factura (a tasa BCV real) y Extender Licencia Automáticamente
const registerPayment = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });
    const { invoiceId } = req.params;
    const { payment_method, reference_number, amount_paid_usd, notes } = req.body;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const invQuery = await client.query(`
            SELECT i.empresa_id, i.amount_usd, i.status, i.control_number, e.nombre AS empresa_nombre
            FROM saas_invoices i
            JOIN empresas e ON i.empresa_id = e.id
            WHERE i.id = $1
        `, [invoiceId]);

        if (invQuery.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Factura no encontrada.' });
        }

        const invoice = invQuery.rows[0];
        if (invoice.status === 'PAGADA') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Esta factura ya fue liquidada anteriormente.' });
        }

        const empresaId = invoice.empresa_id;
        const paidUsd = parseFloat(amount_paid_usd) || parseFloat(invoice.amount_usd);
        const currentRate = parseFloat(getRate()) || 40;
        const paidVes = parseFloat((paidUsd * currentRate).toFixed(2));

        await client.query(`
            INSERT INTO saas_payments (invoice_id, empresa_id, amount_paid_usd, amount_paid_ves, payment_method, reference_number, status, notes)
            VALUES ($1, $2, $3, $4, $5, $6, 'APROBADO', $7)
        `, [invoiceId, empresaId, paidUsd.toFixed(2), paidVes.toFixed(2), payment_method, reference_number || 'TAQUILLA', notes || '']);

        await client.query(`
            UPDATE saas_invoices SET status = 'PAGADA' WHERE id = $1
        `, [invoiceId]);

        const empUpdated = await client.query(`
            UPDATE empresas
            SET licencia_expira_el = CASE
                WHEN licencia_expira_el < NOW() THEN NOW() + INTERVAL '1 month'
                ELSE licencia_expira_el + INTERVAL '1 month'
            END,
            suspendido_manualmente = FALSE
            WHERE id = $1
            RETURNING licencia_expira_el
        `, [empresaId]);

        await client.query('COMMIT');

        // Envío automático de recibo PDF (no bloquea ni revierte el pago si falla SMTP)
        try {
            const tenantContact = await getTenantAdminContact(empresaId);
            if (tenantContact?.admin_email) {
                await enviarReciboPago(
                    tenantContact,
                    invoice.control_number,
                    paidUsd,
                    paidVes,
                    currentRate,
                    payment_method,
                    reference_number || 'TAQUILLA',
                    empUpdated.rows[0]?.licencia_expira_el
                );
            }
        } catch (mailErr) {
            console.error('⚠️ Pago registrado pero falló el envío del recibo SMTP:', mailErr.message);
        }

        await auditLog(
            req.user.id,
            req.user.full_name || req.user.username || 'SuperAdmin',
            'SAAS_REGISTER_PAYMENT',
            'SAAS_MASTER',
            `Cobro factura ${invoice.control_number} (${invoice.empresa_nombre}): $${paidUsd.toFixed(2)} vía ${payment_method} (Tasa BCV: ${currentRate.toFixed(2)})`,
            null,
            { invoice_id: invoiceId, empresa_id: empresaId, paid_usd: paidUsd, paid_ves: paidVes, payment_method, reference_number },
            req
        );

        res.json({ success: true, message: 'Pago registrado y licencia extendida con éxito.' });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Error registrando pago SaaS:', error);
        res.status(500).json({ error: 'Error interno al procesar el pago.' });
    } finally {
        client.release();
    }
};

// 9. Bitácora exclusiva de acciones del Panel Maestro SaaS
const getMasterAuditLogs = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });

    try {
        const result = await pool.query(`
            SELECT id, user_name, action, module, details, ip_address, created_at
            FROM audit_logs
            WHERE module = 'SAAS_MASTER'
            ORDER BY created_at DESC
            LIMIT 40
        `);
        res.json(result.rows);
    } catch (error) {
        console.error('Error obteniendo bitácora SaaS:', error);
        res.status(500).json({ error: 'Error al cargar la bitácora maestra.' });
    }
};

// 10. Reenviar Aviso de Cobro con PDF actualizado a tasa BCV del día
const resendInvoiceNotice = async (req, res) => {
    if (!isSuperAdmin(req)) return res.status(403).json({ error: 'Acceso denegado.' });
    const { invoiceId } = req.params;

    try {
        const invRes = await pool.query('SELECT * FROM saas_invoices WHERE id = $1', [invoiceId]);
        if (invRes.rows.length === 0) return res.status(404).json({ error: 'Factura no encontrada.' });

        const inv = invRes.rows[0];
        if (inv.status !== 'PENDIENTE') return res.status(400).json({ error: 'Solo se pueden reenviar avisos de facturas pendientes.' });

        const tenantContact = await getTenantAdminContact(inv.empresa_id);
        if (!tenantContact?.admin_email) {
            return res.status(400).json({ error: 'Este inquilino no tiene un correo de administrador registrado.' });
        }

        const currentRate = parseFloat(getRate()) || 40;
        const amtUsd = parseFloat(inv.amount_usd);
        const amtVes = parseFloat((amtUsd * currentRate).toFixed(2));
        const dias = Math.ceil((new Date(inv.due_date) - new Date()) / (1000 * 60 * 60 * 24));

        await pool.query('UPDATE saas_invoices SET amount_ves = $1, bcv_rate = $2 WHERE id = $3', [amtVes.toFixed(2), currentRate.toFixed(4), invoiceId]);

        const tenantForPdf = { ...tenantContact, licencia_expira_el: inv.due_date };
        const pdfBuffer = await generarFacturaPDF(tenantForPdf, inv.control_number, amtUsd, amtVes, currentRate, dias);
        await enviarCorreoCobranza(tenantForPdf, inv.control_number, amtUsd, amtVes, dias, pdfBuffer);

        await auditLog(
            req.user.id,
            req.user.full_name || req.user.username || 'SuperAdmin',
            'SAAS_RESEND_INVOICE',
            'SAAS_MASTER',
            `Reenvío automático de factura ${inv.control_number} a ${tenantContact.admin_email} (Tasa BCV: ${currentRate.toFixed(2)})`,
            null,
            { invoice_id: invoiceId, email: tenantContact.admin_email, rate: currentRate },
            req
        );

        res.json({ success: true, message: `Aviso enviado con PDF adjunto a ${tenantContact.admin_email}.` });
    } catch (error) {
        console.error('Error reenviando aviso de factura:', error);
        res.status(500).json({ error: 'No se pudo enviar el correo. Verifica la configuración SMTP.' });
    }
};

module.exports = {
    getAllTenants,
    createTenant,
    renewLicense,
    toggleSuspension,
    updateTenant,
    getAllInvoices,
    createManualInvoice,
    registerPayment,
    getMasterAuditLogs,
    resendInvoiceNotice
};