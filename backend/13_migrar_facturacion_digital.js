// backend/13_migrar_facturacion_digital.js
const path = require('path');
const dotenv = require('dotenv');
const { Pool } = require('pg');

// Carga backend/.env sin importar desde qué carpeta ejecutes el comando
dotenv.config({ path: path.join(__dirname, '.env') });
if (!process.env.DATABASE_URL) {
    dotenv.config({ path: path.join(__dirname, '..', '.env') });
}

if (!process.env.DATABASE_URL) {
    console.error('❌ No se encontró DATABASE_URL en backend/.env ni en .env de la raíz.');
    process.exit(1);
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

async function run() {
    const client = await pool.connect();
    try {
        console.log('🚀 Conectado a:', new URL(process.env.DATABASE_URL).host);
        console.log('🚀 Ejecutando migración de Facturación Digital (Imprenta Autorizada)...');

        await client.query('BEGIN');

        // 1. Configuración de Imprenta Digital por Inquilino (tabla real: empresas)
        await client.query(`
            ALTER TABLE empresas
            ADD COLUMN IF NOT EXISTS digital_provider VARCHAR(50) DEFAULT 'SANDBOX',
            ADD COLUMN IF NOT EXISTS digital_env VARCHAR(10) DEFAULT 'TEST',
            ADD COLUMN IF NOT EXISTS digital_api_url TEXT,
            ADD COLUMN IF NOT EXISTS digital_serie VARCHAR(20),
            ADD COLUMN IF NOT EXISTS digital_credentials_enc TEXT,
            ADD COLUMN IF NOT EXISTS digital_folios_remaining INTEGER DEFAULT 0,
            ADD COLUMN IF NOT EXISTS digital_printer_name VARCHAR(255),
            ADD COLUMN IF NOT EXISTS digital_printer_rif VARCHAR(30),
            ADD COLUMN IF NOT EXISTS digital_printer_providence VARCHAR(100),
            ADD COLUMN IF NOT EXISTS digital_last_check_at TIMESTAMP;
        `);

        // 2. Respaldo del Documento Digital Emitido en la tabla sales
        await client.query(`
            ALTER TABLE sales
            ADD COLUMN IF NOT EXISTS digital_uuid VARCHAR(100),
            ADD COLUMN IF NOT EXISTS digital_pdf_url TEXT,
            ADD COLUMN IF NOT EXISTS digital_provider_used VARCHAR(50);
        `);

        // 3. Correo electrónico en customers (requerido por Imprentas Digitales SENIAT)
        await client.query(`
            ALTER TABLE customers
            ADD COLUMN IF NOT EXISTS email VARCHAR(150);
        `);

        // 4. Índices multi-tenant para consultas rápidas
        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_empresas_digital_provider
            ON empresas (id, digital_provider);
        `);

        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_sales_digital_uuid
            ON sales (empresa_id, digital_uuid)
            WHERE digital_uuid IS NOT NULL;
        `);

        await client.query('COMMIT');

        // 5. Verificación de columnas creadas
        const check = await client.query(`
            SELECT table_name, column_name, data_type, column_default
            FROM information_schema.columns
            WHERE (table_name = 'empresas' AND column_name LIKE 'digital_%')
               OR (table_name = 'sales' AND column_name LIKE 'digital_%')
               OR (table_name = 'customers' AND column_name = 'email')
            ORDER BY table_name, column_name;
        `);

        console.log('✅ Migración completada. Columnas verificadas:');
        console.table(check.rows);

        // 6. Auditoría de solo lectura: inquilinos actuales y su modo digital por defecto
        const audit = await client.query(`
            SELECT id, nombre, digital_provider, digital_env, digital_folios_remaining
            FROM empresas
            ORDER BY id ASC;
        `);

        console.log(`ℹ️ Total de inquilinos en empresas: ${audit.rows.length}`);
        if (audit.rows.length > 0) {
            console.table(audit.rows);
        }
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('❌ Error en migración:', err.message);
    } finally {
        client.release();
        await pool.end();
    }
}

run();