const { Pool } = require('pg');
require('dotenv').config();

// Conexión dinámica usando las variables de entorno locales del servidor (.env)
const pool = new Pool({
    connectionString: process.env.DATABASE_URL
});

async function corregirVentasDemo() {
    const client = await pool.connect();

    try {
        console.clear();
        console.log('📡 Conectando para corregir las ventas #117 y #119 (empresa_id = 1)...\n');

        await client.query('BEGIN');

        // 1. Mostrar estado ACTUAL antes de modificar
        const antes = await client.query(`
            SELECT id, empresa_id, invoice_type, status,
                   control_number, fiscal_invoice_number, fiscal_control_number,
                   credit_note_number, credit_note_control
            FROM sales
            WHERE empresa_id = 1
              AND (
                  control_number IN ('T-A00000029', 'T-A00000031')
                  OR fiscal_control_number IN ('T-A00000029', 'T-A00000031')
                  OR credit_note_number = 'NC-null'
              )
            ORDER BY id ASC;
        `);

        if (antes.rows.length === 0) {
            console.log('ℹ️ No se encontraron registros pendientes por corregir (T-A00000029 / T-A00000031 / NC-null).');
            await client.query('ROLLBACK');
            return;
        }

        console.log('📋 ESTADO ACTUAL (ANTES):');
        console.table(antes.rows);

        // 2. Corregir venta #117 (T-A00000029 / NC-null -> NC-T-A00000029)
        const res117 = await client.query(`
            UPDATE sales
            SET fiscal_invoice_number = COALESCE(NULLIF(fiscal_invoice_number, ''), control_number, 'T-A00000029'),
                fiscal_control_number = COALESCE(NULLIF(fiscal_control_number, ''), control_number, 'T-A00000029'),
                credit_note_number = CASE
                    WHEN credit_note_number = 'NC-null' OR (status = 'ANULADO' AND credit_note_number IS NULL)
                    THEN 'NC-' || COALESCE(NULLIF(control_number, ''), 'T-A00000029')
                    ELSE credit_note_number
                END,
                credit_note_control = CASE
                    WHEN status = 'ANULADO' AND (credit_note_control IS NULL OR credit_note_control = '' OR credit_note_control = 'S/A')
                    THEN COALESCE(NULLIF(fiscal_control_number, ''), NULLIF(control_number, ''), 'T-A00000029')
                    ELSE credit_note_control
                END
            WHERE empresa_id = 1
              AND (control_number = 'T-A00000029' OR credit_note_number = 'NC-null')
            RETURNING id, control_number, fiscal_invoice_number, fiscal_control_number, credit_note_number, credit_note_control, status;
        `);

        // 3. Corregir venta #119 (T-A00000031)
        const res119 = await client.query(`
            UPDATE sales
            SET fiscal_invoice_number = COALESCE(NULLIF(fiscal_invoice_number, ''), control_number, 'T-A00000031'),
                fiscal_control_number = COALESCE(NULLIF(fiscal_control_number, ''), control_number, 'T-A00000031'),
                credit_note_number = CASE
                    WHEN credit_note_number = 'NC-null'
                    THEN 'NC-' || COALESCE(NULLIF(control_number, ''), 'T-A00000031')
                    ELSE credit_note_number
                END,
                credit_note_control = CASE
                    WHEN status = 'ANULADO' AND (credit_note_control IS NULL OR credit_note_control = '' OR credit_note_control = 'S/A')
                    THEN COALESCE(NULLIF(fiscal_control_number, ''), NULLIF(control_number, ''), 'T-A00000031')
                    ELSE credit_note_control
                END
            WHERE empresa_id = 1
              AND control_number = 'T-A00000031'
            RETURNING id, control_number, fiscal_invoice_number, fiscal_control_number, credit_note_number, credit_note_control, status;
        `);

        await client.query('COMMIT');

        console.log('\n✅ ESTADO CORREGIDO (DESPUÉS):');
        const despues = [...res117.rows, ...res119.rows];
        console.table(despues);
        console.log(`\n🎉 Total de registros actualizados: ${despues.length}`);

    } catch (err) {
        await client.query('ROLLBACK');
        console.error('❌ Error al corregir las ventas (se hizo ROLLBACK):', err);
    } finally {
        client.release();
        await pool.end();
        console.log('\n🏁 Proceso finalizado.');
    }
}

corregirVentasDemo();