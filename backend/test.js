const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function run() {
    const client = await pool.connect();
    try {
        const prod = await client.query(`SELECT id, name, stock, empresa_id FROM products WHERE UPPER(name) = 'QUESO' ORDER BY id;`);
        console.table(prod.rows);

        for (const p of prod.rows) {
            const movs = await client.query(
                `SELECT id, created_at, type, quantity, reason, document_ref, new_stock
                 FROM inventory_movements
                 WHERE product_id = $1 AND empresa_id = $2
                 ORDER BY id ASC;`,
                [p.id, p.empresa_id]
            );
            console.log(`\nMovimientos QUESO (empresa ${p.empresa_id}, stock actual ${p.stock}):`);
            console.table(movs.rows);
        }
    } finally {
        client.release();
        await pool.end();
    }
}

run();