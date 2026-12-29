// backend/src/controllers/system.controller.js
const pool = require('../config/db');
const { encryptJSON } = require('../utils/cryptoHelper');
const { getTenantDigitalConfig } = require('../utils/digitalInvoicingConfig');
const { getAdapter } = require('../services/digitalInvoicing');

// 🛡️ UTILIDAD DE BLINDAJE: Sanitización estricta UTF-8 
// Elimina caracteres invisibles que causan errores de "Correlativos No Visibles"
const sanitizeText = (text) => {
    if (!text) return '';
    return text.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/\s+/g, ' ');
};

// 🔄 ACTUALIZADO: Obtener secuencias de todas las estaciones (ahora agrupado por prefijo/serie)
const getSequences = async (req, res) => {
    try {
        // 🚨 SAAS: Extraemos la empresa logueada
        const empresaId = req.user.empresa_id;
        
        // 🚨 SAAS: Filtramos las secuencias por empresa_id y ordenamos por prefijo
        const query = 'SELECT * FROM document_sequences WHERE empresa_id = $1 ORDER BY prefix ASC, id ASC';
        const result = await pool.query(query, [empresaId]);
        res.status(200).json(result.rows);
    } catch (error) {
        console.error('❌ Error obteniendo secuencias globales:', error);
        res.status(500).json({ error: 'Error interno del servidor al obtener el maestro de secuencias.' });
    }
};

// 🛡️ BLINDADO SENIAT (Prov. 0071): Edición de Secuencias por ID con bloqueo anti-retroceso
const updateSequence = async (req, res) => {
    const { id, document_type, prefix, current_number, is_locked, modified_by, admin_user_id } = req.body;

    if (!id && (!document_type || !prefix)) {
        return res.status(400).json({ error: 'Parámetros insuficientes para identificar el correlativo.' });
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const empresaId = req.user.empresa_id; // 🚨 SAAS

        // 1. Buscar secuencia actual validando pertenencia a la empresa
        const existingRes = id
            ? await client.query('SELECT * FROM document_sequences WHERE id = $1 AND empresa_id = $2 LIMIT 1', [id, empresaId])
            : await client.query('SELECT * FROM document_sequences WHERE document_type = $1 AND prefix = $2 AND empresa_id = $3 LIMIT 1', [document_type, prefix, empresaId]);

        if (existingRes.rows.length === 0) {
            throw new Error('La secuencia solicitada no existe para esta empresa.');
        }

        const existing = existingRes.rows[0];
        const cleanPrefix = prefix !== undefined ? sanitizeText(prefix).toUpperCase() : existing.prefix;
        const parsedNumber = current_number !== undefined && current_number !== null && current_number !== ''
            ? parseInt(current_number, 10)
            : null;

        if (parsedNumber !== null && (isNaN(parsedNumber) || parsedNumber < 0)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'El número de correlativo debe ser un entero válido mayor o igual a 0.' });
        }

        // 🛡️ PROV. 0071: Prohibido retroceder un correlativo ya emitido
        if (parsedNumber !== null && parsedNumber < parseInt(existing.current_number || 0, 10)) {
            await client.query('ROLLBACK');
            return res.status(400).json({
                error: `Normativa SENIAT (Prov. 0071): No puedes retroceder el correlativo por debajo del último número registrado (${existing.current_number}).`
            });
        }

        const result = await client.query(`
            UPDATE document_sequences
            SET
                prefix = COALESCE($1, prefix),
                current_number = COALESCE($2, current_number),
                is_locked = COALESCE($3, is_locked),
                last_modified_by = COALESCE($4, last_modified_by),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $5 AND empresa_id = $6
            RETURNING *
        `, [
            cleanPrefix,
            parsedNumber,
            is_locked !== undefined && is_locked !== null ? is_locked : null,
            modified_by || 'Admin Principal',
            existing.id,
            empresaId
        ]);

        // 🧾 Trazabilidad Fiscal Inalterable (Antes y Después)
        await client.query(`
            INSERT INTO audit_logs (user_id, user_name, action, module, details, new_values, created_at, empresa_id)
            VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
        `, [
            admin_user_id || req.user.id || 1,
            modified_by || req.user.username || 'SISTEMA',
            'UPDATE_SEQUENCE',
            'ADMINISTRACION',
            `Secuencia ${existing.document_type}: ${existing.prefix} #${existing.current_number} -> ${result.rows[0].prefix} #${result.rows[0].current_number}`,
            JSON.stringify({ anterior: existing, nuevo: result.rows[0] }),
            empresaId
        ]);

        await client.query('COMMIT');

        res.status(200).json({
            success: true,
            message: `Secuencia fiscal blindada y actualizada con éxito para la Serie ${result.rows[0].prefix}.`,
            data: result.rows[0]
        });
    } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') {
            return res.status(409).json({ error: 'Ya existe otra secuencia en tu empresa con ese mismo prefijo.' });
        }
        console.error('❌ Error crítico actualizando secuencia fiscal:', error);
        res.status(error.message.includes('no existe') ? 404 : 500).json({
            error: error.message.includes('no existe') ? error.message : 'Error interno de base de datos al asegurar la secuencia.'
        });
    } finally {
        client.release();
    }
};

// ⚙️ [INTACTO 100%] Controlador AUTO-SANABLE (Sin depender de la columna ID)
// 🚨 SAAS: Esta tabla NO lleva empresa_id porque maneja configuraciones globales
const updateSettings = async (req, res) => {
    try {
        const { forma_libre_serie, forma_libre_margin_top } = req.body;

        await pool.query(`
            CREATE TABLE IF NOT EXISTS system_settings (
                forma_libre_serie VARCHAR(50) DEFAULT 'SERIE - A',
                forma_libre_margin_top INTEGER DEFAULT 45,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        await pool.query(`
            ALTER TABLE system_settings 
            ADD COLUMN IF NOT EXISTS forma_libre_serie VARCHAR(50) DEFAULT 'SERIE - A',
            ADD COLUMN IF NOT EXISTS forma_libre_margin_top INTEGER DEFAULT 45,
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
        `);

        const check = await pool.query('SELECT * FROM system_settings LIMIT 1');
        
        if (check.rows.length === 0) {
            await pool.query(`
                INSERT INTO system_settings (forma_libre_serie, forma_libre_margin_top) 
                VALUES ('SERIE - A', 45)
            `);
        }

        const result = await pool.query(`
            UPDATE system_settings 
            SET forma_libre_serie = COALESCE($1, forma_libre_serie),
                forma_libre_margin_top = COALESCE($2, forma_libre_margin_top),
                updated_at = CURRENT_TIMESTAMP
            RETURNING *
        `, [forma_libre_serie, forma_libre_margin_top]);

        res.json({ success: true, message: "Configuración actualizada de forma blindada", data: result.rows[0] });
    } catch (error) {
        console.error('❌ Error guardando configuraciones:', error);
        res.status(500).json({ error: error.message });
    }
};

// ⚙️ [INTACTO 100%] Controlador para LEER configuraciones al abrir la pantalla
const getSettings = async (req, res) => {
    try {
        const check = await pool.query(`
            SELECT EXISTS (
                SELECT FROM information_schema.tables 
                WHERE table_schema = 'public' AND table_name = 'system_settings'
            );
        `);
        
        if (!check.rows[0].exists) {
            return res.json({ forma_libre_serie: 'SERIE - A', forma_libre_margin_top: 45 });
        }

        const result = await pool.query('SELECT * FROM system_settings LIMIT 1');
        res.json(result.rows.length > 0 ? result.rows[0] : { forma_libre_serie: 'SERIE - A', forma_libre_margin_top: 45 });
    } catch (error) {
        console.error('❌ Error leyendo configuraciones:', error);
        res.json({ forma_libre_serie: 'SERIE - A', forma_libre_margin_top: 45 }); 
    }
};

// 🖥️ [INTACTO 100%] MULTI-CAJA: Obtener todas las estaciones
const getRegisters = async (req, res) => {
    try {
        // 🚨 SAAS: Extraemos la empresa logueada
        const empresaId = req.user.empresa_id;

        // 🚨 SAAS: Filtramos cr.empresa_id y cs.empresa_id
        const result = await pool.query(`
            SELECT 
                cr.*,
                cs.status AS shift_status,
                u.full_name AS occupant_name,
                u.id AS occupant_id
            FROM cash_registers cr
            LEFT JOIN cash_shifts cs ON cr.id = cs.register_id AND cs.status = 'ABIERTA' AND cs.empresa_id = $1
            LEFT JOIN users u ON cs.user_id = u.id
            WHERE cr.empresa_id = $1
            ORDER BY cr.id ASC
        `, [empresaId]);
        res.status(200).json(result.rows);
    } catch (error) {
        console.error('❌ Error obteniendo cajas:', error);
        res.status(500).json({ error: 'Error obteniendo cajas registradoras.' });
    }
};

// 🖥️ [INTACTO 100%] MULTI-CAJA: Actualizar Serie y Calce de una estación específica
const updateRegister = async (req, res) => {
    const { id } = req.params;
    const { serie, margin_top } = req.body;
    
    try {
        const empresaId = req.user.empresa_id; // 🚨 SAAS

        // 🚨 SAAS: Agregamos empresa_id = $4 para seguridad
        const result = await pool.query(`
            UPDATE cash_registers 
            SET 
                serie = COALESCE($1, serie),
                margin_top = COALESCE($2, margin_top)
            WHERE id = $3 AND empresa_id = $4
            RETURNING *
        `, [
            serie !== undefined ? sanitizeText(serie).toUpperCase() : null, 
            margin_top, 
            id,
            empresaId
        ]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Estación no encontrada en su empresa.' });
        }

        res.status(200).json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('❌ Error actualizando caja:', error);
        res.status(500).json({ error: 'Error interno al actualizar la estación.' });
    }
};

// 🛡️ BLINDADO MULTI-CAJA: Crear estación y asociar secuencias de forma segura
const createRegister = async (req, res) => {
    const { name, serie, margin_top, admin_user_id, admin_user_name } = req.body;
    
    const client = await pool.connect();

    try {
        await client.query('BEGIN'); // Transacción segura iniciada
        
        const empresaId = req.user.empresa_id; // 🚨 SAAS

        // Sanitización para evitar colisiones y caracteres inválidos
        const safeName = sanitizeText(name) || 'Nueva Caja';
        const safeSerie = sanitizeText(serie).toUpperCase() || 'B';
        const safeMarginTop = parseInt(margin_top) || 45;

        // 1. Creamos la nueva Caja
        const newReg = await client.query(`
            INSERT INTO cash_registers (name, serie, margin_top, is_active, created_at, empresa_id)
            VALUES ($1, $2, $3, true, NOW(), $4)
            RETURNING *
        `, [safeName, safeSerie, safeMarginTop, empresaId]);

        const newCajaId = newReg.rows[0].id;
        const newCajaSerie = newReg.rows[0].serie;

        // 2. Asignamos secuencias vírgenes vinculadas a la estación y a la empresa
        const defaultSequences = [
            { type: 'FACTURA', prefix: `FL-${newCajaSerie}` },
            { type: 'NOTA_CREDITO', prefix: `NC-${newCajaSerie}` },
            { type: 'NOTA_ENTREGA', prefix: `NE-${newCajaSerie}` },
            { type: 'TICKET', prefix: `T-${newCajaSerie}` }
        ];

        for (const seq of defaultSequences) {
            await client.query(`
                INSERT INTO document_sequences (document_type, prefix, current_number, is_active, is_locked, empresa_id, register_id)
                VALUES ($1, $2, 0, true, true, $3, $4)
                ON CONFLICT (empresa_id, document_type, prefix) DO NOTHING
            `, [seq.type, seq.prefix, empresaId, newCajaId]);
        }

        // 3. Auditoría de creación de caja
        await client.query(`
            INSERT INTO audit_logs (user_id, user_name, action, module, details, new_values, created_at, empresa_id)
            VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
        `, [
            admin_user_id || 1, 
            admin_user_name || 'Admin Principal',
            'CREATE_REGISTER',
            'ADMINISTRACION',
            `Creación de estación POS: ${safeName} (Serie ${newCajaSerie})`,
            JSON.stringify(newReg.rows[0]),
            empresaId
        ]);

        await client.query('COMMIT'); 
        res.status(201).json({ success: true, data: newReg.rows[0] });
    } catch (error) {
        await client.query('ROLLBACK'); 
        console.error('❌ Error creando caja:', error);
        res.status(500).json({ error: 'Error interno al crear la estación y sus secuencias.' });
    } finally {
        client.release();
    }
};

// 🏢 BLINDADO SENIAT: Actualiza identidad comercial y fiscal (RIF y Razón Social inmutables por Prov. 0071)
const updateTenantSettings = async (req, res) => {
    const client = await pool.connect();
    try {
        const empresaId = req.user.empresa_id;
        const {
            tradeName,
            companyPhone,
            companyAddress,
            logoUrl,
            configFiscal
        } = req.body;

        const cleanAddress = sanitizeText(companyAddress);
        if (!cleanAddress) {
            return res.status(400).json({ error: 'La Dirección Fiscal Completa es obligatoria según Providencia 0071.' });
        }

        // 🛡️ Validar alícuotas legales vigentes en Venezuela
        let safeFiscal = null;
        if (configFiscal && typeof configFiscal === 'object') {
            const validModes = ['FORMA_LIBRE', 'FISCAL_PRINTER', 'ELECTRONIC'];
            const validIvaRates = [0, 0.08, 0.16, 0.31];
            const parsedIva = Number(configFiscal.defaultTaxRate);
            const parsedIgtf = Number(configFiscal.igtfRate);

            safeFiscal = {
                ...configFiscal,
                invoiceMode: validModes.includes(configFiscal.invoiceMode) ? configFiscal.invoiceMode : 'FORMA_LIBRE',
                taxName: sanitizeText(configFiscal.taxName || 'IVA').toUpperCase() || 'IVA',
                defaultTaxRate: validIvaRates.includes(parsedIva) ? parsedIva : 0.16,
                igtfRate: parsedIgtf === 0.03 ? 0.03 : 0
            };
        }

        await client.query('BEGIN');

        // 🚨 BLINDAJE SAAS + PROV. 0071: NO se modifican 'nombre' ni 'rif' desde el panel cliente
        const result = await client.query(`
            UPDATE empresas
            SET nombre_fantasia = COALESCE($1, nombre_fantasia),
                telefono = COALESCE($2, telefono),
                direccion = COALESCE($3, direccion),
                logo_url = $4,
                config_fiscal = COALESCE($5, config_fiscal)
            WHERE id = $6
            RETURNING *
        `, [
            sanitizeText(tradeName) || null,
            sanitizeText(companyPhone) || null,
            cleanAddress,
            logoUrl ? logoUrl.trim() : null,
            safeFiscal ? JSON.stringify(safeFiscal) : null,
            empresaId
        ]);

        await client.query(`
            INSERT INTO audit_logs (user_id, user_name, action, module, details, new_values, created_at, empresa_id)
            VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
        `, [
            req.user.id || 1,
            req.user.username || 'ADMIN',
            'UPDATE_TENANT_SETTINGS',
            'ADMINISTRACION',
            `Actualizó configuración fiscal (${safeFiscal?.invoiceMode || 'SIN CAMBIO'}, IVA ${(safeFiscal?.defaultTaxRate ?? 0.16) * 100}%, IGTF ${(safeFiscal?.igtfRate ?? 0) * 100}%)`,
            JSON.stringify({ tradeName, companyPhone, companyAddress: cleanAddress, configFiscal: safeFiscal }),
            empresaId
        ]);

        await client.query('COMMIT');

        res.status(200).json({
            success: true,
            message: 'Configuración guardada exitosamente',
            data: result.rows[0]
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('❌ Error actualizando settings de empresa:', error);
        res.status(500).json({ error: 'Error interno al actualizar la configuración.' });
    } finally {
        client.release();
    }
};

// 🌐 [NUEVO] Leer configuración digital del inquilino (NUNCA devuelve la clave en texto plano)
const getDigitalConfig = async (req, res) => {
    try {
        const empresaId = req.user.empresa_id;
        const config = await getTenantDigitalConfig(pool, empresaId);

        res.status(200).json({
            success: true,
            data: {
                provider: config.provider,
                env: config.env,
                apiUrl: config.apiUrl || '',
                serie: config.serie || 'A',
                hasCredentials: Boolean(config.credentials && (config.credentials.usuario || config.credentials.apiKey)),
                usuarioMask: config.credentials?.usuario
                    ? `${String(config.credentials.usuario).slice(0, 3)}***`
                    : '',
                foliosRemaining: config.foliosRemaining,
                printerName: config.printerName || '',
                printerRif: config.printerRif || '',
                providence: config.providence || '',
                lastCheckAt: config.lastCheckAt
            }
        });
    } catch (error) {
        console.error('❌ Error leyendo config digital:', error);
        res.status(500).json({ error: 'Error al leer la configuración de imprenta digital.' });
    }
};

// 🌐 [NUEVO] Guardar configuración digital cifrada (AES-256-GCM) por empresa_id
const updateDigitalConfig = async (req, res) => {
    const client = await pool.connect();
    try {
        const empresaId = req.user.empresa_id;
        const {
            provider,
            env,
            apiUrl,
            serie,
            usuario,
            password,
            apiKey
        } = req.body;

        const validProviders = ['SANDBOX', 'THE_FACTORY_HKA', 'CUSTOM_REST'];
        const safeProvider = validProviders.includes(String(provider || '').toUpperCase())
            ? String(provider).toUpperCase()
            : 'SANDBOX';
        const safeEnv = String(env || 'TEST').toUpperCase() === 'PROD' ? 'PROD' : 'TEST';
        const safeSerie = sanitizeText(serie || 'A').toUpperCase() || 'A';
        const safeApiUrl = apiUrl ? String(apiUrl).trim() : null;

        await client.query('BEGIN');

        // Leer credenciales actuales por si el admin solo actualiza URL/serie y deja password vacío
        const currentRes = await client.query(
            'SELECT digital_credentials_enc FROM empresas WHERE id = $1 LIMIT 1',
            [empresaId]
        );
        let newCredentialsEnc = currentRes.rows[0]?.digital_credentials_enc || null;

        if (usuario || password || apiKey) {
            const payload = {
                usuario: usuario ? String(usuario).trim() : '',
                password: password ? String(password).trim() : '',
                apiKey: apiKey ? String(apiKey).trim() : ''
            };
            newCredentialsEnc = encryptJSON(payload);
        }

        const result = await client.query(`
            UPDATE empresas
            SET digital_provider = $1,
                digital_env = $2,
                digital_api_url = $3,
                digital_serie = $4,
                digital_credentials_enc = $5
            WHERE id = $6
            RETURNING id, digital_provider, digital_env, digital_api_url, digital_serie, digital_folios_remaining,
                      digital_printer_name, digital_printer_rif, digital_printer_providence, digital_last_check_at
        `, [safeProvider, safeEnv, safeApiUrl, safeSerie, newCredentialsEnc, empresaId]);

        await client.query(`
            INSERT INTO audit_logs (user_id, user_name, action, module, details, new_values, created_at, empresa_id)
            VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
        `, [
            req.user.id || 1,
            req.user.username || 'ADMIN',
            'UPDATE_DIGITAL_CONFIG',
            'ADMINISTRACION',
            `Actualizó imprenta digital: ${safeProvider} (${safeEnv}, Serie ${safeSerie})`,
            JSON.stringify({ provider: safeProvider, env: safeEnv, serie: safeSerie, apiUrl: safeApiUrl }),
            empresaId
        ]);

        await client.query('COMMIT');
        res.status(200).json({ success: true, message: 'Configuración digital guardada de forma segura.', data: result.rows[0] });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('❌ Error guardando config digital:', error);
        res.status(500).json({ error: 'Error al guardar la configuración de imprenta digital.' });
    } finally {
        client.release();
    }
};

// 🌐 [NUEVO] Probar conexión en vivo contra la imprenta digital del inquilino
const testDigitalConnection = async (req, res) => {
    try {
        const empresaId = req.user.empresa_id;
        const storedConfig = await getTenantDigitalConfig(pool, empresaId);

        // Permite probar tanto con credenciales ya guardadas como con las recién escritas en el formulario
        const body = req.body || {};
        const provider = body.provider || storedConfig.provider || 'SANDBOX';
        const env = body.env || storedConfig.env || 'TEST';
        const testConfig = {
            ...storedConfig,
            provider,
            env,
            apiUrl: body.apiUrl || storedConfig.apiUrl,
            serie: body.serie || storedConfig.serie,
            credentials: (body.usuario || body.password || body.apiKey)
                ? {
                    usuario: body.usuario || storedConfig.credentials?.usuario || '',
                    password: body.password || storedConfig.credentials?.password || '',
                    apiKey: body.apiKey || storedConfig.credentials?.apiKey || ''
                }
                : storedConfig.credentials
        };

        const adapter = getAdapter(provider);
        const testRes = await adapter.testConnection(testConfig);

        // Actualizar caché de folios y datos de imprenta si la prueba fue exitosa
        if (testRes?.ok) {
            await pool.query(`
                UPDATE empresas
                SET digital_folios_remaining = COALESCE($1, digital_folios_remaining),
                    digital_printer_name = COALESCE($2, digital_printer_name),
                    digital_printer_rif = COALESCE($3, digital_printer_rif),
                    digital_printer_providence = COALESCE($4, digital_printer_providence),
                    digital_last_check_at = NOW()
                WHERE id = $5
            `, [
                testRes.foliosRemaining ?? null,
                testRes.printerName ?? null,
                testRes.printerRif ?? null,
                testRes.providence ?? null,
                empresaId
            ]);
        }

        res.status(200).json({ success: true, data: testRes });
    } catch (error) {
        console.error('❌ Error probando conexión digital:', error.message);
        res.status(400).json({
            success: false,
            error: error.response?.data?.mensaje || error.message || 'No se pudo conectar con la imprenta digital.'
        });
    }
};

module.exports = {
    getSequences,
    updateSequence,
    updateSettings,
    getSettings,
    getRegisters,   
    updateRegister,   
    createRegister,
    updateTenantSettings,
	getDigitalConfig,
    updateDigitalConfig,
    testDigitalConnection
};