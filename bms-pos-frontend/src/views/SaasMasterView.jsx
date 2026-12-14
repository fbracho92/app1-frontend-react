// src/views/SaasMasterView.jsx
import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Swal from 'sweetalert2';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import { SaasService, SettingsService } from '../api/services';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

// 🛡️ REGLAS DE VALIDACIÓN (REGEX BLINDADO)
const REGEX = {
    rif: /^[JGVEPC]-\d{7,9}-\d?$/i,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    username: /^[a-z0-9_]{4,15}$/,
    phone: /^[\d\+\-\s\(\)]{10,20}$/
};

// 🧹 SANITIZADOR ANTI-MOJIBAKE PARA jsPDF
const sanitizePDF = (text) => {
    if (text === null || text === undefined) return '';
    return String(text)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9\s.,()\-:;/%&#$]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
};

const parseConfig = (raw) => {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw); } catch { return {}; }
};

// 🚨 COMPONENTE EXTRAÍDO: Input Validado y Estable
const ValidatedInput = ({ label, name, type = "text", placeholder, value, onChange, error, customClass = "" }) => (
    <div className="flex flex-col relative w-full pb-4">
        <Input
            label={label}
            type={type}
            name={name}
            placeholder={placeholder}
            value={value || ''}
            onChange={onChange}
            className={`w-full !rounded-xl shadow-sm ${customClass} ${error ? '!border-rose-400 !bg-rose-50 focus:!ring-rose-200' : 'focus:!ring-blue-100'}`}
        />
        {error && (
            <span className="text-[10px] font-bold text-rose-500 absolute bottom-0 left-1 animate-fade-in flex items-center gap-1">
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                {error}
            </span>
        )}
    </div>
);

export const SaasMasterView = () => {
    // TABS: 'TENANTS' | 'BILLING' | 'REPORTS' | 'AUDIT'
    const [activeTab, setActiveTab] = useState('TENANTS');

    // DATOS PRINCIPALES
    const [tenants, setTenants] = useState([]);
    const [invoices, setInvoices] = useState([]);
    const [auditLogs, setAuditLogs] = useState([]);
    const [bcvRate, setBcvRate] = useState(0);

    // CARGA
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);
    const [isLoadingAudit, setIsLoadingAudit] = useState(false);
    const [isRefreshing, setIsRefreshing] = useState(false);

    // FILTROS Y BUSCADORES
    const [tenantSearch, setTenantSearch] = useState('');
    const [tenantFilter, setTenantFilter] = useState('ALL');
    const [invoiceSearch, setInvoiceSearch] = useState('');
    const [invoiceFilter, setInvoiceFilter] = useState('ALL');

    // WIZARD CREAR/EDITAR INQUILINO
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [step, setStep] = useState(1);
    const [errors, setErrors] = useState({});

    // MODAL COBRO DE FACTURA
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const [selectedInvoice, setSelectedInvoice] = useState(null);
    const [paymentData, setPaymentData] = useState({ payment_method: '', reference_number: '', amount_paid_usd: 0, notes: '' });

    // MODAL FACTURA MANUAL
    const [isManualInvoiceOpen, setIsManualInvoiceOpen] = useState(false);
    const [manualInvoiceForm, setManualInvoiceForm] = useState({ empresa_id: '', amount_usd: 30, due_days: 5 });

    const initialFormState = {
        id: null,
        nombre_empresa: '', rif: '', telefono: '', direccion: '',
        admin_username: '', admin_password: '', admin_email: '', meses_licencia: 1,
        logo_url: '',
        invoiceMode: 'FORMA_LIBRE',
        receiptFooterMessage: 'Gracias por su preferencia',
        printerPaperSize: '80mm',
        isSpecialTaxpayer: true,
        igtfRate: 0.03,
        taxName: 'IVA',
        defaultTaxRate: 16,
        planPrice: 30,
        cryptoSpread: 15
    };

    const [formData, setFormData] = useState(initialFormState);

    // CARGA INICIAL UNIFICADA (KPIs reales desde el primer segundo)
    const loadAllMasterData = async (silent = false) => {
        if (!silent) setIsLoading(true);
        else setIsRefreshing(true);
        try {
            const [resTenants, resInvoices, resRate] = await Promise.all([
                SaasService.getAllTenants(),
                SaasService.getAllInvoices(),
                SettingsService.getExchangeRate().catch(() => ({ data: { bcv_rate: 0 } }))
            ]);
            setTenants(Array.isArray(resTenants.data) ? resTenants.data : []);
            setInvoices(Array.isArray(resInvoices.data) ? resInvoices.data : []);
            setBcvRate(Number(resRate?.data?.bcv_rate || 0));
        } catch (error) {
            Swal.fire('Error', 'No se pudo sincronizar la matriz maestra SaaS.', 'error');
        } finally {
            setIsLoading(false);
            setIsRefreshing(false);
        }
    };

    const fetchTenants = async () => {
        setIsLoading(true);
        try {
            const res = await SaasService.getAllTenants();
            setTenants(Array.isArray(res.data) ? res.data : []);
        } catch {
            Swal.fire('Error', 'No se pudo cargar la matriz de clientes.', 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const fetchInvoices = async () => {
        setIsLoadingInvoices(true);
        try {
            const res = await SaasService.getAllInvoices();
            setInvoices(Array.isArray(res.data) ? res.data : []);
        } catch {
            Swal.fire('Error', 'No se pudieron cargar las facturas.', 'error');
        } finally {
            setIsLoadingInvoices(false);
        }
    };

    const fetchAuditLogs = async () => {
        setIsLoadingAudit(true);
        try {
            const res = await SaasService.getAuditLogs();
            setAuditLogs(Array.isArray(res.data) ? res.data : []);
        } catch {
            setAuditLogs([]);
        } finally {
            setIsLoadingAudit(false);
        }
    };

    useEffect(() => {
        loadAllMasterData(false);
    }, []);

    useEffect(() => {
        if (activeTab === 'AUDIT') fetchAuditLogs();
    }, [activeTab]);

    // ==========================================
    // 📊 KPIs REALES Y TELEMETRÍA GLOBAL
    // ==========================================
    const getDaysRemaining = (dateString) => Math.ceil((new Date(dateString) - new Date()) / (1000 * 60 * 60 * 24));

    const payingTenants = useMemo(() => tenants.filter(t => Number(t.id) !== 1), [tenants]);
    const activePayingTenants = useMemo(() => payingTenants.filter(t => t.estatus_licencia === 'ACTIVO' || t.estatus_licencia === 'EN_PERIODO_DE_GRACIA'), [payingTenants]);

    const realMRR = useMemo(() => {
        return activePayingTenants.reduce((acc, curr) => {
            const config = parseConfig(curr.config_fiscal);
            return acc + Number(config.planPrice || 30);
        }, 0);
    }, [activePayingTenants]);

    const projectedMRRWithSpread = useMemo(() => {
        return activePayingTenants.reduce((acc, curr) => {
            const config = parseConfig(curr.config_fiscal);
            const base = Number(config.planPrice || 30);
            const spread = config.cryptoSpread !== undefined ? Number(config.cryptoSpread) : 15;
            return acc + (base * (1 + spread / 100));
        }, 0);
    }, [activePayingTenants]);

    const projectedARR = realMRR * 12;

    const pendingCollectionUSD = useMemo(() =>
        invoices.filter(i => i.status === 'PENDIENTE').reduce((acc, curr) => acc + Number(curr.amount_usd || 0), 0),
        [invoices]
    );
    const collectedUSD = useMemo(() =>
        invoices.filter(i => i.status === 'PAGADA').reduce((acc, curr) => acc + Number(curr.amount_usd || 0), 0),
        [invoices]
    );
    const collectionRatePct = (collectedUSD + pendingCollectionUSD) > 0
        ? (collectedUSD / (collectedUSD + pendingCollectionUSD)) * 100
        : 100;

    const tenantsExpiringSoon = useMemo(() => {
        return payingTenants.filter(t => {
            const days = getDaysRemaining(t.licencia_expira_el);
            return days <= 7 && days >= 0 && t.estatus_licencia !== 'BLOQUEADO_MANUAL';
        }).sort((a, b) => getDaysRemaining(a.licencia_expira_el) - getDaysRemaining(b.licencia_expira_el));
    }, [payingTenants]);

    const inactiveRiskTenants = useMemo(() => {
        return activePayingTenants.filter(t => Number(t.sales_30d || 0) === 0);
    }, [activePayingTenants]);

    const formatStats = useMemo(() => {
        const stats = { formaLibre: 0, fiscal: 0, electronica: 0, iva16: 0, iva8: 0, iva0: 0, igtf3: 0 };
        tenants.forEach(t => {
            const config = parseConfig(t.config_fiscal);
            const mode = config.invoiceMode || 'FORMA_LIBRE';
            if (mode === 'FORMA_LIBRE') stats.formaLibre++;
            else if (mode === 'FISCAL_PRINTER') stats.fiscal++;
            else if (mode === 'ELECTRONIC' || mode === 'ELECTRONIC_BILLING') stats.electronica++;

            const iva = config.defaultTaxRate !== undefined && config.defaultTaxRate !== null ? Number(config.defaultTaxRate) : 0.16;
            if (iva === 0) stats.iva0++;
            else if (iva === 0.08) stats.iva8++;
            else stats.iva16++;

            const igtf = config.igtfRate !== undefined && config.igtfRate !== null ? Number(config.igtfRate) : 0.03;
            if (igtf > 0) stats.igtf3++;
        });
        return stats;
    }, [tenants]);

    // FILTROS DE TABLAS
    const filteredTenants = useMemo(() => {
        return tenants.filter(t => {
            const q = tenantSearch.trim().toLowerCase();
            const matchesSearch = !q ||
                (t.nombre || '').toLowerCase().includes(q) ||
                (t.rif || '').toLowerCase().includes(q) ||
                (t.telefono || '').toLowerCase().includes(q);
            if (!matchesSearch) return false;

            const days = getDaysRemaining(t.licencia_expira_el);
            if (tenantFilter === 'ACTIVO') return t.estatus_licencia === 'ACTIVO';
            if (tenantFilter === 'POR_VENCER') return Number(t.id) !== 1 && days <= 7 && days >= 0 && t.estatus_licencia !== 'BLOQUEADO_MANUAL';
            if (tenantFilter === 'VENCIDOS') return t.estatus_licencia === 'BLOQUEADO_POR_PAGO' || t.estatus_licencia === 'EN_PERIODO_DE_GRACIA';
            if (tenantFilter === 'SUSPENDIDOS') return t.estatus_licencia === 'BLOQUEADO_MANUAL';
            return true;
        });
    }, [tenants, tenantSearch, tenantFilter]);

    const filteredInvoices = useMemo(() => {
        const now = new Date();
        return invoices.filter(inv => {
            const q = invoiceSearch.trim().toLowerCase();
            const matchesSearch = !q ||
                (inv.empresa || '').toLowerCase().includes(q) ||
                (inv.control_number || '').toLowerCase().includes(q) ||
                (inv.last_payment_reference || '').toLowerCase().includes(q);
            if (!matchesSearch) return false;

            if (invoiceFilter === 'PENDIENTE') return inv.status === 'PENDIENTE';
            if (invoiceFilter === 'PAGADA') return inv.status === 'PAGADA';
            if (invoiceFilter === 'VENCIDA') return inv.status === 'PENDIENTE' && new Date(inv.due_date) < now;
            return true;
        });
    }, [invoices, invoiceSearch, invoiceFilter]);

    // ==========================================
    // 📄 AVISO DE COBRO PDF (FACTURAS PENDIENTES)
    // ==========================================
    const handleDownloadBillingNoticePDF = (inv) => {
        const doc = new jsPDF('p', 'mm', 'a5');
        const pageWidth = doc.internal.pageSize.width;
        const fechaHoy = new Date().toLocaleDateString('es-VE');
        const montoUsd = Number(inv.amount_usd || 0);
        const montoVes = bcvRate > 0 ? montoUsd * bcvRate : Number(inv.amount_ves || 0);

        doc.setFillColor(15, 23, 42);
        doc.rect(0, 0, pageWidth, 32, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(15);
        doc.text('BMS DIGITAL', 12, 14);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(148, 163, 184);
        doc.text('AVISO DE COBRO DE SUSCRIPCION SAAS', 12, 20);
        doc.text('Bracho Multiservicios 2020 | RIF: V-22270634-0', 12, 26);

        doc.setFillColor(245, 158, 11);
        doc.roundedRect(pageWidth - 44, 10, 32, 9, 2, 2, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.text('PENDIENTE', pageWidth - 28, 16, { align: 'center' });

        doc.setTextColor(15, 23, 42);
        doc.setFontSize(10);
        doc.setFont('helvetica', 'bold');
        doc.text(`Nro. Control: ${sanitizePDF(inv.control_number)}`, 12, 44);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.text(`Emision: ${fechaHoy}`, pageWidth - 12, 44, { align: 'right' });

        doc.setDrawColor(226, 232, 240);
        doc.setFillColor(248, 250, 252);
        doc.roundedRect(12, 50, pageWidth - 24, 24, 3, 3, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.text(`Cliente: ${sanitizePDF(inv.empresa)}`, 16, 58);
        doc.setFont('helvetica', 'normal');
        doc.text(`RIF: ${sanitizePDF(inv.empresa_rif || 'N/A')}`, 16, 65);
        doc.text(`Fecha Limite de Pago: ${new Date(inv.due_date).toLocaleDateString('es-VE')}`, 16, 71);

        autoTable(doc, {
            startY: 82,
            head: [['Concepto', 'Tasa BCV', 'Monto Bs', 'Monto USD']],
            body: [[
                'Renovacion Mensual Plataforma BMS POS',
                bcvRate > 0 ? `Bs ${bcvRate.toFixed(2)}` : 'Vigente',
                `Bs ${montoVes.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                `$${montoUsd.toFixed(2)}`
            ]],
            theme: 'grid',
            headStyles: { fillColor: [30, 41, 59], fontSize: 8 },
            styles: { fontSize: 8 }
        });

        const yAfter = (doc.lastAutoTable?.finalY || 110) + 10;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.text(`TOTAL A PAGAR: $${montoUsd.toFixed(2)} USD`, pageWidth - 12, yAfter, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Equivalente BCV: Bs ${montoVes.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, pageWidth - 12, yAfter + 6, { align: 'right' });

        doc.setFontSize(7.5);
        doc.text('Documento generado automaticamente por BMS Digital.', pageWidth / 2, 195, { align: 'center' });
        doc.save(`Aviso_Cobro_${sanitizePDF(inv.control_number)}.pdf`);
    };

    // ==========================================
    // 📥 REPORTES PDF Y EXPORTACIÓN EXCEL (.xls)
    // ==========================================
    const handleDownloadReport = () => {
        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.width;
        const fecha = new Date().toLocaleDateString('es-VE');

        doc.setFillColor(15, 23, 42);
        doc.rect(0, 0, pageWidth, 36, 'F');

        doc.setTextColor(255, 255, 255);
        doc.setFontSize(20);
        doc.setFont('helvetica', 'bold');
        doc.text('BMS DIGITAL - REPORTE EJECUTIVO SAAS', 14, 16);

        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(148, 163, 184);
        doc.text('MATRIZ MULTI-INQUILINO, TELEMETRIA Y ESTADO DE COBRANZA', 14, 24);
        doc.text(`Fecha de Emision: ${fecha} | Tasa BCV: Bs ${bcvRate > 0 ? bcvRate.toFixed(2) : 'N/A'}`, pageWidth - 14, 24, { align: 'right' });

        // KPIs
        doc.setTextColor(15, 23, 42);
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text('1. Resumen Financiero Real (Excluye Demo Matriz #1)', 14, 46);

        autoTable(doc, {
            startY: 50,
            head: [['Clientes Pagantes Activos', 'MRR Neto Real', 'MRR c/ Cobertura', 'ARR Proyectado', 'Recaudado Total', 'Pendiente por Cobrar']],
            body: [[
                `${activePayingTenants.length} / ${payingTenants.length}`,
                `$${realMRR.toFixed(2)}`,
                `$${projectedMRRWithSpread.toFixed(2)}`,
                `$${projectedARR.toFixed(2)}`,
                `$${collectedUSD.toFixed(2)}`,
                `$${pendingCollectionUSD.toFixed(2)}`
            ]],
            theme: 'grid',
            headStyles: { fillColor: [30, 41, 59], fontSize: 8.5, halign: 'center' },
            bodyStyles: { fontSize: 10, fontStyle: 'bold', halign: 'center' }
        });

        let nextY = (doc.lastAutoTable?.finalY || 72) + 10;
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text('2. Matriz de Inquilinos y Telemetria Operativa (30 Dias)', 14, nextY);

        const tenantRows = tenants.map(t => {
            const config = parseConfig(t.config_fiscal);
            const ivaPct = ((config.defaultTaxRate !== undefined && config.defaultTaxRate !== null ? Number(config.defaultTaxRate) : 0.16) * 100).toFixed(0);
            const igtfPct = ((config.igtfRate !== undefined && config.igtfRate !== null ? Number(config.igtfRate) : 0.03) * 100).toFixed(0);
            return [
                `#${t.id}`,
                sanitizePDF(t.nombre),
                sanitizePDF(t.rif),
                Number(t.id) === 1 ? 'MATRIZ' : `$${Number(config.planPrice || 30).toFixed(2)}`,
                `${config.invoiceMode || 'FORMA_LIBRE'} (${ivaPct}%/${igtfPct}%)`,
                `${t.total_users || 0}u / ${t.total_registers || 0}c / ${t.total_products || 0}p`,
                `${t.sales_30d || 0} ($${Number(t.volume_30d_usd || 0).toFixed(0)})`,
                new Date(t.licencia_expira_el).toLocaleDateString('es-VE'),
                sanitizePDF(t.estatus_licencia)
            ];
        });

        autoTable(doc, {
            startY: nextY + 4,
            head: [['ID', 'Empresa', 'RIF', 'Plan', 'Fiscal (IVA/IGTF)', 'Recursos', 'Ventas 30d', 'Vencimiento', 'Estatus']],
            body: tenantRows,
            theme: 'grid',
            headStyles: { fillColor: [37, 99, 235], fontSize: 8 },
            styles: { fontSize: 7.5 },
            alternateRowStyles: { fillColor: [248, 250, 252] }
        });

        nextY = (doc.lastAutoTable?.finalY || 130) + 10;
        if (nextY > 170) { doc.addPage(); nextY = 20; }

        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text('3. Estado de Facturacion y Cobranza SaaS', 14, nextY);

        const invoiceRows = invoices.map(i => [
            sanitizePDF(i.control_number),
            sanitizePDF(i.empresa),
            `$${Number(i.amount_usd || 0).toFixed(2)}`,
            `Bs ${Number(i.amount_ves || 0).toFixed(2)}`,
            new Date(i.due_date).toLocaleDateString('es-VE'),
            sanitizePDF(i.last_payment_method || '-'),
            sanitizePDF(i.last_payment_reference || '-'),
            sanitizePDF(i.status)
        ]);

        autoTable(doc, {
            startY: nextY + 4,
            head: [['Control', 'Cliente', 'Monto USD', 'Monto Bs', 'Vencimiento', 'Metodo', 'Referencia', 'Estatus']],
            body: invoiceRows.length > 0 ? invoiceRows : [['-', 'Sin facturas registradas', '-', '-', '-', '-', '-', '-']],
            theme: 'grid',
            headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
            styles: { fontSize: 7.5 }
        });

        doc.save(`BMS_Reporte_Ejecutivo_SaaS_${fecha.replace(/\//g, '-')}.pdf`);
        Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: 'Reporte Ejecutivo PDF descargado', showConfirmButton: false, timer: 2500 });
    };

    const handleDownloadPaymentReceiptPDF = (inv) => {
        const doc = new jsPDF('p', 'mm', 'a5');
        const pageWidth = doc.internal.pageSize.width;
        const fechaHoy = new Date().toLocaleDateString('es-VE');

        doc.setFillColor(15, 23, 42);
        doc.rect(0, 0, pageWidth, 32, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(15);
        doc.text('BMS DIGITAL', 12, 14);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(148, 163, 184);
        doc.text('COMPROBANTE DE PAGO DE SUSCRIPCION SAAS', 12, 20);
        doc.text('Bracho Multiservicios 2020 | RIF: V-22270634-0', 12, 26);

        doc.setFillColor(16, 185, 129);
        doc.roundedRect(pageWidth - 42, 10, 30, 9, 2, 2, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.text('PAGADA', pageWidth - 27, 16, { align: 'center' });

        doc.setTextColor(15, 23, 42);
        doc.setFontSize(10);
        doc.setFont('helvetica', 'bold');
        doc.text(`Recibo / Control: ${sanitizePDF(inv.control_number)}`, 12, 44);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.text(`Fecha de Emision: ${fechaHoy}`, pageWidth - 12, 44, { align: 'right' });

        doc.setDrawColor(226, 232, 240);
        doc.setFillColor(248, 250, 252);
        doc.roundedRect(12, 50, pageWidth - 24, 24, 3, 3, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.text(`Cliente: ${sanitizePDF(inv.empresa)}`, 16, 58);
        doc.setFont('helvetica', 'normal');
        doc.text(`RIF: ${sanitizePDF(inv.empresa_rif || 'N/A')}`, 16, 65);
        doc.text(`Fecha Corte Original: ${new Date(inv.due_date).toLocaleDateString('es-VE')}`, 16, 71);

        autoTable(doc, {
            startY: 82,
            head: [['Concepto', 'Metodo', 'Referencia', 'Monto USD']],
            body: [[
                'Suscripcion Mensual Plataforma BMS POS',
                sanitizePDF(inv.last_payment_method || 'Confirmado'),
                sanitizePDF(inv.last_payment_reference || 'N/A'),
                `$${Number(inv.amount_usd || 0).toFixed(2)}`
            ]],
            theme: 'grid',
            headStyles: { fillColor: [30, 41, 59], fontSize: 8 },
            styles: { fontSize: 8 }
        });

        const yAfter = (doc.lastAutoTable?.finalY || 110) + 10;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.text(`TOTAL LIQUIDADO: $${Number(inv.amount_usd || 0).toFixed(2)} USD`, pageWidth - 12, yAfter, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Equivalente registrado: Bs ${Number(inv.amount_ves || 0).toFixed(2)}`, pageWidth - 12, yAfter + 6, { align: 'right' });

        doc.setFontSize(7.5);
        doc.text('Gracias por confiar en BMS Digital. Su licencia ha sido renovada automaticamente.', pageWidth / 2, 195, { align: 'center' });
        doc.save(`Recibo_BMS_${sanitizePDF(inv.control_number)}.pdf`);
    };

    const exportTableToExcel = (headers, rows, filename) => {
        const html = `
            <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
            <head><meta charset="utf-8"><style>
                table { border-collapse: collapse; font-family: Calibri, sans-serif; font-size: 11pt; }
                th { background: #0f172a; color: #fff; padding: 8px 12px; border: 1px solid #cbd5e1; }
                td { padding: 6px 10px; border: 1px solid #cbd5e1; }
            </style></head>
            <body><table>
                <thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead>
                <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c ?? ''}</td>`).join('')}</tr>`).join('')}</tbody>
            </table></body></html>
        `;
        const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `${filename}_${new Date().toISOString().split('T')[0]}.xls`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const handleExportTenantsExcel = () => {
        const headers = ['ID', 'Empresa', 'RIF', 'Telefono', 'Plan USD', 'Cobertura %', 'Modalidad', 'Ticket', 'IVA %', 'IGTF %', 'Usuarios', 'Cajas', 'Productos', 'Ventas 30d', 'Volumen 30d USD', 'Vencimiento', 'Estatus'];
        const rows = tenants.map(t => {
            const c = parseConfig(t.config_fiscal);
            return [
                t.id, t.nombre, t.rif, t.telefono || '',
                Number(c.planPrice || 30).toFixed(2),
                c.cryptoSpread !== undefined ? c.cryptoSpread : 15,
                c.invoiceMode || 'FORMA_LIBRE',
                c.printerPaperSize || '80mm',
                ((c.defaultTaxRate !== undefined && c.defaultTaxRate !== null ? Number(c.defaultTaxRate) : 0.16) * 100).toFixed(0),
                ((c.igtfRate !== undefined && c.igtfRate !== null ? Number(c.igtfRate) : 0.03) * 100).toFixed(0),
                t.total_users || 0, t.total_registers || 0, t.total_products || 0,
                t.sales_30d || 0, Number(t.volume_30d_usd || 0).toFixed(2),
                new Date(t.licencia_expira_el).toLocaleDateString('es-VE'),
                t.estatus_licencia
            ];
        });
        exportTableToExcel(headers, rows, 'BMS_Matriz_Inquilinos');
    };

    const handleExportInvoicesExcel = () => {
        const headers = ['ID', 'Control', 'Empresa', 'RIF', 'Monto USD', 'Monto Bs', 'Vencimiento', 'Metodo', 'Referencia', 'Estatus'];
        const rows = invoices.map(i => [
            i.id, i.control_number, i.empresa, i.empresa_rif || '',
            Number(i.amount_usd || 0).toFixed(2),
            Number(i.amount_ves || 0).toFixed(2),
            new Date(i.due_date).toLocaleDateString('es-VE'),
            i.last_payment_method || '',
            i.last_payment_reference || '',
            i.status
        ]);
        exportTableToExcel(headers, rows, 'BMS_Facturacion_SaaS');
    };

    // ==========================================
    // 🛡️ VALIDACIONES Y CRUD DE INQUILINOS
    // ==========================================
    const validateField = (name, value) => {
        let error = null;
        switch (name) {
            case 'nombre_empresa': if (String(value).length < 3) error = 'Mínimo 3 caracteres'; break;
            case 'rif': if (!REGEX.rif.test(value)) error = 'Formato inválido (Ej: J-12345678-9)'; break;
            case 'telefono': if (value && !REGEX.phone.test(value)) error = 'Teléfono inválido'; break;
            case 'admin_username': if (!formData.id && !REGEX.username.test(value)) error = 'Mín. 4 letras/números, sin espacios'; break;
            case 'admin_password': if (!formData.id && String(value).length < 6) error = 'Mínimo 6 caracteres'; break;
            case 'admin_email': if (!formData.id && !REGEX.email.test(value)) error = 'Correo electrónico inválido'; break;
            case 'meses_licencia': if (!formData.id && Number(value) < 1) error = 'Mínimo 1 mes'; break;
            case 'planPrice': if (Number(value) < 1) error = 'Monto inválido'; break;
            case 'cryptoSpread': if (Number(value) < 0 || Number(value) > 100) error = 'Porcentaje inválido'; break;
            default: break;
        }
        setErrors(prev => ({ ...prev, [name]: error }));
        return error === null;
    };

    const handleInputChange = (e) => {
        const { name, value } = e.target;
        let finalValue = value;
        if (name === 'rif') finalValue = value.toUpperCase();
        if (name === 'admin_username' || name === 'admin_email') finalValue = value.toLowerCase().replace(/\s/g, '');
        setFormData(prev => ({ ...prev, [name]: finalValue }));
        if (String(finalValue).length > 0) validateField(name, finalValue);
        else setErrors(prev => ({ ...prev, [name]: null }));
    };

    const validateStep = (currentStep) => {
        let isValid = true;
        const currentErrors = {};
        if (currentStep === 1) {
            if (!formData.nombre_empresa) { currentErrors.nombre_empresa = 'Requerido'; isValid = false; }
            if (!formData.rif || !REGEX.rif.test(formData.rif)) { currentErrors.rif = 'Formato inválido'; isValid = false; }
        } else if (currentStep === 2 && !formData.id) {
            if (!formData.admin_username || !REGEX.username.test(formData.admin_username)) { currentErrors.admin_username = 'Inválido'; isValid = false; }
            if (!formData.admin_password || formData.admin_password.length < 6) { currentErrors.admin_password = 'Clave muy corta'; isValid = false; }
            if (!formData.admin_email || !REGEX.email.test(formData.admin_email)) { currentErrors.admin_email = 'Correo inválido'; isValid = false; }
        } else if (currentStep === 3) {
            if (Number(formData.planPrice) < 1) { currentErrors.planPrice = 'Inválido'; isValid = false; }
            if (Number(formData.cryptoSpread) < 0 || Number(formData.cryptoSpread) > 100) { currentErrors.cryptoSpread = 'Inválido'; isValid = false; }
        }
        setErrors(currentErrors);
        return isValid;
    };

    const handleNext = () => { if (validateStep(step)) { if (formData.id && step === 1) setStep(3); else setStep(prev => prev + 1); } };
    const handlePrev = () => { if (formData.id && step === 3) setStep(1); else setStep(prev => prev - 1); };

    const handleSave = async (e) => {
        e.preventDefault();
        if (!validateStep(3)) return;

        try {
            Swal.fire({ title: formData.id ? 'Guardando Cambios...' : 'Aprovisionando...', text: 'Actualizando base de datos.', didOpen: () => Swal.showLoading(), allowOutsideClick: false });

            const finalIgtfRate = formData.igtfRate !== undefined && formData.igtfRate !== null ? Number(formData.igtfRate) : 0.03;
            const finalTaxRate = Number(formData.defaultTaxRate) / 100;

            const payload = {
                ...formData,
                config_fiscal: {
                    invoiceMode: formData.invoiceMode,
                    receiptFooterMessage: formData.receiptFooterMessage,
                    printerPaperSize: formData.printerPaperSize,
                    isSpecialTaxpayer: finalIgtfRate > 0,
                    taxName: formData.taxName || 'IVA',
                    defaultTaxRate: isNaN(finalTaxRate) ? 0.16 : finalTaxRate,
                    igtfRate: isNaN(finalIgtfRate) ? 0.03 : finalIgtfRate,
                    planPrice: parseFloat(formData.planPrice),
                    cryptoSpread: parseFloat(formData.cryptoSpread)
                }
            };

            if (formData.id) {
                await SaasService.updateTenant(formData.id, payload);

                let editedSelf = false;
                try {
                    const currentUser = JSON.parse(localStorage.getItem('bms_user') || '{}');
                    if (currentUser && Number(currentUser.empresa_id) === Number(formData.id)) {
                        editedSelf = true;
                        const updatedUser = {
                            ...currentUser,
                            identity: {
                                ...(currentUser.identity || {}),
                                companyName: formData.nombre_empresa,
                                companyDocument: formData.rif,
                                companyPhone: formData.telefono,
                                companyAddress: formData.direccion,
                                logoUrl: formData.logo_url || currentUser.identity?.logoUrl,
                                configFiscal: {
                                    ...(currentUser.identity?.configFiscal || {}),
                                    ...payload.config_fiscal
                                }
                            }
                        };
                        localStorage.setItem('bms_user', JSON.stringify(updatedUser));
                    }
                } catch (syncErr) {
                    console.warn('No se pudo sincronizar sesión local:', syncErr);
                }

                await Swal.fire({ icon: 'success', title: '¡Actualizado!', text: 'Datos guardados con éxito.', confirmButtonColor: '#10b981', customClass: { popup: 'rounded-3xl' } });
                if (editedSelf) {
                    window.location.reload();
                    return;
                }
            } else {
                await SaasService.createTenant(payload);
                Swal.fire({ icon: 'success', title: '¡Aprovisionamiento Exitoso!', text: 'Nuevo cliente operativo en la red.', confirmButtonColor: '#10b981', customClass: { popup: 'rounded-3xl' } });
            }

            setIsFormOpen(false);
            setStep(1);
            setFormData(initialFormState);
            setErrors({});
            await loadAllMasterData(true);
        } catch (error) {
            Swal.fire('Error', error.response?.data?.error || 'Error al procesar la solicitud.', 'error');
        }
    };

    const openEditModal = (tenant) => {
        const config = parseConfig(tenant.config_fiscal);
        const igtfVal = config.igtfRate !== undefined && config.igtfRate !== null ? Number(config.igtfRate) : 0.03;
        const ivaPctVal = Math.round((config.defaultTaxRate !== undefined && config.defaultTaxRate !== null ? Number(config.defaultTaxRate) : 0.16) * 100);

        setFormData({
            ...initialFormState,
            id: tenant.id,
            nombre_empresa: tenant.nombre || '',
            rif: tenant.rif || '',
            telefono: tenant.telefono || '',
            direccion: tenant.direccion || '',
            logo_url: tenant.logo_url || '',
            invoiceMode: config.invoiceMode || 'FORMA_LIBRE',
            receiptFooterMessage: config.receiptFooterMessage || 'Gracias por su preferencia',
            printerPaperSize: config.printerPaperSize || '80mm',
            isSpecialTaxpayer: igtfVal > 0,
            igtfRate: igtfVal,
            taxName: config.taxName || 'IVA',
            defaultTaxRate: ivaPctVal,
            planPrice: config.planPrice || 30,
            cryptoSpread: config.cryptoSpread !== undefined ? config.cryptoSpread : 15
        });

        setErrors({});
        setStep(1);
        setIsFormOpen(true);
    };

    const handleRenew = async (tenant) => {
        const { value: meses, isConfirmed } = await Swal.fire({
            html: `
                <div class="flex flex-col gap-3 text-left mt-2">
                    <div class="bg-blue-50 p-4 rounded-xl border border-blue-100 flex items-center gap-3">
                        <div class="w-10 h-10 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center shrink-0 font-black">#${tenant.id}</div>
                        <div>
                            <p class="text-[10px] font-black text-blue-500 uppercase tracking-widest">Renovar Licencia de</p>
                            <p class="font-bold text-slate-800 leading-tight">${tenant.nombre}</p>
                        </div>
                    </div>
                    <div class="mt-2">
                        <label class="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-2">Meses a sumar</label>
                        <input id="swal-input-meses" type="number" min="1" value="1" class="w-full p-4 rounded-xl border border-slate-300 text-xl font-black text-center text-slate-800 outline-none focus:ring-2 focus:ring-blue-400 shadow-sm" />
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: 'Aprobar Renovación',
            cancelButtonText: 'Cancelar',
            buttonsStyling: false,
            customClass: {
                popup: '!rounded-[2rem] !p-6',
                confirmButton: '!bg-blue-600 hover:!bg-blue-700 !text-white !rounded-xl !font-black !uppercase !tracking-widest !text-xs !px-6 !py-3 w-1/2 mx-2 shadow-lg transition-all',
                cancelButton: '!bg-slate-100 hover:!bg-slate-200 !text-slate-600 !rounded-xl !font-black !uppercase !tracking-widest !text-xs !px-6 !py-3 w-1/2 mx-2 transition-all',
                actions: 'w-full flex justify-between mt-4'
            },
            preConfirm: () => {
                const val = document.getElementById('swal-input-meses').value;
                if (!val || Number(val) <= 0) { Swal.showValidationMessage('Ingrese una cantidad mayor a 0'); return false; }
                return val;
            }
        });

        if (isConfirmed && meses) {
            try {
                Swal.fire({ title: 'Procesando...', didOpen: () => Swal.showLoading() });
                await SaasService.renewLicense(tenant.id, { meses_adicionales: meses });
                await loadAllMasterData(true);
                Swal.fire('¡Renovado!', 'Licencia extendida con éxito.', 'success');
            } catch { Swal.fire('Error', 'No se pudo renovar la licencia.', 'error'); }
        }
    };

    const handleToggleSuspension = async (tenant) => {
        const isSuspended = tenant.estatus_licencia === 'BLOQUEADO_MANUAL';
        const btnClass = isSuspended ? '!bg-emerald-500 hover:!bg-emerald-600' : '!bg-rose-600 hover:!bg-rose-700';

        const confirm = await Swal.fire({
            html: `
                <div class="flex flex-col items-center gap-3 mt-2">
                    <h3 class="text-2xl font-black text-slate-800">${isSuspended ? '¿Reactivar Acceso?' : '¿Suspender Inquilino?'}</h3>
                    <div class="bg-slate-50 p-4 rounded-xl border border-slate-200 w-full text-left">
                        <p class="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Empresa Afectada</p>
                        <p class="font-bold text-slate-800">${tenant.nombre} (${tenant.rif})</p>
                        <p class="text-xs text-slate-600 mt-2 leading-relaxed">
                            ${isSuspended ? 'El personal recuperará acceso inmediato a sus terminales.' : 'Se bloqueará el acceso al sistema para todo el personal de esta empresa de inmediato.'}
                        </p>
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: isSuspended ? 'Sí, Reactivar' : 'Sí, Suspender',
            cancelButtonText: 'Cancelar',
            buttonsStyling: false,
            customClass: {
                popup: '!rounded-[2rem] !p-6',
                confirmButton: `${btnClass} !text-white !rounded-xl !font-black !uppercase !tracking-widest !text-xs !px-6 !py-3 w-1/2 mx-2 shadow-lg transition-all`,
                cancelButton: '!bg-slate-100 hover:!bg-slate-200 !text-slate-600 !rounded-xl !font-black !uppercase !tracking-widest !text-xs !px-6 !py-3 w-1/2 mx-2 transition-all',
                actions: 'w-full flex justify-between mt-4'
            }
        });

        if (confirm.isConfirmed) {
            try {
                Swal.fire({ title: 'Procesando...', didOpen: () => Swal.showLoading() });
                await SaasService.toggleSuspension(tenant.id, !isSuspended);
                await loadAllMasterData(true);
                Swal.fire('¡Listo!', `Empresa ${isSuspended ? 'reactivada' : 'suspendida'} correctamente.`, 'success');
            } catch { Swal.fire('Error', 'Acción denegada.', 'error'); }
        }
    };

    // ==========================================
    // 💳 FACTURACIÓN MANUAL Y COBRO
    // ==========================================
    const openManualInvoiceModal = (preselectedTenant = null) => {
        const target = preselectedTenant || payingTenants[0] || null;
        if (target) {
            const cfg = parseConfig(target.config_fiscal);
            const base = Number(cfg.planPrice || 30);
            const spread = cfg.cryptoSpread !== undefined ? Number(cfg.cryptoSpread) : 15;
            const totalUsd = Number((base * (1 + spread / 100)).toFixed(2));
            setManualInvoiceForm({ empresa_id: target.id, amount_usd: totalUsd, due_days: 5 });
        } else {
            setManualInvoiceForm({ empresa_id: '', amount_usd: 30, due_days: 5 });
        }
        setIsManualInvoiceOpen(true);
    };

    const handleCreateManualInvoice = async (e) => {
        e.preventDefault();
        try {
            Swal.fire({ title: 'Emitiendo Factura...', didOpen: () => Swal.showLoading(), allowOutsideClick: false });
            await SaasService.createInvoice(manualInvoiceForm);
            setIsManualInvoiceOpen(false);
            await loadAllMasterData(true);
            Swal.fire({ icon: 'success', title: 'Factura Emitida', text: 'Registrada en cobranza pendiente.', confirmButtonColor: '#10b981', customClass: { popup: 'rounded-3xl' } });
        } catch (error) {
            Swal.fire('Error', error.response?.data?.error || 'No se pudo emitir la factura.', 'error');
        }
    };
	
	const handleResendInvoiceEmail = async (inv) => {
        try {
            Swal.fire({ title: 'Enviando Correo...', text: 'Actualizando tasa BCV y adjuntando PDF.', didOpen: () => Swal.showLoading(), allowOutsideClick: false });
            const res = await SaasService.resendInvoiceNotice(inv.id);
            await loadAllMasterData(true);
            Swal.fire({ icon: 'success', title: '¡Aviso Enviado!', text: res.data?.message || 'Correo enviado con éxito.', confirmButtonColor: '#10b981', customClass: { popup: 'rounded-3xl' } });
        } catch (error) {
            Swal.fire('Error', error.response?.data?.error || 'No se pudo enviar el correo.', 'error');
        }
    };

    const openPaymentModal = (invoice) => {
        setSelectedInvoice(invoice);
        setPaymentData({ payment_method: '', reference_number: '', amount_paid_usd: Number(invoice.amount_usd || 0), notes: '' });
        setIsPaymentModalOpen(true);
    };

    const handleRegisterPayment = async (e) => {
        e.preventDefault();
        try {
            Swal.fire({ title: 'Registrando Pago...', didOpen: () => Swal.showLoading(), allowOutsideClick: false });
            await SaasService.registerPayment(selectedInvoice.id, paymentData);
            setIsPaymentModalOpen(false);
            await loadAllMasterData(true);
            Swal.fire({ icon: 'success', title: '¡Cobro Exitoso!', text: 'Factura liquidada y licencia extendida +1 mes.', confirmButtonColor: '#10b981', customClass: { popup: 'rounded-3xl' } });
        } catch (error) {
            Swal.fire('Error', error.response?.data?.error || 'No se pudo procesar el pago.', 'error');
        }
    };

    const getStatusBadge = (status) => {
        switch (status) {
            case 'ACTIVO': return <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-1.5"><span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse"></span>Al Día</span>;
            case 'EN_PERIODO_DE_GRACIA': return <span className="px-2.5 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-lg text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-1">En Gracia</span>;
            case 'BLOQUEADO_POR_PAGO': return <span className="px-2.5 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-1">Vencida</span>;
            case 'BLOQUEADO_MANUAL': return <span className="px-2.5 py-1 bg-slate-900 text-white rounded-lg text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-1">Suspendido</span>;
            case 'PAGADA': return <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-1">Pagada</span>;
            case 'PENDIENTE': return <span className="px-2.5 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-lg text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-1">Pendiente</span>;
            default: return <span className="text-xs font-bold text-slate-500">{status}</span>;
        }
    };

    const getAuditBadgeColor = (action) => {
        if (!action) return 'bg-slate-100 text-slate-600';
        if (action.includes('KILL_SWITCH_ON')) return 'bg-rose-100 text-rose-700';
        if (action.includes('PAYMENT') || action.includes('RENEW') || action.includes('CREATE_TENANT')) return 'bg-emerald-100 text-emerald-700';
        if (action.includes('INVOICE')) return 'bg-amber-100 text-amber-700';
        return 'bg-blue-100 text-blue-700';
    };

    const slideVariants = { enter: { x: 40, opacity: 0 }, center: { x: 0, opacity: 1 }, exit: { x: -40, opacity: 0 } };

    return (
        <div className="p-4 md:p-8 overflow-y-auto flex-1 min-h-0 w-full relative bg-slate-50 font-sans flex flex-col">

            {/* HEADER EJECUTIVO, KPIs REALES Y NAVEGACIÓN */}
            <motion.div initial={{ opacity: 0, y: -15 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-5 mb-6 shrink-0 bg-slate-900 text-white p-5 md:p-6 pb-0 rounded-[2rem] shadow-xl relative overflow-hidden">
                <div className="absolute right-0 top-0 w-72 h-72 bg-blue-500/10 rounded-full blur-3xl -mr-20 -mt-20 pointer-events-none"></div>

                <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center relative z-10 gap-4">
                    <div>
                        <div className="flex items-center gap-3 flex-wrap">
                            <h2 className="text-2xl md:text-3xl font-black tracking-tight flex items-center gap-2.5">
                                <span className="text-blue-400">⚡</span> Panel Maestro SaaS
                            </h2>
                            <span className="px-2.5 py-1 bg-blue-500/20 text-blue-300 border border-blue-400/30 rounded-full text-[10px] font-black uppercase tracking-widest">
                                v2.0 Enterprise
                            </span>
                            {bcvRate > 0 && (
                                <span className="px-2.5 py-1 bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 rounded-full text-[10px] font-mono font-bold">
                                    BCV: Bs {bcvRate.toFixed(2)}
                                </span>
                            )}
                        </div>
                        <p className="text-[11px] text-slate-400 font-bold uppercase tracking-widest mt-1.5">
                            Torre de Control Multi-Inquilino • BMS Digital
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                        <button
                            onClick={() => loadAllMasterData(true)}
                            disabled={isRefreshing}
                            className="px-3.5 h-11 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-2 transition-all active:scale-95"
                            title="Sincronizar datos en vivo"
                        >
                            <svg className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-blue-400' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                            Sincronizar
                        </button>
                        <Button
                            onClick={() => openManualInvoiceModal()}
                            className="!bg-slate-800 hover:!bg-slate-700 text-emerald-400 h-11 px-4 rounded-xl text-xs font-black border border-slate-700"
                        >
                            + Emitir Factura
                        </Button>
                        <Button
                            onClick={() => { setFormData(initialFormState); setStep(1); setErrors({}); setIsFormOpen(true); }}
                            className="!bg-blue-600 hover:!bg-blue-500 text-white h-11 px-5 rounded-xl text-xs font-black shadow-lg shadow-blue-900/50 border-0"
                        >
                            + Nuevo Cliente
                        </Button>
                    </div>
                </div>

                {/* 📊 4 TARJETAS KPI DE PRECISIÓN FINANCIERA */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 relative z-10">
                    <div className="bg-slate-800/80 border border-slate-700/60 p-4 rounded-2xl flex flex-col justify-between">
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">MRR Neto Real (Pagantes)</span>
                        <div className="flex items-baseline gap-2 mt-1">
                            <span className="text-2xl font-black text-emerald-400">${realMRR.toFixed(2)}</span>
                            <span className="text-[11px] text-slate-400 font-bold">/ mes</span>
                        </div>
                        <span className="text-[10px] text-emerald-300/80 font-bold mt-1">
                            Con cobertura USDT: ${projectedMRRWithSpread.toFixed(2)}
                        </span>
                    </div>

                    <div className="bg-slate-800/80 border border-slate-700/60 p-4 rounded-2xl flex flex-col justify-between">
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">ARR Proyectado (Anual)</span>
                        <div className="flex items-baseline gap-2 mt-1">
                            <span className="text-2xl font-black text-indigo-400">${projectedARR.toFixed(2)}</span>
                            <span className="text-[11px] text-slate-400 font-bold">/ año</span>
                        </div>
                        <span className="text-[10px] text-slate-400 font-bold mt-1">
                            Recaudado histórico: ${collectedUSD.toFixed(2)}
                        </span>
                    </div>

                    <div className="bg-slate-800/80 border border-slate-700/60 p-4 rounded-2xl flex flex-col justify-between">
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Clientes Activos</span>
                        <div className="flex items-baseline gap-2 mt-1">
                            <span className="text-2xl font-black text-blue-400">{activePayingTenants.length}</span>
                            <span className="text-[11px] text-slate-400 font-bold">de {payingTenants.length} pagantes (+1 Demo)</span>
                        </div>
                        <span className={`text-[10px] font-bold mt-1 ${tenantsExpiringSoon.length > 0 ? 'text-amber-400' : 'text-slate-400'}`}>
                            {tenantsExpiringSoon.length > 0 ? `⚠️ ${tenantsExpiringSoon.length} vence(n) en ≤ 7 días` : '✓ Sin cortes próximos esta semana'}
                        </span>
                    </div>

                    <div className="bg-slate-800/80 border border-slate-700/60 p-4 rounded-2xl flex flex-col justify-between">
                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Cobranza Pendiente</span>
                        <div className="flex items-baseline gap-2 mt-1">
                            <span className="text-2xl font-black text-amber-400">${pendingCollectionUSD.toFixed(2)}</span>
                            <span className="text-[11px] text-slate-400 font-bold">({collectionRatePct.toFixed(0)}% cobrado)</span>
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono font-bold mt-1">
                            {bcvRate > 0 ? `≈ Bs ${(pendingCollectionUSD * bcvRate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'Por liquidar'}
                        </span>
                    </div>
                </div>

                {/* 🚀 NAVEGACIÓN DE 4 PESTAÑAS */}
                <div className="flex gap-5 md:gap-7 border-b border-slate-700/50 relative z-10 overflow-x-auto pt-1">
                    {[
                        { id: 'TENANTS', label: `🏢 Licencias (${tenants.length})` },
                        { id: 'BILLING', label: `💳 Facturación (${invoices.filter(i => i.status === 'PENDIENTE').length} pend.)` },
                        { id: 'REPORTS', label: '📊 Reportes y Telemetría' },
                        { id: 'AUDIT', label: '🛡️ Bitácora Maestra' }
                    ].map(tab => (
                        <button
                            key={tab.id}
                            onClick={() => setActiveTab(tab.id)}
                            className={`pb-3.5 text-xs md:text-sm font-black uppercase tracking-widest transition-colors relative whitespace-nowrap ${activeTab === tab.id ? 'text-blue-400' : 'text-slate-400 hover:text-slate-200'}`}
                        >
                            {tab.label}
                            {activeTab === tab.id && <motion.div layoutId="saasActiveTab" className="absolute bottom-0 left-0 right-0 h-1 bg-blue-500 rounded-t-full" />}
                        </button>
                    ))}
                </div>
            </motion.div>

            {/* ========================================================= */}
            {/* PESTAÑA 1: LICENCIAS E INQUILINOS CON TELEMETRÍA          */}
            {/* ========================================================= */}
            {activeTab === 'TENANTS' && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-white rounded-[2rem] shadow-sm border border-slate-200/70 overflow-hidden flex-1 flex flex-col">
                    {/* BARRA DE BÚSQUEDA Y FILTROS */}
                    <div className="p-4 border-b border-slate-100 bg-slate-50/70 flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 shrink-0">
                        <div className="relative flex-1 max-w-md">
                            <input
                                type="text"
                                value={tenantSearch}
                                onChange={(e) => setTenantSearch(e.target.value)}
                                placeholder="Buscar por empresa, RIF o teléfono..."
                                className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-400"
                            />
                            <svg className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                            {[
                                { id: 'ALL', label: 'Todos' },
                                { id: 'ACTIVO', label: 'Al Día' },
                                { id: 'POR_VENCER', label: 'Por Vencer (≤7d)' },
                                { id: 'VENCIDOS', label: 'Vencidos' },
                                { id: 'SUSPENDIDOS', label: 'Suspendidos' }
                            ].map(f => (
                                <button
                                    key={f.id}
                                    onClick={() => setTenantFilter(f.id)}
                                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${tenantFilter === f.id ? 'bg-slate-900 text-white shadow-sm' : 'bg-white text-slate-500 border border-slate-200 hover:bg-slate-100'}`}
                                >
                                    {f.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="overflow-y-auto custom-scrollbar flex-1 divide-y divide-slate-100">
                        {isLoading ? (
                            <div className="h-48 flex items-center justify-center"><div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div></div>
                        ) : filteredTenants.length === 0 ? (
                            <div className="h-48 flex flex-col items-center justify-center text-slate-400">
                                <span className="text-sm font-bold">No se encontraron inquilinos</span>
                                <span className="text-xs">Prueba ajustando el filtro o la búsqueda.</span>
                            </div>
                        ) : filteredTenants.map((t) => {
                            const cfg = parseConfig(t.config_fiscal);
                            const daysLeft = getDaysRemaining(t.licencia_expira_el);
                            const isMaster = Number(t.id) === 1;
                            const ivaPct = Math.round((cfg.defaultTaxRate !== undefined && cfg.defaultTaxRate !== null ? Number(cfg.defaultTaxRate) : 0.16) * 100);
                            const igtfPct = Math.round((cfg.igtfRate !== undefined && cfg.igtfRate !== null ? Number(cfg.igtfRate) : 0.03) * 100);
                            const modeLabel = cfg.invoiceMode === 'FISCAL_PRINTER' ? 'Imp. Fiscal' : (cfg.invoiceMode === 'ELECTRONIC' ? 'Electrónica' : 'Forma Libre');

                            return (
                                <div key={t.id} className="p-4 md:p-5 hover:bg-slate-50/80 transition-all flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                                    {/* BLOQUE 1: IDENTIDAD + CONFIG FISCAL */}
                                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                                        <div className="w-11 h-11 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 overflow-hidden font-black text-slate-500 text-sm">
                                            {t.logo_url ? (
                                                <img src={t.logo_url} alt={t.nombre} onError={(e) => { e.currentTarget.style.display = 'none'; }} className="w-full h-full object-contain p-1" />
                                            ) : (
                                                (t.nombre || 'E').charAt(0).toUpperCase()
                                            )}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="text-[10px] font-black text-slate-400">#{t.id}</span>
                                                <span className="font-black text-slate-800 text-sm truncate">{t.nombre}</span>
                                                {getStatusBadge(t.estatus_licencia)}
                                                {isMaster && <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-md text-[9px] font-black uppercase">Matriz / Demo</span>}
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2 mt-1.5">
                                                <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">{t.rif}</span>
                                                <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">{modeLabel} • {cfg.printerPaperSize || '80mm'}</span>
                                                <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">IVA {ivaPct}% • IGTF {igtfPct}%</span>
                                                {!isMaster && (
                                                    <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                                                        Plan ${Number(cfg.planPrice || 30).toFixed(0)}/mes
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    {/* BLOQUE 2: TELEMETRÍA EN VIVO + VENCIMIENTO */}
                                    <div className="flex flex-wrap items-center gap-4 xl:gap-6">
                                        <div className="flex items-center gap-3 bg-slate-50 border border-slate-200/70 px-3 py-2 rounded-xl">
                                            <div className="text-center">
                                                <p className="text-xs font-black text-slate-800">{t.total_users || 0}</p>
                                                <p className="text-[9px] font-bold text-slate-400 uppercase">Usr</p>
                                            </div>
                                            <div className="w-px h-6 bg-slate-200"></div>
                                            <div className="text-center">
                                                <p className="text-xs font-black text-slate-800">{t.total_registers || 0}</p>
                                                <p className="text-[9px] font-bold text-slate-400 uppercase">Cajas</p>
                                            </div>
                                            <div className="w-px h-6 bg-slate-200"></div>
                                            <div className="text-center">
                                                <p className="text-xs font-black text-slate-800">{t.total_products || 0}</p>
                                                <p className="text-[9px] font-bold text-slate-400 uppercase">Prod</p>
                                            </div>
                                            <div className="w-px h-6 bg-slate-200"></div>
                                            <div className="text-right">
                                                <p className="text-xs font-black text-blue-600">{t.sales_30d || 0} vtas</p>
                                                <p className="text-[9px] font-bold text-slate-500 font-mono">${Number(t.volume_30d_usd || 0).toFixed(0)} (30d)</p>
                                            </div>
                                        </div>

                                        <div className="min-w-[115px]">
                                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Vencimiento</p>
                                            <p className="text-xs font-black text-slate-700 mt-0.5">
                                                {isMaster ? 'Ilimitado' : new Date(t.licencia_expira_el).toLocaleDateString('es-VE')}
                                            </p>
                                            {!isMaster && (
                                                <p className={`text-[10px] font-bold ${daysLeft < 0 ? 'text-rose-600' : daysLeft <= 7 ? 'text-amber-600' : 'text-emerald-600'}`}>
                                                    {daysLeft < 0 ? `Vencida hace ${Math.abs(daysLeft)}d` : daysLeft === 0 ? 'Vence HOY' : `Faltan ${daysLeft} días`}
                                                </p>
                                            )}
                                        </div>
                                    </div>

                                    {/* BLOQUE 3: ACCIONES EXPLICITAS */}
                                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                        <Button variant="secondary" onClick={() => openEditModal(t)} className="!text-[10px] !px-3 !py-2 !bg-white !text-slate-700 border-slate-200 hover:!bg-slate-100">
                                            ✏️ Editar
                                        </Button>
                                        {!isMaster && (
                                            <>
                                                
                                                <button
                                                    onClick={() => openManualInvoiceModal(t)}
                                                    className="px-2.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-500 text-amber-700 hover:text-white border border-amber-200 text-[10px] font-black uppercase transition-colors"
                                                    title="Emitir factura manual"
                                                >
                                                    🧾 Facturar
                                                </button>
                                                <Button variant="secondary" onClick={() => handleRenew(t)} className="!text-[10px] !px-3 !py-2 !bg-blue-50 !text-blue-700 border-blue-200 hover:!bg-blue-600 hover:!text-white">
                                                    Renovar
                                                </Button>
                                                <Button variant="danger" onClick={() => handleToggleSuspension(t)} className={`!text-[10px] !px-3 !py-2 border-0 ${t.estatus_licencia === 'BLOQUEADO_MANUAL' ? '!bg-emerald-500 hover:!bg-emerald-600' : '!bg-slate-800 hover:!bg-black'}`}>
                                                    {t.estatus_licencia === 'BLOQUEADO_MANUAL' ? 'Reactivar' : 'Kill-Switch'}
                                                </Button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </motion.div>
            )}

            {/* ========================================================= */}
            {/* PESTAÑA 2: FACTURACIÓN Y COBRANZA                         */}
            {/* ========================================================= */}
            {activeTab === 'BILLING' && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-white rounded-[2rem] shadow-sm border border-slate-200/70 overflow-hidden flex-1 flex flex-col">
                    <div className="p-4 border-b border-slate-100 bg-slate-50/70 flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 shrink-0">
                        <div className="relative flex-1 max-w-md">
                            <input
                                type="text"
                                value={invoiceSearch}
                                onChange={(e) => setInvoiceSearch(e.target.value)}
                                placeholder="Buscar por empresa, N° control o referencia..."
                                className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-400"
                            />
                            <svg className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                            {[
                                { id: 'ALL', label: 'Todas' },
                                { id: 'PENDIENTE', label: 'Pendientes' },
                                { id: 'VENCIDA', label: 'Vencidas' },
                                { id: 'PAGADA', label: 'Pagadas' }
                            ].map(f => (
                                <button
                                    key={f.id}
                                    onClick={() => setInvoiceFilter(f.id)}
                                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${invoiceFilter === f.id ? 'bg-slate-900 text-white' : 'bg-white text-slate-500 border border-slate-200 hover:bg-slate-100'}`}
                                >
                                    {f.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="overflow-y-auto custom-scrollbar flex-1 divide-y divide-slate-100">
                        {isLoadingInvoices ? (
                            <div className="h-48 flex items-center justify-center"><div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div></div>
                        ) : filteredInvoices.length === 0 ? (
                            <div className="h-48 flex flex-col items-center justify-center text-slate-400">
                                <span className="text-sm font-bold">Sin facturas en esta vista</span>
                            </div>
                        ) : filteredInvoices.map((inv) => {
                            const isOverdue = inv.status === 'PENDIENTE' && new Date(inv.due_date) < new Date();
                            return (
                                <div key={inv.id} className="p-4 md:p-5 hover:bg-slate-50/80 transition-all flex flex-col md:flex-row md:items-center justify-between gap-3">
                                    <div className="flex items-start gap-3 min-w-0">
                                        <span className="font-black text-slate-300 text-sm mt-0.5">#{inv.id}</span>
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="font-black text-slate-800 text-sm truncate">{inv.empresa}</span>
                                                {getStatusBadge(inv.status)}
                                                {isOverdue && <span className="px-2 py-0.5 bg-rose-100 text-rose-700 rounded text-[9px] font-black uppercase">Vencida</span>}
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2 mt-1">
                                                <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">{inv.control_number}</span>
                                                <span className="text-[10px] font-bold text-slate-400">Corte: {new Date(inv.due_date).toLocaleDateString('es-VE')}</span>
                                                {inv.last_payment_method && (
                                                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                                                        {inv.last_payment_method} {inv.last_payment_reference ? `• Ref: ${inv.last_payment_reference}` : ''}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex items-center justify-between md:justify-end gap-4">
                                        <div className="text-left md:text-right">
                                            <p className="text-base font-black text-slate-800">${Number(inv.amount_usd || 0).toFixed(2)}</p>
                                            <p className="text-[10px] font-mono font-bold text-slate-400">
                                                Bs {(inv.status === 'PENDIENTE' && bcvRate > 0 ? Number(inv.amount_usd || 0) * bcvRate : Number(inv.amount_ves || 0)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </p>
                                        </div>

                                        <div className="flex items-center gap-2">
                                            {inv.status === 'PENDIENTE' ? (
                                                <>
                                                    <Button variant="secondary" onClick={() => handleDownloadBillingNoticePDF(inv)} className="!text-[10px] !px-3 !py-2 !bg-slate-100 !text-slate-700 hover:!bg-slate-900 hover:!text-white border-slate-200">
                                                        📄 Aviso PDF
                                                    </Button>
                                                    <Button variant="secondary" onClick={() => handleResendInvoiceEmail(inv)} className="!text-[10px] !px-3 !py-2 !bg-blue-50 !text-blue-700 hover:!bg-blue-600 hover:!text-white border-blue-200">
                                                        📧 Enviar Correo
                                                    </Button>
                                                    <Button variant="primary" onClick={() => openPaymentModal(inv)} className="!text-[10px] !px-4 !py-2 !bg-emerald-600 hover:!bg-emerald-700 text-white border-0">
                                                        Registrar Pago
                                                    </Button>
                                                </>
                                            ) : (
                                                <Button variant="secondary" onClick={() => handleDownloadPaymentReceiptPDF(inv)} className="!text-[10px] !px-3.5 !py-2 !bg-slate-100 !text-slate-700 hover:!bg-slate-900 hover:!text-white border-slate-200">
                                                    📄 Recibo PDF
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </motion.div>
            )}

            {/* ========================================================= */}
            {/* PESTAÑA 3: REPORTES, TELEMETRÍA Y EXPORTACIONES           */}
            {/* ========================================================= */}
            {activeTab === 'REPORTS' && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex-1 flex flex-col overflow-y-auto custom-scrollbar gap-5 pb-6">
                    {/* BARRA DE EXPORTACIONES */}
                    <div className="flex flex-wrap justify-end gap-2.5 shrink-0">
                        <Button onClick={handleExportTenantsExcel} className="!bg-emerald-600 hover:!bg-emerald-700 text-white font-black uppercase tracking-widest text-[11px] px-4 py-2.5 rounded-xl border-0">
                            📊 Excel Inquilinos
                        </Button>
                        <Button onClick={handleExportInvoicesExcel} className="!bg-blue-600 hover:!bg-blue-700 text-white font-black uppercase tracking-widest text-[11px] px-4 py-2.5 rounded-xl border-0">
                            📑 Excel Facturación
                        </Button>
                        <Button onClick={handleDownloadReport} className="!bg-slate-900 hover:!bg-black text-white font-black uppercase tracking-widest text-[11px] px-5 py-2.5 rounded-xl border-0">
                            📥 Reporte Ejecutivo PDF
                        </Button>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        {/* SALUD DE RECAUDACIÓN */}
                        <div className="bg-white rounded-[2rem] p-6 shadow-sm border border-slate-200 flex flex-col gap-5">
                            <div>
                                <h3 className="font-black text-slate-800 text-base">Salud de Recaudación SaaS</h3>
                                <p className="text-xs text-slate-400 mt-0.5">Efectividad de cobranza: <strong className="text-emerald-600">{collectionRatePct.toFixed(1)}%</strong></p>
                            </div>
                            <div className="space-y-4">
                                <div>
                                    <div className="flex justify-between text-xs font-bold mb-1.5">
                                        <span className="text-slate-600">Liquidado (Cobrado)</span>
                                        <span className="text-emerald-600">${collectedUSD.toFixed(2)}</span>
                                    </div>
                                    <div className="h-3.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                        <motion.div initial={{ width: 0 }} animate={{ width: `${(collectedUSD / (collectedUSD + pendingCollectionUSD || 1)) * 100}%` }} className="h-full bg-emerald-500 rounded-full" />
                                    </div>
                                </div>
                                <div>
                                    <div className="flex justify-between text-xs font-bold mb-1.5">
                                        <span className="text-slate-600">Por Cobrar (Calle)</span>
                                        <span className="text-amber-600">${pendingCollectionUSD.toFixed(2)}</span>
                                    </div>
                                    <div className="h-3.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                        <motion.div initial={{ width: 0 }} animate={{ width: `${(pendingCollectionUSD / (collectedUSD + pendingCollectionUSD || 1)) * 100}%` }} className="h-full bg-amber-400 rounded-full" />
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* VENCIMIENTOS PRÓXIMOS + AVISO WA */}
                        <div className="bg-white rounded-[2rem] p-6 shadow-sm border border-slate-200 flex flex-col max-h-[320px]">
                            <div className="mb-3 shrink-0">
                                <h3 className="font-black text-slate-800 text-base">Alerta de Vencimientos Próximos (≤ 7 días)</h3>
                                <p className="text-xs text-slate-400 mt-0.5">Clientes que requieren aviso preventivo de renovación.</p>
                            </div>
                            <div className="flex-1 overflow-y-auto custom-scrollbar space-y-2.5">
                                {tenantsExpiringSoon.length === 0 ? (
                                    <div className="h-full flex flex-col items-center justify-center text-slate-400 py-6">
                                        <span className="text-sm font-bold text-emerald-600">✓ Todo al día</span>
                                        <span className="text-xs">Ningún cliente vence en los próximos 7 días.</span>
                                    </div>
                                ) : tenantsExpiringSoon.map(t => {
                                    const days = getDaysRemaining(t.licencia_expira_el);
                                    return (
                                        <div key={t.id} className="flex justify-between items-center p-3 rounded-xl border border-slate-100 bg-slate-50 gap-2">
                                            <div>
                                                <p className="font-bold text-sm text-slate-800">{t.nombre}</p>
                                                <p className="text-[10px] text-slate-500">Vence: {new Date(t.licencia_expira_el).toLocaleDateString('es-VE')}</p>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <span className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase ${days <= 3 ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>
                                                    {days === 0 ? 'HOY' : `${days}d`}
                                                </span>
                                                <button onClick={() => handleRenew(t)} className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-black uppercase transition-colors">
                                                    Renovar
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* RANKING DE ACTIVIDAD (TELEMETRÍA 30D) */}
                        <div className="bg-white rounded-[2rem] p-6 shadow-sm border border-slate-200">
                            <div className="flex justify-between items-start mb-4">
                                <div>
                                    <h3 className="font-black text-slate-800 text-base">Actividad de Inquilinos (Últimos 30 días)</h3>
                                    <p className="text-xs text-slate-400 mt-0.5">Detecta clientes activos que dejaron de facturar (riesgo de fuga).</p>
                                </div>
                                {inactiveRiskTenants.length > 0 && (
                                    <span className="px-2.5 py-1 bg-rose-50 text-rose-600 border border-rose-200 rounded-lg text-[10px] font-black">
                                        {inactiveRiskTenants.length} sin ventas
                                    </span>
                                )}
                            </div>
                            <div className="space-y-2.5">
                                {[...tenants].sort((a, b) => Number(b.sales_30d || 0) - Number(a.sales_30d || 0)).map(t => (
                                    <div key={t.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-100">
                                        <div>
                                            <p className="font-bold text-xs text-slate-800">{t.nombre} <span className="text-slate-400 font-mono">(#{t.id})</span></p>
                                            <p className="text-[10px] text-slate-400 mt-0.5">
                                                Última venta: {t.last_sale_at ? new Date(t.last_sale_at).toLocaleDateString('es-VE') : 'Sin registros'}
                                            </p>
                                        </div>
                                        <div className="text-right">
                                            <p className={`text-xs font-black ${Number(t.sales_30d || 0) === 0 ? 'text-rose-500' : 'text-blue-600'}`}>
                                                {t.sales_30d || 0} ventas
                                            </p>
                                            <p className="text-[10px] font-mono font-bold text-slate-500">${Number(t.volume_30d_usd || 0).toFixed(2)}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* DISTRIBUCIÓN TÉCNICA Y FISCAL */}
                        <div className="bg-white rounded-[2rem] p-6 shadow-sm border border-slate-200">
                            <h3 className="font-black text-slate-800 text-base mb-4">Distribución Técnica y Fiscal de la Red</h3>
                            <div className="grid grid-cols-3 gap-3 mb-4">
                                <div className="bg-slate-50 border border-slate-100 rounded-xl p-3 text-center">
                                    <p className="text-2xl font-black text-slate-800">{formatStats.formaLibre}</p>
                                    <p className="text-[9px] font-black text-slate-400 uppercase mt-1">Forma Libre</p>
                                </div>
                                <div className="bg-indigo-50/50 border border-indigo-100 rounded-xl p-3 text-center">
                                    <p className="text-2xl font-black text-indigo-600">{formatStats.fiscal}</p>
                                    <p className="text-[9px] font-black text-indigo-400 uppercase mt-1">Imp. Fiscal</p>
                                </div>
                                <div className="bg-blue-50/50 border border-blue-100 rounded-xl p-3 text-center">
                                    <p className="text-2xl font-black text-blue-600">{formatStats.electronica}</p>
                                    <p className="text-[9px] font-black text-blue-400 uppercase mt-1">Electrónica</p>
                                </div>
                            </div>
                            <div className="grid grid-cols-4 gap-2 pt-3 border-t border-slate-100">
                                <div className="bg-slate-50 rounded-xl p-2.5 text-center">
                                    <p className="text-lg font-black text-slate-700">{formatStats.iva16}</p>
                                    <p className="text-[9px] font-bold text-slate-400 uppercase">IVA 16%</p>
                                </div>
                                <div className="bg-slate-50 rounded-xl p-2.5 text-center">
                                    <p className="text-lg font-black text-slate-700">{formatStats.iva8}</p>
                                    <p className="text-[9px] font-bold text-slate-400 uppercase">IVA 8%</p>
                                </div>
                                <div className="bg-slate-50 rounded-xl p-2.5 text-center">
                                    <p className="text-lg font-black text-slate-700">{formatStats.iva0}</p>
                                    <p className="text-[9px] font-bold text-slate-400 uppercase">Exento 0%</p>
                                </div>
                                <div className="bg-amber-50/60 rounded-xl p-2.5 text-center">
                                    <p className="text-lg font-black text-amber-600">{formatStats.igtf3}</p>
                                    <p className="text-[9px] font-bold text-amber-500 uppercase">IGTF 3%</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </motion.div>
            )}

            {/* ========================================================= */}
            {/* PESTAÑA 4: BITÁCORA MAESTRA (AUDIT LOGS SAAS)             */}
            {/* ========================================================= */}
            {activeTab === 'AUDIT' && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-white rounded-[2rem] shadow-sm border border-slate-200/70 overflow-hidden flex-1 flex flex-col">
                    <div className="p-4 border-b border-slate-100 bg-slate-50/70 flex justify-between items-center">
                        <div>
                            <h3 className="font-black text-slate-800 text-sm">Bitácora de Acciones Maestras (Modo Dios)</h3>
                            <p className="text-[11px] text-slate-400">Últimos 40 eventos registrados en el módulo SAAS_MASTER.</p>
                        </div>
                        <button onClick={fetchAuditLogs} className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-100">
                            Actualizar
                        </button>
                    </div>
                    <div className="overflow-y-auto custom-scrollbar flex-1 divide-y divide-slate-100">
                        {isLoadingAudit ? (
                            <div className="h-48 flex items-center justify-center"><div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div></div>
                        ) : auditLogs.length === 0 ? (
                            <div className="h-48 flex flex-col items-center justify-center text-slate-400">
                                <span className="text-sm font-bold">Sin registros aún</span>
                                <span className="text-xs">Las nuevas acciones del Panel Maestro aparecerán aquí automáticamente.</span>
                            </div>
                        ) : auditLogs.map(log => (
                            <div key={log.id} className="p-4 hover:bg-slate-50/80 flex flex-col md:flex-row md:items-center justify-between gap-2">
                                <div className="flex items-start gap-3">
                                    <span className={`px-2 py-1 rounded-md text-[9px] font-black uppercase tracking-wider shrink-0 ${getAuditBadgeColor(log.action)}`}>
                                        {log.action.replace('SAAS_', '')}
                                    </span>
                                    <div>
                                        <p className="text-xs font-bold text-slate-800">{log.details}</p>
                                        <p className="text-[10px] text-slate-400 mt-0.5">Operador: <strong>{log.user_name}</strong> • IP: {log.ip_address || 'Local'}</p>
                                    </div>
                                </div>
                                <span className="text-[10px] font-mono font-bold text-slate-400 shrink-0">
                                    {new Date(log.created_at).toLocaleString('es-VE')}
                                </span>
                            </div>
                        ))}
                    </div>
                </motion.div>
            )}

            {/* ========================================================= */}
            {/* MODAL WIZARD: CREAR / EDITAR INQUILINO                    */}
            {/* ========================================================= */}
            <AnimatePresence>
                {isFormOpen && (
                    <div className="fixed inset-0 z-[70] bg-slate-900/80 backdrop-blur-md flex items-center justify-center p-4">
                        <motion.div initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }} className="bg-white rounded-[2rem] w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                            <div className="p-5 md:p-6 bg-slate-900 text-white flex justify-between items-center shrink-0">
                                <div>
                                    <h3 className="text-lg md:text-xl font-black">{formData.id ? 'Modificar Inquilino' : 'Aprovisionamiento Seguro'}</h3>
                                    <p className="text-[10px] text-slate-400 uppercase tracking-widest mt-0.5">Gestión Multi-Tenant Sincronizada</p>
                                </div>
                                <button onClick={() => setIsFormOpen(false)} className="text-slate-400 hover:text-white bg-white/10 p-2 rounded-full">✕</button>
                            </div>

                            <div className="flex items-center justify-between px-6 py-3.5 bg-slate-50 border-b border-slate-100 shrink-0">
                                {(formData.id
                                    ? [{ num: 1, label: 'Empresa' }, { num: 3, label: 'Fiscal y Plan' }]
                                    : [{ num: 1, label: 'Empresa' }, { num: 2, label: 'Seguridad' }, { num: 3, label: 'Fiscal y Plan' }]
                                ).map(s => (
                                    <div key={s.num} className="flex items-center gap-2">
                                        <div className={`w-7 h-7 rounded-full flex items-center justify-center font-black text-xs ${step >= s.num ? 'bg-blue-600 text-white' : 'bg-white text-slate-400 border border-slate-300'}`}>
                                            {step > s.num ? '✓' : s.num}
                                        </div>
                                        <span className={`text-[10px] uppercase tracking-widest font-black ${step >= s.num ? 'text-slate-700' : 'text-slate-400'}`}>{s.label}</span>
                                    </div>
                                ))}
                            </div>

                            <div className="p-5 md:p-7 overflow-y-auto custom-scrollbar flex-1 bg-white">
                                <AnimatePresence mode="wait">
                                    {step === 1 && (
                                        <motion.div key="step1" variants={slideVariants} initial="enter" animate="center" exit="exit" transition={{ duration: 0.18 }} className="space-y-4">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                <div className="md:col-span-2">
                                                    <ValidatedInput label="Nombre o Razón Social (*)" name="nombre_empresa" value={formData.nombre_empresa} onChange={handleInputChange} placeholder="Ej: Inversiones Globales C.A." error={errors.nombre_empresa} />
                                                </div>
                                                <ValidatedInput label="RIF Oficial (*)" name="rif" value={formData.rif} onChange={handleInputChange} placeholder="J-12345678-9" error={errors.rif} customClass="uppercase" />
                                                <ValidatedInput label="Teléfono / WhatsApp" name="telefono" type="tel" value={formData.telefono} onChange={handleInputChange} placeholder="0414-0000000" error={errors.telefono} />
                                                <div className="md:col-span-2">
                                                    <ValidatedInput label="Dirección Fiscal Principal" name="direccion" value={formData.direccion} onChange={handleInputChange} placeholder="Ej: Av. Principal, Local 4, Barquisimeto" />
                                                </div>
                                            </div>
                                        </motion.div>
                                    )}

                                    {step === 2 && !formData.id && (
                                        <motion.div key="step2" variants={slideVariants} initial="enter" animate="center" exit="exit" transition={{ duration: 0.18 }} className="space-y-4">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 p-5 rounded-2xl border border-slate-100">
                                                <ValidatedInput label="Usuario Gerente (*)" name="admin_username" value={formData.admin_username} onChange={handleInputChange} placeholder="Ej: admin_global" error={errors.admin_username} />
                                                <ValidatedInput label="Contraseña Temporal (*)" name="admin_password" type="password" value={formData.admin_password} onChange={handleInputChange} placeholder="Mínimo 6 caracteres" error={errors.admin_password} />
                                                <div className="md:col-span-2">
                                                    <ValidatedInput label="Correo Electrónico Oficial (*)" name="admin_email" type="email" value={formData.admin_email} onChange={handleInputChange} placeholder="gerencia@empresa.com" error={errors.admin_email} />
                                                </div>
                                            </div>
                                        </motion.div>
                                    )}

                                    {step === 3 && (
                                        <motion.div key="step3" variants={slideVariants} initial="enter" animate="center" exit="exit" transition={{ duration: 0.18 }} className="space-y-5">
                                            <ValidatedInput label="URL del Logotipo (Opcional)" name="logo_url" value={formData.logo_url} onChange={handleInputChange} placeholder="https://i.postimg.cc/tu-logo.png" />

                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-indigo-50/50 p-4 rounded-2xl border border-indigo-100">
                                                <div>
                                                    <label className="text-[10px] font-black text-indigo-800 uppercase tracking-widest block mb-1.5">Modalidad de Emisión</label>
                                                    <select className="w-full bg-white border border-indigo-200 rounded-xl p-3 text-sm font-bold text-slate-700 outline-none" value={formData.invoiceMode} onChange={handleInputChange} name="invoiceMode">
                                                        <option value="FORMA_LIBRE">📄 Forma Libre</option>
                                                        <option value="FISCAL_PRINTER">📠 Impresora Fiscal</option>
                                                        <option value="ELECTRONIC">🌐 Facturación Electrónica</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className="text-[10px] font-black text-indigo-800 uppercase tracking-widest block mb-1.5">Formato de Ticket</label>
                                                    <select className="w-full bg-white border border-indigo-200 rounded-xl p-3 text-sm font-bold text-slate-700 outline-none" value={formData.printerPaperSize} onChange={handleInputChange} name="printerPaperSize">
                                                        <option value="80mm">Estándar 80mm</option>
                                                        <option value="58mm">Pequeño 58mm</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className="text-[10px] font-black text-indigo-800 uppercase tracking-widest block mb-1.5">Alícuota IVA (SENIAT)</label>
                                                    <select
                                                        className="w-full bg-white border border-indigo-200 rounded-xl p-3 text-sm font-bold text-slate-700 outline-none"
                                                        value={Number(formData.defaultTaxRate)}
                                                        onChange={(e) => setFormData(prev => ({ ...prev, defaultTaxRate: Number(e.target.value) }))}
                                                    >
                                                        <option value={16}>16% - Alícuota General</option>
                                                        <option value={8}>8% - Alícuota Reducida</option>
                                                        <option value={0}>0% - Comercio Exento / No Sujeto</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className="text-[10px] font-black text-indigo-800 uppercase tracking-widest block mb-1.5">Cobro de IGTF (Divisas)</label>
                                                    <select
                                                        className="w-full bg-white border border-indigo-200 rounded-xl p-3 text-sm font-bold text-slate-700 outline-none"
                                                        value={Number(formData.igtfRate)}
                                                        onChange={(e) => setFormData(prev => ({ ...prev, igtfRate: Number(e.target.value), isSpecialTaxpayer: Number(e.target.value) > 0 }))}
                                                    >
                                                        <option value={0.03}>Sí - Sujeto Pasivo Especial (3%)</option>
                                                        <option value={0}>No - Contribuyente Ordinario (0%)</option>
                                                    </select>
                                                </div>
                                                <div className="md:col-span-2">
                                                    <ValidatedInput label="Pie de Ticket / Mensaje Legal" name="receiptFooterMessage" value={formData.receiptFooterMessage} onChange={handleInputChange} />
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-emerald-50 p-4 rounded-2xl border border-emerald-100">
                                                <div>
                                                    <label className="text-[10px] font-black text-emerald-800 uppercase tracking-widest block mb-1.5">Precio Base (USD)</label>
                                                    <input type="number" min="1" step="0.01" name="planPrice" value={formData.planPrice} onChange={handleInputChange} className="w-full p-3 rounded-xl border border-emerald-200 text-sm font-bold text-slate-700 bg-white outline-none" />
                                                </div>
                                                <div>
                                                    <label className="text-[10px] font-black text-emerald-800 uppercase tracking-widest block mb-1.5">Cobertura USDT (%)</label>
                                                    <input type="number" min="0" max="100" name="cryptoSpread" value={formData.cryptoSpread} onChange={handleInputChange} className="w-full p-3 rounded-xl border border-emerald-200 text-sm font-bold text-slate-700 bg-white outline-none" />
                                                    <p className="text-[10px] font-black text-emerald-700 mt-1">
                                                        Facturado final: ${(Number(formData.planPrice || 0) * (1 + (Number(formData.cryptoSpread || 0) / 100))).toFixed(2)} USD
                                                    </p>
                                                </div>
                                            </div>

                                            {!formData.id && (
                                                <div className="flex items-center justify-between gap-4 p-4 bg-slate-900 rounded-2xl text-white">
                                                    <div>
                                                        <label className="text-[10px] font-black text-blue-300 uppercase tracking-widest">Meses de Licencia Inicial</label>
                                                        <p className="text-xs text-slate-300">Vigencia inicial antes del primer corte.</p>
                                                    </div>
                                                    <input type="number" min="1" name="meses_licencia" value={formData.meses_licencia} onChange={handleInputChange} className="w-24 p-2.5 rounded-xl bg-slate-800 border border-slate-600 text-center font-black text-lg" />
                                                </div>
                                            )}
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>

                            <div className="p-5 bg-slate-50 border-t border-slate-200 flex justify-between gap-4 shrink-0">
                                <Button variant="ghost" onClick={handlePrev} disabled={step === 1} className={`w-1/3 !py-3.5 font-black uppercase text-xs ${step === 1 ? 'opacity-0 pointer-events-none' : '!bg-white border border-slate-200 !text-slate-600'}`}>Atrás</Button>
                                {step < 3 ? (
                                    <Button onClick={handleNext} className="w-2/3 !py-3.5 !bg-slate-900 hover:!bg-black text-white font-black uppercase text-xs">Continuar</Button>
                                ) : (
                                    <Button onClick={handleSave} className="w-2/3 !py-3.5 !bg-blue-600 hover:!bg-blue-700 text-white font-black uppercase text-xs">
                                        {formData.id ? 'Guardar Cambios' : 'Crear Cliente'}
                                    </Button>
                                )}
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ========================================================= */}
            {/* MODAL: EMITIR FACTURA MANUAL                              */}
            {/* ========================================================= */}
            <AnimatePresence>
                {isManualInvoiceOpen && (
                    <div className="fixed inset-0 z-[70] bg-slate-900/80 backdrop-blur-md flex items-center justify-center p-4">
                        <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }} className="bg-white rounded-[2rem] w-full max-w-md shadow-2xl overflow-hidden">
                            <div className="p-5 bg-slate-900 text-white flex justify-between items-center">
                                <div>
                                    <h3 className="text-lg font-black">Emitir Factura Manual SaaS</h3>
                                    <p className="text-[10px] text-slate-400 uppercase tracking-widest">Cálculo automático a tasa BCV real</p>
                                </div>
                                <button onClick={() => setIsManualInvoiceOpen(false)} className="text-slate-400 hover:text-white p-2">✕</button>
                            </div>

                            <form onSubmit={handleCreateManualInvoice} className="p-5 space-y-4">
                                <div>
                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1.5">Inquilino</label>
                                    <select
                                        required
                                        value={manualInvoiceForm.empresa_id}
                                        onChange={(e) => {
                                            const empId = Number(e.target.value);
                                            const found = tenants.find(t => Number(t.id) === empId);
                                            const cfg = parseConfig(found?.config_fiscal);
                                            const base = Number(cfg.planPrice || 30);
                                            const spread = cfg.cryptoSpread !== undefined ? Number(cfg.cryptoSpread) : 15;
                                            setManualInvoiceForm(prev => ({
                                                ...prev,
                                                empresa_id: empId,
                                                amount_usd: Number((base * (1 + spread / 100)).toFixed(2))
                                            }));
                                        }}
                                        className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-sm font-bold text-slate-700 outline-none"
                                    >
                                        <option value="">Seleccione un inquilino...</option>
                                        {payingTenants.map(t => (
                                            <option key={t.id} value={t.id}>#{t.id} - {t.nombre} ({t.rif})</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1.5">Monto USD</label>
                                        <input
                                            required
                                            type="number"
                                            min="1"
                                            step="0.01"
                                            value={manualInvoiceForm.amount_usd}
                                            onChange={(e) => setManualInvoiceForm(prev => ({ ...prev, amount_usd: e.target.value }))}
                                            className="w-full p-3 rounded-xl border border-slate-200 font-black text-slate-800 outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1.5">Días de Plazo</label>
                                        <input
                                            required
                                            type="number"
                                            min="0"
                                            value={manualInvoiceForm.due_days}
                                            onChange={(e) => setManualInvoiceForm(prev => ({ ...prev, due_days: e.target.value }))}
                                            className="w-full p-3 rounded-xl border border-slate-200 font-black text-slate-800 outline-none"
                                        />
                                    </div>
                                </div>

                                {bcvRate > 0 && (
                                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-center">
                                        <p className="text-[10px] font-black text-emerald-700 uppercase">Equivalente a Tasa BCV ({bcvRate.toFixed(2)})</p>
                                        <p className="text-lg font-black text-emerald-800 font-mono">
                                            Bs {(Number(manualInvoiceForm.amount_usd || 0) * bcvRate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </p>
                                    </div>
                                )}

                                <Button type="submit" className="w-full !bg-slate-900 hover:!bg-black text-white !py-3.5 text-xs font-black uppercase tracking-widest">
                                    Emitir Factura Pendiente
                                </Button>
                            </form>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ========================================================= */}
            {/* MODAL: REGISTRAR PAGO Y RENOVAR                           */}
            {/* ========================================================= */}
            <AnimatePresence>
                {isPaymentModalOpen && selectedInvoice && (
                    <div className="fixed inset-0 z-[70] bg-slate-900/80 backdrop-blur-md flex items-center justify-center p-4">
                        <motion.div initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }} className="bg-white rounded-[2rem] w-full max-w-lg shadow-2xl overflow-hidden flex flex-col">
                            <div className="p-5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white flex justify-between items-center">
                                <div>
                                    <h3 className="text-lg font-black">Liquidación de Factura</h3>
                                    <p className="text-[10px] text-emerald-100 uppercase tracking-widest">Control {selectedInvoice.control_number}</p>
                                </div>
                                <button onClick={() => setIsPaymentModalOpen(false)} className="text-white/80 hover:text-white p-2">✕</button>
                            </div>

                            <form onSubmit={handleRegisterPayment} className="p-5 space-y-5">
                                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center">
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{selectedInvoice.empresa}</p>
                                    <p className="text-3xl font-black text-slate-800 mt-1">${Number(selectedInvoice.amount_usd || 0).toFixed(2)}</p>
                                    <p className="text-xs font-bold text-emerald-600 mt-1 font-mono">
                                        Equivalente BCV: Bs {(bcvRate > 0 ? Number(selectedInvoice.amount_usd || 0) * bcvRate : Number(selectedInvoice.amount_ves || 0)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </p>
                                </div>

                                <div>
                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1.5">Vía de Recepción</label>
                                    <select
                                        required
                                        className="w-full bg-white border border-slate-300 rounded-xl p-3.5 text-sm font-bold text-slate-700 outline-none"
                                        value={paymentData.payment_method}
                                        onChange={(e) => setPaymentData({ ...paymentData, payment_method: e.target.value })}
                                    >
                                        <option value="" disabled>Seleccione método de pago...</option>
                                        <optgroup label="Nacionales (VE)">
                                            <option value="PAGO_MOVIL">📱 Pago Móvil</option>
                                            <option value="TRANSFERENCIA_BS">🏦 Transferencia Bancaria (Bs)</option>
                                        </optgroup>
                                        <optgroup label="Internacionales y Digitales">
                                            <option value="ZELLE">🇺🇸 Zelle</option>
                                            <option value="BINANCE">🪙 Binance Pay / USDT</option>
                                            <option value="EFECTIVO">💵 Efectivo (Taquilla)</option>
                                        </optgroup>
                                    </select>
                                </div>

                                {paymentData.payment_method !== 'EFECTIVO' && paymentData.payment_method !== '' && (
                                    <div>
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1.5">Número de Referencia</label>
                                        <Input required type="text" placeholder="Ej: 12345678" value={paymentData.reference_number} onChange={(e) => setPaymentData({ ...paymentData, reference_number: e.target.value })} className="w-full !rounded-xl" />
                                    </div>
                                )}

                                <div>
                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-1.5">Notas (Opcional)</label>
                                    <textarea rows="2" className="w-full bg-white border border-slate-200 rounded-xl p-3 text-sm font-medium text-slate-700 outline-none resize-none" placeholder="Observaciones del cobro..." value={paymentData.notes} onChange={(e) => setPaymentData({ ...paymentData, notes: e.target.value })}></textarea>
                                </div>

                                <Button type="submit" className="w-full !bg-emerald-600 hover:!bg-emerald-700 text-white !py-3.5 text-xs font-black uppercase tracking-widest">
                                    Registrar Cobro y Renovar Licencia (+1 Mes)
                                </Button>
                            </form>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>
        </div>
    );
};