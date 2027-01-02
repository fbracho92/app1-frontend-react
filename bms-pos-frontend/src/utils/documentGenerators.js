import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import Swal from 'sweetalert2';
import { formatBs, formatUSD } from './formatters';
import { tenantConfig } from '../config/tenantConfig'; // <-- INYECCIÃ“N DE MARCA BLANCA

// ??? HELPER UX PRO: Sanitizaci¨®n extrema anti-mojibake para jsPDF
const sanitizePDF = (text) => {
    if (!text) return '';
    return text.toString()
        .normalize("NFD") // Separa las letras de los acentos
        .replace(/[\u0300-\u036f]/g, "") // Borra los acentos puros (Ej: ¨¦ -> e)
        .replace(/[^a-zA-Z0-9\s.,()\-:;/%&#]/g, "") // Destruye CUALQUIER s¨ªmbolo corrupto o "basura"
        .replace(/\s+/g, " ") // Normaliza espacios dobles
        .trim();
};

// --- FUNCI¨®N: IMPRIMIR REPORTE KARDEX (ADAPTADO A MARCA BLANCA, UX PRO Y LEGAL VZLA) ---
export const printKardexReport = (kardexProduct, kardexHistory, bcvRate, userIdentity = null) => {
    if (!kardexProduct || kardexHistory.length === 0) return Swal.fire('Error', 'No hay datos para exportar', 'warning');

    // ?? ORDEN CRONOL¨®GICO LEGAL (Art. 177 ISLR): Invertimos el historial para que vaya del m¨¢s antiguo al m¨¢s reciente
    // Creamos una copia para no mutar el array original del componente
    const sortedHistory = [...kardexHistory].reverse();

    // ?? FASE MARCA BLANCA: Fusionamos identidad corporativa del inquilino activo
    const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;
    const finalCompanyName = brand.companyName || brand.tradeName || tenantConfig.companyName;
    const finalCompanyDocument = brand.companyDocument || tenantConfig.companyDocument;

    const doc = new jsPDF('l', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.width;

    // --- PALETA ---
    const colors = {
        header: [30, 41, 59],    // Slate 800
        green: [22, 163, 74],    // Green 600
        red: [220, 38, 38],      // Red 600
        blue: [37, 99, 235]      // Blue 600
    };

    // ?? FORMATEADOR INTELIGENTE DE CANTIDADES
    const formatQuantity = (val) => {
        const num = parseFloat(val);
        return isNaN(num) ? '0' : num.toString();
    };

    // ?? FIX ENCODING: Textos sanitizados sin acentos
    // 1. ENCABEZADO FISCAL
    doc.setFillColor(...colors.header);
    doc.rect(0, 0, pageWidth, 30, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text("KARDEX DE INVENTARIO VALORIZADO", 14, 12);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    // ?? CUMPLIMIENTO BIMONETARIO EXPL¨ªCITO
    doc.text(`CONTROL DE MOVIMIENTOS Y EXISTENCIAS (EXPRESADO EN Bs Y DIVISA REFERENCIAL)`, 14, 18);

    // Sanitizar Raz¨®n Social
    const safeName = finalCompanyName.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    // Datos de la Empresa y Tasa (DIN¨¢MICO)
    doc.setFontSize(9);
    doc.text(`RIF: ${finalCompanyDocument}`, pageWidth - 14, 10, { align: 'right' });
    doc.text(`Razon Social: ${safeName}`, pageWidth - 14, 15, { align: 'right' });
    doc.text(`Emision: ${new Date().toLocaleString('es-VE')}`, pageWidth - 14, 20, { align: 'right' });
    doc.text(`Tasa de Cambio Base: Bs ${formatBs(bcvRate)}`, pageWidth - 14, 25, { align: 'right' });

    // 2. DATOS DEL PRODUCTO
    doc.setTextColor(0, 0, 0);
    doc.setDrawColor(200, 200, 200);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(14, 35, pageWidth - 28, 20, 2, 2, 'FD');

    // Sanitizar nombre de producto
    const cleanProductName = kardexProduct.name ? kardexProduct.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase() : 'N/A';
    const cleanCategory = kardexProduct.category ? kardexProduct.category.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : 'General';

    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(`PRODUCTO: ${cleanProductName}`, 20, 42);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`CODIGO: ${kardexProduct.barcode || 'S/C'}`, 20, 48);
    doc.text(`CATEGORIA: ${cleanCategory}`, 20, 52);

    const stockActual = parseFloat(kardexProduct.stock) || 0;
    const costoUnitRef = parseFloat(kardexProduct.price_usd);
    const costoUnitBs = costoUnitRef * bcvRate;
    const valorTotalBs = stockActual * costoUnitBs;

    // ?? UX PRO: Extracci¨®n y normalizaci¨®n de la unidad de medida real
    let unitDisplay = (kardexProduct.unit_measure || 'UND').toUpperCase().trim();
    if (unitDisplay === 'KILO' || unitDisplay === 'KILOGRAMO') unitDisplay = 'KG';
    else if (unitDisplay === 'LITRO') unitDisplay = 'LT';
    else if (unitDisplay === 'UNIDAD') unitDisplay = 'UND';

    doc.text(`EXISTENCIA: ${formatQuantity(stockActual)} ${unitDisplay}`, 120, 48);
    doc.text(`COSTO UNITARIO: Bs ${formatBs(costoUnitBs)}`, 120, 52);

    doc.setFont('helvetica', 'bold');
    doc.text(`VALOR TOTAL (Bs): Bs ${formatBs(valorTotalBs)}`, 200, 48);

    doc.setTextColor(...colors.blue);
    doc.setFontSize(8);
    doc.text(`(Ref. Total: $${formatUSD(stockActual * costoUnitRef)})`, 200, 52);
    doc.setTextColor(0, 0, 0);

    // 3. TABLA ANAL¨ªTICA (Consumiendo el array invertido: sortedHistory)
    autoTable(doc, {
        startY: 60,
        head: [[
            'FECHA', 'DOC. REF', 'CONCEPTO',
            'TIPO', 'CANT',
            `COSTO UNIT (Bs)`, `TOTAL OP (Bs)`,
            `TOTAL OP (Ref)`,
            'SALDO'
        ]],
        body: sortedHistory.map(mov => {
            let costRef = parseFloat(mov.cost_usd);
            if (isNaN(costRef) || costRef === 0) {
                costRef = parseFloat(kardexProduct.price_usd) || 0;
            }

            const movQty = parseFloat(mov.quantity) || 0;
            const newStock = parseFloat(mov.new_stock) || 0;

            const costBs = costRef * bcvRate;
            const totalRef = costRef * movQty;
            const totalBs = totalRef * bcvRate;

            // Limpiar concepto para evitar caracteres raros
            const cleanReason = mov.reason ? mov.reason.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/_/g, ' ') : 'MOVIMIENTO';

            return [
                new Date(mov.created_at).toLocaleDateString('es-VE'),
                mov.document_ref || '-',
                cleanReason,
                mov.type === 'IN' ? 'ENTRADA' : 'SALIDA',
                formatQuantity(movQty),
                formatBs(costBs),
                formatBs(totalBs),
                formatUSD(totalRef),
                formatQuantity(newStock)
            ];
        }),
        styles: { fontSize: 8, cellPadding: 2, valign: 'middle' },
        headStyles: {
            fillColor: colors.header,
            textColor: 255,
            fontStyle: 'bold',
            halign: 'center'
        },
        columnStyles: {
            0: { cellWidth: 20 },
            3: { fontStyle: 'bold', halign: 'center' },
            4: { halign: 'center', fontStyle: 'bold' },
            5: { halign: 'right' },
            6: { halign: 'right', fontStyle: 'bold' },
            7: { halign: 'right', textColor: colors.blue },
            8: { halign: 'center', fontStyle: 'bold', fillColor: [241, 245, 249] }
        },
        didParseCell: function (data) {
            if (data.section === 'body' && data.column.index === 3) {
                if (data.cell.raw === 'ENTRADA') data.cell.styles.textColor = colors.green;
                else data.cell.styles.textColor = colors.red;
            }
        }
    });

    // 4. PIE DE P¨¢GINA LEGAL
    const finalY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(7);
    doc.setTextColor(100);

    doc.text(`NOTA: Los valores en Bolivares se calculan en base a la tasa de cambio vigente a la fecha de emision de este reporte.`, 14, finalY);
    doc.text("BASE LEGAL: Art. 177 Reglamento ISLR (Sistema de Inventarios Permanentes) y Providencia Administrativa SNAT/2011/0071.", 14, finalY + 4);

    doc.setDrawColor(0, 0, 0);
    doc.line(200, finalY + 15, 270, finalY + 15);
    doc.text("Conformado Por (Firma y Sello)", 220, finalY + 20);

    // Sanitizar nombre para el archivo
    const safeFileName = cleanProductName.replace(/[^a-zA-Z0-9]/g, '_');
    doc.save(`Kardex_Valorizado_${safeFileName}.pdf`);
};

// --- 1. FUNCI¨®N DE REPORTE DE AUDITOR¨ªA (MARCA BLANCA, FILTRO LEGAL Y ORDENAMIENTO) ---
export const printInventoryAuditPDF = (products, bcvRate, userIdentity = null) => {

    // ?? 1. FILTRO LEGAL Y UX: Solo reflejar mercanc¨ªa con stock > 0 y excluir SERVICIOS (intangibles)
    let existingProducts = products.filter(p => parseFloat(p.stock) > 0 && !p.is_service);

    if (!existingProducts || existingProducts.length === 0) {
        return Swal.fire('Sin Existencias', 'No hay productos con stock positivo para generar el reporte de valorizacion.', 'info');
    }

    // ?? 2. ORDEN LEGAL VENEZOLANO: Alfab¨¦ticamente por Categor¨ªa, luego por Nombre
    existingProducts.sort((a, b) => {
        const catA = (a.category || '').toUpperCase();
        const catB = (b.category || '').toUpperCase();
        if (catA < catB) return -1;
        if (catA > catB) return 1;

        const nameA = (a.name || '').toUpperCase();
        const nameB = (b.name || '').toUpperCase();
        return nameA.localeCompare(nameB);
    });

    // ?? 3. FASE MARCA BLANCA
    const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;
    const finalCompanyName = brand.companyName || brand.tradeName || tenantConfig.companyName;
    const finalCompanyDocument = brand.companyDocument || tenantConfig.companyDocument;

    const doc = new jsPDF('l', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.width;

    const colors = {
        header: [30, 41, 59],
        accent: [225, 29, 43],
        text: [51, 65, 85],
        bg: [241, 245, 249]
    };

    const formatQuantity = (val) => {
        const num = parseFloat(val);
        return isNaN(num) ? '0' : num.toString();
    };

    // FIX ENCODING: Textos limpios sin acentos
    doc.setFillColor(...colors.header);
    doc.rect(0, 0, pageWidth, 35, 'F');

    doc.setFontSize(16);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text("REPORTE DE VALORIZACION Y EXISTENCIAS", 14, 12);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text("CONTROL DE INVENTARIO FISICO (EXCLUYE STOCK AGOTADO Y SERVICIOS)", 14, 18);

    // Sanitizar Raz¨®n Social
    const safeName = finalCompanyName.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    doc.setFontSize(9);
    doc.text(`RIF: ${finalCompanyDocument}`, 14, 24);
    doc.text(`Razon Social: ${safeName}`, 14, 29);

    const dateStr = new Date().toLocaleString('es-VE');
    const rateStr = formatBs(bcvRate);

    doc.text(`Fecha de Corte: ${dateStr}`, pageWidth - 14, 12, { align: 'right' });
    doc.text(`Tasa de Cambio BCV: Bs ${rateStr}`, pageWidth - 14, 18, { align: 'right' });
    doc.text(`Expresado en: Bs y Divisa Referencial (Ref)`, pageWidth - 14, 24, { align: 'right' });

    let totalValueUSD = 0;
    let totalValueVES = 0;

    existingProducts.forEach(item => {
        const stock = parseFloat(item.stock) || 0;
        const price = parseFloat(item.price_usd) || 0;
        const totalUSD = stock * price;
        const totalVES = totalUSD * bcvRate;

        totalValueUSD += totalUSD;
        totalValueVES += totalVES;
    });

    const startYTotals = 40;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(200, 200, 200);
    doc.roundedRect(14, startYTotals, pageWidth - 28, 20, 3, 3, 'S');

    doc.setTextColor(0, 0, 0);
    doc.setFontSize(9);
    doc.text("TOTAL PRODUCTOS", 60, startYTotals + 6, { align: 'center' });
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`${existingProducts.length}`, 60, startYTotals + 14, { align: 'center' });

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`VALOR TOTAL (Bs)`, 148, startYTotals + 6, { align: 'center' });
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...colors.accent);
    doc.text(`Bs ${formatBs(totalValueVES)}`, 148, startYTotals + 14, { align: 'center' });

    doc.setTextColor(0, 0, 0);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`VALOR TOTAL (Ref)`, 236, startYTotals + 6, { align: 'center' });
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 86, 179);
    doc.text(`Ref ${formatUSD(totalValueUSD)}`, 236, startYTotals + 14, { align: 'center' });

    autoTable(doc, {
        startY: startYTotals + 25,
        head: [['CODIGO', 'CATEGORIA', 'DESCRIPCION DEL PRODUCTO', 'CANTIDAD', `COSTO UNIT (Bs)`, `TOTAL (Bs)`, `TOTAL (Ref)`]],
        body: existingProducts.map(item => {
            const stock = parseFloat(item.stock) || 0;
            const price = parseFloat(item.price_usd) || 0;
            const totalUSD = stock * price;
            const totalVES = totalUSD * bcvRate;
            const unitVES = price * bcvRate;

            // UX PRO: Normalizaci¨®n de la unidad de medida (Kilo -> KG)
            let unitMeasure = (item.unit_measure || 'UND').toUpperCase().trim();
            if (unitMeasure === 'KILO' || unitMeasure === 'KILOGRAMO') unitMeasure = 'KG';
            else if (unitMeasure === 'LITRO') unitMeasure = 'LT';
            else if (unitMeasure === 'UNIDAD') unitMeasure = 'UND';

            // Sanitizamos para proteger el PDF de caracteres extra?os
            const cleanName = item.name ? item.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").substring(0, 45) : 'N/A';
            const cleanCat = item.category ? item.category.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : 'General';

            return [
                item.barcode || `INT-${item.id}`,
                cleanCat, // Intercambiado para mostrar la categor¨ªa primero seg¨²n el orden visual l¨®gico
                cleanName,
                `${formatQuantity(stock)} ${unitMeasure}`,
                formatBs(unitVES),
                formatBs(totalVES),
                formatUSD(totalUSD)
            ];
        }),
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: colors.header, textColor: 255, fontStyle: 'bold', halign: 'center' },
        columnStyles: {
            0: { cellWidth: 22 },
            1: { cellWidth: 35 }, // Categor¨ªa
            2: { cellWidth: 'auto' }, // Nombre
            3: { halign: 'center', fontStyle: 'bold' },
            4: { halign: 'right' },
            5: { halign: 'right', fontStyle: 'bold' },
            6: { halign: 'right', textColor: [0, 86, 179] }
        },
        alternateRowStyles: { fillColor: colors.bg }
    });

    const finalY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(7);
    doc.setTextColor(150);
    doc.text("Este reporte refleja la valorizacion del inventario fisico segun los costos registrados en el sistema al momento de su emision.", 14, finalY);
    doc.text("Base Legal: Art. 177 Reglamento de la Ley de ISLR (Valuacion de Inventarios) y Providencia Administrativa 0071.", 14, finalY + 4);

    doc.setDrawColor(200, 200, 200);
    doc.line(200, finalY + 15, 270, finalY + 15);
    doc.text("Revisado por (Firma y Sello)", 215, finalY + 19);

    doc.save(`Auditoria_Inventario_Valorizado_${new Date().toISOString().split('T')[0]}.pdf`);
};

// --- FUNCI¨®N: REPORTE DE TOMA DE INVENTARIO F¨ªSICO (MARCA BLANCA / UX PRO / LEGAL VZLA) ---
export const printPhysicalCountReport = (inventoryFilteredData, products, userIdentity = null) => {
    // ?? 1. OBTENCI¨®N DE DATOS BASE
    const rawData = inventoryFilteredData && inventoryFilteredData.length > 0 ? inventoryFilteredData : products;
    if (!rawData || rawData.length === 0) return Swal.fire('Error', 'No hay datos para generar el acta', 'warning');

    // ?? 2. LIMPIEZA, CRUCE DE DATOS Y NORMALIZACI¨®N DE UNIDADES
    let cleanData = [];

    rawData.forEach(item => {
        // A. Eliminar "Filas Fantasmas" (Subtotales SQL que vienen sin nombre)
        if (!item.name || item.name.trim() === '') return;

        // B. Cruzar con el Inventario Maestro (garantiza tener is_service y unit_measure correctos)
        const masterItem = products.find(p => p.id === item.id) || item;

        // C. Excluir Servicios (Ej: "Avance de Efectivo" no se puede contar f¨ªsicamente)
        if (masterItem.is_service) return;

        // D. Normalizar la unidad para que se vea profesional en el PDF (Kilo -> KG)
        let unitDisplay = (masterItem.unit_measure || 'UND').toUpperCase().trim();
        if (unitDisplay === 'KILO' || unitDisplay === 'KILOGRAMO') unitDisplay = 'KG';
        else if (unitDisplay === 'LITRO') unitDisplay = 'LT';
        else if (unitDisplay === 'UNIDAD') unitDisplay = 'UND';

        cleanData.push({
            ...item,
            category: masterItem.category || item.category || 'General',
            name: masterItem.name || item.name,
            unitDisplay: unitDisplay,
            barcode: masterItem.barcode || item.barcode
        });
    });

    // ?? 3. ORDEN LEGAL VENEZOLANO: Alfab¨¦ticamente por Categor¨ªa, luego por Nombre
    cleanData.sort((a, b) => {
        const catA = (a.category || '').toUpperCase();
        const catB = (b.category || '').toUpperCase();
        if (catA < catB) return -1;
        if (catA > catB) return 1;

        const nameA = (a.name || '').toUpperCase();
        const nameB = (b.name || '').toUpperCase();
        return nameA.localeCompare(nameB);
    });

    if (cleanData.length === 0) {
        return Swal.fire('Atención', 'No hay productos físicos válidos para contar (se excluyeron los servicios).', 'info');
    }

    // ?? 4. FASE MARCA BLANCA: Identidad corporativa del inquilino activo
    const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;
    const finalCompanyName = brand.companyName || brand.tradeName || tenantConfig.companyName;
    const finalCompanyDocument = brand.companyDocument || tenantConfig.companyDocument;

    // =========================================================
    // A PARTIR DE AQU¨ª: TU DISE?O ORIGINAL EXACTO E INTACTO
    // =========================================================
    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.width;

    const colors = {
        header: [51, 65, 85],
        bg: [255, 255, 255]
    };

    doc.setFillColor(...colors.header);
    doc.rect(0, 0, pageWidth, 30, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');

    // FIX ENCODING: Textos limpios sin acentos
    doc.text("ACTA DE TOMA DE INVENTARIO FISICO", 14, 12);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text("INSTRUMENTO DE CONTEO CIEGO (AUDITORIA)", 14, 18);

    // Sanitizar Raz¨®n Social
    const safeName = finalCompanyName.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    doc.setFontSize(9);
    doc.text(`RIF: ${finalCompanyDocument}`, 14, 24);
    doc.text(`Razon Social: ${safeName}`, 14, 28);

    const fecha = new Date().toLocaleDateString('es-VE');
    doc.text(`Fecha de Emision: ${fecha}`, pageWidth - 14, 12, { align: 'right' });
    doc.text("Responsable de Conteo: ___________________", pageWidth - 14, 18, { align: 'right' });
    doc.text("Auditor Supervisor: ___________________", pageWidth - 14, 24, { align: 'right' });

    autoTable(doc, {
        startY: 35,
        head: [['CODIGO', 'CATEGORIA', 'DESCRIPCION DEL PRODUCTO', 'UNIDAD', 'CONTEO REAL (FISICO)']],
        body: cleanData.map(item => {
            // Sanitizamos textos din¨¢micos desde la BD para la tabla
            const cleanName = item.name ? item.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").substring(0, 45) : 'N/A';
            const cleanCat = item.category ? item.category.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : 'General';

            return [
                item.barcode || `INT-${item.id}`,
                cleanCat,
                cleanName,
                item.unitDisplay, // ?? Muestra la unidad real saneada (KG, LT, UND)
                ''
            ];
        }),
        styles: { fontSize: 9, cellPadding: 3, valign: 'middle', lineColor: [200, 200, 200], lineWidth: 0.1 },
        headStyles: {
            fillColor: colors.header,
            textColor: 255,
            fontStyle: 'bold',
            halign: 'center'
        },
        columnStyles: {
            0: { cellWidth: 25 },
            1: { cellWidth: 30 },
            2: { cellWidth: 'auto' },
            3: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
            4: { cellWidth: 40, minCellHeight: 10 }
        },
        didDrawCell: function (data) {
            // Mantiene tu l¨®gica original de dibujo de l¨ªnea
            if (data.section === 'body' && data.column.index === 4) {
                const x = data.cell.x;
                const y = data.cell.y;
                const w = data.cell.width;
                const h = data.cell.height;
                doc.setDrawColor(100, 100, 100);
                doc.setLineWidth(0.5);
                doc.line(x + 5, y + h - 2, x + w - 5, y + h - 2);
            }
        },
        alternateRowStyles: { fillColor: [250, 250, 250] }
    });

    const finalY = doc.lastAutoTable.finalY + 15;
    doc.setFontSize(8);
    doc.setTextColor(0, 0, 0);

    doc.text("Certifico que he realizado el conteo fisico de los articulos listados, verificando su existencia real en los almacenes.", 14, finalY);
    doc.text(`Este documento es propiedad exclusiva de ${safeName} y sirve de soporte para el cierre contable.`, 14, finalY + 4);

    if (finalY < 250) {
        doc.line(40, finalY + 20, 90, finalY + 20);
        doc.text("Firma Responsable", 65, finalY + 24, { align: 'center' });

        doc.line(120, finalY + 20, 170, finalY + 20);
        doc.text("Firma Auditor", 145, finalY + 24, { align: 'center' });
    }

    doc.save(`Toma_Fisica_Inventario_${new Date().toISOString().split('T')[0]}.pdf`);
};
// --- NUEVO: REPORTE LEGAL DE CARTERA DE CREDITO (MARCA BLANCA BLINDADA) ---
export const printLegalDebtReport = async (ReportService, bcvRate, userIdentity = null) => {
    try {
        Swal.fire({ title: 'Generando Reporte Legal...', didOpen: () => Swal.showLoading() });
        const res = await ReportService.getAgedDebt();
        const debts = res.data;
        Swal.close();

        if (debts.length === 0) return Swal.fire('Sin Deudas', 'No hay cuentas por cobrar pendientes.', 'info');

        // ?? FASE MARCA BLANCA: Extraer datos reales del inquilino (SaaS)
        const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;
        const finalCompanyName = brand.companyName || brand.tradeName || tenantConfig.companyName || 'Empresa';
        const finalCompanyDocument = brand.companyDocument || tenantConfig.companyDocument || 'J-00000000-0';

        // Anti-corrupci¨®n de acentos para el PDF
        const safeName = finalCompanyName.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.width;

        const colors = {
            header: [30, 41, 59],
            accent: [225, 29, 43],
            text: [51, 65, 85],
            bg: [241, 245, 249]
        };

        doc.setFillColor(...colors.header);
        doc.rect(0, 0, pageWidth, 35, 'F');

        doc.setFontSize(16);
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.text("RELACION ANALITICA DE CUENTAS POR COBRAR", 14, 12);

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.text("CONTROL DE CARTERA DE CREDITO Y VENCIMIENTOS", 14, 18);

        // ?? INYECCI¨®N DE LA IDENTIDAD LEGAL
        doc.setFontSize(9);
        doc.text(`RIF: ${finalCompanyDocument}`, 14, 24);
        doc.text(`Razon Social: ${safeName}`, 14, 29);

        const dateStr = new Date().toLocaleDateString('es-VE');
        doc.text(`Fecha de Corte: ${dateStr}`, pageWidth - 14, 12, { align: 'right' });
        doc.text(`Tasa de Cambio Cierre: ${tenantConfig.primaryCurrency} ${formatBs(bcvRate)}`, pageWidth - 14, 18, { align: 'right' });
        doc.text(`Expresado en: ${tenantConfig.primaryCurrency} y Divisas (${tenantConfig.secondaryCurrency})`, pageWidth - 14, 24, { align: 'right' });

        autoTable(doc, {
            startY: 40,
            head: [['CLIENTE / RAZON SOCIAL', 'RIF/CI', 'Nro FACT', 'EMISION', 'VENCIMIENTO', 'DIAS VENC.', `SALDO (${tenantConfig.secondaryCurrency})`, `SALDO (${tenantConfig.primaryCurrency})`]],
            body: debts.map(d => {
                const daysOverdue = Math.ceil((new Date() - new Date(d.due_date)) / (1000 * 60 * 60 * 24));
                const balanceBs = parseFloat(d.balance_usd) * bcvRate;

                // Limpieza de caracteres para el nombre del cliente
                const cleanFullName = d.full_name ? d.full_name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").substring(0, 35) : 'Desconocido';

                return [
                    cleanFullName,
                    d.id_number || 'S/I',
                    `#${d.invoice_id}`,
                    new Date(d.emission_date).toLocaleDateString('es-VE'),
                    new Date(d.due_date).toLocaleDateString('es-VE'),
                    daysOverdue > 0 ? `${daysOverdue}` : 'Vigente',
                    formatUSD(d.balance_usd),
                    formatBs(balanceBs)
                ];
            }),
            styles: { fontSize: 8, cellPadding: 3, font: 'helvetica' },
            headStyles: {
                fillColor: colors.header,
                textColor: 255,
                fontStyle: 'bold',
                halign: 'center'
            },
            columnStyles: {
                0: { cellWidth: 60 },
                5: { halign: 'center', fontStyle: 'bold' },
                6: { halign: 'right', fontStyle: 'bold' },
                7: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] }
            },
            alternateRowStyles: { fillColor: colors.bg },
            didParseCell: function (data) {
                if (data.section === 'body' && data.column.index === 5) {
                    const val = parseInt(data.cell.raw);
                    if (!isNaN(val) && val > 0) {
                        data.cell.styles.textColor = [220, 53, 69];
                    } else {
                        data.cell.styles.textColor = [40, 167, 69];
                    }
                }
            }
        });

        const totalRef = debts.reduce((acc, curr) => acc + parseFloat(curr.balance_usd), 0);
        const totalBs = totalRef * bcvRate;

        const finalY = doc.lastAutoTable.finalY + 10;

        doc.setFillColor(245, 245, 245);
        doc.setDrawColor(200, 200, 200);
        doc.roundedRect(pageWidth - 90, finalY, 76, 20, 2, 2, 'FD');

        doc.setFontSize(9);
        doc.setTextColor(50);
        doc.text(`TOTAL POR COBRAR (${tenantConfig.secondaryCurrency}):`, pageWidth - 85, finalY + 6);
        doc.text(`TOTAL POR COBRAR (${tenantConfig.primaryCurrency}):`, pageWidth - 85, finalY + 14);

        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text(`$${formatUSD(totalRef)}`, pageWidth - 18, finalY + 6, { align: 'right' });
        doc.text(`${tenantConfig.primaryCurrency} ${formatBs(totalBs)}`, pageWidth - 18, finalY + 14, { align: 'right' });

        doc.setFontSize(7);
        doc.setTextColor(150);
        doc.setFont('helvetica', 'normal');
        doc.text("Este reporte refleja las cuentas por cobrar pendientes valorizadas a la tasa de cambio actual.", 14, finalY + 5);
        doc.text("Base Legal: Normas Internacionales de Informacion Financiera (NIC 21) y Normativa Nacional Vigente.", 14, finalY + 9);

        doc.setDrawColor(150);
        doc.line(14, finalY + 25, 80, finalY + 25);
        doc.text("Gerencia de Cobranzas", 30, finalY + 29);

        doc.save(`Cartera_Credito_Legal_${new Date().toISOString().split('T')[0]}.pdf`);

    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo generar el reporte', 'error');
    }
};

// --- HELPER COMPARTIDO: NORMALIZACIÓN CONTABLE DEL LIBRO DE VENTAS (SENIAT FORMA 30) ---
const buildSalesBookDataset = (sales, currentRate = 1) => {
    const regularRows = [];
    const priorRetentionRows = [];
    const totals = {
        exento: 0,
        base16: 0,
        iva16: 0,
        base8: 0,
        iva8: 0,
        ivaRetenidoActual: 0,
        ivaRetenidoAnterior: 0,
        ivaRetenido: 0,
        igtf: 0
    };

    sales.forEach(s => {
        const rate = parseFloat(s.tasa || currentRate || 1);
        let exentoBs = parseFloat(s.subtotal_exempt_usd || 0) * rate;
        let baseBs = parseFloat(s.subtotal_taxable_usd || 0) * rate;

        const rowIvaRate = (s.iva_rate !== null && s.iva_rate !== undefined && s.iva_rate !== '') ? parseFloat(s.iva_rate) : 0.16;
        if (rowIvaRate === 0 && baseBs > 0) {
            exentoBs += baseBs;
            baseBs = 0;
        }

        exentoBs = parseFloat(exentoBs.toFixed(2));
        baseBs = parseFloat(baseBs.toFixed(2));
        const ivaBs = parseFloat((baseBs * rowIvaRate).toFixed(2));
        const igtfBs = parseFloat(parseFloat(s.igtf_ves || (parseFloat(s.igtf_usd || 0) * rate)).toFixed(2));
        const retBs = parseFloat(parseFloat(s.iva_retention_ves || (parseFloat(s.iva_retention_usd || 0) * rate)).toFixed(2));
        const totalBs = parseFloat((exentoBs + baseBs + ivaBs + igtfBs).toFixed(2));
        const ivaPctLabel = baseBs > 0 ? `${(rowIvaRate * 100).toFixed(0)}%` : '0%';

        const cleanClientName = sanitizePDF(s.full_name || 'CONSUMIDOR FINAL');
        const cleanIdNumber = sanitizePDF(s.id_number || 'GENERICO');
        const compRet = s.iva_retention_voucher ? sanitizePDF(s.iva_retention_voucher) : '-';

        // Compatibilidad si la API aún no devolviese los flags de período
        const inSalePeriod = s.in_sale_period !== undefined ? Boolean(s.in_sale_period) : true;
        const inRetentionPeriod = s.in_retention_period !== undefined ? Boolean(s.in_retention_period) : (retBs > 0);
        const retFechaLabel = s.iva_retention_date_fmt
            || (s.iva_retention_date ? new Date(String(s.iva_retention_date).split('T')[0] + 'T00:00:00').toLocaleDateString('es-VE') : '-');

        if (inSalePeriod) {
            const showRetHere = inRetentionPeriod && retBs > 0;
            const rowRetBs = showRetHere ? retBs : 0;
            const rowCompRet = showRetHere ? compRet : '-';

            regularRows.push({
                isCreditNote: false,
                isPriorRetention: false,
                fecha: new Date(s.created_at).toLocaleDateString('es-VE'),
                rif: cleanIdNumber,
                razonSocial: cleanClientName,
                tipo: '01-Reg',
                factura: s.invoice_number || '-',
                control: s.control_number || '-',
                notaCredito: '-',
                total: totalBs,
                exento: exentoBs,
                base: baseBs,
                alicuota: ivaPctLabel,
                iva: ivaBs,
                ivaRetenido: rowRetBs,
                compRetencion: rowCompRet,
                igtf: igtfBs
            });

            if (s.status === 'ANULADO') {
                regularRows.push({
                    isCreditNote: true,
                    isPriorRetention: false,
                    fecha: new Date(s.created_at).toLocaleDateString('es-VE'),
                    rif: cleanIdNumber,
                    razonSocial: cleanClientName,
                    tipo: '03-Anul',
                    factura: s.invoice_number || '-',
                    control: s.credit_note_control || s.control_number || '-',
                    notaCredito: s.credit_note_number || `NC-${s.id}`,
                    total: -totalBs,
                    exento: -exentoBs,
                    base: -baseBs,
                    alicuota: ivaPctLabel,
                    iva: -ivaBs,
                    ivaRetenido: -rowRetBs,
                    compRetencion: rowCompRet,
                    igtf: -igtfBs
                });
            } else {
                totals.exento += exentoBs;
                if (Math.abs(rowIvaRate - 0.08) < 0.001) {
                    totals.base8 += baseBs;
                    totals.iva8 += ivaBs;
                } else if (rowIvaRate > 0) {
                    totals.base16 += baseBs;
                    totals.iva16 += ivaBs;
                }
                totals.ivaRetenidoActual += rowRetBs;
                totals.igtf += igtfBs;
            }
        } else if (inRetentionPeriod && retBs > 0) {
            // Comprobante fechado en ESTE período cuya factura se declaró en un período ANTERIOR
            priorRetentionRows.push({
                isCreditNote: false,
                isPriorRetention: true,
                fecha: retFechaLabel,
                rif: cleanIdNumber,
                razonSocial: cleanClientName,
                tipo: '04-Ret',
                factura: s.invoice_number || '-',
                control: s.control_number || '-',
                notaCredito: '-',
                total: 0,
                exento: 0,
                base: 0,
                alicuota: '-',
                iva: 0,
                ivaRetenido: retBs,
                compRetencion: compRet,
                igtf: 0
            });

            if (s.status === 'ANULADO') {
                priorRetentionRows.push({
                    isCreditNote: true,
                    isPriorRetention: false,
                    fecha: retFechaLabel,
                    rif: cleanIdNumber,
                    razonSocial: cleanClientName,
                    tipo: '03-Anul',
                    factura: s.invoice_number || '-',
                    control: s.credit_note_control || s.control_number || '-',
                    notaCredito: s.credit_note_number || `NC-${s.id}`,
                    total: 0,
                    exento: 0,
                    base: 0,
                    alicuota: '-',
                    iva: 0,
                    ivaRetenido: -retBs,
                    compRetencion: compRet,
                    igtf: 0
                });
            } else {
                totals.ivaRetenidoAnterior += retBs;
            }
        }
    });

    totals.ivaRetenido = totals.ivaRetenidoActual + totals.ivaRetenidoAnterior;
    totals.totalBaseGravada = totals.base16 + totals.base8;
    totals.totalDebitoFiscal = totals.iva16 + totals.iva8;
    totals.netoDebitoFiscal = totals.totalDebitoFiscal - totals.ivaRetenido;
    totals.totalVentas = totals.exento + totals.totalBaseGravada + totals.totalDebitoFiscal + totals.igtf;

    return { rows: [...regularRows, ...priorRetentionRows], totals };
};

// --- LIBRO DE VENTAS SENIAT PDF (CON RETENCIONES Y DESGLOSE POR ALÍCUOTA) ---
export const printSalesBookPDF = async (reportDateRange, ReportService, identity = {}, currentRate = 0) => {
    try {
        Swal.fire({ title: 'Generando Libro de Ventas...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        const res = await ReportService.getSalesBook({ startDate: reportDateRange.start, endDate: reportDateRange.end });
        const sales = res.data;
        Swal.close();

        if (!sales || sales.length === 0) return Swal.fire('Vacío', 'No hay ventas fiscales en este rango', 'info');

        const { rows, totals } = buildSalesBookDataset(sales, currentRate);
        const companyName = sanitizePDF(identity.companyName || identity.tradeName || 'BMS Digital');
        const companyRif = sanitizePDF(identity.companyDocument || 'J-00000000-0');

        const doc = new jsPDF('l', 'mm', 'legal');
        const pageWidth = doc.internal.pageSize.width;
        const colors = { header: [30, 41, 59], bg: [248, 250, 252], red: [220, 38, 38] };

        doc.setFillColor(...colors.header);
        doc.rect(0, 0, pageWidth, 34, 'F');
        doc.setFontSize(16);
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.text('LIBRO DE VENTAS (SENIAT)', 14, 12);
        doc.setFontSize(9.5);
        doc.setFont('helvetica', 'normal');
        doc.text('REGISTRO AUXILIAR DE VENTAS, DEBITO FISCAL Y RETENCIONES - EXPRESADO EN BOLIVARES', 14, 18);
        doc.setFontSize(9);
        doc.text(`Contribuyente: ${companyName}`, 14, 24);
        doc.text(`RIF: ${companyRif}`, 14, 29);

        doc.text('Periodo Fiscal:', pageWidth - 14, 12, { align: 'right' });
        doc.setFont('helvetica', 'bold');
        doc.text(`${new Date(reportDateRange.start + 'T00:00:00').toLocaleDateString('es-VE')} al ${new Date(reportDateRange.end + 'T00:00:00').toLocaleDateString('es-VE')}`, pageWidth - 14, 18, { align: 'right' });

        autoTable(doc, {
            startY: 39,
            head: [[
                'FECHA', 'RIF/CI', 'RAZON SOCIAL', 'TIPO', 'NRO FACT.', 'NRO CONTROL', 'NRO N/C',
                'TOTAL VENTAS', 'EXENTO', 'BASE IMP.', '%', 'IVA', 'IVA RET.', 'COMP. RET.', 'IGTF (3%)'
            ]],
            body: rows.map(r => [
                r.fecha, r.rif, r.razonSocial, r.tipo, r.factura, r.control, r.notaCredito,
                formatBs(r.total), formatBs(r.exento), formatBs(r.base), r.alicuota,
                formatBs(r.iva), formatBs(r.ivaRetenido), r.compRetencion, formatBs(r.igtf)
            ]),
            styles: { fontSize: 6.5, cellPadding: 1.8, overflow: 'linebreak' },
            headStyles: { fillColor: colors.header, textColor: 255, fontStyle: 'bold', halign: 'center' },
            alternateRowStyles: { fillColor: colors.bg },
            columnStyles: {
                0: { cellWidth: 18 },
                1: { cellWidth: 20 },
                2: { cellWidth: 42 },
                3: { halign: 'center', cellWidth: 13 },
                4: { halign: 'center' },
                5: { halign: 'center' },
                6: { halign: 'center' },
                7: { halign: 'right', fontStyle: 'bold' },
                8: { halign: 'right' },
                9: { halign: 'right' },
                10: { halign: 'center', cellWidth: 10 },
                11: { halign: 'right' },
                12: { halign: 'right', textColor: [67, 56, 202] },
                13: { halign: 'center', fontSize: 6 },
                14: { halign: 'right' }
            },
            didParseCell: (data) => {
             if (data.section === 'body') {
                 if (data.row.raw[3] === '03-Anul') {
                     data.cell.styles.textColor = colors.red;
                     data.cell.styles.fillColor = data.row.index % 2 === 0 ? [254, 226, 226] : [254, 202, 202];
                 } else if (data.row.raw[3] === '04-Ret') {
                     data.cell.styles.textColor = [55, 48, 163];
                     data.cell.styles.fillColor = [238, 242, 255];
                 }
             }
         }
     });

     let finalY = doc.lastAutoTable.finalY + 8;
     if (finalY > 125) { doc.addPage(); finalY = 20; }

     doc.setFontSize(10);
     doc.setTextColor(0);
     doc.setFont('helvetica', 'bold');
     doc.text('RESUMEN DEL PERIODO - FORMA 30 SENIAT (En Bolivares):', 14, finalY);

     autoTable(doc, {
         startY: finalY + 3,
         head: [['CONCEPTO TRIBUTARIO', 'BASE IMPONIBLE (Bs)', 'DEBITO FISCAL / TRIBUTO (Bs)']],
         body: [
             ['Ventas Internas No Gravadas (Exentas)', formatBs(totals.exento), '0,00'],
             ['Ventas Internas Gravadas - Alicuota General (16%)', formatBs(totals.base16), formatBs(totals.iva16)],
             ['Ventas Internas Gravadas - Alicuota Reducida (8%)', formatBs(totals.base8), formatBs(totals.iva8)],
             ['SUBTOTAL VENTAS Y DEBITO FISCAL (IVA)', formatBs(totals.exento + totals.totalBaseGravada), formatBs(totals.totalDebitoFiscal)],
             ['(-) Retenciones IVA (Facturas del Periodo)', '0,00', totals.ivaRetenidoActual > 0 ? `-${formatBs(totals.ivaRetenidoActual)}` : '0,00'],
             ['(-) Retenciones IVA (Facturas de Periodos Anteriores)', '0,00', totals.ivaRetenidoAnterior > 0 ? `-${formatBs(totals.ivaRetenidoAnterior)}` : '0,00'],
             ['(=) NETO DEBITO FISCAL DEL PERIODO', formatBs(totals.totalBaseGravada), formatBs(totals.netoDebitoFiscal)],
             ['Percepcion IGTF (3%) - Declaracion Separada', '0,00', formatBs(totals.igtf)]
         ],
         theme: 'grid',
         styles: { fontSize: 8, cellPadding: 2 },
         headStyles: { fillColor: [220, 220, 220], textColor: 0, fontStyle: 'bold' },
         columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
         didParseCell: (data) => {
             if (data.section === 'body' && (data.row.index === 3 || data.row.index === 6)) {
                 data.cell.styles.fontStyle = 'bold';
                 data.cell.styles.fillColor = [241, 245, 249];
             }
         },
         tableWidth: 190,
         margin: { left: 14 }
     });

     const bottomY = doc.lastAutoTable.finalY + 12;
     doc.setFontSize(7);
     doc.setTextColor(130);
     doc.text('Tipos: 01-Reg = Factura regular | 03-Anul = Nota de Credito / Anulacion | 04-Ret = Retencion de factura de periodo anterior.', 14, bottomY - 4);
     doc.text('Registro sin tachaduras ni enmiendas conforme a la Providencia Administrativa SNAT/2011/0071 y Reglamento de la Ley de IVA.', 14, bottomY);
        doc.setDrawColor(0);
        doc.line(230, bottomY, 330, bottomY);
        doc.text('Firma del Contribuyente / Rep. Legal', 255, bottomY + 4);

        doc.save(`Libro_Ventas_SENIAT_${reportDateRange.start}_al_${reportDateRange.end}.pdf`);
    } catch (error) {
        console.error('Error Libro de Ventas PDF:', error);
        Swal.fire('Error', 'No se pudo generar el Libro de Ventas en PDF', 'error');
    }
};

// --- NUEVO: EXPORTAR LIBRO DE VENTAS SENIAT EN EXCEL (.xls) PARA CONTABILIDAD ---
export const exportSalesBookExcel = async (reportDateRange, ReportService, identity = {}, currentRate = 0) => {
    try {
        Swal.fire({ title: 'Exportando Libro a Excel...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        const res = await ReportService.getSalesBook({ startDate: reportDateRange.start, endDate: reportDateRange.end });
        const sales = res.data;
        Swal.close();

        if (!sales || sales.length === 0) return Swal.fire('Vacío', 'No hay ventas fiscales en este rango', 'info');

        const { rows, totals } = buildSalesBookDataset(sales, currentRate);
        const companyName = sanitizePDF(identity.companyName || identity.tradeName || 'BMS Digital');
        const companyRif = sanitizePDF(identity.companyDocument || 'J-00000000-0');
        const fmtNum = (n) => Number(n || 0).toFixed(2).replace('.', ',');

        const html = `
            <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
            <head><meta charset="utf-8"><style>
                table { border-collapse: collapse; font-family: Calibri, sans-serif; font-size: 10pt; }
                th { background: #1e293b; color: #ffffff; font-weight: bold; padding: 6px 10px; border: 1px solid #cbd5e1; text-align: center; }
                td { padding: 5px 8px; border: 1px solid #cbd5e1; }
                .num { text-align: right; mso-number-format:"#,##0.00"; }
                .txt { mso-number-format:"\\@"; }
                .anul { color: #dc2626; background: #fee2e2; }
             .ret { color: #3730a3; background: #eef2ff; }
             .bold { font-weight: bold; background: #f1f5f9; }
            </style></head>
            <body>
                <h3>LIBRO DE VENTAS - ${companyName} (${companyRif})</h3>
                <p>Periodo: ${reportDateRange.start} al ${reportDateRange.end} | Expresado en Bolivares (Bs)</p>
                <table>
                    <thead>
                        <tr>
                            <th>FECHA</th><th>RIF/CI</th><th>RAZON SOCIAL</th><th>TIPO</th>
                            <th>NRO FACTURA</th><th>NRO CONTROL</th><th>NRO N/CREDITO</th>
                            <th>TOTAL VENTAS</th><th>EXENTO</th><th>BASE IMP.</th><th>% IVA</th>
                            <th>IVA (Bs)</th><th>IVA RETENIDO</th><th>COMP. RETENCION</th><th>IGTF (3%)</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows.map(r => `
                            <tr class="${r.isCreditNote ? 'anul' : (r.isPriorRetention ? 'ret' : '')}">
                                <td class="txt">${r.fecha}</td>
                                <td class="txt">${r.rif}</td>
                                <td class="txt">${r.razonSocial}</td>
                                <td class="txt">${r.tipo}</td>
                                <td class="txt">${r.factura}</td>
                                <td class="txt">${r.control}</td>
                                <td class="txt">${r.notaCredito}</td>
                                <td class="num">${fmtNum(r.total)}</td>
                                <td class="num">${fmtNum(r.exento)}</td>
                                <td class="num">${fmtNum(r.base)}</td>
                                <td class="txt">${r.alicuota}</td>
                                <td class="num">${fmtNum(r.iva)}</td>
                                <td class="num">${fmtNum(r.ivaRetenido)}</td>
                                <td class="txt">${r.compRetencion}</td>
                                <td class="num">${fmtNum(r.igtf)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
                <br/>
                <h4>RESUMEN DEL PERIODO (FORMA 30 SENIAT)</h4>
                <table>
                    <thead>
                        <tr><th>CONCEPTO</th><th>BASE IMPONIBLE (Bs)</th><th>DEBITO FISCAL / TRIBUTO (Bs)</th></tr>
                    </thead>
                    <tbody>
                        <tr><td>Ventas Internas No Gravadas (Exentas)</td><td class="num">${fmtNum(totals.exento)}</td><td class="num">0,00</td></tr>
                        <tr><td>Ventas Internas Gravadas - Alicuota General (16%)</td><td class="num">${fmtNum(totals.base16)}</td><td class="num">${fmtNum(totals.iva16)}</td></tr>
                        <tr><td>Ventas Internas Gravadas - Alicuota Reducida (8%)</td><td class="num">${fmtNum(totals.base8)}</td><td class="num">${fmtNum(totals.iva8)}</td></tr>
                        <tr class="bold"><td>SUBTOTAL VENTAS Y DEBITO FISCAL</td><td class="num">${fmtNum(totals.exento + totals.totalBaseGravada)}</td><td class="num">${fmtNum(totals.totalDebitoFiscal)}</td></tr>
                        <tr><td>(-) Retenciones IVA (Facturas del Periodo)</td><td class="num">0,00</td><td class="num">${totals.ivaRetenidoActual > 0 ? `-${fmtNum(totals.ivaRetenidoActual)}` : '0,00'}</td></tr>
                     <tr><td>(-) Retenciones IVA (Facturas de Periodos Anteriores)</td><td class="num">0,00</td><td class="num">${totals.ivaRetenidoAnterior > 0 ? `-${fmtNum(totals.ivaRetenidoAnterior)}` : '0,00'}</td></tr>
                        <tr class="bold"><td>(=) NETO DEBITO FISCAL DEL PERIODO</td><td class="num">${fmtNum(totals.totalBaseGravada)}</td><td class="num">${fmtNum(totals.netoDebitoFiscal)}</td></tr>
                        <tr><td>Percepcion IGTF (3%) - Declaracion Separada</td><td class="num">0,00</td><td class="num">${fmtNum(totals.igtf)}</td></tr>
                    </tbody>
                </table>
            </body></html>
        `;

        const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `Libro_Ventas_SENIAT_${reportDateRange.start}_al_${reportDateRange.end}.xls`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    } catch (error) {
        console.error('Error exportando Libro Excel:', error);
        Swal.fire('Error', 'No se pudo exportar el Libro de Ventas a Excel', 'error');
    }
};

// --- LIBRO DE COMPRAS SENIAT (NORMALIZACIÓN CONTABLE UX PRO) ---
const normalizeRif = (rif) => {
    const clean = sanitizePDF(rif || 'S/R')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    const m = clean.match(/^([VEJGCP])0*(\d+?)([0-9K])?$/);
    if (!m) return sanitizePDF(rif || 'S/R').replace(/-+$/g, '') || 'S/R';
    return m[3] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[1]}-${m[2]}`;
};

const round2 = (val) => Number((Number(val) || 0).toFixed(2));

const buildPurchaseBookDataset = (purchases = []) => {
    const totals = {
        exento: 0,
        base16: 0,
        iva16: 0,
        total: 0,
        ivaRetenido: 0
    };

    const rows = (Array.isArray(purchases) ? purchases : []).map((p) => {
        const docType = String(p.document_type || 'FACTURA').toUpperCase().trim();
        const isNC = docType === 'NOTA_CREDITO';
        const isND = docType === 'NOTA_DEBITO';
        const tipoCode = isNC ? '03-NC' : (isND ? '02-ND' : '01-Reg');

        const exentoBs = round2(p.subtotal_exempt_ves || 0);
        const baseBs = round2(p.base_taxable_ves || 0);
        const ivaBs = round2(p.iva_ves || 0);
        const rawRetBs = round2(p.iva_retained_ves || 0);
        const retBs = isNC ? -Math.abs(rawRetBs) : rawRetBs;
        const totalBs = round2(p.total_ves ?? p.total_amount_bs ?? (exentoBs + baseBs + ivaBs));
        const pctRet = Number(p.retention_percent || 0);
        const alicuota = baseBs !== 0 || ivaBs !== 0 ? '16%' : '0%';

        totals.exento = round2(totals.exento + exentoBs);
        totals.base16 = round2(totals.base16 + baseBs);
        totals.iva16 = round2(totals.iva16 + ivaBs);
        totals.total = round2(totals.total + totalBs);
        totals.ivaRetenido = round2(totals.ivaRetenido + retBs);

        const rawDate = p.purchase_date ? String(p.purchase_date).split('T')[0] : '';
        const fecha = rawDate ? new Date(`${rawDate}T00:00:00`).toLocaleDateString('es-VE') : '-';

        return {
            isNC,
            isND,
            fecha,
            rif: normalizeRif(p.provider_rif),
            proveedor: sanitizePDF(p.provider_name || 'PROVEEDOR'),
            tipo: tipoCode,
            factura: sanitizePDF(p.invoice_number || '-'),
            control: sanitizePDF(p.control_number || '-'),
            afectada: sanitizePDF(p.affected_invoice_number || '-'),
            exento: exentoBs,
            base: baseBs,
            alicuota,
            iva: ivaBs,
            total: totalBs,
            compRet: p.retention_number ? sanitizePDF(p.retention_number) : '-',
            pctRet: pctRet > 0 ? `${pctRet.toFixed(0)}%` : '0%',
            ivaRet: retBs
        };
    });

    totals.creditoFiscalNeto = round2(totals.iva16 - totals.ivaRetenido);
    return { rows, totals };
};

export const printPurchaseBookPDF = async (reportDateRange, ReportService, identity = {}) => {
    try {
        Swal.fire({ title: 'Generando Libro de Compras...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        const res = await ReportService.getPurchaseBook({ startDate: reportDateRange.start, endDate: reportDateRange.end });
        const purchases = Array.isArray(res?.data) ? res.data : [];
        Swal.close();

        if (purchases.length === 0) return Swal.fire('Vacío', 'No hay compras en este rango', 'info');

        const { rows, totals } = buildPurchaseBookDataset(purchases);
        const companyName = sanitizePDF(identity.companyName || identity.tradeName || 'BMS Digital');
        const companyRif = normalizeRif(identity.companyDocument || 'J-00000000-0');

        const doc = new jsPDF('l', 'mm', 'legal');
        const pageWidth = doc.internal.pageSize.width;
        doc.setFillColor(30, 41, 59);
        doc.rect(0, 0, pageWidth, 34, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(16);
        doc.setFont('helvetica', 'bold');
        doc.text('LIBRO DE COMPRAS (SENIAT)', 14, 12);
        doc.setFontSize(9.5);
        doc.setFont('helvetica', 'normal');
        doc.text('REGISTRO AUXILIAR DE COMPRAS, CREDITO FISCAL Y RETENCIONES - EXPRESADO EN BOLIVARES', 14, 18);
        doc.setFontSize(9);
        doc.text(`Contribuyente: ${companyName} | RIF: ${companyRif}`, 14, 26);

        const dStart = new Date(`${reportDateRange.start}T00:00:00`).toLocaleDateString('es-VE');
        const dEnd = new Date(`${reportDateRange.end}T00:00:00`).toLocaleDateString('es-VE');
        doc.text(`Periodo Fiscal: ${dStart} al ${dEnd}`, pageWidth - 14, 18, { align: 'right' });

        autoTable(doc, {
            startY: 39,
            head: [[
                'FECHA', 'RIF', 'PROVEEDOR', 'TIPO', 'FACTURA', 'CONTROL', 'AFECTADA',
                'TOTAL Bs', 'EXENTO Bs', 'BASE IMP.', '%', 'IVA Bs', 'COMP. RET.', '% RET', 'IVA RET. Bs'
            ]],
            body: rows.map(r => [
                r.fecha, r.rif, r.proveedor, r.tipo, r.factura, r.control, r.afectada,
                formatBs(r.total), formatBs(r.exento), formatBs(r.base), r.alicuota,
                formatBs(r.iva), r.compRet, r.pctRet, formatBs(r.ivaRet)
            ]),
            styles: { fontSize: 6.5, cellPadding: 1.8, overflow: 'linebreak' },
            headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold', halign: 'center' },
            alternateRowStyles: { fillColor: [248, 250, 252] },
            columnStyles: {
                0: { cellWidth: 18 }, 1: { cellWidth: 22 }, 2: { cellWidth: 42 },
                3: { halign: 'center', cellWidth: 14 }, 7: { halign: 'right', fontStyle: 'bold' },
                8: { halign: 'right' }, 9: { halign: 'right' }, 10: { halign: 'center', cellWidth: 10 },
                11: { halign: 'right' }, 12: { halign: 'center' }, 13: { halign: 'center', cellWidth: 12 },
                14: { halign: 'right', textColor: [67, 56, 202] }
            },
            didParseCell: (data) => {
                if (data.section === 'body' && data.row.raw[3] === '03-NC') {
                    data.cell.styles.textColor = [220, 38, 38];
                    data.cell.styles.fillColor = [254, 226, 226];
                }
            }
        });

        let finalY = doc.lastAutoTable.finalY + 8;
        if (finalY > 145) { doc.addPage(); finalY = 20; }

        doc.setFontSize(10);
        doc.setTextColor(0);
        doc.setFont('helvetica', 'bold');
        doc.text('RESUMEN DEL PERIODO - CREDITO FISCAL SENIAT (En Bolivares):', 14, finalY);

        autoTable(doc, {
            startY: finalY + 3,
            head: [['CONCEPTO TRIBUTARIO', 'BASE IMPONIBLE (Bs)', 'CREDITO FISCAL / TRIBUTO (Bs)']],
            body: [
                ['Compras Internas No Gravadas (Exentas)', formatBs(totals.exento), '0,00'],
                ['Compras Internas Gravadas - Alicuota General (16%)', formatBs(totals.base16), formatBs(totals.iva16)],
                ['SUBTOTAL COMPRAS Y CREDITO FISCAL', formatBs(totals.exento + totals.base16), formatBs(totals.iva16)],
                ['(-) Retenciones IVA Practicadas / Declaradas', '0,00', totals.ivaRetenido !== 0 ? formatBs(-Math.abs(totals.ivaRetenido)) : '0,00'],
                ['(=) TOTAL COMPRAS NETAS (BASE / CREDITO)', formatBs(totals.exento + totals.base16), formatBs(totals.creditoFiscalNeto)]
            ],
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2 },
            headStyles: { fillColor: [220, 220, 220], textColor: 0, fontStyle: 'bold' },
            columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
            tableWidth: 195,
            margin: { left: 14 }
        });

        const bottomY = doc.lastAutoTable.finalY + 12;
        doc.setFontSize(7);
        doc.setTextColor(130);
        doc.text('Tipos: 01-Reg = Factura | 02-ND = Nota de Debito (+) | 03-NC = Nota de Credito (-). Providencia SNAT/2011/0071.', 14, bottomY);
        doc.setDrawColor(0);
        doc.line(230, bottomY, 330, bottomY);
        doc.text('Firma del Contribuyente / Rep. Legal', 255, bottomY + 4);

        doc.save(`Libro_Compras_SENIAT_${reportDateRange.start}_al_${reportDateRange.end}.pdf`);
    } catch (error) {
        console.error('Error Libro de Compras PDF:', error);
        Swal.fire('Error', 'No se pudo generar el Libro de Compras en PDF', 'error');
    }
};

export const exportPurchaseBookExcel = async (reportDateRange, ReportService, identity = {}) => {
    try {
        Swal.fire({ title: 'Exportando Libro de Compras...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        const res = await ReportService.getPurchaseBook({ startDate: reportDateRange.start, endDate: reportDateRange.end });
        const purchases = Array.isArray(res?.data) ? res.data : [];
        Swal.close();

        if (purchases.length === 0) return Swal.fire('Vacío', 'No hay compras en este rango', 'info');

        const { rows, totals } = buildPurchaseBookDataset(purchases);
        const companyName = sanitizePDF(identity.companyName || identity.tradeName || 'BMS Digital');
        const companyRif = normalizeRif(identity.companyDocument || 'J-00000000-0');
        const fmtNum = (n) => Number(n || 0).toFixed(2).replace('.', ',');

        const html = `
            <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
            <head><meta charset="utf-8"><style>
                table { border-collapse: collapse; font-family: Calibri, sans-serif; font-size: 10pt; }
                th { background: #1e293b; color: #fff; font-weight: bold; padding: 6px; border: 1px solid #cbd5e1; }
                td { padding: 5px; border: 1px solid #cbd5e1; }
                .num { text-align: right; mso-number-format:"#,##0.00"; }
                .txt { mso-number-format:"\\@"; }
                .nc { color: #dc2626; background: #fee2e2; }
                .bold { font-weight: bold; background: #f1f5f9; }
            </style></head>
            <body>
                <h3>LIBRO DE COMPRAS - ${companyName} (${companyRif})</h3>
                <p>Periodo: ${reportDateRange.start} al ${reportDateRange.end} | Expresado en Bolivares (Bs)</p>
                <table>
                    <thead><tr>
                        <th>FECHA</th><th>RIF</th><th>PROVEEDOR</th><th>TIPO</th><th>FACTURA</th><th>CONTROL</th><th>AFECTADA</th>
                        <th>TOTAL Bs</th><th>EXENTO Bs</th><th>BASE IMP.</th><th>%</th><th>IVA Bs</th>
                        <th>COMP. RET.</th><th>% RET</th><th>IVA RET. Bs</th>
                    </tr></thead>
                    <tbody>
                        ${rows.map(r => `
                            <tr class="${r.isNC ? 'nc' : ''}">
                                <td class="txt">${r.fecha}</td><td class="txt">${r.rif}</td><td class="txt">${r.proveedor}</td>
                                <td class="txt">${r.tipo}</td><td class="txt">${r.factura}</td><td class="txt">${r.control}</td>
                                <td class="txt">${r.afectada}</td><td class="num">${fmtNum(r.total)}</td>
                                <td class="num">${fmtNum(r.exento)}</td><td class="num">${fmtNum(r.base)}</td>
                                <td class="txt">${r.alicuota}</td><td class="num">${fmtNum(r.iva)}</td>
                                <td class="txt">${r.compRet}</td><td class="txt">${r.pctRet}</td><td class="num">${fmtNum(r.ivaRet)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
                <br/>
                <h4>RESUMEN DEL PERIODO (CREDITO FISCAL SENIAT)</h4>
                <table>
                    <thead><tr><th>CONCEPTO</th><th>BASE IMPONIBLE (Bs)</th><th>CREDITO FISCAL / TRIBUTO (Bs)</th></tr></thead>
                    <tbody>
                        <tr><td>Compras Internas No Gravadas (Exentas)</td><td class="num">${fmtNum(totals.exento)}</td><td class="num">0,00</td></tr>
                        <tr><td>Compras Internas Gravadas - Alicuota General (16%)</td><td class="num">${fmtNum(totals.base16)}</td><td class="num">${fmtNum(totals.iva16)}</td></tr>
                        <tr class="bold"><td>SUBTOTAL COMPRAS Y CREDITO FISCAL</td><td class="num">${fmtNum(totals.exento + totals.base16)}</td><td class="num">${fmtNum(totals.iva16)}</td></tr>
                        <tr><td>(-) Retenciones IVA Practicadas / Declaradas</td><td class="num">0,00</td><td class="num">${totals.ivaRetenido !== 0 ? fmtNum(-Math.abs(totals.ivaRetenido)) : '0,00'}</td></tr>
                        <tr class="bold"><td>(=) TOTAL COMPRAS NETAS (BASE / CREDITO)</td><td class="num">${fmtNum(totals.exento + totals.base16)}</td><td class="num">${fmtNum(totals.creditoFiscalNeto)}</td></tr>
                        <tr><td>Total Documentos (Exento + Base + IVA)</td><td class="num">${fmtNum(totals.total)}</td><td class="num">0,00</td></tr>
                    </tbody>
                </table>
            </body></html>`;

        const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `Libro_Compras_SENIAT_${reportDateRange.start}_al_${reportDateRange.end}.xls`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    } catch (error) {
        console.error('Error Libro de Compras Excel:', error);
        Swal.fire('Error', 'No se pudo exportar el Libro de Compras a Excel', 'error');
    }
};

// --- FUNCIÓN INTELIGENTE PARA EXPORTAR EXCEL NATIVO (MARCA BLANCA / UX PRO / ANCHOS AMPLIOS) ---
export const downloadCSV = (data, fileName, bcvRate) => {
    if (!data || data.length === 0) return Swal.fire('Vacío', 'No hay datos para exportar', 'info');

    const first = data[0];
    const isInventory = first.hasOwnProperty('stock') && first.hasOwnProperty('name');
    const isDailySummary = first.hasOwnProperty('sale_date') && first.hasOwnProperty('total_usd');
    const isKardex = first.hasOwnProperty('new_stock') && first.hasOwnProperty('reason');

    let processedData = [...data];
    let orderedHeaders = [];
    let rowMapper = null;

    const formatExcel = (num, decimals = 2) => {
        const parsed = parseFloat(num);
        return isNaN(parsed) ? '0,00' : parsed.toFixed(decimals).replace('.', ',');
    };

    if (isInventory) {
        processedData = processedData.filter(p => {
            const stock = parseFloat(p.stock) || 0;
            const isServiceFlag = p.is_service === true;
            const categoryText = (p.category || '').toUpperCase();
            const nameText = (p.name || '').toUpperCase();

            if (stock <= 0) return false;
            if (isServiceFlag) return false;
            if (categoryText.includes('SERVICIO')) return false;
            if (nameText.includes('AVANCE DE EFECTIVO')) return false;

            return true;
        });

        if (processedData.length === 0) {
            return Swal.fire('Atención', 'No hay mercancía física con stock para exportar.', 'info');
        }

        processedData.sort((a, b) => {
            const catA = (a.category || '').toUpperCase();
            const catB = (b.category || '').toUpperCase();
            if (catA < catB) return -1;
            if (catA > catB) return 1;
            return (a.name || '').toUpperCase().localeCompare((b.name || '').toUpperCase());
        });

        orderedHeaders = ["CODIGO", "CATEGORIA", "PRODUCTO", "UNIDAD", "CANTIDAD", "COSTO UNIT (Ref)", `COSTO UNIT (${tenantConfig.primaryCurrency})`, "TOTAL (Ref)", `TOTAL (${tenantConfig.primaryCurrency})`];

        rowMapper = (row) => {
            let unitMeasure = (row.unit_measure || 'UND').toUpperCase().trim();
            if (unitMeasure === 'KILO' || unitMeasure === 'KILOGRAMO') unitMeasure = 'KG';
            else if (unitMeasure === 'LITRO') unitMeasure = 'LT';
            else if (unitMeasure === 'UNIDAD') unitMeasure = 'UND';

            const stock = parseFloat(row.stock) || 0;
            const priceUsd = parseFloat(row.price_usd) || 0;
            const totalUsd = stock * priceUsd;

            return {
                "CODIGO": row.barcode || `INT-${row.id}`,
                "CATEGORIA": row.category ? row.category.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : 'General',
                "PRODUCTO": row.name ? row.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : '',
                "UNIDAD": unitMeasure,
                "CANTIDAD": formatExcel(stock, 3),
                "COSTO UNIT (Ref)": formatExcel(priceUsd),
                [`COSTO UNIT (${tenantConfig.primaryCurrency})`]: formatExcel(priceUsd * bcvRate),
                "TOTAL (Ref)": formatExcel(totalUsd),
                [`TOTAL (${tenantConfig.primaryCurrency})`]: formatExcel(totalUsd * bcvRate)
            };
        };

    } else if (isDailySummary) {
        orderedHeaders = ["Fecha", "Transacciones", "Total Recaudado (Ref)", `Total Recaudado (${tenantConfig.primaryCurrency})`];
        rowMapper = (row) => ({
            "Fecha": new Date(row.sale_date).toLocaleDateString('es-VE'),
            "Transacciones": row.tx_count,
            "Total Recaudado (Ref)": formatExcel(row.total_usd),
            [`Total Recaudado (${tenantConfig.primaryCurrency})`]: formatExcel(row.total_ves)
        });

    } else if (isKardex) {
        orderedHeaders = ["Fecha", "Hora", "Tipo", "Concepto", "Referencia", "Costo Lote ($)", "Cantidad", "Saldo Final"];
        rowMapper = (row) => ({
            "Fecha": new Date(row.created_at).toLocaleDateString('es-VE'),
            "Hora": new Date(row.created_at).toLocaleTimeString('es-VE'),
            "Tipo": row.type === 'IN' ? 'ENTRADA' : 'SALIDA',
            "Concepto": row.reason ? row.reason.replace(/_/g, ' ') : '-',
            "Referencia": row.document_ref || '-',
            "Costo Lote ($)": row.cost_usd ? formatExcel(row.cost_usd) : '-',
            "Cantidad": formatExcel(row.quantity, 3),
            "Saldo Final": formatExcel(row.new_stock, 3)
        });

    } else {
     orderedHeaders = ["Doc. Legal / Ref", "Control", "Fecha", "Cliente", "Documento", "Items", "Estado", "Pago", "IGTF (Bs)", "IVA Ret. (Bs)", "Comp. Ret.", "Saldo Pend. (Ref)", "Total Ref", `Total ${tenantConfig.primaryCurrency}`];
     rowMapper = (row) => {
         const igtfUsd = parseFloat(row.igtf_usd || 0);
         const rate = parseFloat(row.bcv_rate_snapshot || bcvRate || 0);
         const igtfVes = parseFloat(row.igtf_ves || (igtfUsd * rate) || 0);
         const retUsd = parseFloat(row.iva_retention_usd || 0);
         const retVes = parseFloat(row.iva_retention_ves || (retUsd * rate) || 0);
         const paidUsd = row.amount_paid_usd !== undefined ? parseFloat(row.amount_paid_usd || 0) : parseFloat(row.total_usd || 0);
         const remainingUsd = row.status === 'ANULADO' ? 0 : Math.max(0, parseFloat(row.total_usd || 0) - paidUsd - retUsd);
         const realUsd = parseFloat(row.total_usd || 0) + igtfUsd;
         const realVes = parseFloat(row.total_ves || 0) + igtfVes;
         return {
             "Doc. Legal / Ref": row.fiscal_invoice_number || row.correlativo_interno || row.id || row.sale_id,
             "Control": row.fiscal_control_number || row.control_number || '-',
             "Fecha": new Date(row.created_at).toLocaleString('es-VE'),
             "Cliente": row.full_name || row.client_name || 'Consumidor Final',
             "Documento": row.client_id || row.id_number || 'N/A',
             "Items": row.items_comprados || 'Sin detalle',
             "Estado": row.status,
             "Pago": row.payment_method,
             "IGTF (Bs)": formatExcel(igtfVes),
             "IVA Ret. (Bs)": formatExcel(retVes),
             "Comp. Ret.": row.iva_retention_voucher || '-',
             "Saldo Pend. (Ref)": formatExcel(remainingUsd),
             "Total Ref": formatExcel(realUsd),
             [`Total ${tenantConfig.primaryCurrency}`]: formatExcel(realVes)
         };
     };
 }

    let htmlTable = `
        <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
            <meta charset="utf-8">
            <style>
                table { border-collapse: collapse; width: 100%; font-family: Calibri, sans-serif; font-size: 11pt; }
                th { background-color: #1e293b; color: #ffffff; font-weight: bold; text-align: center; padding: 8px 12px; border: 1px solid #cbd5e1; }
                td { padding: 6px 10px; border: 1px solid #cbd5e1; vertical-align: middle; }
                .txt { mso-number-format:"\\@"; }
                .txt-center { mso-number-format:"\\@"; text-align: center; width: 120px; }
                .txt-cat { mso-number-format:"\\@"; width: 180px; }
                .txt-prod { mso-number-format:"\\@"; width: 320px; }
                .num { mso-number-format:"#,##0.00"; text-align: right; width: 140px; }
                .qty { mso-number-format:"#,##0.000"; text-align: right; width: 110px; }
                .int { mso-number-format:"0"; text-align: center; width: 110px; }
            </style>
        </head>
        <body>
            <table>
                <thead>
                    <tr>
                        ${orderedHeaders.map(h => `<th>${h}</th>`).join('')}
                    </tr>
                </thead>
                <tbody>
    `;

    processedData.forEach(originalRow => {
        const mappedRow = rowMapper(originalRow);
        htmlTable += "<tr>";
        orderedHeaders.forEach((header, idx) => {
            let value = mappedRow[header];
            if (value === null || value === undefined) value = '';

           const isIntCol = /TRANSACCIONES/i.test(header);
         const isQtyCol = /CANTIDAD|SALDO FINAL/i.test(header);
         const isNumericCol = /TOTAL|COSTO|IGTF|IVA RET|SALDO PEND/i.test(header);
            let cssClass = "txt";
            if (isIntCol) cssClass = "int";
            else if (isQtyCol) cssClass = "qty";
            else if (isNumericCol) cssClass = "num";
            else if (idx === 0) cssClass = "txt-center";
            else if (/ITEMS|PRODUCTO|DESCRIPCION/i.test(header)) cssClass = "txt-prod";
            else if (/CATEGORIA|CLIENTE/i.test(header)) cssClass = "txt-cat";

            htmlTable += `<td class="${cssClass}">${String(value)}</td>`;
        });
        htmlTable += "</tr>";
    });

    htmlTable += `
                </tbody>
            </table>
        </body>
        </html>
    `;

    const blob = new Blob([htmlTable], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `${fileName}_${new Date().toISOString().split('T')[0]}.xls`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
};

// =========================================================================
//  FUNCIÃ“N GENERADORA DE TICKET (DINÃMICA: TICKET TÃ‰RMICO O FORMA LIBRE)
// =========================================================================
// ðŸš¨ [NUEVO PARAMETRO] -> igtfUsd = 0
// ðŸš¨ [NUEVO PARAMETRO] -> discountUsd = 0
// ðŸš¨ [NUEVO PARAMETRO] -> userIdentity = null (Punto 4 UX/UI resuelto)
export const generateReceiptHTML = (saleId, customer, items, invoiceType = 'FISCAL', saleStatus = 'PAGADO', createdAt = new Date(), totalSaleUsd = 0, historicalRate = null, paymentMethod = 'NO ESPECIFICADO', bcvRate, igtfUsd = 0, discountUsd = 0, fiscalControlNumber = null, userIdentity = null) => {

    // ðŸš¨ FASE 1 - PUNTO 4: InyecciÃ³n de Marca Blanca
    // Fusionamos la configuraciÃ³n base (BMS Digital) con los datos fiscales reales de la empresa logueada
    const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;
    const configFiscalBrand = brand.configFiscal || {};
    const hasHistoricalIva = customer && customer._historicalIvaRate !== undefined && customer._historicalIvaRate !== null && customer._historicalIvaRate !== '';
    const ivaRate = hasHistoricalIva
        ? Number(customer._historicalIvaRate)
        : ((configFiscalBrand.defaultTaxRate !== undefined && configFiscalBrand.defaultTaxRate !== null)
            ? Number(configFiscalBrand.defaultTaxRate)
            : Number(brand.defaultTaxRate !== undefined ? brand.defaultTaxRate : 0.16));
    const isCompanyExempt = ivaRate === 0;

    const rate = historicalRate ? parseFloat(historicalRate) : bcvRate;
    const isVoided = saleStatus === 'ANULADO';

    let itemsToPrint = items;
    if (!items || items.length === 0) {
        itemsToPrint = [{
            name: 'SALDO INICIAL / DEUDA ANTIGUA',
            quantity: 1,
            price_usd: totalSaleUsd,
            is_taxable: false
        }];
    }

    let rawTotalBsExento = 0;
    let rawTotalBsBase = 0;
    let totalRefBase = 0;
    let rawTotalUsdGravable = 0;
    let hasAdvanceGlobal = false;

    // ðŸš¨ CONSTRUCCIÃ“N SIMULTÃNEA DE AMBOS FORMATOS
    let itemsTicketHTML = '';
    let itemsFormaLibreHTML = '';

    // 1. ITERACIÃ“N DE ITEMS (Con cumplimiento estricto Art. 34 Ley IVA)
    itemsToPrint.forEach(item => {
        const priceUsd = parseFloat(item.price_at_moment_usd || item.price_usd || 0);
        const qty = parseFloat(item.quantity);
        const totalItemUsd = priceUsd * qty;

        // Validación estricta de estatus gravable (Si la empresa es Exenta 0%, todo pasa a (E))
        const isTaxable = !isCompanyExempt && (item.is_taxable === true || item.is_taxable === 'true' || item.is_taxable === 1);

        // AsignaciÃ³n obligatoria del marcador (G) o (E) segÃºn Providencia
        const taxMark = isTaxable ? ' (G)' : ' (E)';

        let isAdvance = false;
        let capitalTotalUsd = 0;
        let commissionTotalUsd = 0;

        if (item.name && (item.name.toUpperCase().includes('AVANCE') || item.name.includes('[CAP:'))) {
            try {
                const match = item.name.match(/\[CAP:\s*([\d\.,]+)\]/i);
                if (match && match[1]) {
                    isAdvance = true;
                    hasAdvanceGlobal = true;
                    const unitCapital = parseFloat(match[1].replace(',', '.'));
                    capitalTotalUsd = unitCapital;
                    commissionTotalUsd = totalItemUsd - capitalTotalUsd;
                    if (commissionTotalUsd < 0) isAdvance = false;
                }
            } catch (e) { isAdvance = false; }
        }

        if (isAdvance) {
            const commissionBs = commissionTotalUsd * rate;
            const capitalBs = capitalTotalUsd * rate;
            rawTotalBsExento += capitalBs;

            if (isTaxable) {
                rawTotalBsBase += commissionBs;
                rawTotalUsdGravable += commissionTotalUsd;
            } else {
                rawTotalBsExento += commissionBs;
            }
            totalRefBase += totalItemUsd;

            // HTML para Ticket TÃ©rmico
            itemsTicketHTML += `
            <div class="item-row">
                <div class="col-qty">${qty}</div>
                <div class="col-desc">SERV. FINANCIERO (COMISIÓN)${taxMark}</div>
                <div class="col-price">${formatBs(commissionBs)}</div>
            </div>
            <div class="item-row" style="color:#555;">
                <div class="col-qty">-</div>
                <div class="col-desc">ENTREGA DE EFECTIVO (E)</div>
                <div class="col-price">${formatBs(capitalBs)}</div>
            </div>`;

            // HTML para Forma Libre (Tabla)
            itemsFormaLibreHTML += `
            <tr>
                <td style="text-align: left;">SERV. FINANCIERO (COMISIÓN)${taxMark}</td>
                <td style="text-align: center;">${qty}</td>
                <td style="text-align: right;">${formatBs(commissionBs / qty)}</td>
                <td style="text-align: right;">${formatBs(commissionBs)}</td>
            </tr>
            <tr>
                <td style="text-align: left; color:#555;">ENTREGA DE EFECTIVO (E)</td>
                <td style="text-align: center; color:#555;">-</td>
                <td style="text-align: right; color:#555;">-</td>
                <td style="text-align: right; color:#555;">${formatBs(capitalBs)}</td>
            </tr>`;

        } else {
            const subtotalItemBs = totalItemUsd * rate;
            totalRefBase += totalItemUsd;

            if (isTaxable) {
                rawTotalBsBase += subtotalItemBs;
                rawTotalUsdGravable += totalItemUsd;
            } else {
                rawTotalBsExento += subtotalItemBs;
            }

            const cleanName = item.name.replace(/\[CAP:.*?\]/i, '').trim();

            // ðŸš¨ UX PRO BLINDAJE: Limpieza nativa de decimales innecesarios (Ej: 10.000 -> 10 | 0.350 -> 0.35)
            // Esto asegura que la vista impresa sea impecable sin afectar la contabilidad.
            const displayQty = parseFloat(qty).toString();

            // HTML para Ticket TÃ©rmico
            itemsTicketHTML += `
            <div class="item-row">
                <div class="col-qty">${displayQty}</div>
                <div class="col-desc">${cleanName.substring(0, 30)}${taxMark}</div>
                <div class="col-price">${formatBs(subtotalItemBs)}</div>
            </div>`;

            // HTML para Forma Libre (Tabla)
            itemsFormaLibreHTML += `
            <tr>
                <td style="text-align: left;">${cleanName.substring(0, 45)}${taxMark}</td>
                <td style="text-align: center;">${displayQty}</td>
                <td style="text-align: right;">${formatBs(priceUsd * rate)}</td>
                <td style="text-align: right;">${formatBs(subtotalItemBs)}</td>
            </tr>`;
        }
    });

    // ðŸš¨ [CÃLCULOS FINALES CON DESCUENTO PRORRATEADO E IGTF INYECTADO]
    let totalBsExento = rawTotalBsExento;
    let totalBsBase = rawTotalBsBase;
    let totalUsdGravable = rawTotalUsdGravable;

    // Convertimos el descuento de Ref a Bs para el ticket local
    const discountBs = discountUsd * rate;

    // Si hay descuento, prorrateamos con el mismo redondeo exacto del Backend y Libro de Ventas
    if (discountUsd > 0 && totalRefBase > 0) {
        const proportionTaxable = rawTotalUsdGravable / totalRefBase;
        totalUsdGravable = parseFloat((rawTotalUsdGravable - (discountUsd * proportionTaxable)).toFixed(2));
        const totalUsdExento = parseFloat(((totalRefBase - discountUsd) - totalUsdGravable).toFixed(2));

        totalBsBase = totalUsdGravable * rate;
        totalBsExento = totalUsdExento * rate;
    }

    // 🚨 LECTURA DINÁMICA DE IMPUESTOS Y MONEDAS DESDE EL TENANT (ivaRate ya fue resuelto arriba)
    const igtfRateAmount = configFiscalBrand.igtfRate !== undefined ? configFiscalBrand.igtfRate : brand.igtfRate;
    const taxName = configFiscalBrand.taxName || brand.taxName;
    const primaryCurrency = brand.primaryCurrency || 'Bs';
    const secondaryCurrency = brand.secondaryCurrency || 'Ref';

    const ivaBs = totalBsBase * ivaRate;
    const ivaUsd = totalUsdGravable * ivaRate;

    // IGTF convertido a Bolívares y respaldo histórico si la tasa actual cambió a 0
    const igtfBs = igtfUsd * rate;
    const displayIgtfRate = (igtfUsd > 0 && (!igtfRateAmount || Number(igtfRateAmount) === 0)) ? 0.03 : Number(igtfRateAmount || 0);
    const igtfBaseBs = (igtfUsd > 0 && displayIgtfRate > 0) ? (igtfBs / displayIgtfRate) : 0;

    // Sumatoria Total ajustada con Impuestos
    const totalGeneralBs = totalBsExento + totalBsBase + ivaBs + igtfBs;
    const totalGeneralRef = (totalRefBase - discountUsd) + ivaUsd + igtfUsd;

    const clientName = customer.full_name || 'CONSUMIDOR FINAL';
    const clientId = customer.id_number || 'V-00000000';
    const clientDir = customer.institution || '';

    // =========================================================
    // ðŸš¨ FASE 5: LÃ“GICA DE BLINDAJE FISCAL MULTI-MODAL
    // =========================================================
    // Ahora reconocemos Forma Libre y ElectrÃ³nica como facturas legales
    const isFiscal = ['FISCAL', 'FORMA_LIBRE', 'ELECTRONIC', 'ELECTRONIC_BILLING'].includes(invoiceType);
    const isCredit = saleStatus === 'PENDIENTE' || saleStatus === 'PARCIAL';

    let docTitle = 'FACTURA';
    let noFiscalWarning = '';

    if (!isFiscal) {
        docTitle = 'ORDEN DE DESPACHO';
        noFiscalWarning = '<div class="warning-box">DOCUMENTO NO VÁLIDO COMO FACTURA</div>';
    }

    if (isCredit && !isFiscal) {
        docTitle = 'CONTROL DE CRÉDITO';
        noFiscalWarning = '<div class="warning-box">DOCUMENTO NO VÁLIDO COMO FACTURA</div>';
    }

    if (isVoided) {
        docTitle = 'DOCUMENTO ANULADO';
    }

    const dateStr = new Date(createdAt).toLocaleString('es-VE');

    // =====================================================================
    // ðŸš¨ RENDERIZADO 1: FORMA LIBRE (Media Carta / Carta)
    // =====================================================================
    // Leemos el modo real sin que el valor estático de tenantConfig pise al inquilino
    const activeDocMode = configFiscalBrand.invoiceMode || brand.invoiceMode || 'FORMA_LIBRE';
    // Si la empresa está en Máquina Fiscal (ticket térmico), nunca forzamos la plantilla media carta de Forma Libre
    const isFormaLibreMode = activeDocMode === 'FORMA_LIBRE' && invoiceType !== 'FISCAL';

    if (isFormaLibreMode && isFiscal && !isCredit) {

        // ðŸ›¡ï¸?PUNTO 1: CALCE DINÃMICO (Configurable por el usuario para esquivar el membrete)
        const marginTopMM = configFiscalBrand.formaLibreMarginTop || brand.formaLibreMarginTop || 45;
        const marginLeftMM = configFiscalBrand.formaLibreMarginLeft || brand.formaLibreMarginLeft || 10;
        const formSize = configFiscalBrand.printerPaperSize || brand.formaLibrePaperSize || 'half-letter';
        const pageHeight = formSize === 'letter' ? '279mm' : '140mm';

        // ðŸ›¡ï¸?PUNTO 2: IDENTIFICACIÃ“N CON SERIE DINÃMICA BLINDADA
        let docSerie = configFiscalBrand.formaLibreSerie || brand.formaLibreSerie || 'SERIE - A';

        // 1. Rescate Seguro AsÃ­ncrono (Lee lo que inyectÃ³ el Modal temporalmente)
        try {
            const printSerie = localStorage.getItem('bms_print_serie');
            const activeRegister = JSON.parse(localStorage.getItem('bms_active_register'));

            if (printSerie) {
                docSerie = printSerie; // ðŸš¨ Prioridad 1: Lee la variable del puente asÃ­ncrono (3 segundos)
            } else if (activeRegister && activeRegister.serie) {
                docSerie = activeRegister.serie; // Prioridad 2: La caja abierta actualmente
            }
        } catch (e) {
            // Ignorar silenciosamente si no existe
        }

        // 2. Extracción limpia de la Serie (Ej: "FL-A00000019" -> "A" -> "SERIE - A")
        if (fiscalControlNumber && typeof fiscalControlNumber === 'string') {
            const cleanedCtrl = fiscalControlNumber
                .replace(/^(?:FL|NC|ND|NE|T)-/i, '')
                .replace(/\d+$/, '')
                .trim();
            if (cleanedCtrl && /[a-zA-Z]/.test(cleanedCtrl)) {
                docSerie = cleanedCtrl.toUpperCase();
            }
        }

        // ðŸ›¡ï¸?BLINDAJE DE FORMATO: Si solo nos dio una letra (Ej: "B"), lo convertimos a "SERIE - B"
        const formattedSerie = docSerie.length === 1 ? `SERIE - ${docSerie.toUpperCase()}` : docSerie;

        // ðŸš€ FIX UX APLICADO: Extraemos solo los nÃºmeros de forma segura
        const cleanFormaLibreNum = String(saleId).replace(/[^0-9]/g, '');

        // 3. Armado Final Inteligente
        let finalInvoiceString = (fiscalControlNumber && fiscalControlNumber.includes('SERIE'))
            ? fiscalControlNumber // Si ya trae el formato completo desde la base de datos
            : `${formattedSerie} ${cleanFormaLibreNum.padStart(8, '0')}`;


        return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <style>
                /* Fuente monoespaciada para Epson LX 350 (Punto 3) */
                @import url('https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400;700&display=swap');
                @page { size: 216mm ${pageHeight}; margin: 0; }
                body {
                    font-family: 'Courier Prime', monospace;
                    font-size: 11px; color: #000; margin: 0; background: #fff;
                    padding-top: ${marginTopMM}mm; 
                    padding-left: ${marginLeftMM}mm;
                    padding-right: 15mm;
                    box-sizing: border-box; text-transform: uppercase;
                }
                .text-right { text-align: right; }
                .text-center { text-align: center; }
                .bold { font-weight: 700; }
            </style>
        </head>
        <body>
            ${isVoided ? '<div style="position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-30deg); font-size: 64px; color: rgba(0,0,0,0.1); font-weight: bold; border: 5px solid rgba(0,0,0,0.1); padding: 10px; z-index: -1;">ANULADO</div>' : ''}
            
            <div style="text-align: right; margin-bottom: 15px;">
                <div style="font-weight: 700; font-size: 13px;">Factura: ${finalInvoiceString}</div>
                <div>Fecha de Factura: ${new Date(createdAt).toLocaleDateString('es-VE')}</div>
            </div>

    <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
        <div><b>Cliente:</b> ${clientName}</div>
        <div><b>CI/RIF:</b> ${clientId}</div>
    </div>
    <div style="margin-bottom: 15px;">
        <div><b>Dirección:</b> ${clientDir || 'S/D'}</div>
    </div>

    <table style="width: 100%; border-collapse: collapse; margin-bottom: 15px;">
        <thead>
            <tr style="border-bottom: 1px dashed #000;">
                <th style="text-align: left; padding-bottom: 4px;">Descripción</th>
                <th style="text-align: center; padding-bottom: 4px;">Cantidad</th>
                <th style="text-align: right; padding-bottom: 4px;">Precio Bs</th>
                <th style="text-align: right; padding-bottom: 4px;">Total Bs</th>
            </tr>
        </thead>
        <tbody>
            ${itemsFormaLibreHTML}
        </tbody>
    </table>

    <div style="display: flex; justify-content: space-between; border-top: 1px solid #000; padding-top: 10px;">
        <div style="width: 50%; font-size: 10px; line-height: 1.4;">
            <p>Según el Art. 25 Ley del IVA y Art. 51<br/>Reglamento de la Ley del IVA.</p>
            <p style="margin-top: 10px;">
                <b>Tasa B.C.V:</b> ${formatBs(rate)}<br/>
                <b>Base IGTF Bs:</b> ${igtfUsd > 0 ? formatBs(igtfBaseBs) : '0,00'} &nbsp;&nbsp; <b>IGTF ${(displayIgtfRate * 100).toFixed(0)}% Bs:</b> ${formatBs(igtfBs)}
            </p>
            <p><b>Cajero:</b> CAJA PRINCIPAL &nbsp;&nbsp;&nbsp; <b>Total a Pagar $:</b> ${totalGeneralRef.toFixed(2)}</p>
            ${hasAdvanceGlobal ? '<p style="margin-top:5px; font-size:8px;">* AVANCE EFECTIVO: Operación no sujeta a venta.</p>' : ''}
        </div>
        <div style="width: 45%; font-size: 11px;">
            <div style="display: flex; justify-content: space-between; margin-bottom:2px;"><span>Sub Total Bs:</span> <span>${formatBs(rawTotalBsExento + rawTotalBsBase)}</span></div>
            <div style="display: flex; justify-content: space-between; margin-bottom:2px;"><span>Exento Bs:</span> <span>${formatBs(totalBsExento)}</span></div>
            <div style="display: flex; justify-content: space-between; margin-bottom:2px;"><span>Base Imponible Bs:</span> <span>${formatBs(totalBsBase)}</span></div>
            <div style="display: flex; justify-content: space-between; margin-bottom:2px;"><span>${taxName} (${(ivaRate * 100).toFixed(0)}%):</span> <span>${formatBs(ivaBs)}</span></div>
            <div style="display: flex; justify-content: space-between; margin-bottom:2px;"><span>Descuento:</span> <span>${formatBs(discountBs)}</span></div>
            <div style="display: flex; justify-content: space-between; font-weight: bold; font-size: 13px; margin-top: 8px;"><span>Total Factura Bs:</span> <span>${formatBs(totalGeneralBs)}</span></div>
        </div>
    </div>
</body>
</html>`;
    }

    // =====================================================================
    // ðŸš¨ RENDERIZADO 2: TICKET TÃ‰RMICO NORMAL (Control Interno / Imp. Fiscal)
    // =====================================================================
    // ðŸ›¡ï¸?PUNTOS 1, 2, 3 y 4 APLICADOS AQUÃ PARA EL TICKET PEQUEÃ‘O
    const ticketPaperSize = configFiscalBrand.printerPaperSize || brand.printerPaperSize || '80mm';
    const is58mm = ticketPaperSize === '58mm';
    const finalCompanyName = brand.companyName || brand.tradeName || 'EMPRESA NO DEFINIDA';
    const finalCompanyDocument = brand.companyDocument || 'J-00000000-0';
    const finalCompanyAddress = brand.companyAddress || 'Venezuela';
    const finalCompanyPhone = brand.companyPhone || '';

    // ExtracciÃ³n segura del mensaje al pie
    const receiptSecondary = configFiscalBrand.receiptSecondaryMessage || brand.receiptSecondaryMessage || 'Recibí conforme mercancía y servicios.';
    const receiptFooter = configFiscalBrand.receiptFooterMessage || brand.receiptFooterMessage || '*** GRACIAS POR SU COMPRA ***';


    // 🚀 FIX UX APLICADO: Conserva serie exacta en Facturación Electrónica (ej. A-421531)
    const isDigitalDoc = ['ELECTRONIC', 'ELECTRONIC_BILLING'].includes(invoiceType);
    const cleanRawNum = String(saleId || '').replace(/[^0-9]/g, '');
    const ticketNumber = isDigitalDoc
        ? String(saleId || '').trim()
        : cleanRawNum.padStart(8, '0');

    return `
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <title>Ticket ${ticketNumber}</title>
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700;900&display=swap');
        
        * { box-sizing: border-box; margin: 0; padding: 0; }
        
        @page { 
            margin: 0; 
            size: ${ticketPaperSize} auto;
        }
        
        /* ESTILO PARA LA PANTALLA (MODAL) */
        html, body { 
            background-color: #f1f5f9;
            display: flex;
            justify-content: center; /* Centra el ticket en la pantalla del monitor */
            align-items: flex-start;
            width: 100%;
            min-height: 100vh;
            padding: 10px 0;
            font-family: 'Roboto', sans-serif; 
        }
        
        .ticket-wrapper {
            background-color: #ffffff;
            width: ${is58mm ? '52mm' : '76mm'}; 
            padding: ${is58mm ? '10px' : '15px'};
            box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.1);
            font-size: ${is58mm ? '8.5px' : '10px'}; 
            line-height: 1.2;
            color: #000; 
            text-transform: uppercase;
            overflow: hidden;
        }
        
        .nums { font-variant-numeric: tabular-nums; letter-spacing: -0.5px; }
        .text-center { text-align: center; }
        .text-right { text-align: right; }
        .text-justify { text-align: justify; }
        .bold { font-weight: 700; }
        .black { font-weight: 900; }
        .divider { border-bottom: 1px dashed #000; margin: 4px 0; width: 100%; }
        .divider-bold { border-bottom: 2px solid #000; margin: 6px 0; width: 100%; }
        
        /* Ajuste de fuentes para evitar desbordes */
        .header-title { font-size: ${is58mm ? '13px' : '14px'}; margin-bottom: 2px; text-align: center; }
        .header-meta { font-size: ${is58mm ? '8.5px' : '9px'}; text-align: center; }
        
        /* ðŸš¨ CORRECCIÃ“N UX PANTALLA: RectÃ¡ngulo negro con texto blanco */
        .doc-type { margin-top: 6px; margin-bottom: 2px; font-size: ${is58mm ? '12px' : '14px'}; font-weight: 900; background: #000; color: #fff; text-align: center; letter-spacing: 0.5px; padding: 4px 0; border: 2px solid #000; }
        
        .warning-box { margin-top: 2px; font-size: ${is58mm ? '9px' : '10px'}; font-weight: 900; border: 2px solid #000; padding: 3px; text-align: center; }
        
        .client-grid { display: flex; flex-direction: column; margin-top: 5px; gap: 2px; width: 100%; }
        .client-row { display: flex; width: 100%; justify-content: space-between; align-items: flex-start; gap: 4px; font-size: ${is58mm ? '8.5px' : '9px'}; }
        .label { font-weight: 700; margin-right: 2px; white-space: nowrap; flex-shrink: 0; }
        .val { flex: 1; text-align: right; white-space: normal; word-break: break-word; overflow-wrap: break-word; }
        
        /* Sistema de columnas blindado */
        .item-container { margin: 6px 0; width: 100%; }
        .item-header { display: flex; width: 100%; font-size: ${is58mm ? '7.5px' : '8px'}; border-bottom: 1px solid #000; padding-bottom: 2px; margin-bottom: 4px; font-weight: 700; }
        .item-row { display: flex; width: 100%; margin-bottom: 3px; align-items: flex-start; font-size: ${is58mm ? '8.5px' : '9px'}; }
        
        .col-qty { width: 12%; text-align: left; flex-shrink: 0; }
        .col-desc { width: 56%; padding-right: 3px; line-height: 1.1; word-break: break-word; }
        .col-price { width: 32%; text-align: right; font-weight: 700; flex-shrink: 0; }
        
        .totals-area { display: flex; flex-direction: column; align-items: flex-end; margin-top: 5px; width: 100%; }
        .total-row { display: flex; justify-content: space-between; width: 100%; margin-bottom: 2px; font-size: ${is58mm ? '8.5px' : '9px'};}
        .total-val { font-weight: 700; text-align: right; }
        .final-total { font-size: ${is58mm ? '13px' : '14px'}; margin-top: 4px; padding-top: 4px; border-top: 2px solid #000; width: 100%; display: flex; justify-content: space-between; align-items: center; }
        .ref-total { font-size: ${is58mm ? '9.5px' : '10px'}; margin-top: 2px; text-align: right; width: 100%; }
        .legal-box { font-size: ${is58mm ? '8px' : '8px'}; text-transform: none; margin-top: 8px; line-height: 1.1; text-align: justify; }
        
        .watermark { position: fixed; top: 35%; left: 50%; transform: translate(-50%, -50%) rotate(-30deg); font-size: 32px; color: rgba(0, 0, 0, 0.1); border: 4px solid rgba(0, 0, 0, 0.1); padding: 5px; z-index: 999; font-weight: 900; pointer-events: none; }
        
        /* ðŸš¨ REGLAS ESTRICTAS PARA LA IMPRESORA TÃ‰RMICA (PAPEL FÃSICO) */
        @media print {
            html, body { 
                background-color: #ffffff !important; 
                display: block !important; /* Elimina el centrado de flexbox */
                padding: 0 !important;
                margin: 0 !important;
                width: 100% !important;
            }
            .ticket-wrapper {
                box-shadow: none !important;
                
                /* Ancho seguro para 58mm */
                width: ${is58mm ? '48mm' : '72mm'} !important; 
                max-width: ${is58mm ? '48mm' : '72mm'} !important;
                
                margin: 0 !important; 
                
                /* ðŸš¨ EL SECRETO DEL CENTRADO FÃSICO: Empujamos 5mm a la derecha desde adentro */
                padding: 0 1mm 0 5mm !important; 
            }
            
            /* ðŸš¨ MAGIA UX: Invertimos los colores solo al imprimir para que la tÃ©rmica no falle */
            .doc-type {
                background-color: #fff !important;
                color: #000 !important;
                border: 2px solid #000 !important;
            }
            
            .no-print { display: none; }
        }
    </style>
</head>
<body>
    <div class="ticket-wrapper">
        ${isVoided ? '<div class="watermark">ANULADO</div>' : ''}

        <div class="text-center">
            <div class="header-title black">${finalCompanyName}</div>
            <div class="header-meta bold">RIF: ${finalCompanyDocument}</div>
            <div class="header-meta" style="text-transform: none;">${finalCompanyAddress}</div>
            ${finalCompanyPhone ? `<div class="header-meta">Tel: ${finalCompanyPhone}</div>` : ''}
            
            <div class="doc-type bold">${docTitle}</div>
            ${noFiscalWarning}
        </div>

        <div class="client-grid">
            <div class="client-row"><span class="label">RAZÓN SOCIAL:</span><span class="val">${clientName}</span></div>
            <div class="client-row"><span class="label">CI/RIF:</span><span class="val nums">${clientId}</span></div>
            ${clientDir ? `<div class="client-row"><span class="label">DIR:</span><span class="val" style="font-size:${is58mm ? '8px' : '8px'}; white-space: normal; text-align: right;">${clientDir.substring(0, 140)}</span></div>` : ''}
            <div class="divider"></div>
            <div class="client-row">
                <span class="label">${isFiscal ? 'FACTURA NRO:' : 'DOCUMENTO NRO:'}</span><span class="val nums bold">${ticketNumber}</span>
            </div>
            <div class="client-row">
                <span class="label">FECHA:</span><span class="val nums">${dateStr}</span>
            </div>
        </div>

        <div class="divider-bold"></div>

        <div class="item-container">
            <div class="item-header">
                <div class="col-qty">CANT</div>
                <div class="col-desc">DESCRIPCIÓN</div>
                <div class="col-price">TOTAL</div>
            </div>
            <div class="nums">
                ${itemsTicketHTML}
            </div>
        </div>

        <div class="divider-bold"></div>

        <div class="totals-area nums">

            ${discountUsd > 0 ? `
            <div class="total-row" style="margin-bottom: 5px; color: #555;">
                <span class="label">SUBTOTAL BRUTO:</span>
                <span class="total-val">${formatBs(rawTotalBsExento + rawTotalBsBase)}</span>
            </div>
            <div class="total-row" style="margin-bottom: 5px; border-bottom: 1px dashed #000; padding-bottom: 3px;">
                <span class="label">(-) DESCUENTO:</span>
                <span class="total-val">-${formatBs(discountBs)}</span>
            </div>
            ` : ''}

            <div class="total-row"><span class="label">EXENTO:</span><span class="total-val">${formatBs(totalBsExento)}</span></div>
            <div class="total-row"><span class="label">BASE IMP:</span><span class="total-val">${formatBs(totalBsBase)}</span></div>
            <div class="total-row"><span class="label">${taxName} (${(ivaRate * 100).toFixed(0)}%):</span><span class="total-val">${formatBs(ivaBs)}</span></div>
            
            ${igtfUsd > 0 ? `
            <div class="total-row" style="margin-top: 3px; border-top: 1px dashed #000; padding-top: 3px;">
                <span class="label">IGTF (${(displayIgtfRate * 100).toFixed(0)}% s/Div):</span>
                <span class="total-val">${formatBs(igtfBs)}</span>
            </div>
            ` : ''}

            <div class="final-total">
                <span class="black">TOTAL ${primaryCurrency}</span>
                <span class="black">${formatBs(totalGeneralBs)}</span>
            </div>
            <div class="ref-total bold">${secondaryCurrency}: $${totalGeneralRef.toFixed(2)}</div>
            <div class="ref-total">Tasa BCV: Bs ${rate.toFixed(2)}</div>
            
            ${igtfUsd > 0 ? `<div class="ref-total" style="color: #555;">(Incluye IGTF Ref ${igtfUsd.toFixed(2)})</div>` : ''}
        </div>

        <div style="margin-top: 6px; border-top: 1px dashed #000; padding-top: 4px;">
            <div class="bold" style="font-size: ${is58mm ? '9px' : '10px'};">MÉTODO DE PAGO:</div>
            <div style="font-size: ${is58mm ? '10px' : '11px'}; margin-top: 2px;" class="bold">
                ${paymentMethod}
            </div>
        </div>

        ${isCredit ? '<div class="text-center black warning-box">VENTA A CRÉDITO - POR PAGAR</div>' : ''}

        <div class="legal-box">
            ${receiptSecondary}
            ${hasAdvanceGlobal ? '<br/><br/><strong>* AVANCE EFECTIVO:</strong> Declaro recibir a mi satisfacción el monto detallado como "ENTREGA DE EFECTIVO", operación no sujeta a venta.' : ''}
        </div>

        <div class="text-center" style="font-size:${is58mm ? '9px' : '10px'}; margin-top:10px; font-weight: bold; padding-bottom: 20px;">
            ${receiptFooter}
            <br/><br/>.
        </div>
    </div> <!-- FIN TICKET WRAPPER -->
</body>
</html>
`;
}

// --- FUNCIÃ“N REPORTE PDF (UX PREMIUM MARCA BLANCA) ---
export const printClosingReport = (shift, tenantIdentity = null) => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.width;
    const pageHeight = doc.internal.pageSize.height;

    // ðŸš€ EXTRACCIÃ“N DINÃMICA DE MARCA BLANCA (Con Fallbacks de Seguridad)
    const companyName = tenantIdentity?.companyName || tenantIdentity?.tradeName || tenantConfig.companyName || 'EMPRESA';
    const companyDoc = tenantIdentity?.companyDocument || tenantConfig.companyDocument || 'J-00000000-0';
    const companyAddress = tenantIdentity?.companyAddress || tenantConfig.companyAddress || 'Venezuela';

    // --- ðŸ¢ DATOS FISCALES DINÃMICOS ---
    const FISCAL_INFO = {
        name: sanitizePDF(companyName),
        rif: sanitizePDF(companyDoc),
        address: sanitizePDF(companyAddress),
        providencia: "Providencia Administrativa SNAT/2024/00012"
    };

    const colors = {
        header: [15, 23, 42],
        textHeader: [255, 255, 255],
        textDark: [30, 41, 59],
        textLight: [100, 116, 139],
        accent: [37, 99, 235],
        bgRow: [248, 250, 252],
        line: [226, 232, 240]
    };

    doc.setFillColor(...colors.header);
    doc.rect(0, 0, pageWidth, 40, 'F');

    doc.setFontSize(18);
    doc.setTextColor(...colors.textHeader);
    doc.setFont('helvetica', 'bold');
    doc.text("REPORTE DE CIERRE (Z)", 14, 15);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text(FISCAL_INFO.name, 14, 22);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`RIF: ${FISCAL_INFO.rif}`, 14, 26);
    const splitAddress = doc.splitTextToSize(FISCAL_INFO.address, 110);
    doc.text(splitAddress, 14, 30);

    doc.setFontSize(10);
    doc.setTextColor(203, 213, 225);
    doc.text(`CONTROL FISCAL INTERNO`, pageWidth - 14, 15, { align: 'right' });

    doc.setFontSize(9);
    // ðŸš€ FIX APLICADO: Imprimimos el correlativo interno secuencial si existe, sino caemos al ID global
    doc.text(`TURNO ID: #${shift.correlativo_interno || shift.id}`, pageWidth - 14, 22, { align: 'right' });
    doc.text(`${new Date(shift.opened_at).toLocaleDateString('es-VE')} ${new Date().toLocaleTimeString('es-VE')}`, pageWidth - 14, 30, { align: 'right' });

    let y = 55;

    doc.setFontSize(11);
    doc.setTextColor(...colors.textDark);
    doc.setFont('helvetica', 'bold');
    doc.text("1. CONCILIACION DE EFECTIVO (GAVETA)", 14, y);

    doc.setDrawColor(...colors.accent);
    doc.setLineWidth(0.5);
    doc.line(14, y + 2, pageWidth - 14, y + 2);
    y += 10;

    const drawSummaryRow = (label, vesVal, usdVal, isDeduction = false, isTotal = false) => {
        const xValVes = 140;
        const xValUsd = 180;

        doc.setFontSize(10);
        doc.setFont('helvetica', isTotal ? 'bold' : 'normal');
        doc.setTextColor(...(isDeduction ? [220, 38, 38] : (isTotal ? colors.textDark : colors.textLight)));

        doc.text(label, 14, y);

        const prefix = isDeduction ? '-' : '';
        doc.text(`${prefix}${tenantConfig.primaryCurrency || 'Bs'} ${vesVal.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`, xValVes, y, { align: 'right' });
        doc.text(`${prefix}$${usdVal.toFixed(2)}`, xValUsd, y, { align: 'right' });

        y += 7;
    };

    const baseVes = parseFloat(shift.initial_cash_ves || 0);
    const baseUsd = parseFloat(shift.initial_cash_usd || 0);
    const ventasVes = parseFloat(shift.system_cash_ves || 0);
    const ventasUsd = parseFloat(shift.system_cash_usd || 0);
    const avancesVes = parseFloat(shift.cash_outflows_ves || 0);
    const avancesUsd = parseFloat(shift.cash_outflows_usd || 0);

    const esperadoVes = (baseVes + ventasVes) - avancesVes;
    const esperadoUsd = (baseUsd + ventasUsd) - avancesUsd;

    drawSummaryRow("(+) Fondo de Caja Inicial", baseVes, baseUsd);
    drawSummaryRow("(+) Ventas en Efectivo", ventasVes, ventasUsd);

    if (avancesVes > 0 || avancesUsd > 0) {
        drawSummaryRow("(-) Avances / Retiros", avancesVes, avancesUsd, true);
    }

    doc.setDrawColor(200, 200, 200);
    doc.line(100, y - 4, pageWidth - 14, y - 4);

    drawSummaryRow("(=) TOTAL ESPERADO EN GAVETA", esperadoVes, esperadoUsd, false, true);

    y += 10;

    doc.setFontSize(11);
    doc.setTextColor(...colors.textDark);
    doc.setFont('helvetica', 'bold');
    doc.text("2. DESGLOSE POR METODO DE PAGO", 14, y);
    doc.setDrawColor(...colors.accent);
    doc.line(14, y + 2, pageWidth - 14, y + 2);
    y += 12;

    doc.setFillColor(...colors.bgRow);
    doc.rect(14, y - 6, pageWidth - 28, 10, 'F');
    doc.setFontSize(9);
    doc.text("METODO", 18, y);
    doc.text("ESPERADO (SISTEMA)", 90, y, { align: 'right' });
    doc.text("CONTADO (REAL)", 140, y, { align: 'right' });
    doc.text("DIFERENCIA", 190, y, { align: 'right' });
    y += 12;

    const drawTableRow = (label, sysBs, sysRef, realBs, realRef) => {
        const diffBs = realBs - sysBs;
        const diffRef = realRef - sysRef;

        if (sysBs === 0 && sysRef === 0 && realBs === 0 && realRef === 0) return;

        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...colors.textDark);
        doc.text(label, 18, y);

        doc.setFont('helvetica', 'normal');
        doc.text(`${tenantConfig.primaryCurrency || 'Bs'} ${sysBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`, 90, y, { align: 'right' });
        doc.setTextColor(...colors.textLight);
        doc.setFontSize(8);
        doc.text(`Ref ${sysRef.toFixed(2)}`, 90, y + 4, { align: 'right' });

        doc.setFontSize(9);
        doc.setTextColor(...colors.textDark);
        doc.text(`${tenantConfig.primaryCurrency || 'Bs'} ${realBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`, 140, y, { align: 'right' });
        doc.setTextColor(...colors.textLight);
        doc.setFontSize(8);
        doc.text(`Ref ${realRef.toFixed(2)}`, 140, y + 4, { align: 'right' });

        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        if (Math.abs(diffBs) < 1) doc.setTextColor(22, 163, 74);
        else doc.setTextColor(220, 38, 38);
        doc.text(`${tenantConfig.primaryCurrency || 'Bs'} ${diffBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`, 190, y, { align: 'right' });

        if (Math.abs(diffRef) < 0.1) doc.setTextColor(22, 163, 74);
        else doc.setTextColor(220, 38, 38);
        doc.setFontSize(8);
        doc.text(`Ref ${diffRef.toFixed(2)}`, 190, y + 4, { align: 'right' });

        doc.setDrawColor(240, 240, 240);
        doc.line(14, y + 6, pageWidth - 14, y + 6);

        y += 14;
    };

    drawTableRow("Efectivo (Gaveta)", esperadoVes, esperadoUsd, parseFloat(shift.real_cash_ves || 0), parseFloat(shift.real_cash_usd || 0));
    drawTableRow("Pago Movil", parseFloat(shift.system_pago_movil || 0), 0, parseFloat(shift.real_pago_movil || 0), 0);
    drawTableRow("Punto de Venta", parseFloat(shift.system_punto || 0), 0, parseFloat(shift.real_punto || 0), 0);
    drawTableRow("Zelle", 0, parseFloat(shift.system_zelle || 0), 0, parseFloat(shift.real_zelle || 0));

    y += 10;
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.setFont('helvetica', 'italic');
    doc.text(FISCAL_INFO.providencia, 14, pageHeight - 15);
    doc.text(`Documento generado por Sistema ${FISCAL_INFO.name}`, pageWidth - 14, pageHeight - 15, { align: 'right' });

    doc.save(`Cierre_Fiscal_${shift.id}.pdf`);
};


// --- FUNCI¨®N GENERAR REPORTE PDF (DISE?O MODERNO: MARCA BLANCA FULL PRO) ---
export const exportReportToPDF = (analyticsData, reportDateRange, tenantBrand = null) => {
    if (!analyticsData || !analyticsData.salesOverTime) {
        return Swal.fire('Sin datos', 'No hay información para generar el reporte.', 'warning');
    }

    const doc = new jsPDF();

    // ?? EXTRACCI¨®N BLINDADA CON SANITIZADOR
    const brandName = (tenantBrand?.companyName || tenantBrand?.tradeName || tenantConfig?.companyName || 'BMS Digital');
    const safeName = sanitizePDF(brandName);
    const safeId = tenantBrand?.companyDocument || tenantBrand?.id_number || tenantConfig?.companyDocument || tenantConfig?.id_number || 'J-00000000-0';
    const safePhone = sanitizePDF(tenantBrand?.companyPhone || tenantBrand?.phone || tenantConfig?.companyPhone || tenantConfig?.phone || '');
    const safeAddress = sanitizePDF(tenantBrand?.companyAddress || tenantBrand?.address || tenantConfig?.companyAddress || tenantConfig?.address || '');

    const colors = {
        primary: [0, 86, 179],
        secondary: [225, 29, 43],
        darkText: [30, 41, 59],
        lightText: [100, 116, 139],
        bgLight: [248, 250, 252],
        border: [226, 232, 240]
    };

    const drawModernCard = (x, y, width, height, title, valueRef, valueBs, accentColor) => {
        doc.setDrawColor(...colors.border);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(x, y, width, height, 4, 4, 'FD');

        doc.setFillColor(...accentColor);
        doc.rect(x + 1, y + 1, width - 2, 2, 'F');

        doc.setTextColor(...colors.lightText);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.text(title.toUpperCase(), x + 6, y + 12);

        doc.setTextColor(...accentColor);
        doc.setFontSize(14);
        doc.setFont('helvetica', 'bold');
        doc.text(valueRef, x + 6, y + 20);

        if (valueBs) {
            doc.setFontSize(9);
            doc.setTextColor(...colors.darkText);
            doc.setFont('helvetica', 'bold');
            doc.text(valueBs, x + 6, y + 26);
        }
    };

    doc.setFillColor(...colors.primary);
    doc.rect(0, 0, 210, 4, 'F');

    doc.setFontSize(22);
    doc.setTextColor(...colors.darkText);
    doc.setFont('helvetica', 'bold');
    doc.text("Reporte Gerencial", 14, 25);

    // IMPRESI¨®N DE DATOS JUR¨ªDICOS MULTI-INQUILINO
    let headerY = 31;
    doc.setFontSize(10);
    doc.setTextColor(...colors.darkText);
    doc.setFont('helvetica', 'bold');
    doc.text(safeName, 14, headerY);

    doc.setFontSize(9);
    doc.setTextColor(...colors.lightText);
    doc.setFont('helvetica', 'normal');
    headerY += 5;
    doc.text(`RIF: ${safeId}`, 14, headerY);

    if (safePhone || safeAddress) {
        headerY += 4;
        const extraInfo = [safePhone ? `Tel: ${safePhone}` : '', safeAddress ? `Dir: ${safeAddress}` : ''].filter(Boolean).join(' | ');
        doc.text(extraInfo.length > 95 ? extraInfo.substring(0, 95) + '...' : extraInfo, 14, headerY);
    }

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...colors.primary);
    headerY += 6;

    // ??? FIX DEFINITIVO (DD/MM/YYYY limpio)
    const formatSafeDate = (dStr) => {
        if (!dStr) return '';
        const parts = String(dStr).split('-');
        if (parts.length === 3) {
            const [year, month, day] = parts;
            return `${day}/${month}/${year}`;
        }
        return dStr;
    };

    const dateStart = formatSafeDate(reportDateRange.start);
    const dateEnd = formatSafeDate(reportDateRange.end);

    doc.text(`Periodo: ${dateStart} al ${dateEnd}`, 14, headerY);

    doc.setFontSize(8);
    doc.setTextColor(...colors.lightText);
    doc.setFont('helvetica', 'normal');
    doc.text(`Generado: ${new Date().toLocaleString('es-VE')}`, 196, 25, { align: 'right' });


    let finalY = headerY + 8;
    doc.setFontSize(12);
    doc.setTextColor(...colors.darkText);
    doc.setFont('helvetica', 'bold');
    doc.text("Resumen Ejecutivo", 14, finalY);
    finalY += 8;

    const totalUSD = analyticsData.salesOverTime.reduce((acc, day) => acc + parseFloat(day.total_usd), 0);
    const totalVES = analyticsData.salesOverTime.reduce((acc, day) => acc + parseFloat(day.total_ves), 0);
    const totalTransacciones = analyticsData.salesOverTime.reduce((acc, day) => acc + parseInt(day.tx_count), 0);

    const ticketPromedioUSD = totalTransacciones > 0 ? totalUSD / totalTransacciones : 0;
    const ticketPromedioVES = totalTransacciones > 0 ? totalVES / totalTransacciones : 0;

    const cardWidth = 58;
    const cardHeight = 32;
    const gap = 6;

    drawModernCard(
        14, finalY, cardWidth, cardHeight,
        "Dinero Recaudado",
        `Ref ${totalUSD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        `${tenantConfig.primaryCurrency} ${totalVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        colors.primary
    );

    drawModernCard(
        14 + cardWidth + gap, finalY, cardWidth, cardHeight,
        "Transacciones",
        `${totalTransacciones}`,
        "Operaciones exitosas",
        colors.darkText
    );

    const ticketColor = ticketPromedioUSD > 50 ? colors.primary : colors.secondary;
    drawModernCard(
        14 + (cardWidth + gap) * 2, finalY, cardWidth, cardHeight,
        "Ticket Promedio",
        `Ref ${ticketPromedioUSD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        `${tenantConfig.primaryCurrency} ${ticketPromedioVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        ticketColor
    );

    finalY += cardHeight + 15;

    const cleanTableStyles = {
        theme: 'striped',
        headStyles: {
            fillColor: colors.primary,
            textColor: 255,
            fontStyle: 'bold',
            halign: 'left',
            cellPadding: 3
        },
        bodyStyles: { textColor: colors.darkText, fontSize: 9, cellPadding: 3 },
        alternateRowStyles: { fillColor: colors.bgLight },
        styles: { lineColor: 255, lineWidth: 0.1 }
    };

    doc.setFontSize(11);
    doc.setTextColor(...colors.darkText);
    doc.text("1. Evolucion de Ventas Diarias", 14, finalY);
    finalY += 4;

    autoTable(doc, {
        ...cleanTableStyles,
        startY: finalY,
        head: [['Fecha', 'Ops', 'Recaudado (Ref)', `Recaudado (${tenantConfig.primaryCurrency})`]],
        body: analyticsData.salesOverTime.map(row => [
            new Date(row.sale_date).toLocaleDateString('es-VE'),
            row.tx_count,
            `Ref ${parseFloat(row.total_usd).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            `${tenantConfig.primaryCurrency} ${parseFloat(row.total_ves).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        ]),
        columnStyles: {
            0: { cellWidth: 35 },
            1: { halign: 'center' },
            2: { fontStyle: 'bold', halign: 'right', textColor: colors.primary },
            3: { halign: 'right', textColor: colors.darkText }
        }
    });

    finalY = doc.lastAutoTable.finalY + 15;

    if (finalY > 230) { doc.addPage(); finalY = 20; }

    doc.setFontSize(11);
    doc.setTextColor(...colors.darkText);
    doc.text("2. Productos Mas Vendidos (Top 10)", 14, finalY);
    finalY += 4;

    autoTable(doc, {
        ...cleanTableStyles,
        startY: finalY,
        head: [['Producto', 'Unidades', 'Ingreso (Ref)']],
        headStyles: { ...cleanTableStyles.headStyles, fillColor: colors.secondary },
        // ?? APLICANDO SANITIZADOR AL PRODUCTO ESTRELLA
        body: (analyticsData.topProducts || []).slice(0, 10).map(row => [
            sanitizePDF(row.name || 'Desconocido'),
            `${parseFloat(row.total_qty || 0)}`,
            `Ref ${parseFloat(row.total_revenue || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        ]),
        columnStyles: {
            1: { halign: 'center' },
            2: { halign: 'right', fontStyle: 'bold' }
        }
    });

    finalY = doc.lastAutoTable.finalY + 15;

    if (finalY > 230) { doc.addPage(); finalY = 20; }

    doc.setFontSize(11);
    doc.setTextColor(...colors.darkText);
    doc.text("3. Rendimiento por Categoria", 14, finalY);
    finalY += 4;

    autoTable(doc, {
        ...cleanTableStyles,
        startY: finalY,
        head: [['Categoria', 'Participacion', 'Total (Ref)']],
        body: (analyticsData.salesByCategory || []).map(row => {
            const percentage = totalUSD > 0 ? (parseFloat(row.total_usd || 0) / totalUSD * 100).toFixed(1) : 0;

            // ?? APLICANDO SANITIZADOR A LA CATEGOR¨ªA
            let catName = sanitizePDF(row.category || 'Sin Categoria');
            if (catName.toLowerCase().includes('categoria') || catName.toLowerCase().includes('categora')) {
                catName = 'Sin Categoria';
            }

            return [
                catName,
                `${percentage}%`,
                `Ref ${parseFloat(row.total_usd || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
            ]
        }),
        columnStyles: {
            1: { halign: 'center', textColor: colors.lightText, fontSize: 8 },
            2: { halign: 'right', fontStyle: 'bold' }
        }
    });

    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setDrawColor(...colors.border);
        doc.line(14, 285, 196, 285);

        doc.setFontSize(8);
        doc.setTextColor(...colors.lightText);
        doc.text(`Sistema ${safeName} - Reporte Gerencial`, 14, 290);
        doc.text(`${i} / ${pageCount}`, 196, 290, { align: 'right' });
    }

    doc.save(`Reporte_Gerencial_${reportDateRange.start}.pdf`);
};

// =========================================================================
// ?? 1. REPORTE DE REPOSICION Y STOCK CRITICO (BIMONETARIO / UX PRO / LEGAL)
// =========================================================================
export const printLowStockReportPDF = (allProducts, bcvRate, userIdentity = null) => {

    // ?? 1. FILTRADO: Garantizamos precios y excluimos intangibles (Servicios)
    const lowStockProducts = allProducts.filter(p => {
        const stock = parseFloat(p.stock) || 0;
        return stock <= 10 && !p.is_service;
    });

    if (!lowStockProducts || lowStockProducts.length === 0) {
        return Swal.fire('Inventario Sano', 'No existen articulos en nivel critico de reposicion.', 'info');
    }

    // ?? 2. ORDEN LEGAL VENEZOLANO Y LOG¨ªSTICO: Alfab¨¦ticamente por Categor¨ªa, luego por Nombre
    lowStockProducts.sort((a, b) => {
        const catA = (a.category || '').toUpperCase();
        const catB = (b.category || '').toUpperCase();
        if (catA < catB) return -1;
        if (catA > catB) return 1;

        const nameA = (a.name || '').toUpperCase();
        const nameB = (b.name || '').toUpperCase();
        return nameA.localeCompare(nameB);
    });

    // ?? 3. FASE MARCA BLANCA
    const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;
    const finalCompanyName = brand.companyName || brand.tradeName || tenantConfig.companyName;
    const finalCompanyDocument = brand.companyDocument || tenantConfig.companyDocument;

    const doc = new jsPDF('p', 'mm', 'a4'); // Orientacion Vertical
    const pageWidth = doc.internal.pageSize.width;

    const colors = {
        header: [30, 41, 59],
        accent: [225, 29, 72], // Rose/Red alerta
        bg: [248, 250, 252]
    };

    const formatQty = (val) => {
        const num = parseFloat(val);
        return isNaN(num) ? '0' : num.toString();
    };

    // Header Corporativo (Sin Acentos)
    doc.setFillColor(...colors.header);
    doc.rect(0, 0, pageWidth, 32, 'F');

    doc.setFontSize(14);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text("REPORTE DE ARTICULOS CON STOCK BAJO", 14, 11);

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text("CONTROL DE QUIEBRE DE INVENTARIO Y REPOSICION", 14, 17);

    // Sanitizamos la Razon Social
    const safeName = finalCompanyName.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    doc.text(`RIF: ${finalCompanyDocument}  |  Razon Social: ${safeName}`, 14, 23);

    const dateStr = new Date().toLocaleString('es-VE');
    doc.setFontSize(8);
    doc.text(`Emision: ${dateStr}`, pageWidth - 14, 11, { align: 'right' });
    doc.text(`Tasa Base BCV: Bs ${formatBs(bcvRate)}`, pageWidth - 14, 17, { align: 'right' });
    doc.text(`Expresado en: Bs y Divisa Referencial (Ref)`, pageWidth - 14, 23, { align: 'right' });

    // Tarjeta de Resumen
    const startY = 38;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, startY, pageWidth - 28, 16, 2, 2, 'S');

    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text("TOTAL ARTICULOS EN RIESGO", 35, startY + 5, { align: 'center' });
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...colors.accent);
    doc.text(`${lowStockProducts.length}`, 35, startY + 12, { align: 'center' });

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text("ESTADO OPERATIVO", 120, startY + 5, { align: 'center' });
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text("REQUIERE ORDEN DE COMPRA", 120, startY + 12, { align: 'center' });

    // Tabla de Productos Bimonetaria
    autoTable(doc, {
        startY: startY + 22,
        // ?? UX PRO: Intercambiamos Categor¨ªa y Descripci¨®n para mayor orden visual
        head: [['CODIGO', 'CATEGORIA', 'DESCRIPCION', 'EXISTENCIA', 'COSTO (Bs)', 'COSTO (Ref)', 'TOTAL (Bs)', 'TOTAL (Ref)']],
        body: lowStockProducts.map(p => {
            const stock = parseFloat(p.stock) || 0;
            const priceUsd = parseFloat(p.price_usd) || 0;
            const totalUSD = stock * priceUsd;

            const priceBs = priceUsd * bcvRate;
            const totalBs = totalUSD * bcvRate;

            // UX PRO: Normalizaci¨®n de la unidad de medida (Kilo -> KG)
            let unitMeasure = (p.unit_measure || 'UND').toUpperCase().trim();
            if (unitMeasure === 'KILO' || unitMeasure === 'KILOGRAMO') unitMeasure = 'KG';
            else if (unitMeasure === 'LITRO') unitMeasure = 'LT';
            else if (unitMeasure === 'UNIDAD') unitMeasure = 'UND';

            const cleanName = p.name ? p.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").substring(0, 30) : 'N/A';
            const cleanCat = p.category ? p.category.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : 'General';

            return [
                p.barcode || `INT-${p.id}`,
                cleanCat,
                cleanName,
                `${formatQty(stock)} ${unitMeasure}`,
                formatBs(priceBs),
                formatUSD(priceUsd),
                formatBs(totalBs),
                formatUSD(totalUSD)
            ];
        }),
        styles: { fontSize: 7.5, cellPadding: 2 },
        headStyles: { fillColor: colors.header, textColor: 255, fontStyle: 'bold', halign: 'center' },
        columnStyles: {
            0: { cellWidth: 20 },
            1: { cellWidth: 25 }, // Asignamos ancho fijo a la Categor¨ªa
            2: { cellWidth: 'auto' }, // La Descripci¨®n toma el espacio restante
            3: { halign: 'center', fontStyle: 'bold', textColor: colors.accent },
            4: { halign: 'right' },
            5: { halign: 'right', textColor: [0, 86, 179] },
            6: { halign: 'right', fontStyle: 'bold' },
            7: { halign: 'right', fontStyle: 'bold', textColor: [0, 86, 179] }
        },
        alternateRowStyles: { fillColor: colors.bg }
    });

    const finalY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text("Reporte generado para planificacion de compras segun existencias minimas de seguridad.", 14, finalY);
    doc.text("Base Legal: Providencia Administrativa 0071 (SUNDDE) y control interno de valorizacion bimonetaria.", 14, finalY + 4);

    doc.save(`Stock_Critico_Reposicion_${new Date().toISOString().split('T')[0]}.pdf`);
};


// =========================================================================
// ?? 2. REPORTE DE CONTROL SANITARIO Y VENCIMIENTO DE LOTES (SACS / FEFO / UX PRO)
// =========================================================================
export const printBatchExpirationReportPDF = (products, bcvRate, userIdentity = null) => {
    const batchRows = [];

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    products.forEach(prod => {
        if (prod.is_perishable && parseFloat(prod.stock) > 0 && prod.expiration_date) {
            const [year, month, day] = prod.expiration_date.split('-');
            const expDate = new Date(year, month - 1, day);

            const diffTime = expDate.getTime() - today.getTime();
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            let status = 'VIGENTE';
            if (diffDays < 0) status = 'VENCIDO';
            else if (diffDays <= 30) status = 'CRITICO';
            else if (diffDays <= 60) status = 'PRECAUCION';

            // ?? UX PRO: Normalizaci¨®n de unidad (Kilo -> KG)
            let unitMeasure = (prod.unit_measure || 'UND').toUpperCase().trim();
            if (unitMeasure === 'KILO' || unitMeasure === 'KILOGRAMO') unitMeasure = 'KG';
            else if (unitMeasure === 'LITRO') unitMeasure = 'LT';
            else if (unitMeasure === 'UNIDAD') unitMeasure = 'UND';

            batchRows.push({
                id: prod.id,
                name: prod.name,
                category: prod.category || 'General',
                unit: unitMeasure,
                barcode: prod.barcode || `INT-${prod.id}`,
                expiration_date: expDate.toLocaleDateString('es-VE'),
                days_left: diffDays < 0 ? 0 : diffDays,
                stock: parseFloat(prod.stock) || 0,
                cost_usd: parseFloat(prod.price_usd) || 0,
                status
            });
        }
    });

    if (batchRows.length === 0) {
        return Swal.fire('Inventario Sano', 'No hay productos perecederos con riesgo de vencimiento o no tienen fecha asignada.', 'info');
    }

    // ?? ORDEN LEGAL Y SANITARIO (PRINCIPIO MIXTO): Categor¨ªa -> D¨ªas Restantes (FEFO) -> Nombre
    batchRows.sort((a, b) => {
        // 1. Agrupamos por Categor¨ªa (A -> Z)
        const catA = (a.category || '').toUpperCase();
        const catB = (b.category || '').toUpperCase();
        if (catA < catB) return -1;
        if (catA > catB) return 1;

        // 2. Si son de la misma categor¨ªa, el m¨¢s cr¨ªtico (FEFO) va primero
        if (a.days_left !== b.days_left) {
            return a.days_left - b.days_left;
        }

        // 3. Si empatan en categor¨ªa y fecha, ordenamos por Nombre (A -> Z)
        const nameA = (a.name || '').toUpperCase();
        const nameB = (b.name || '').toUpperCase();
        return nameA.localeCompare(nameB);
    });

    const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;
    const finalCompanyName = brand.companyName || brand.tradeName || tenantConfig.companyName;
    const finalCompanyDocument = brand.companyDocument || tenantConfig.companyDocument;

    const doc = new jsPDF('l', 'mm', 'a4'); // Horizontal
    const pageWidth = doc.internal.pageSize.width;

    const colors = {
        header: [15, 23, 42],
        accent: [217, 119, 6],
        bg: [248, 250, 252]
    };

    const formatQty = (val) => {
        const num = parseFloat(val);
        return isNaN(num) ? '0' : num.toString();
    };

    doc.setFillColor(...colors.header);
    doc.rect(0, 0, pageWidth, 35, 'F');

    doc.setFontSize(15);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text("CONTROL SANITARIO DE VENCIMIENTOS (SACS / FEFO)", 14, 12);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text("TRAZABILIDAD DE PRODUCTOS PERECEDEROS Y DISPOSICION SANITARIA", 14, 18);

    // Sanitizar Raz¨®n Social
    const safeName = finalCompanyName.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    doc.text(`RIF: ${finalCompanyDocument}  |  Razon Social: ${safeName}`, 14, 25);

    const dateStr = new Date().toLocaleString('es-VE');
    doc.text(`Fecha de Auditoria: ${dateStr}`, pageWidth - 14, 12, { align: 'right' });
    doc.text(`Tasa Oficial BCV: Bs ${formatBs(bcvRate)}`, pageWidth - 14, 18, { align: 'right' });
    doc.text(`Expresado en: Bs y Divisa Referencial (Ref)`, pageWidth - 14, 25, { align: 'right' });

    // Tabla Detallada SACS Bimonetaria con la nueva estructura de columnas
    autoTable(doc, {
        startY: 42,
        head: [['CODIGO', 'CATEGORIA', 'DESCRIPCION', 'VENCE', 'ESTATUS SANITARIO', 'CANTIDAD', 'VALOR (Bs)', 'VALOR (Ref)']],
        body: batchRows.map(r => {
            const valUSD = r.stock * r.cost_usd;
            const valVES = valUSD * bcvRate;

            // Sanitizamos textos
            const cleanName = r.name ? r.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").substring(0, 35) : 'N/A';
            const cleanCat = r.category ? r.category.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : 'General';

            // UX PRO: Agrupamos Estatus y D¨ªas en una sola columna para ganar espacio y limpieza
            let statusText = r.status === 'VENCIDO' ? 'VENCIDO' : `${r.status} (${r.days_left} dias)`;

            return [
                r.barcode,
                cleanCat,
                cleanName,
                r.expiration_date,
                statusText,
                `${formatQty(r.stock)} ${r.unit}`,
                formatBs(valVES),
                formatUSD(valUSD)
            ];
        }),
        styles: { fontSize: 8, cellPadding: 2.5 },
        headStyles: { fillColor: colors.header, textColor: 255, fontStyle: 'bold', halign: 'center' },
        columnStyles: {
            0: { cellWidth: 20 },
            1: { cellWidth: 30 }, // Ancho estricto para Categor¨ªa
            2: { cellWidth: 'auto' }, // Descripci¨®n toma el resto
            3: { halign: 'center', fontStyle: 'bold' },
            4: { halign: 'center', fontStyle: 'bold' },
            5: { halign: 'right', fontStyle: 'bold' },
            6: { halign: 'right' },
            7: { halign: 'right', fontStyle: 'bold', textColor: [0, 86, 179] }
        },
        didParseCell: function (data) {
            // Sem¨¢foro visual en la nueva columna de Estatus (Index 4)
            if (data.column.index === 4 && data.section === 'body') {
                const val = data.cell.raw;
                if (val.includes('VENCIDO')) data.cell.styles.textColor = [225, 29, 72];
                else if (val.includes('CRITICO')) data.cell.styles.textColor = [217, 119, 6];
                else if (val.includes('PRECAUCION')) data.cell.styles.textColor = [202, 138, 4];
                else data.cell.styles.textColor = [16, 185, 129];
            }
        },
        alternateRowStyles: { fillColor: colors.bg }
    });

    const finalY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Base Legal: Normas de Buenas Practicas de Almacenamiento y Distribucion (SACS) y Providencia Administrativa 0071.", 14, finalY);

    // ?? Agregamos la justificaci¨®n del ordenamiento en el footer
    doc.text("Principio Mixto aplicado: Agrupacion por rubro (Legal) y ordenamiento por fecha critica FEFO (Sanitario).", 14, finalY + 4);

    doc.setDrawColor(203, 213, 225);
    doc.line(210, finalY + 15, 280, finalY + 15);
    doc.text("Responsable Sanitario / Almacen", 220, finalY + 19);

    doc.save(`Auditoria_Lotes_SACS_${new Date().toISOString().split('T')[0]}.pdf`);
};

// =========================================================================
// ?? 3. REPORTE DE CONCILIACI¨®N Y DESVIACIONES DE INVENTARIO (AUDITOR¨ªA / UX PRO)
// =========================================================================
export const printInventoryReconciliationPDF = (countedData, allProducts, bcvRate, userIdentity = null) => {

    // 1. FILTRADO Y CRUCE MATEM¨¢TICO (Te¨®rico vs F¨ªsico)
    let reconciliationRows = [];

    // Tomamos los datos contados o el inventario general si no hay conteo previo ingresado
    const baseData = countedData && countedData.length > 0 ? countedData : allProducts;

    baseData.forEach(item => {
        if (item.is_service) return; // Excluimos intangibles

        const masterItem = allProducts.find(p => p.id === item.id) || item;
        const stockTeorico = parseFloat(masterItem.stock) || 0;

        // Si el ¨ªtem viene de un conteo f¨ªsico interactivo, usar¨¢ item.physical_stock, de lo contrario asumimos el te¨®rico para an¨¢lisis
        const stockFisico = item.physical_stock !== undefined ? parseFloat(item.physical_stock) : stockTeorico;
        const diferencia = stockFisico - stockTeorico;

        let statusDesviacion = 'CONFORME';
        if (diferencia < 0) statusDesviacion = 'FALTANTE (MERMA)';
        else if (diferencia > 0) statusDesviacion = 'SOBRANTE';

        const priceRef = parseFloat(masterItem.price_usd) || 0;
        const costoTotalRef = Math.abs(diferencia) * priceRef;
        const costoTotalBs = costoTotalRef * bcvRate;

        let unitMeasure = (masterItem.unit_measure || 'UND').toUpperCase().trim();
        if (unitMeasure === 'KILO' || unitMeasure === 'KILOGRAMO') unitMeasure = 'KG';
        else if (unitMeasure === 'LITRO') unitMeasure = 'LT';
        else if (unitMeasure === 'UNIDAD') unitMeasure = 'UND';

        reconciliationRows.push({
            barcode: masterItem.barcode || `INT-${masterItem.id}`,
            category: masterItem.category || 'General',
            name: masterItem.name || 'Sin nombre',
            unit: unitMeasure,
            teorico: stockTeorico,
            fisico: stockFisico,
            diferencia: diferencia,
            status: statusDesviacion,
            costoRef: priceRef,
            impactoRef: costoTotalRef,
            impactoBs: costoTotalBs
        });
    });

    if (reconciliationRows.length === 0) {
        return Swal.fire('Sin Datos', 'No hay registros válidos para realizar la conciliación.', 'info');
    }

    // 2. ORDEN LEGAL VENEZOLANO: Categor¨ªa -> Nombre
    reconciliationRows.sort((a, b) => {
        const catA = (a.category || '').toUpperCase();
        const catB = (b.category || '').toUpperCase();
        if (catA < catB) return -1;
        if (catA > catB) return 1;
        return (a.name || '').toUpperCase().localeCompare((b.name || '').toUpperCase());
    });

    // 3. FASE MARCA BLANCA
    const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;
    const finalCompanyName = brand.companyName || brand.tradeName || tenantConfig.companyName;
    const finalCompanyDocument = brand.companyDocument || tenantConfig.companyDocument;

    const doc = new jsPDF('l', 'mm', 'a4'); // Horizontal para m¨¢xima visibilidad gerencial
    const pageWidth = doc.internal.pageSize.width;

    const colors = {
        header: [30, 41, 59],
        accent: [225, 29, 72],
        green: [22, 163, 74],
        bg: [248, 250, 252]
    };

    const formatQty = (val) => {
        const num = parseFloat(val);
        return isNaN(num) ? '0' : num.toString();
    };

    // Encabezado Corporativo
    doc.setFillColor(...colors.header);
    doc.rect(0, 0, pageWidth, 35, 'F');

    doc.setFontSize(15);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text("REPORTE DE CONCILIACION Y DESVIACIONES DE INVENTARIO", 14, 12);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text("AUDITORIA FINANCIERA Y CONTROL DE MERMAS (TEORICO VS FISICO)", 14, 18);

    const safeName = finalCompanyName.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    doc.text(`RIF: ${finalCompanyDocument}  |  Razon Social: ${safeName}`, 14, 25);

    const dateStr = new Date().toLocaleString('es-VE');
    doc.text(`Fecha de Conciliacion: ${dateStr}`, pageWidth - 14, 12, { align: 'right' });
    doc.text(`Tasa BCV: Bs ${formatBs(bcvRate)}`, pageWidth - 14, 18, { align: 'right' });
    doc.text(`Expresado en: Bs y Divisa Referencial (Ref)`, pageWidth - 14, 25, { align: 'right' });

    // 4. TABLA DE CONCILIACI¨®N
    autoTable(doc, {
        startY: 42,
        head: [['CODIGO', 'CATEGORIA', 'DESCRIPCION', 'TEORICO', 'FISICO', 'DIFERENCIA', 'ESTATUS', 'IMPACTO (Bs)', 'IMPACTO (Ref)']],
        body: reconciliationRows.map(r => {
            const cleanName = r.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").substring(0, 30);
            const cleanCat = r.category.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

            return [
                r.barcode,
                cleanCat,
                cleanName,
                `${formatQty(r.teorico)} ${r.unit}`,
                `${formatQty(r.fisico)} ${r.unit}`,
                `${r.diferencia > 0 ? '+' : ''}${formatQty(r.diferencia)} ${r.unit}`,
                r.status,
                formatBs(r.impactoBs),
                formatUSD(r.impactoRef)
            ];
        }),
        styles: { fontSize: 8, cellPadding: 2.5 },
        headStyles: { fillColor: colors.header, textColor: 255, fontStyle: 'bold', halign: 'center' },
        columnStyles: {
            0: { cellWidth: 20 },
            1: { cellWidth: 32 },
            2: { cellWidth: 'auto' },
            3: { halign: 'center' },
            4: { halign: 'center', fontStyle: 'bold' },
            5: { halign: 'center', fontStyle: 'bold' },
            6: { halign: 'center', fontStyle: 'bold' },
            7: { halign: 'right', fontStyle: 'bold' },
            8: { halign: 'right', fontStyle: 'bold', textColor: [0, 86, 179] }
        },
        didParseCell: function (data) {
            // Pintar la columna de Estatus (Index 6) seg¨²n el resultado del cruce
            if (data.column.index === 6 && data.section === 'body') {
                const val = data.cell.raw;
                if (val.includes('FALTANTE')) data.cell.styles.textColor = colors.accent;
                else if (val.includes('SOBRANTE')) data.cell.styles.textColor = [202, 138, 4];
                else data.cell.styles.textColor = colors.green;
            }
        },
        alternateRowStyles: { fillColor: colors.bg }
    });

    const finalY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Base Legal: Art. 177 Reglamento de la Ley de ISLR (Control de Inventarios Permanentes) y Normas de Auditoria Interna.", 14, finalY);
    doc.text("Nota Gerencial: Las diferencias detectadas deben ser justificadas contablemente para la emision de asientos de ajuste.", 14, finalY + 4);

    doc.setDrawColor(203, 213, 225);
    doc.line(190, finalY + 15, 275, finalY + 15);
    doc.text("Comite de Auditoria / Administracion", 210, finalY + 19);

    doc.save(`Conciliacion_Inventario_${new Date().toISOString().split('T')[0]}.pdf`);
};

// --- NUEVO: REIMPRIMIR ACTA HIST¨®RICA DE AUDITOR¨ªA ---
export const printHistoricalAuditPDF = (auditData, userIdentity = null) => {
    const { header, details } = auditData;
    const brand = userIdentity ? { ...tenantConfig, ...userIdentity } : tenantConfig;

    const doc = new jsPDF('l', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.width;
    const colors = { header: [30, 41, 59], accent: [225, 29, 72], green: [22, 163, 74], bg: [248, 250, 252] };

    doc.setFillColor(...colors.header);
    doc.rect(0, 0, pageWidth, 35, 'F');
    doc.setFontSize(15);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');

    // ?? FIX UX: Textos sin tildes para evitar corrupci¨®n en jsPDF
    doc.text("COPIA FIEL: ACTA DE AUDITORIA DE INVENTARIO", 14, 12);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    // ?? FIX UX: "C¨®DIGO" a "CODIGO"
    doc.text(`CODIGO DE ACTA: ${header.audit_code} | RESPONSABLE: ${header.auditor_name.toUpperCase()}`, 14, 18);

    const safeName = (brand.companyName || 'Empresa').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    doc.text(`RIF: ${brand.companyDocument}  |  Razon Social: ${safeName}`, 14, 25);

    doc.text(`Fecha del Acta: ${new Date(header.created_at).toLocaleString('es-VE')}`, pageWidth - 14, 12, { align: 'right' });
    doc.text(`Tasa BCV Aplicada: Bs ${formatBs(header.bcv_rate_snapshot)}`, pageWidth - 14, 18, { align: 'right' });

    autoTable(doc, {
        startY: 42,
        head: [['CODIGO', 'CATEGORIA', 'DESCRIPCION', 'TEORICO', 'FISICO', 'DIFERENCIA', 'ESTATUS', 'IMPACTO (Bs)', 'IMPACTO (Ref)']],
        body: details.map(d => {
            const diff = parseFloat(d.difference);
            const status = diff < 0 ? 'FALTANTE (MERMA)' : (diff > 0 ? 'SOBRANTE' : 'CONFORME');
            const impactRef = Math.abs(diff) * parseFloat(d.unit_cost_usd);
            const impactBs = impactRef * parseFloat(header.bcv_rate_snapshot);
            let unit = (d.unit_measure || 'UND').toUpperCase().trim();
            if (unit === 'KILO' || unit === 'KILOGRAMO') unit = 'KG';
            else if (unit === 'LITRO') unit = 'LT';

            // ?? FIX UX: Limpiamos los nombres que vienen de la base de datos por si traen acentos
            const cleanName = d.name ? d.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").substring(0, 30) : 'N/A';
            const cleanCat = d.category ? d.category.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : 'General';

            return [
                d.barcode || 'S/C', cleanCat, cleanName,
                `${parseFloat(d.theoretical_stock)} ${unit}`,
                `${parseFloat(d.physical_stock)} ${unit}`,
                `${diff > 0 ? '+' : ''}${diff} ${unit}`,
                status, formatBs(impactBs), formatUSD(impactRef)
            ];
        }),
        styles: { fontSize: 8, cellPadding: 2.5 },
        headStyles: { fillColor: colors.header, textColor: 255, fontStyle: 'bold', halign: 'center' },
        columnStyles: {
            3: { halign: 'center' }, 4: { halign: 'center', fontStyle: 'bold' },
            5: { halign: 'center', fontStyle: 'bold' }, 6: { halign: 'center', fontStyle: 'bold' },
            7: { halign: 'right', fontStyle: 'bold' }, 8: { halign: 'right', fontStyle: 'bold', textColor: [0, 86, 179] }
        },
        didParseCell: function (data) {
            if (data.column.index === 6 && data.section === 'body') {
                const val = data.cell.raw;
                if (val.includes('FALTANTE')) data.cell.styles.textColor = colors.accent;
                else if (val.includes('SOBRANTE')) data.cell.styles.textColor = [202, 138, 4];
                else data.cell.styles.textColor = colors.green;
            }
        },
        alternateRowStyles: { fillColor: colors.bg }
    });

    const finalY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(8);
    doc.setTextColor(100);
    // ?? FIX UX: "auditor¨ªa" a "auditoria"
    doc.text("Este documento es una copia fiel de la auditoria ejecutada y almacenada en la base de datos inmutable.", 14, finalY);
    doc.text("Base Legal: Art. 177 Reglamento de la Ley de ISLR.", 14, finalY + 4);

    doc.save(`Copia_Acta_${header.audit_code}.pdf`);
};

// --- NUEVO: GU¨ªA DE TRASLADO LEGAL (LOG¨ªSTICA Y DELIVERY) - VERSI¨®N ENTERPRISE ---
export const printDeliveryGuidePDF = (deliveryData, saleData, tenantConfig, driverData) => {
    const doc = new jsPDF('p', 'mm', 'a5'); // Formato A5
    const pageWidth = doc.internal.pageSize.width;

    const colors = { primary: [30, 41, 59], accent: [79, 70, 229], text: [71, 85, 105], bgLight: [248, 250, 252], alert: [220, 38, 38], success: [22, 163, 74] };

    // ?? DETERMINAR ESTATUS LOG¨ªSTICO
    const logisticStatus = deliveryData.status || saleData.delivery_info?.status || 'PENDIENTE';

    // 1. CABECERA
    doc.setFillColor(...colors.primary);
    doc.rect(0, 0, pageWidth, 28, 'F');
    doc.setFontSize(14);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text("GUIA DE TRASLADO DE MERCANCIA", pageWidth / 2, 12, { align: 'center' });
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(200, 200, 200);
    doc.text("DOCUMENTO LOGISTICO SIN VALIDEZ FISCAL PARA RESPALDO DE INVENTARIO", pageWidth / 2, 17, { align: 'center' });

    const safeDocId = saleData.fiscal_invoice_number || saleData.correlativo_interno || saleData.sale_id || saleData.id || 'S/N';
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(pageWidth / 2 - 20, 20, 40, 6, 1, 1, 'F');
    doc.setFontSize(8);
    doc.setTextColor(...colors.primary);
    doc.setFont('helvetica', 'bold');
    doc.text(`TICKET #${safeDocId}`, pageWidth / 2, 24, { align: 'center' });

    // 2. EMISOR
    doc.setTextColor(10, 10, 10);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.text("ORIGEN (EMISOR)", 10, 36);
    doc.setFont('helvetica', 'normal');
    const safeName = (tenantConfig.companyName || 'Empresa').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    doc.text(`Razon Social: ${safeName}`, 10, 41);
    doc.text(`RIF: ${tenantConfig.companyDocument || 'J-00000000-0'}`, 10, 45);
    doc.text(`Doc. Asociado: Venta #${safeDocId}`, 10, 49);

    // 3. RECEPTOR (CLIENTE)
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.text("DESTINO (RECEPTOR)", 75, 36);
    doc.setFont('helvetica', 'normal');

    const safeClientName = saleData.customer_name || saleData.client_name || 'Consumidor Final';
    const safeClientId = saleData.id_number || saleData.client_id || 'N/A';
    const safeClientPhone = saleData.customer_phone || saleData.phone || deliveryData.phone || deliveryData.client_phone || 'N/A';

    doc.text(`Cliente: ${safeClientName.substring(0, 35)}`, 75, 41);
    doc.text(`CI/RIF: ${safeClientId}`, 75, 45);
    doc.text(`Telefono: ${safeClientPhone}`, 75, 49);

    // 4. DIRECCI¨®N
    doc.setFillColor(...colors.bgLight);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(10, 54, pageWidth - 20, 14, 2, 2, 'FD');
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...colors.primary);
    doc.text("DIRECCION DE ENTREGA:", 13, 59);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(50, 50, 50);
    const safeAddress = deliveryData.address || deliveryData.shipping_address || 'Retiro en Tienda / Direccion no especificada';
    doc.text(doc.splitTextToSize(safeAddress, pageWidth - 26), 13, 64);

    // 5. MOTORIZADO
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(10, 10, 10);
    doc.text("DATOS DEL MOTORIZADO / TRANSPORTISTA", 10, 75);
    doc.setFont('helvetica', 'normal');
    doc.text(`Conductor: ${driverData.name || 'N/A'}`, 10, 80);
    doc.text(`Cedula / RIF: ${driverData.id_number || 'N/A'}`, 75, 80);
    doc.text(`Info Vehiculo: ${driverData.vehicle_info || 'N/A'}`, 10, 84);

    // 6. TABLA UX PRO
    const rawItems = saleData.items_comprados ? saleData.items_comprados.split(', ') : [];

    const tableBody = rawItems.map(item => {
        const cleanItem = item.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const match = cleanItem.match(/(.*)\s+\(([\d\.]+)\s*(?:UND|KG|LT)?\)$/i) || cleanItem.match(/(.*)\s+\(([\d\.]+)\)$/);

        if (match) {
            const desc = match[1].trim();
            const qty = match[2].trim();
            return [`${qty} UND`, desc];
        }
        return ["-", cleanItem];
    });

    autoTable(doc, {
        startY: 89,
        head: [['CANT.', 'DESCRIPCION DE LA MERCANCIA']],
        body: tableBody.length > 0 ? tableBody : [['-', 'Articulos vinculados al Ticket #' + safeDocId]],
        styles: { fontSize: 8, cellPadding: 3 },
        headStyles: { fillColor: colors.primary, textColor: 255, fontStyle: 'bold' },
        columnStyles: {
            0: { halign: 'center', fontStyle: 'bold', cellWidth: 22 },
            1: { halign: 'left' }
        },
        alternateRowStyles: { fillColor: colors.bgLight },
        tableLineColor: 226, tableLineWidth: 0.1,
    });

    let finalY = doc.lastAutoTable.finalY + 8;

    // 7. ALERTA COBRO
    const isPending = saleData.sale_status === 'PENDIENTE' || saleData.status === 'PENDIENTE';
    const totalToCollect = parseFloat(saleData.total_usd) || 0;

    if (isPending) {
        doc.setFillColor(254, 242, 242); doc.setDrawColor(...colors.alert);
        doc.roundedRect(10, finalY, pageWidth - 20, 16, 2, 2, 'FD');
        doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...colors.alert);
        doc.text("ATENCION: COBRO CONTRA ENTREGA (C.O.D)", 14, finalY + 6);
        doc.setFontSize(12); doc.text(`Monto a Recaudar: Ref ${totalToCollect.toFixed(2)}`, 14, finalY + 12);
        finalY += 20;
    } else {
        doc.setFillColor(240, 253, 244); doc.setDrawColor(...colors.success);
        doc.roundedRect(10, finalY, pageWidth - 20, 12, 2, 2, 'FD');
        doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...colors.success);
        doc.text("PEDIDO PRE-PAGADO (No cobrar al cliente)", pageWidth / 2, finalY + 7, { align: 'center' });
        finalY += 16;
    }

    // ?? 8. ETIQUETA UX PRO PARA DEVOLUCIONES / CANCELACIONES (Elegante y no invasiva)
    if (logisticStatus === 'DEVUELTO' || logisticStatus === 'CANCELADO') {
        const isCancel = logisticStatus === 'CANCELADO';

        // Colores limpios: Fondo suave, borde s¨®lido
        doc.setFillColor(isCancel ? 254 : 255, isCancel ? 226 : 251, isCancel ? 226 : 235); // bg-rose-100 / bg-amber-100
        doc.setDrawColor(isCancel ? 220 : 217, isCancel ? 38 : 119, isCancel ? 38 : 6); // border-rose-600 / border-amber-600
        doc.setLineWidth(0.5);
        doc.roundedRect(10, finalY, pageWidth - 20, 10, 2, 2, 'FD');

        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(isCancel ? 220 : 217, isCancel ? 38 : 119, isCancel ? 38 : 6);
        doc.text(`ARCHIVADO: TICKET ${logisticStatus}`, pageWidth / 2, finalY + 6.5, { align: 'center' });

        finalY += 14;
    }

    // 9. FIRMAS
    doc.setDrawColor(200, 200, 200);
    doc.line(20, finalY + 10, 65, finalY + 10); doc.line(pageWidth - 65, finalY + 10, pageWidth - 20, finalY + 10);
    doc.setFontSize(7); doc.setTextColor(100); doc.setFont('helvetica', 'normal');
    doc.text("Despachado por (Firma/Sello)", 42.5, finalY + 14, { align: 'center' });
    doc.text("Recibido Conforme (Firma Cliente)", pageWidth - 42.5, finalY + 14, { align: 'center' });
    doc.setFontSize(6); doc.setTextColor(150);
    doc.text(`Generado el: ${new Date().toLocaleString('es-VE')} | Sistema BMS Digital`, pageWidth / 2, doc.internal.pageSize.height - 8, { align: 'center' });

    doc.save(`Guia_Traslado_Ticket_${safeDocId}.pdf`);
};

// --- NUEVO: MANIFIESTO DIARIO DE DESPACHOS (CUADRE LOG¨ªSTICO) - UX PRO ---
export const printDailyManifestPDF = (deliveries, tenantConfig) => {
    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.width;

    // Paleta Corporativa BMS Digital
    const colors = { primary: [30, 41, 59], accent: [79, 70, 229], bgLight: [248, 250, 252], alert: [220, 38, 38], success: [22, 163, 74], border: [200, 200, 200] };

    // 1. CABECERA GERENCIAL
    doc.setFillColor(...colors.primary);
    doc.rect(0, 0, pageWidth, 30, 'F');

    doc.setFontSize(16);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text("MANIFIESTO DIARIO DE DESPACHOS", pageWidth / 2, 14, { align: 'center' });

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(200, 200, 200);
    // ?? Ajuste de Copy: Terminolog¨ªa administrativa
    doc.text("CONTROL INTERNO DE RUTAS Y RECAUDACION (SOPORTE ADMINISTRATIVO)", pageWidth / 2, 20, { align: 'center' });

    // 2. DATOS DE EMISI¨®N Y EMPRESA
    doc.setTextColor(10, 10, 10);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    const safeName = (tenantConfig.companyName || 'Empresa').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    doc.text(`Razon Social: ${safeName}`, 14, 40);
    doc.text(`RIF: ${tenantConfig.companyDocument || 'J-00000000-0'}`, 14, 45);

    doc.setFont('helvetica', 'normal');
    doc.text(`Fecha de Emision: ${new Date().toLocaleString('es-VE')}`, pageWidth - 14, 40, { align: 'right' });
    doc.text(`Total Ordenes Activas: ${deliveries.length}`, pageWidth - 14, 45, { align: 'right' });

    // 3. PROCESAMIENTO DE DATOS (Agrupaci¨®n y C¨¢lculos)
    let totalExpectedCash = 0;

    const sortedDeliveries = [...deliveries].sort((a, b) => {
        const driverA = a.delivery_info?.driver_name || 'Z_Sin Asignar';
        const driverB = b.delivery_info?.driver_name || 'Z_Sin Asignar';
        return driverA.localeCompare(driverB);
    });

    const tableBody = sortedDeliveries.map(order => {
        const deliveryInfo = order.delivery_info || {};
        const isPendingPayment = order.sale_status === 'PENDIENTE' || order.status === 'PENDIENTE';
        const amount = parseFloat(order.total_usd) || 0;

        if (isPendingPayment) totalExpectedCash += amount;

        const driver = deliveryInfo.driver_name || 'POR ASIGNAR';
        const client = (order.customer_name || 'Consumidor Final').substring(0, 32);
        const status = (deliveryInfo.status || 'PENDIENTE').replace('_', ' ');

        // ?? FIX UX: Ahora muestra el monto incluso si ya est¨¢ pagado para control del administrador
        const paymentAction = isPendingPayment
            ? `COBRAR: Ref ${amount.toFixed(2)}`
            : `PRE-PAGADO (Ref ${amount.toFixed(2)})`;

        return [
            `#${order.sale_id}`,
            driver,
            client,
            status,
            paymentAction
        ];
    });

    // 4. TABLA DE RUTAS
    autoTable(doc, {
        startY: 55,
        head: [['TICKET', 'MOTORIZADO', 'CLIENTE DESTINO', 'ESTATUS', 'CONDICION DE COBRO']],
        body: tableBody.length > 0 ? tableBody : [['-', '-', 'No hay despachos activos', '-', '-']],
        styles: { fontSize: 8, cellPadding: 3, font: 'helvetica' },
        headStyles: { fillColor: colors.primary, textColor: 255, fontStyle: 'bold' },
        columnStyles: {
            0: { fontStyle: 'bold', halign: 'center', cellWidth: 20 },
            1: { cellWidth: 40 },
            2: { cellWidth: 50 },
            3: { cellWidth: 25 },
            4: { fontStyle: 'bold', halign: 'right' } // Contabilidad: Montos siempre alineados a la derecha
        },
        didParseCell: function (data) {
            if (data.column.index === 4 && data.section === 'body') {
                const val = data.cell.raw;
                if (val.includes('COBRAR')) data.cell.styles.textColor = colors.alert;
                else if (val.includes('PRE-PAGADO')) data.cell.styles.textColor = colors.success;
            }
        },
        alternateRowStyles: { fillColor: colors.bgLight },
        tableLineColor: 226, tableLineWidth: 0.1,
    });

    let finalY = doc.lastAutoTable.finalY + 15;

    // 5. RESUMEN DE RECAUDACI¨®N (C.O.D) - UX PRO
    doc.setFillColor(...colors.bgLight);
    doc.setDrawColor(...colors.border);
    doc.roundedRect(14, finalY, 100, 24, 2, 2, 'FD');

    doc.setFontSize(9);
    doc.setTextColor(10, 10, 10);
    doc.setFont('helvetica', 'bold');
    doc.text("TOTAL EFECTIVO A RECAUDAR EN RUTA:", 18, finalY + 8);

    doc.setFontSize(14);
    doc.setTextColor(...colors.alert);
    doc.text(`Ref ${totalExpectedCash.toFixed(2)}`, 18, finalY + 16);

    // ?? BLINDAJE LEGAL: Aclaratoria de conversi¨®n BCV
    doc.setFontSize(7);
    doc.setTextColor(150, 150, 150);
    doc.setFont('helvetica', 'normal');
    doc.text("* Monto base. Sujeto a conversion segun Tasa BCV oficial del dia.", 18, finalY + 21);

    // 6. FIRMAS DE CIERRE Y AUDITOR¨ªA
    finalY += 50;
    doc.setDrawColor(200, 200, 200);
    doc.line(20, finalY, 80, finalY);
    doc.line(pageWidth - 80, finalY, pageWidth - 20, finalY);

    doc.setFontSize(8);
    doc.setTextColor(100);
    doc.setFont('helvetica', 'bold');
    doc.text("FIRMA DEL DESPACHADOR", 50, finalY + 5, { align: 'center' });
    doc.text("FIRMA GERENTE / AUDITORIA", pageWidth - 50, finalY + 5, { align: 'center' });

    // Nota al pie
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.text("Soporte Administrativo Interno. Los montos recaudados en ruta deben declararse en el Cierre Fiscal (Reporte Z).", pageWidth / 2, finalY + 15, { align: 'center' });

    doc.save(`Manifiesto_Despachos_${new Date().getTime()}.pdf`);
};

// ============================================================================
// ?? NUEVO: REPORTE GERENCIAL DE LOG¨ªSTICA Y DESPACHOS (PROVIDENCIA 0071)
// ============================================================================
export const printDeliveryManagerReportPDF = (dateRange, historyData, bcvRate, tenantConfig) => {
    const doc = new jsPDF('l', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.width;

    // ?? PALETA DE COLORES NATIVA
    const colors = {
        primary: [30, 41, 59],
        accent: [0, 86, 179],
        text: [71, 85, 105],
        bgLight: [248, 250, 252],
        success: [16, 185, 129],
        alert: [245, 158, 11],
        danger: [239, 68, 68]
    };

    const filteredData = historyData.filter(order => {
        const orderDate = new Date(order.created_at).toISOString().split('T')[0];
        return orderDate >= dateRange.start && orderDate <= dateRange.end;
    });

    if (filteredData.length === 0) {
        throw new Error("EMPTY_DATA");
    }

    // 2. CABECERA DEL REPORTE
    doc.setFillColor(...colors.primary);
    doc.rect(0, 0, pageWidth, 30, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text("REPORTE GERENCIAL DE LOGISTICA Y DESPACHOS", 14, 16);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    const safeName = (tenantConfig.companyName || 'Empresa').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    doc.text(`${safeName} | RIF: ${tenantConfig.companyDocument || 'J-00000000-0'}`, 14, 22);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(`PERIODO AUDITADO`, pageWidth - 14, 16, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Desde: ${dateRange.start}  |  Hasta: ${dateRange.end}`, pageWidth - 14, 22, { align: 'right' });

    // 3. PROCESAMIENTO MATEM¨¢TICO (Desglose de Ingresos y Liquidaci¨®n)
    let totalEntregados = 0, totalDevueltos = 0, totalCancelados = 0;
    let sumaTotalUSD = 0, sumaTotalVES = 0;
    let sumaDeliveryUSD = 0;
    let sumaMercanciaUSD = 0;

    // ?? UX PRO: Objeto agrupador para la liquidaci¨®n de motorizados
    const driverStats = {};

    const tableBody = filteredData.map(order => {
        const dateObj = new Date(order.created_at);
        const timeString = dateObj.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true }).replace(/\./g, '').toUpperCase();
        const fechaHora = `${dateObj.toLocaleDateString('es-VE')} ${timeString}`;

        const safeSaleId = order.sale_id || order.id || 'S/N';

        // ??? UX PRO: Estandarizaci¨®n de nomenclaturas pendientes
        let status = order.delivery_info?.status || 'ENTREGADO';
        if (status === 'PREPARANDO' || status === 'EN RUTA') {
            status = 'PENDIENTE';
        }

        const driverName = order.delivery_info?.driver_name || 'Desconocido';
        const customerName = (order.customer_name || order.full_name || 'Consumidor Final').substring(0, 25);
        const address = (order.delivery_info?.address || 'Sin especificar').substring(0, 35);

        const totalUSD = parseFloat(order.total_usd || 0);
        const totalVES = parseFloat(order.total_ves || 0);

        // Revenue Split
        const deliveryFee = parseFloat(order.delivery_fee || order.delivery_info?.fee || order.delivery_info?.tarifa || 0);
        const mercanciaUSD = totalUSD - deliveryFee;

        if (status === 'ENTREGADO') {
            totalEntregados++;
            sumaTotalUSD += totalUSD;
            sumaTotalVES += totalVES;
            sumaDeliveryUSD += deliveryFee;
            sumaMercanciaUSD += mercanciaUSD;

            // Llenamos la matriz de motorizados solo con entregas exitosas
            if (!driverStats[driverName]) {
                driverStats[driverName] = { viajes: 0, recaudado: 0 };
            }
            driverStats[driverName].viajes += 1;
            driverStats[driverName].recaudado += deliveryFee;
        }
        else if (status === 'DEVUELTO') { totalDevueltos++; }
        else if (status === 'CANCELADO') { totalCancelados++; }

        return [
            fechaHora,
            `#${safeSaleId}`,
            status,
            driverName,
            customerName,
            address,
            `${totalUSD.toFixed(2)}`,
            `${totalVES.toFixed(2)}`
        ];
    });

    // 4. DIBUJAR LA TABLA PRINCIPAL
    autoTable(doc, {
        startY: 38,
        head: [['FECHA / HORA', 'TICKET', 'ESTATUS', 'MOTORIZADO', 'CLIENTE', 'ZONA / DIRECCION', 'TOTAL REF', 'TOTAL BS']],
        body: tableBody,
        styles: { fontSize: 8, cellPadding: 3, font: 'helvetica' },
        headStyles: { fillColor: colors.primary, textColor: 255, fontStyle: 'bold' },
        columnStyles: {
            0: { cellWidth: 32 },
            1: { cellWidth: 18, fontStyle: 'bold' },
            // ??? UX PRO: Ampliado a 28 para evitar salto de l¨ªnea en "PENDIENTE"
            2: { cellWidth: 28, fontStyle: 'bold' },
            3: { cellWidth: 35 },
            // ??? UX PRO: Reducido a 39 para balancear el ancho
            4: { cellWidth: 39 },
            5: { cellWidth: 'auto' },
            6: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
            7: { cellWidth: 25, halign: 'right', textColor: 100 }
        },
        alternateRowStyles: { fillColor: colors.bgLight },
        didParseCell: function (data) {
            if (data.section === 'body' && data.column.index === 2) {
                if (data.cell.raw === 'ENTREGADO') data.cell.styles.textColor = colors.success;
                if (data.cell.raw === 'DEVUELTO') data.cell.styles.textColor = colors.alert;
                if (data.cell.raw === 'CANCELADO') data.cell.styles.textColor = colors.danger;
            }
        }
    });

    // 5. RESUMEN GERENCIAL GENERAL
    let finalY = doc.lastAutoTable.finalY + 10;

    if (finalY > doc.internal.pageSize.height - 70) {
        doc.addPage();
        finalY = 20;
    }

    doc.setFillColor(...colors.bgLight);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, finalY, pageWidth - 28, 28, 3, 3, 'FD');

    doc.setFontSize(9);
    doc.setTextColor(...colors.primary);
    doc.setFont('helvetica', 'bold');
    doc.text("RESUMEN DE OPERACIONES LOGISTICAS (Solo Entregas Efectivas)", 18, finalY + 7);

    doc.setFont('helvetica', 'normal');
    doc.text(`Total Entregados: ${totalEntregados}`, 18, finalY + 13);
    doc.text(`Total Devueltos: ${totalDevueltos}`, 18, finalY + 18);
    doc.text(`Total Cancelados: ${totalCancelados}`, 18, finalY + 23);

    doc.setFontSize(10);
    doc.text(`Recaudacion Mercancia:`, pageWidth - 55, finalY + 13, { align: 'right' });
    doc.text(`Recaudacion Fletes (Delivery):`, pageWidth - 55, finalY + 18, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.text(`Ref ${sumaMercanciaUSD.toFixed(2)}`, pageWidth - 20, finalY + 13, { align: 'right' });
    doc.text(`Ref ${sumaDeliveryUSD.toFixed(2)}`, pageWidth - 20, finalY + 18, { align: 'right' });

    doc.setFontSize(12);
    doc.text(`TOTAL GENERAL:`, pageWidth - 55, finalY + 24, { align: 'right' });
    doc.setTextColor(...colors.success);
    doc.text(`Ref ${sumaTotalUSD.toFixed(2)}`, pageWidth - 20, finalY + 24, { align: 'right' });

    // ?? 6. NUEVA TABLA: ANEXO DE LIQUIDACI¨®N DE MOTORIZADOS
    const driverTableBody = Object.keys(driverStats).map(name => {
        const data = driverStats[name];
        return [
            name,
            `${data.viajes} Entregas Efectivas`,
            `Ref ${data.recaudado.toFixed(2)}`
        ];
    });

    if (driverTableBody.length > 0) {
        autoTable(doc, {
            startY: finalY + 35,
            head: [['LIQUIDACION POR MOTORIZADO', 'VOLUMEN DE VIAJES', 'TOTAL FLETES GENERADOS']],
            body: driverTableBody,
            styles: { fontSize: 8, cellPadding: 4, font: 'helvetica' },
            headStyles: { fillColor: colors.primary, textColor: 255, fontStyle: 'bold' },
            columnStyles: {
                0: { cellWidth: 80, fontStyle: 'bold', textColor: colors.primary },
                1: { cellWidth: 50, halign: 'center' },
                2: { cellWidth: 50, halign: 'right', fontStyle: 'bold', textColor: colors.success }
            },
            alternateRowStyles: { fillColor: colors.bgLight },
            margin: { left: 14 }
        });
    }

    // Paginaci¨®n y sello de tiempo
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(7);
        doc.setTextColor(150);
        doc.setFont('helvetica', 'normal');
        doc.text(`Generado el: ${new Date().toLocaleString('es-VE')} | Sistema BMS Digital - Logistica`, 14, doc.internal.pageSize.height - 8);
        doc.text(`Pagina ${i} de ${pageCount}`, pageWidth - 14, doc.internal.pageSize.height - 8, { align: 'right' });
    }

    doc.save(`Reporte_Logistica_Despachos_${new Date().getTime()}.pdf`);
};

// ============================================================================
// ?? NUEVO: REPORTE MAESTRO DE TERCEROS (CLIENTES, PROVEEDORES, TRANSPORTE)
// ============================================================================
export const printDirectoryReportPDF = (directoryData, filterType, tenantConfig) => {
    const doc = new jsPDF('p', 'mm', 'a4'); // Formato Vertical (Portrait)
    const pageWidth = doc.internal.pageSize.width;

    // ?? PALETA DE COLORES CORPORATIVA
    const colors = {
        primary: [30, 41, 59],     // Slate 800
        text: [71, 85, 105],       // Slate 500
        bgLight: [248, 250, 252],  // Slate 50
        success: [16, 185, 129],   // Activo
        alert: [245, 158, 11],     // Suspendido
        cliente: [59, 130, 246],   // Azul (Cliente)
        proveedor: [139, 92, 246], // Morado (Proveedor)
        transporte: [100, 116, 139] // Gris (Transporte)
    };

    if (!directoryData || directoryData.length === 0) {
        throw new Error("EMPTY_DATA");
    }

    // CABECERA DEL REPORTE
    doc.setFillColor(...colors.primary);
    doc.rect(0, 0, pageWidth, 30, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text("DIRECTORIO MAESTRO DE TERCEROS", 14, 16);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    const safeName = (tenantConfig.companyName || 'Empresa').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    doc.text(`${safeName} | RIF: ${tenantConfig.companyDocument || 'J-00000000-0'}`, 14, 22);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(`FILTRO APLICADO`, pageWidth - 14, 16, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Categoria: ${filterType}`, pageWidth - 14, 22, { align: 'right' });

    // PROCESAMIENTO DE LA TABLA
    let contClientes = 0, contProveedores = 0, contTransporte = 0;

    const tableBody = directoryData.map(contact => {
        const id = contact.id ? `#${contact.id}` : 'S/I';
        const type = (contact.type || 'CLIENTE').toUpperCase();
        const name = (contact.full_name || contact.name || 'Sin Razon Social').substring(0, 35);
        const docNumber = contact.id_number || 'S/I';
        const phone = contact.phone || 'No registrado';
        const status = (contact.status || 'ACTIVO').toUpperCase();

        if (type === 'CLIENTE') contClientes++;
        else if (type === 'PROVEEDOR') contProveedores++;
        else if (type === 'TRANSPORTE') contTransporte++;

        return [id, type, name, docNumber, phone, status];
    });

    // DIBUJAR LA TABLA
    autoTable(doc, {
        startY: 38,
        head: [['ID', 'TIPO', 'RAZON SOCIAL / NOMBRE', 'CEDULA / RIF', 'TELEFONO', 'ESTATUS']],
        body: tableBody,
        styles: { fontSize: 8, cellPadding: 3, font: 'helvetica' },
        headStyles: { fillColor: colors.primary, textColor: 255, fontStyle: 'bold' },
        columnStyles: {
            0: { cellWidth: 15, fontStyle: 'bold' },
            1: { cellWidth: 32, fontStyle: 'bold' }, // ?? Ajuste: De 25 a 32 para evitar el salto de l¨ªnea en TRANSPORTE
            2: { cellWidth: 'auto' },
            3: { cellWidth: 30 },
            4: { cellWidth: 30 },
            5: { cellWidth: 20, halign: 'center', fontStyle: 'bold' }
        },
        alternateRowStyles: { fillColor: colors.bgLight },
        didParseCell: function (data) {
            if (data.section === 'body') {
                if (data.column.index === 1) {
                    if (data.cell.raw === 'CLIENTE') data.cell.styles.textColor = colors.cliente;
                    if (data.cell.raw === 'PROVEEDOR') data.cell.styles.textColor = colors.proveedor;
                    if (data.cell.raw === 'TRANSPORTE') data.cell.styles.textColor = colors.transporte;
                }
                if (data.column.index === 5) {
                    if (data.cell.raw === 'ACTIVO') data.cell.styles.textColor = colors.success;
                    else data.cell.styles.textColor = colors.alert;
                }
            }
        }
    });

    // RESUMEN GERENCIAL
    let finalY = doc.lastAutoTable.finalY + 10;
    if (finalY > doc.internal.pageSize.height - 40) { doc.addPage(); finalY = 20; }

    doc.setFillColor(...colors.bgLight);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, finalY, pageWidth - 28, 20, 3, 3, 'FD');

    doc.setFontSize(9);
    doc.setTextColor(...colors.primary);
    doc.setFont('helvetica', 'bold');
    doc.text("RESUMEN DEL DIRECTORIO", 18, finalY + 7);

    doc.setFont('helvetica', 'normal');
    doc.text(`Clientes: ${contClientes}`, 18, finalY + 14);
    doc.text(`Proveedores: ${contProveedores}`, 65, finalY + 14);
    doc.text(`Transporte: ${contTransporte}`, 115, finalY + 14);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(`TOTAL REGISTROS: ${directoryData.length}`, pageWidth - 20, finalY + 14, { align: 'right' });

    // Paginaci¨®n
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(7);
        doc.setTextColor(150);
        doc.setFont('helvetica', 'normal');
        doc.text(`Generado el: ${new Date().toLocaleString('es-VE')} | Sistema BMS Digital`, 14, doc.internal.pageSize.height - 8);
        doc.text(`Pagina ${i} de ${pageCount}`, pageWidth - 14, doc.internal.pageSize.height - 8, { align: 'right' });
    }

    doc.save(`Directorio_${filterType}_${new Date().getTime()}.pdf`);
};

// --- NUEVO: REPORTE ANAL¨ªTICO DE VENTAS POR CATEGOR¨ªA Y TODOS LOS PRODUCTOS (UX PRO) ---
export const printCategorySalesAnalyticsPDF = (analyticsData, reportDateRange, bcvRate, tenantBrand = null) => {
    if (!analyticsData || (!analyticsData.salesByCategory && !analyticsData.topProducts)) {
        return Swal.fire('Sin datos', 'No hay información suficiente para generar el análisis completo.', 'warning');
    }

    // ?? EXTRACCI¨®N BLINDADA CON SANITIZADOR
    const brandName = tenantBrand?.companyName || tenantBrand?.tradeName || tenantConfig?.companyName || 'BMS Digital';
    const safeName = sanitizePDF(brandName);
    const safeId = tenantBrand?.companyDocument || tenantBrand?.id_number || tenantConfig?.companyDocument || tenantConfig?.id_number || 'J-00000000-0';
    const currency = tenantConfig?.primaryCurrency || 'Bs';

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.width;

    const colors = {
        primary: [30, 41, 59],
        secondary: [0, 86, 179],
        darkText: [30, 41, 59],
        lightText: [100, 116, 139],
        bgLight: [248, 250, 252],
        border: [226, 232, 240],
        success: [16, 185, 129]
    };

    // 1. Cabecera Corporativa Legal
    doc.setFillColor(...colors.primary);
    doc.rect(0, 0, pageWidth, 32, 'F');

    doc.setFontSize(14);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text("ANALISIS INTEGRAL DE VENTAS Y PRODUCTOS", 14, 12);

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text("REPORTE GERENCIAL DE RENDIMIENTO (BIMONETARIO - RANGO COMPLETO)", 14, 17);
    doc.text(`RIF: ${safeId}  |  Razon Social: ${safeName}`, 14, 23);

    const dateStart = new Date(reportDateRange.start).toLocaleDateString('es-VE');
    const dateEnd = new Date(reportDateRange.end).toLocaleDateString('es-VE');
    doc.setFontSize(8);
    doc.text(`Periodo: ${dateStart} al ${dateEnd}`, pageWidth - 14, 12, { align: 'right' });
    doc.text(`Tasa Base BCV: Bs ${formatBs(bcvRate)}`, pageWidth - 14, 17, { align: 'right' });
    doc.text(`Generado: ${new Date().toLocaleString('es-VE')}`, pageWidth - 14, 23, { align: 'right' });

    let finalY = 40;

    const cleanTableStyles = {
        theme: 'striped',
        headStyles: { fillColor: colors.primary, textColor: 255, fontStyle: 'bold', halign: 'left', cellPadding: 3, fontSize: 8 },
        bodyStyles: { textColor: colors.darkText, fontSize: 8, cellPadding: 3 },
        alternateRowStyles: { fillColor: colors.bgLight },
        styles: { lineColor: colors.border, lineWidth: 0.1 }
    };

    // --- C¨¢LCULOS DE TOTALES GENERALES ---
    const totalUSDGeneral = (analyticsData.salesByCategory || []).reduce((acc, c) => acc + parseFloat(c.total_usd || 0), 0);
    const totalVESGeneral = totalUSDGeneral * bcvRate;
    const totalUnidadesGeneral = (analyticsData.topProducts || []).reduce((acc, p) => acc + parseFloat(p.total_qty || 0), 0);

    // --- TABLA 1: RENDIMIENTO POR CATEGOR¨ªA (Bimonetario) ---
    doc.setFontSize(11);
    doc.setTextColor(...colors.darkText);
    doc.setFont('helvetica', 'bold');
    doc.text("1. Distribucion Consolidada por Categoria", 14, finalY);
    finalY += 4;

    const catBody = (analyticsData.salesByCategory || []).map(row => {
        const totalUSD = parseFloat(row.total_usd || 0);
        const totalVES = totalUSD * bcvRate;
        const percentage = totalUSDGeneral > 0 ? ((totalUSD / totalUSDGeneral) * 100).toFixed(1) : 0;

        // ?? APLICANDO SANITIZADOR A LA CATEGOR¨ªA
        let catName = sanitizePDF(row.category || 'Sin Categoria');
        if (catName.toLowerCase().includes('categoria') || catName.toLowerCase().includes('categora')) {
            catName = 'Sin Categoria';
        }

        return [
            catName,
            `${percentage}%`,
            formatBs(totalVES),
            `Ref ${totalUSD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        ];
    });

    // FILA DE TOTALES GENERALES - TABLA 1
    catBody.push([
        'TOTAL GENERAL',
        '100.0%',
        formatBs(totalVESGeneral),
        `Ref ${totalUSDGeneral.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    ]);

    autoTable(doc, {
        ...cleanTableStyles,
        startY: finalY,
        head: [['CATEGORIA DE PRODUCTOS', 'PARTICIPACION', `TOTAL (${currency})`, 'TOTAL (Ref)']],
        body: catBody,
        columnStyles: {
            0: { fontStyle: 'bold' },
            1: { halign: 'center', textColor: colors.lightText },
            2: { halign: 'right' },
            3: { halign: 'right', fontStyle: 'bold', textColor: colors.secondary }
        },
        didParseCell: function (data) {
            if (data.section === 'body' && data.row.index === catBody.length - 1) {
                data.cell.styles.fontStyle = 'bold';
                data.cell.styles.fillColor = [226, 232, 240];
                data.cell.styles.textColor = [15, 23, 42];
            }
        }
    });

    finalY = doc.lastAutoTable.finalY + 14;
    if (finalY > 220) { doc.addPage(); finalY = 20; }

    // --- TABLA 2: LISTADO GENERAL Y EXTENDIDO DE TODOS LOS PRODUCTOS VENDIDOS ---
    doc.setFontSize(11);
    doc.setTextColor(...colors.darkText);
    doc.text("2. Relacion General de Todos los Productos Vendidos", 14, finalY);
    finalY += 4;

    const prodBody = (analyticsData.topProducts || []).map(row => {
        const revUSD = parseFloat(row.total_revenue || 0);
        const revVES = revUSD * bcvRate;
        const cleanQty = parseFloat(row.total_qty || 0);
        return [
            // ?? APLICANDO SANITIZADOR AL PRODUCTO
            sanitizePDF(row.name || 'Desconocido'),
            `${cleanQty} UND`,
            formatBs(revVES),
            `Ref ${revUSD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        ];
    });

    // FILA DE TOTALES GENERALES - TABLA 2
    prodBody.push([
        'TOTAL GENERAL ACUMULADO',
        `${totalUnidadesGeneral} UND`,
        formatBs(totalVESGeneral),
        `Ref ${totalUSDGeneral.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    ]);

    autoTable(doc, {
        ...cleanTableStyles,
        startY: finalY,
        head: [['PRODUCTO / DESCRIPCION', 'UNIDADES', `INGRESO (${currency})`, 'INGRESO (Ref)']],
        headStyles: { ...cleanTableStyles.headStyles, fillColor: [0, 86, 179] },
        body: prodBody,
        columnStyles: {
            0: { fontStyle: 'bold' },
            1: { halign: 'center' },
            2: { halign: 'right' },
            3: { halign: 'right', fontStyle: 'bold', textColor: colors.success }
        },
        didParseCell: function (data) {
            if (data.section === 'body' && data.row.index === prodBody.length - 1) {
                data.cell.styles.fontStyle = 'bold';
                data.cell.styles.fillColor = [226, 232, 240];
                data.cell.styles.textColor = [15, 23, 42];
            }
        }
    });

    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setDrawColor(...colors.border);
        doc.line(14, 285, 196, 285);
        doc.setFontSize(8);
        doc.setTextColor(...colors.lightText);
        doc.text(`Sistema ${safeName} - Reporte Gerencial`, 14, 290);
        doc.text(`${i} / ${pageCount}`, 196, 290, { align: 'right' });
    }

    doc.save(`Ventas_Completas_Por_Categoria_${reportDateRange.start}_al_${reportDateRange.end}.pdf`);
};