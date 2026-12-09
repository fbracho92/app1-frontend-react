// 10_db_email_opcional_users.js
// Migración segura: permite correo opcional (NULL) para cajeros y supervisores

const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL
});

(async () => {
    const client = await pool.connect();
    try {
        console.log('🔄 Iniciando actualización de columna email en tabla users...');
        await client.query('BEGIN');

        // 1. Permitir valores NULL en email (no borra ni altera registros existentes)
        await client.query(`
            ALTER TABLE users
            ALTER COLUMN email DROP NOT NULL;
        `);

        // 2. Limpieza preventiva: si existiera algún correo guardado como texto vacío '', pasarlo a NULL
        const cleaned = await client.query(`
            UPDATE users
            SET email = NULL
            WHERE email IS NOT NULL AND TRIM(email) = '';
        `);

        await client.query('COMMIT');
        console.log('✅ Columna "email" actualizada: ahora acepta NULL correctamente.');
        if (cleaned.rowCount > 0) {
            console.log(`🧹 Se normalizaron ${cleaned.rowCount} registro(s) con correo vacío a NULL.`);
        }
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('❌ Error al actualizar la tabla users:', err.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
})();