import React, { useRef, memo, useMemo, useState } from 'react';
import Swal from 'sweetalert2';

// 🛡️ FORMATEADOR FISCAL VENEZOLANO (Cumplimiento SENIAT)
const formatVES = (amount) => {
    return Number(amount || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const formatUSDLocal = (amount) => {
    return Number(amount || 0).toFixed(2);
};

// 🚀 OPTIMIZACIÓN: Memoizado estricto para evitar re-renderizados innecesarios en la lista de compras
export const PurchasesView = memo(({
    // Estados y funciones de Compras/Proveedores
    purchaseForm, setPurchaseForm,
    providerFilter, setProviderFilter,
    purchaseCart, setPurchaseCart,
    providers,
    purchasesHistory = [],
    PurchaseService,
    fetchProviders,
    isSpecialTaxpayer = false,
    showProviderModal, setShowProviderModal,
    setSearchTerm, debouncedSearchTerm,
    filteredPurchaseProducts,
    duplicateInvoiceWarning,
    addToPurchaseCart, handleProcessPurchase, handleSaveProvider, startCreditNoteFromPurchase,
    
    // Utilidades globales
    bcvRate, formatUSD, formatBs,
    
    // Componentes de UI que viven en App.jsx
    Button, Input, ProductAvatar, ProviderModal
}) => {

    // --- Lógica exclusiva de la vista móvil de compras ---
    const itemsSectionRef = useRef(null);
    const scrollToItems = () => {
        itemsSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    // 🛡️ UX PRO: Pestaña principal (Historial tipo Ventas vs Nueva Recepción)
    const [purchaseTab, setPurchaseTab] = useState('HISTORY');
    const [historyFilter, setHistoryFilter] = useState('ALL');
    const [historySearch, setHistorySearch] = useState('');
    const [historyPerPage, setHistoryPerPage] = useState(25);
    const [historyCurrentPage, setHistoryCurrentPage] = useState(1);
    const [historyDateRange, setHistoryDateRange] = useState(() => {
        const now = new Date();
        const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
        return {
            start: firstDay.toISOString().split('T')[0],
            end: now.toISOString().split('T')[0]
        };
    });
    const [showRetentionFields, setShowRetentionFields] = useState(Boolean(isSpecialTaxpayer));
    const [selectedPurchase, setSelectedPurchase] = useState(null);
    const [purchaseItemsDetail, setPurchaseItemsDetail] = useState([]);
    const [loadingDetail, setLoadingDetail] = useState(false);

    // 🛡️ SEGURIDAD Y RENDIMIENTO: Paginación Dinámica para el Catálogo
    const [productsPerPage, setProductsPerPage] = useState(25);
    const [productCurrentPage, setProductCurrentPage] = useState(1);
    
    const indexOfLastProduct = productCurrentPage * productsPerPage;
    const indexOfFirstProduct = indexOfLastProduct - productsPerPage;
    const safeFilteredProducts = Array.isArray(filteredPurchaseProducts) ? filteredPurchaseProducts : [];
    const goodsOnlyProducts = safeFilteredProducts.filter((p) => {
        if (p?.is_service) return false;
        const label = `${p?.name || ''} ${p?.category || ''}`.toUpperCase();
        return !label.includes('DELIVERY') && !label.includes('DESPACHO');
    });
    const currentProducts = goodsOnlyProducts.slice(indexOfFirstProduct, indexOfLastProduct);
    const productTotalPages = Math.max(1, Math.ceil(goodsOnlyProducts.length / productsPerPage));

    // 🚀 OPTIMIZACIÓN DE CÁLCULO: Los totales solo se procesan si el carrito cambia
    const { totalCartUSD, totalCartVES } = useMemo(() => {
        const safeCart = Array.isArray(purchaseCart) ? purchaseCart : [];
        const usd = safeCart.reduce((acc, el) => acc + ((Number(el?.quantity) || 0) * (Number(el?.cost_usd) || 0)), 0);
        return {
            totalCartUSD: usd,
            totalCartVES: usd * (Number(bcvRate) || 1)
        };
    }, [purchaseCart, bcvRate]);

    // 🛡️ UX PRO: Motivo exacto por el que el botón PROCESAR RECEPCIÓN está bloqueado
    const submitBlockReason = useMemo(() => {
        const docType = String(purchaseForm?.document_type || 'FACTURA').toUpperCase();
        const inv = String(purchaseForm?.invoice_number || '').trim();
        const ctrl = String(purchaseForm?.control_number || '').trim();
        const aff = String(purchaseForm?.affected_invoice_number || '').trim();
        const retPct = Number(purchaseForm?.retention_percent || 0);

        if (!purchaseForm?.provider_id) return 'Selecciona un proveedor.';
        if (!inv) return 'Indica el número de documento / factura.';
        if (!ctrl) return 'Indica el número de control SENIAT.';
        if (duplicateInvoiceWarning) return duplicateInvoiceWarning;
        if (docType === 'NOTA_CREDITO' && !aff) {
            return 'La Nota de Crédito exige la factura afectada.';
        }
        if ((docType === 'NOTA_CREDITO' || docType === 'NOTA_DEBITO') && aff && inv.replace(/^0+/, '') === aff.replace(/^0+/, '')) {
            return 'El número de N/C o N/D no puede ser igual a la factura afectada.';
        }
        if (retPct > 0 && !String(purchaseForm?.retention_number || '').trim()) {
            return 'Indica el número de comprobante de retención IVA.';
        }
        if (!purchaseCart?.length) return 'Agrega al menos 1 ítem a recibir.';
        if (!(Number(bcvRate) > 0)) return 'Tasa BCV no disponible para convertir a Bs.';
        return '';
    }, [purchaseForm, duplicateInvoiceWarning, purchaseCart, bcvRate]);

    return (
        /* 🛡️ CONTENEDOR PRINCIPAL: Estandarizado al fondo corporativo con scroll seguro */
        <div className="flex flex-col h-full bg-slate-50/30 p-4 md:p-6 overflow-y-auto custom-scrollbar animate-fade-in">

            {/* HEADER RESPONSIVE DE IMPACTO */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-4 md:mb-6 shrink-0 mt-2 md:mt-0">
                <div className="flex-1">
                    <h2 className="text-2xl md:text-3xl font-black text-slate-800 tracking-tight leading-none flex items-center gap-3">
                        <span>📦</span> Recepción de Mercancía
                    </h2>
                    <p className="text-[10px] md:text-[11px] text-slate-400 font-bold uppercase tracking-widest mt-1.5 md:mt-2 leading-tight">
                        Gestión de compras y proveedores
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                    <div className="flex bg-white p-1 rounded-xl border border-slate-200 shadow-sm">
                        <button
                            type="button"
                            onClick={() => setPurchaseTab('HISTORY')}
                            className={`px-4 py-2 rounded-lg text-xs font-black uppercase tracking-wider transition-all ${purchaseTab === 'HISTORY' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50'}`}
                        >
                            📑 Compras
                        </button>
                        <button
                            type="button"
                            onClick={() => setPurchaseTab('NEW')}
                            className={`px-4 py-2 rounded-lg text-xs font-black uppercase tracking-wider transition-all ${purchaseTab === 'NEW' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50'}`}
                        >
                            + Nueva Recepción
                        </button>
                    </div>

                    {purchaseTab === 'NEW' && (
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setPurchaseForm({
                                    provider_id: '',
                                    invoice_number: '',
                                    control_number: '',
                                    date: new Date().toISOString().split('T')[0],
                                    document_type: 'FACTURA',
                                    affected_invoice_number: '',
                                    retention_percent: '0',
                                    retention_number: '',
                                    retention_date: '',
                                    iva_retained_ves: ''
                                });
                                setProviderFilter('');
                                setPurchaseCart([]);
                                setProductCurrentPage(1);
                            }}
                            className="h-10 px-4 rounded-xl font-black bg-white border border-slate-200 text-slate-600"
                        >
                            🗑️ Limpiar
                        </Button>
                    )}
                </div>
            </div>

            {purchaseTab === 'HISTORY' ? (
                <div className="bg-white rounded-[2rem] shadow-sm border border-slate-200/80 overflow-hidden flex flex-col flex-1 min-h-[420px]">
                    <div className="p-4 border-b border-slate-100 bg-slate-50 flex flex-col xl:flex-row gap-3 justify-between items-center">
                        <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
                            <div className="flex items-center gap-2 bg-white p-1.5 rounded-xl border border-slate-200 shadow-sm">
                                <span className="text-[11px] font-bold text-slate-400 pl-2">Rango:</span>
                                <input
                                    type="date"
                                    value={historyDateRange.start}
                                    onChange={(e) => setHistoryDateRange(prev => ({ ...prev, start: e.target.value }))}
                                    className="text-xs font-bold text-slate-700 outline-none bg-transparent cursor-pointer"
                                />
                                <span className="text-slate-300 font-bold">→</span>
                                <input
                                    type="date"
                                    value={historyDateRange.end}
                                    min={historyDateRange.start}
                                    onChange={(e) => setHistoryDateRange(prev => ({ ...prev, end: e.target.value }))}
                                    className="text-xs font-bold text-slate-700 outline-none bg-transparent cursor-pointer"
                                />
                                <button
                                    type="button"
                                    onClick={() => fetchProviders && fetchProviders({ startDate: historyDateRange.start, endDate: historyDateRange.end })}
                                    className="bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors"
                                    title="Filtrar por rango de fechas"
                                >
                                    🔍
                                </button>
                            </div>

                            <input
                                placeholder="Buscar (Proveedor, RIF, Factura, Control, Ret.)..."
                                value={historySearch}
                                onChange={(e) => {
                                        setHistorySearch(e.target.value);
                                        setHistoryCurrentPage(1);
                                    }}
                                className="w-full sm:w-80 h-10 px-4 rounded-xl border border-slate-200 bg-white text-sm outline-none"
                            />
                        </div>
                        <div className="flex flex-wrap gap-1.5 bg-white p-1 rounded-xl border border-slate-200 text-[11px] font-bold">
                            {[
                                ['ALL', 'Todas'],
                                ['FACTURA', 'Facturas'],
                                ['NOTA_CREDITO', 'N/C'],
                                ['NOTA_DEBITO', 'N/D'],
                                ['RET', 'Con Ret.']
                            ].map(([key, label]) => (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => {
                                        setHistoryFilter(key);
                                        setHistoryCurrentPage(1);
                                    }}
                                    className={`px-3 py-1 rounded-lg ${historyFilter === key ? 'bg-slate-800 text-white' : 'text-slate-500 hover:bg-slate-50'}`}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="overflow-x-auto flex-1 custom-scrollbar">
                        <table className="w-full text-left text-xs text-slate-600">
                            <thead className="bg-slate-50 text-slate-400 font-black uppercase tracking-wider sticky top-0 border-b border-slate-100">
                                <tr>
                                    <th className="px-5 py-3.5">Fecha</th>
                                    <th className="px-5 py-3.5">Doc. Legal / Control</th>
                                    <th className="px-5 py-3.5">Proveedor</th>
                                    <th className="px-5 py-3.5 text-center">Retención</th>
                                    <th className="px-5 py-3.5 text-right">Total Bs</th>
                                    <th className="px-5 py-3.5 text-right">Total Ref</th>
                                    <th className="px-5 py-3.5 text-center">Tipo</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {(() => {
                                    const q = historySearch.trim().toLowerCase();
                                    const list = (Array.isArray(purchasesHistory) ? purchasesHistory : []).filter((p) => {
                                        const docType = String(p?.document_type || 'FACTURA').toUpperCase();
                                        const retPct = Number(p?.retention_percent || 0);
                                        const pDate = p?.purchase_date ? String(p.purchase_date).split('T')[0] : '';
                                        if (historyDateRange.start && pDate && pDate < historyDateRange.start) return false;
                                        if (historyDateRange.end && pDate && pDate > historyDateRange.end) return false;
                                        if (historyFilter !== 'ALL' && historyFilter !== 'RET' && docType !== historyFilter) return false;
                                        if (historyFilter === 'RET' && retPct <= 0) return false;
                                        if (!q) return true;
                                        const hay = `${p?.provider_name || ''} ${p?.provider_rif || ''} ${p?.invoice_number || ''} ${p?.control_number || ''} ${p?.retention_number || ''}`.toLowerCase();
                                        return hay.includes(q);
                                    });

                                    if (list.length === 0) {
                                        return (
                                            <tr>
                                                <td colSpan="7" className="px-5 py-10 text-center text-slate-400 italic">
                                                    Sin compras registradas con este filtro.
                                                </td>
                                            </tr>
                                        );
                                    }

                                    const totalPages = Math.max(1, Math.ceil(list.length / historyPerPage));
                                    const safePage = Math.min(historyCurrentPage, totalPages);
                                    const startIdx = (safePage - 1) * historyPerPage;
                                    const pagedList = list.slice(startIdx, startIdx + historyPerPage);

                                    return pagedList.map((p) => {
                                        const docType = String(p?.document_type || 'FACTURA').toUpperCase();
                                        const isNC = docType === 'NOTA_CREDITO';
                                        const isND = docType === 'NOTA_DEBITO';
                                        const totalBs = Number(p?.total_ves ?? p?.total_amount_bs ?? 0);
                                        const totalUsd = Number(p?.total_amount_usd ?? 0);
                                        const retPct = Number(p?.retention_percent || 0);

                                        return (
                                            <tr
                                                key={p.id}
                                                onClick={async () => {
                                                    setSelectedPurchase(p);
                                                    setPurchaseItemsDetail([]);
                                                    if (PurchaseService?.getOne) {
                                                        setLoadingDetail(true);
                                                        try {
                                                            const res = await PurchaseService.getOne(p.id);
                                                            setPurchaseItemsDetail(Array.isArray(res?.data?.items) ? res.data.items : []);
                                                        } catch (e) {
                                                            console.error(e);
                                                        } finally {
                                                            setLoadingDetail(false);
                                                        }
                                                    }
                                                }}
                                                className="hover:bg-blue-50/70 cursor-pointer transition-colors"
                                            >
                                                <td className="px-5 py-3.5 whitespace-nowrap">
                                                    {p?.purchase_date ? new Date(`${String(p.purchase_date).split('T')[0]}T00:00:00`).toLocaleDateString('es-VE') : '-'}
                                                </td>
                                                <td className="px-5 py-3.5 font-mono">
                                                    <div className={`font-bold ${isNC ? 'text-rose-600' : isND ? 'text-amber-700' : 'text-slate-800'}`}>
                                                        {isNC ? 'NC' : isND ? 'ND' : 'F'}: {p?.invoice_number || '-'}
                                                    </div>
                                                    <div className="text-[10px] text-slate-400">C: {p?.control_number || 'S/C'}</div>
                                                </td>
                                                <td className="px-5 py-3.5">
                                                    <div className="font-bold text-slate-700">{p?.provider_name || 'Proveedor'}</div>
                                                    <div className="text-[10px] text-slate-400 font-mono">{p?.provider_rif || 'S/R'}</div>
                                                </td>
                                                <td className="px-5 py-3.5 text-center">
                                                    {retPct > 0 ? (
                                                        <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold text-[10px]">
                                                            {retPct}% • {p?.retention_number || 'S/N'}
                                                        </span>
                                                    ) : (
                                                        <span className="text-slate-300">-</span>
                                                    )}
                                                </td>
                                                <td className="px-5 py-3.5 text-right font-mono font-bold text-slate-700">
                                                    Bs. {formatVES(totalBs)}
                                                </td>
                                                <td className="px-5 py-3.5 text-right font-mono font-black text-slate-900">
                                                    Ref {formatUSDLocal(totalUsd)}
                                                </td>
                                                <td className="px-5 py-3.5 text-center">
                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-black ${isNC ? 'bg-rose-100 text-rose-700' : isND ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'}`}>
                                                        {docType}
                                                    </span>
                                                </td>
                                            </tr>
                                        );
                                    });
                                })()}
                            </tbody>
                        </table>
                    </div>

                    {(() => {
                        const q = historySearch.trim().toLowerCase();
                        const filteredCount = (Array.isArray(purchasesHistory) ? purchasesHistory : []).filter((p) => {
                            const docType = String(p?.document_type || 'FACTURA').toUpperCase();
                            const retPct = Number(p?.retention_percent || 0);
                            const pDate = p?.purchase_date ? String(p.purchase_date).split('T')[0] : '';
                            if (historyDateRange.start && pDate && pDate < historyDateRange.start) return false;
                            if (historyDateRange.end && pDate && pDate > historyDateRange.end) return false;
                            if (historyFilter !== 'ALL' && historyFilter !== 'RET' && docType !== historyFilter) return false;
                            if (historyFilter === 'RET' && retPct <= 0) return false;
                            if (!q) return true;
                            const hay = `${p?.provider_name || ''} ${p?.provider_rif || ''} ${p?.invoice_number || ''} ${p?.control_number || ''} ${p?.retention_number || ''}`.toLowerCase();
                            return hay.includes(q);
                        }).length;
                        const totalPages = Math.max(1, Math.ceil(filteredCount / historyPerPage));
                        const safePage = Math.min(historyCurrentPage, totalPages);

                        return filteredCount > 0 && (
                            <div className="p-3 border-t border-slate-200/60 flex justify-between items-center gap-4 bg-slate-50/80 shrink-0">
                                <select
                                    value={historyPerPage}
                                    onChange={(e) => {
                                        setHistoryPerPage(Number(e.target.value));
                                        setHistoryCurrentPage(1);
                                    }}
                                    className="bg-white border border-slate-200 rounded-lg text-[11px] font-black py-1.5 px-3 outline-none cursor-pointer text-slate-600 shadow-sm"
                                >
                                    <option value={25}>25 / pág</option>
                                    <option value={50}>50 / pág</option>
                                    <option value={100}>100 / pág</option>
                                </select>
                                <div className="flex items-center gap-3 bg-white px-2 py-1 rounded-lg border border-slate-200 shadow-sm">
                                    <Button
                                        variant="ghost"
                                        onClick={() => setHistoryCurrentPage(prev => Math.max(1, prev - 1))}
                                        disabled={safePage === 1}
                                        className="!text-[10px] !py-1 !px-2 disabled:opacity-30"
                                    >
                                        Ant
                                    </Button>
                                    <span className="text-[10px] font-black text-slate-500 tracking-wider">
                                        {safePage} <span className="text-slate-300 font-medium">/</span> {totalPages} ({filteredCount})
                                    </span>
                                    <Button
                                        variant="ghost"
                                        onClick={() => setHistoryCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                        disabled={safePage === totalPages}
                                        className="!text-[10px] !py-1 !px-2 disabled:opacity-30"
                                    >
                                        Sig
                                    </Button>
                                </div>
                            </div>
                        );
                    })()}
                </div>
            ) : (
                <>
            {/* 1. CABECERA DE FACTURA (GRID ALINEADO PIXEL-PERFECT) */}
            <div className="bg-white/80 backdrop-blur-xl p-4 md:p-6 rounded-[2rem] shadow-sm border border-slate-200/60 mb-6 shrink-0 relative z-30">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5 items-end">

                    {/* --- BUSCADOR DE PROVEEDOR --- */}
                    <div className="flex items-end gap-2 relative group sm:col-span-2 lg:col-span-1">
                        <div className="flex-1 relative">
                            <Input
                                label="Buscar Proveedor"
                                placeholder="Nombre, RIF..."
                                value={providerFilter}
                                onChange={(e) => {
                                    setProviderFilter(e.target.value);
                                    if (purchaseForm?.provider_id) setPurchaseForm({ ...purchaseForm, provider_id: '' });
                                }}
                                onFocus={() => {
                                    if (purchaseForm?.provider_id) setProviderFilter('');
                                }}
                                icon={() => <span className="text-slate-400">🔍</span>}
                                /* 🚀 FIX UX: Eliminado !h-12 para evitar el aplastamiento (Squish) */
                                className={`!rounded-xl shadow-sm transition-shadow focus:!ring-slate-300 ${purchaseForm?.provider_id ? "border-slate-400 bg-slate-50/50" : "border-slate-200"}`}
                            />

                            {/* LISTADO DESPLEGABLE PROVEEDORES */}
                            {providerFilter && !purchaseForm?.provider_id && Array.isArray(providers) && (
                                <div className="absolute top-[calc(100%+8px)] left-0 w-full bg-white rounded-2xl shadow-xl border border-slate-100 max-h-60 overflow-y-auto z-50 custom-scrollbar animate-fade-in-down">
                                    {providers.filter(p => (p?.name || '').toLowerCase().includes(providerFilter.toLowerCase()) || (p?.rif || '').toLowerCase().includes(providerFilter.toLowerCase())).length > 0 ? (
                                        providers.filter(p => (p?.name || '').toLowerCase().includes(providerFilter.toLowerCase()) || (p?.rif || '').toLowerCase().includes(providerFilter.toLowerCase())).map(p => (
                                            <div key={p?.id || Math.random()} className="p-3 hover:bg-slate-50 cursor-pointer border-b border-slate-100/60 last:border-0 transition-colors flex flex-col gap-1 group/item" onClick={() => { setPurchaseForm({ ...purchaseForm, provider_id: p.id }); setProviderFilter(p.name); }}>
                                                <div className="flex justify-between items-center">
                                                    <span className="font-bold text-slate-700 text-sm group-hover/item:text-slate-900 truncate">{p?.name || 'Sin Nombre'}</span>
                                                    <span className="text-[10px] bg-slate-100 text-slate-500 px-2 py-0.5 rounded-md font-mono shrink-0 border border-slate-200/50">{p?.rif || 'S/N'}</span>
                                                </div>
                                                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                                                    <span>📍</span><span className="truncate">{p?.address || 'Sin dirección'}</span>
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        <div className="p-4 text-center text-slate-400 text-xs font-bold uppercase tracking-widest">Sin resultados</div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* 🚀 BOTÓN NUEVO PROVEEDOR: Alineación Pixel-Perfect (h-[46px]) para encajar con el input */}
                        <button
                            onClick={() => setShowProviderModal(true)}
                            className="bg-slate-800 hover:bg-slate-900 text-white w-[46px] h-[46px] rounded-xl flex items-center justify-center shadow-sm hover:shadow-md transition-all active:scale-95 border-0 shrink-0"
                            title="Nuevo Proveedor"
                        >
                            <span className="text-2xl font-light leading-none mt-[-2px]">+</span>
                        </button>
                    </div>

                    <div className="flex flex-col">
                        <Input
                            label="Nro Factura"
                            placeholder="Ej: 0000458"
                            maxLength={10}
                            value={purchaseForm?.invoice_number || ''}
                            onChange={e => {
                                const val = e.target.value.replace(/\D/g, '');
                                setPurchaseForm({ ...purchaseForm, invoice_number: val });
                            }}
                            className={`!rounded-xl shadow-sm focus:!ring-slate-300 ${
                                duplicateInvoiceWarning
                                    ? 'border-rose-400 bg-rose-50/40'
                                    : 'border-slate-200'
                            }`}
                        />
                        {duplicateInvoiceWarning && (
                            <span className="text-[10px] font-bold text-rose-600 mt-1 px-1">
                                ⚠️ {duplicateInvoiceWarning}
                            </span>
                        )}
                    </div>

                    <Input
                        label="Nro Control"
                        placeholder="00-00000000"
                        maxLength={11}
                        value={purchaseForm?.control_number || ''}
                        onChange={e => {
                            const raw = e.target.value.replace(/[^0-9]/g, '').slice(0, 10);
                            let formatted = '';
                            if (raw.length > 0) {
                                const stripped = raw.replace(/^00/, '');
                                formatted = `00-${stripped}`;
                            }
                            setPurchaseForm({ ...purchaseForm, control_number: formatted });
                        }}
                        className="!rounded-xl shadow-sm border-slate-200 focus:!ring-slate-300 font-mono"
                    />

                    <Input
                        label="Fecha Emisión"
                        type="date"
                        value={purchaseForm?.date || ''}
                        onChange={e => setPurchaseForm({ ...purchaseForm, date: e.target.value })}
                        className="!rounded-xl shadow-sm border-slate-200 focus:!ring-slate-300"
                    />
                </div>

                {/* FILA FISCAL INTELIGENTE: Muestra solo los campos que aplican */}
                <div className="flex flex-col gap-3 mt-4 pt-4 border-t border-slate-100">
                    {purchaseForm?.document_type === 'NOTA_CREDITO' && String(purchaseForm?.affected_invoice_number || '').trim() !== '' && (
                        <div className="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-between gap-3">
                            <span>↩ Emitiendo Nota de Crédito sobre Factura #{purchaseForm.affected_invoice_number} — selecciona los ítems a devolver.</span>
                            <button
                                type="button"
                                onClick={() => setPurchaseForm(prev => ({ ...prev, affected_invoice_number: '' }))}
                                className="text-[11px] underline hover:text-rose-900 shrink-0"
                            >
                                Quitar referencia
                            </button>
                        </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
                        <div className="flex flex-col">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">Tipo Documento</label>
                            <select
                                value={purchaseForm?.document_type || 'FACTURA'}
                                onChange={(e) => {
                                    const nextType = e.target.value;
                                    setPurchaseForm(prev => ({
                                        ...prev,
                                        document_type: nextType,
                                        affected_invoice_number: '',
                                        ...(nextType !== 'FACTURA'
                                            ? { retention_percent: '0', retention_number: '', retention_date: '', iva_retained_ves: '' }
                                            : {})
                                    }));
                                }}
                                className="h-[46px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 shadow-sm outline-none"
                            >
                                <option value="FACTURA">FACTURA</option>
                                <option value="NOTA_CREDITO">NOTA DE CRÉDITO (-)</option>
                                <option value="NOTA_DEBITO">NOTA DE DÉBITO (+)</option>
                            </select>
                        </div>

                        {purchaseForm?.document_type !== 'FACTURA' && (
                            <Input
                                label={purchaseForm?.document_type === 'NOTA_CREDITO' ? 'Factura Afectada *' : 'Factura Afectada'}
                                placeholder="Ej: 0000905"
                                value={purchaseForm?.affected_invoice_number || ''}
                                onChange={(e) => setPurchaseForm({ ...purchaseForm, affected_invoice_number: e.target.value })}
                                className="!rounded-xl shadow-sm border-amber-300 bg-amber-50/40 font-mono"
                            />
                        )}

                        {purchaseForm?.document_type === 'FACTURA' && (
                            <div className="flex items-center h-[46px]">
                                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none bg-slate-50 px-3 py-2.5 rounded-xl border border-slate-200">
                                    <input
                                        type="checkbox"
                                        checked={showRetentionFields || Number(purchaseForm?.retention_percent || 0) > 0}
                                        onChange={(e) => {
                                            const checked = e.target.checked;
                                            setShowRetentionFields(checked);
                                            if (!checked) {
                                                setPurchaseForm(prev => ({
                                                    ...prev,
                                                    retention_percent: '0',
                                                    retention_number: '',
                                                    retention_date: '',
                                                    iva_retained_ves: ''
                                                }));
                                            } else if (Number(purchaseForm?.retention_percent || 0) === 0) {
                                                setPurchaseForm(prev => ({ ...prev, retention_percent: '75' }));
                                            }
                                        }}
                                        className="w-4 h-4 accent-indigo-600"
                                    />
                                    Aplicar Retención IVA (SPE)
                                </label>
                            </div>
                        )}
                    </div>

                    {purchaseForm?.document_type === 'FACTURA' && (showRetentionFields || Number(purchaseForm?.retention_percent || 0) > 0) && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-indigo-50/50 p-3 rounded-2xl border border-indigo-100 items-end">
                            <div className="flex flex-col">
                                <label className="text-[10px] font-black text-indigo-700 uppercase tracking-widest mb-1">% Retención IVA</label>
                                <select
                                    value={purchaseForm?.retention_percent || '75'}
                                    onChange={(e) => setPurchaseForm({ ...purchaseForm, retention_percent: e.target.value })}
                                    className="h-[46px] px-3 rounded-xl border border-indigo-200 bg-white text-sm font-bold text-slate-700 shadow-sm outline-none"
                                >
                                    <option value="75">75% (Contribuyente Normal)</option>
                                    <option value="100">100% (Sin RIF / No Discrimina)</option>
                                </select>
                            </div>

                            <Input
                                label="Nro Comprobante Ret. *"
                                placeholder="Ej: 2027010001"
                                value={purchaseForm?.retention_number || ''}
                                onChange={(e) => setPurchaseForm({ ...purchaseForm, retention_number: e.target.value })}
                                className="!rounded-xl shadow-sm border-indigo-200 bg-white font-mono"
                            />

                            <Input
                                label="Fecha Retención"
                                type="date"
                                value={purchaseForm?.retention_date || ''}
                                onChange={(e) => setPurchaseForm({ ...purchaseForm, retention_date: e.target.value })}
                                className="!rounded-xl shadow-sm border-indigo-200 bg-white"
                            />
                        </div>
                    )}
                </div>
            </div>

            {/* 2. CONTENEDOR FLEXIBLE (BUSCADOR E ITEMS) */}
            <div className="flex flex-col lg:flex-row gap-6 flex-1 min-h-[420px]">
                
                {/* --- LADO IZQUIERDO: CATÁLOGO DE PRODUCTOS E INSUMOS --- */}
                <div className="w-full lg:w-1/2 bg-white/80 backdrop-blur-xl rounded-[2rem] shadow-sm border border-slate-200/60 flex flex-col relative z-10 min-h-[360px] lg:min-h-[420px] overflow-hidden">
                    <div className="p-4 md:p-5 pb-0 shrink-0">
                        <div className="flex justify-between items-center mb-4">
                            {/* 🚀 FIX SEMÁNTICO: Título inclusivo */}
                            <h3 className="font-black text-slate-800 tracking-tight">Catálogo de Productos e Insumos</h3>
                            <Button variant="secondary" onClick={scrollToItems} className="lg:hidden !text-[10px] font-black uppercase tracking-widest !py-2 px-3 border border-slate-200 shadow-sm">
                                Ver Carrito ({purchaseCart?.length || 0}) ⬇
                            </Button>
                        </div>

                        {/* Buscador de catálogo SIN LABEL, aquí SÍ aplica el !h-12 para altura perfecta */}
                        <Input
                            placeholder="Buscar Producto o Insumo..."
                            onChange={(e) => {
                                setSearchTerm(e.target.value);
                                setProductCurrentPage(1);
                            }}
                            className="mb-4 !h-12 !rounded-xl shadow-sm border-slate-200 focus:!ring-slate-300"
                            icon={() => <span className="text-slate-400">🔍</span>}
                        />
                    </div>

                    <div className="flex-1 overflow-y-auto px-4 md:px-5 pb-2 custom-scrollbar">
                        {currentProducts.length === 0 ? (
                            <div className="p-8 text-center flex flex-col items-center justify-center opacity-50 h-full">
                                <span className="text-3xl mb-2">🔍</span>
                                <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Producto no encontrado</p>
                            </div>
                        ) : (
                            currentProducts.map(product => (
                                <div 
                                    key={product?.id || Math.random()} 
                                    className="flex justify-between items-center p-3.5 hover:bg-slate-50/80 border-b border-slate-100 last:border-b-0 cursor-pointer group relative overflow-hidden transition-all duration-200"
                                    onClick={() => {
                                        const rawIcon = product?.image || product?.icon_emoji || (product?.is_raw_material ? '🏭' : '📦');
                                        const isImage = typeof rawIcon === 'string' && (rawIcon.startsWith('data:image') || rawIcon.startsWith('http') || rawIcon.startsWith('/'));
                                        const modalImage = isImage
                                            ? `<img src="${rawIcon}" alt="${product?.name || 'Producto'}" class="w-24 h-24 object-cover rounded-2xl shadow-sm border border-slate-100 mb-2 mx-auto" />`
                                            : `<div class="w-20 h-20 mx-auto bg-slate-100 rounded-full flex items-center justify-center text-4xl mb-2 overflow-hidden">${rawIcon}</div>`;

                                        Swal.fire({
                                            title: `<div class="text-xl font-bold text-slate-700 flex flex-col items-center">${modalImage}<span>${product?.name || 'Producto'}</span><span class="text-xs font-normal text-slate-400">Stock Actual: ${product?.stock || 0}</span></div>`,
                                            html: `<div class="flex flex-col gap-4 mt-2 px-4"><div class="text-left"><label class="block text-xs font-bold text-slate-600 uppercase mb-1">Cantidad Recibida</label><input id="swal-qty" type="number" step="any" class="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-xl font-bold text-2xl text-center text-slate-800 focus:border-slate-400 focus:outline-none" placeholder="0"></div><div class="text-left"><label class="block text-xs font-bold text-slate-400 uppercase mb-1">Costo Unitario ($)</label><input id="swal-cost" type="number" step="any" class="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-xl font-bold text-xl text-center text-slate-600 focus:border-slate-400 focus:outline-none" value="${product?.price_usd || ''}"></div></div>`,
                                            showCancelButton: true, confirmButtonColor: '#1e293b', cancelButtonColor: '#94a3b8', confirmButtonText: 'Agregar a Lista', cancelButtonText: 'Cancelar', focusConfirm: false,
                                            preConfirm: () => {
                                                const qty = document.getElementById('swal-qty')?.value;
                                                const cost = document.getElementById('swal-cost')?.value;
                                                if (!qty || parseFloat(qty) <= 0) { Swal.showValidationMessage('⚠️ Cantidad inválida'); return false; }
                                                if (cost === '' || parseFloat(cost) < 0) { Swal.showValidationMessage('⚠️ Costo inválido'); return false; }
                                                return [qty, cost];
                                            }
                                        }).then((result) => { if (result.isConfirmed) { addToPurchaseCart(product, result.value[0], result.value[1]); } });
                                    }}
                                >
                                    <div className="absolute left-0 top-0 bottom-0 w-1 bg-blue-500 scale-y-0 group-hover:scale-y-100 transition-transform origin-center"></div>

                                    <div className="flex items-center gap-3 pl-1">
                                        <ProductAvatar icon={product?.icon_emoji || product?.image || (product?.is_raw_material ? '🏭' : '📦')} size="w-10 h-10 md:w-12 md:h-12 shadow-sm border border-slate-100" />
                                        <div className="min-w-0">
                                            <p className="font-bold text-slate-700 text-sm md:text-base group-hover:text-slate-900 transition-colors line-clamp-1">{product?.name || 'Desconocido'}</p>
                                            <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-md mt-1 inline-block tracking-widest uppercase shadow-sm ${product?.is_raw_material ? 'bg-orange-50 text-orange-600 border border-orange-100/50' : 'bg-blue-50 text-blue-600 border border-blue-100/50'}`}>
                                                {product?.is_raw_material ? 'MATERIA PRIMA' : 'PRODUCTO'}
                                            </span>
                                        </div>
                                    </div>
                                    <Button variant="secondary" className="!w-8 !h-8 !p-0 rounded-lg opacity-0 group-hover:opacity-100 transition-all !bg-slate-800 !text-white border-0 shadow-sm active:scale-95">+</Button>
                                </div>
                            ))
                        )}
                    </div>

                    {/* PAGINACIÓN DE CATÁLOGO */}
                    {safeFilteredProducts.length > 0 && (
                        <div className="p-3 border-t border-slate-200/60 flex justify-between items-center gap-4 bg-slate-50/80 backdrop-blur-sm shrink-0">
                            <select 
                                value={productsPerPage} 
                                onChange={(e) => { 
                                    setProductsPerPage(Number(e.target.value)); 
                                    setProductCurrentPage(1); 
                                }} 
                                className="bg-white border border-slate-200 rounded-lg text-[11px] font-black py-1.5 px-3 outline-none cursor-pointer text-slate-600 shadow-sm focus:ring-2 focus:ring-slate-100 transition-all"
                            >
                                <option value={25}>25 / pág</option>
                                <option value={50}>50 / pág</option>
                                <option value={100}>100 / pág</option>
                            </select>
                            <div className="flex items-center gap-3 bg-white px-2 py-1 rounded-lg border border-slate-200 shadow-sm">
                                <Button variant="ghost" onClick={() => setProductCurrentPage(prev => Math.max(1, prev - 1))} disabled={productCurrentPage === 1} className="!text-[10px] !py-1 !px-2 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-30">Ant</Button>
                                <span className="text-[10px] font-black text-slate-500 tracking-wider">
                                    {productCurrentPage} <span className="text-slate-300 font-medium">/</span> {productTotalPages}
                                </span>
                                <Button variant="ghost" onClick={() => setProductCurrentPage(prev => Math.min(productTotalPages, prev + 1))} disabled={productCurrentPage === productTotalPages} className="!text-[10px] !py-1 !px-2 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-30">Sig</Button>
                            </div>
                        </div>
                    )}
                </div>

                {/* --- LADO DERECHO: CARRITO Y TOTALES --- */}
                <div ref={itemsSectionRef} className="w-full lg:w-1/2 bg-white/80 backdrop-blur-xl rounded-[2rem] shadow-sm border border-slate-200/60 p-4 md:p-5 flex flex-col justify-between relative z-10 min-h-[360px] lg:min-h-[420px] scroll-mt-4">
                    
                    <h3 className="font-black text-slate-800 tracking-tight mb-3 flex justify-between items-end shrink-0">
                        <span>Ítems a Recibir ({purchaseCart?.length || 0})</span>
                        <span className="text-slate-500 text-[10px] md:text-xs font-bold uppercase tracking-widest bg-slate-100 px-2 py-1 rounded-md border border-slate-200/60">Tasa: {bcvRate || 1} Bs/$</span>
                    </h3>

                    <div className="flex-1 min-h-[140px] max-h-[260px] overflow-y-auto mb-4 pr-1 custom-scrollbar">
                        {(!purchaseCart || purchaseCart.length === 0) ? (
                            <div className="h-full flex flex-col items-center justify-center text-slate-400 opacity-60">
                                <span className="text-5xl mb-3 grayscale">🛒</span>
                                <p className="text-sm font-bold uppercase tracking-widest">Lista vacía</p>
                            </div>
                        ) : (
                            <div className="relative overflow-x-auto rounded-xl border border-slate-200 bg-white">
                                <table className="w-full text-sm text-left">
                                    <thead className="bg-slate-50/80 text-slate-400 text-[10px] font-black uppercase tracking-widest sticky top-0 z-10 backdrop-blur-sm border-b border-slate-200/60">
                                        <tr>
                                            <th className="p-3">Desc.</th>
                                            <th className="p-3 text-center">Cant.</th>
                                            <th className="p-3 text-right">Costo $</th>
                                            <th className="p-3 text-right">Total $</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {purchaseCart.map((item, idx) => (
                                            <tr 
                                                key={idx} 
                                                className="border-b border-slate-100 last:border-b-0 cursor-pointer hover:bg-rose-50/80 group transition-colors" 
                                                onClick={() => {
                                                    Swal.fire({ title: '¿Quitar ítem?', text: `¿Eliminar "${item?.name || 'Producto'}"?`, icon: 'warning', showCancelButton: true, confirmButtonColor: '#e11d48', cancelButtonColor: '#94a3b8', confirmButtonText: 'Sí, quitar', cancelButtonText: 'Cancelar', focusCancel: true }).then((result) => { 
                                                        if (result.isConfirmed) setPurchaseCart(prev => prev.filter((_, i) => i !== idx)); 
                                                    });
                                                }}
                                            >
                                                <td className="p-3 font-bold text-slate-700 group-hover:text-rose-600 truncate max-w-[120px]" title={item?.name}>{item?.name || 'N/A'}</td>
                                                <td className="p-3 text-center font-mono font-bold text-slate-600">{item?.quantity || 0}</td>
                                                <td className="p-3 text-right text-slate-500">{formatUSDLocal(item?.cost_usd)}</td>
                                                <td className="p-3 text-right font-black text-slate-800">{formatUSDLocal((item?.quantity || 0) * (item?.cost_usd || 0))}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    {/* TOTALES */}
                    <div className="bg-slate-800 text-white p-5 md:p-6 rounded-[1.5rem] shrink-0 shadow-lg relative overflow-hidden">
                        <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none"></div>

                        <div className="flex justify-between items-end mb-2 relative z-10">
                            <span className="text-slate-300 text-[10px] md:text-xs font-bold uppercase tracking-widest">Total Operación ($)</span>
                            <span className="text-3xl md:text-4xl font-black tracking-tight leading-none">{formatUSDLocal(totalCartUSD)}</span>
                        </div>
                        <div className="flex justify-between items-end border-t border-slate-700/60 pt-2.5 relative z-10">
                            <span className="text-slate-400 text-[9px] md:text-[10px] font-bold uppercase tracking-widest">Total Equivalente (Bs)</span>
                            <span className="text-lg md:text-xl font-bold text-slate-300 font-mono">Bs. {formatVES(totalCartVES)}</span>
                        </div>
                        {Number(purchaseForm?.retention_percent || 0) > 0 && (
                            <div className="flex justify-between items-center text-xs text-amber-300 mt-2 relative z-10 font-mono">
                                <span>Ret. IVA ({purchaseForm.retention_percent}%)</span>
                                <span>Bs. {formatVES(purchaseForm?.iva_retained_ves || 0)}</span>
                            </div>
                        )}
                        
                        <Button 
                            variant="primary" 
                            onClick={handleProcessPurchase}
                            disabled={Boolean(submitBlockReason)}
                            className="w-full mt-4 text-sm md:text-base !bg-white !text-slate-900 hover:!bg-slate-100 !rounded-xl font-black uppercase tracking-widest shadow-md active:scale-95 transition-all outline-none border-0 disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
                        >
                            PROCESAR RECEPCIÓN
                        </Button>
                        {submitBlockReason && (
                            <p className="mt-2 text-[11px] text-amber-200 font-semibold text-center relative z-10">
                                ⚠️ {submitBlockReason}
                            </p>
                        )}
                    </div>
                </div>
            </div>

            {selectedPurchase && (
                <div className="fixed inset-0 z-[95] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setSelectedPurchase(null)}>
                    <div className="bg-white rounded-3xl w-full max-w-2xl p-6 shadow-2xl border border-slate-200" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-between items-start border-b border-slate-100 pb-4 mb-4">
                            <div>
                                <h4 className="text-lg font-black text-slate-800">
                                    {selectedPurchase.document_type || 'FACTURA'} #{selectedPurchase.invoice_number}
                                </h4>
                                <p className="text-xs text-slate-500 font-mono">
                                    {selectedPurchase.provider_name} ({selectedPurchase.provider_rif || 'S/R'}) • Control: {selectedPurchase.control_number || 'S/C'}
                                    {selectedPurchase.affected_invoice_number ? ` • Afecta: #${selectedPurchase.affected_invoice_number}` : ''}
                                </p>
                            </div>
                            <button type="button" onClick={() => setSelectedPurchase(null)} className="text-slate-400 hover:text-rose-600 font-black">✕</button>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs mb-4 bg-slate-50 p-3 rounded-2xl">
                            <div><span className="text-slate-400 block">Exento</span><strong className="font-mono">Bs. {formatVES(selectedPurchase.subtotal_exempt_ves)}</strong></div>
                            <div><span className="text-slate-400 block">Base IVA</span><strong className="font-mono">Bs. {formatVES(selectedPurchase.base_taxable_ves)}</strong></div>
                            <div><span className="text-slate-400 block">IVA</span><strong className="font-mono">Bs. {formatVES(selectedPurchase.iva_ves)}</strong></div>
                            <div><span className="text-slate-400 block">Ret. IVA</span><strong className="font-mono">Bs. {formatVES(selectedPurchase.iva_retained_ves)}</strong></div>
                        </div>

                        <div className="max-h-60 overflow-y-auto border border-slate-100 rounded-xl mb-4">
                            <table className="w-full text-xs text-left">
                                <thead className="bg-slate-50 text-slate-400 uppercase font-bold">
                                    <tr>
                                        <th className="p-2.5">Producto</th>
                                        <th className="p-2.5 text-center">Cant.</th>
                                        <th className="p-2.5 text-right">Costo $</th>
                                        <th className="p-2.5 text-right">Costo Bs</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {loadingDetail ? (
                                        <tr><td colSpan="4" className="p-4 text-center text-slate-400">Cargando ítems...</td></tr>
                                    ) : purchaseItemsDetail.length === 0 ? (
                                        <tr><td colSpan="4" className="p-4 text-center text-slate-400">Sin detalle de ítems disponible.</td></tr>
                                    ) : purchaseItemsDetail.map((it, i) => (
                                        <tr key={i}>
                                            <td className="p-2.5 font-bold text-slate-700">{it.product_name || `ID #${it.product_id}`}</td>
                                            <td className="p-2.5 text-center font-mono">{it.quantity}</td>
                                            <td className="p-2.5 text-right font-mono">${formatUSDLocal(it.cost_usd)}</td>
                                            <td className="p-2.5 text-right font-mono">Bs. {formatVES(it.cost_bs)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <div className="flex flex-wrap justify-between items-center gap-2">
                            {String(selectedPurchase.document_type || 'FACTURA').toUpperCase() === 'FACTURA' ? (
                            <button
                                type="button"
                                onClick={() => {
                                    if (typeof startCreditNoteFromPurchase === 'function') {
                                        startCreditNoteFromPurchase(selectedPurchase, setPurchaseTab);
                                    } else {
                                        setPurchaseForm((prev) => ({
                                            ...prev,
                                            provider_id: selectedPurchase.provider_id,
                                            document_type: 'NOTA_CREDITO',
                                            affected_invoice_number: selectedPurchase.invoice_number || '',
                                            invoice_number: '',
                                            control_number: '',
                                            retention_percent: '0',
                                            retention_number: '',
                                            retention_date: '',
                                            iva_retained_ves: ''
                                        }));
                                        setPurchaseTab('NEW');
                                    }
                                    setProviderFilter(selectedPurchase.provider_name || '');
                                    setSelectedPurchase(null);
                                }}
                                className="px-4 py-2 rounded-xl bg-rose-50 text-rose-700 font-bold text-xs border border-rose-200 hover:bg-rose-100"
                            >
                                ↩ Emitir Nota de Crédito
                            </button>
                            ) : selectedPurchase.affected_invoice_number ? (
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const targetInv = String(selectedPurchase.affected_invoice_number).trim();
                                        const found = (Array.isArray(purchasesHistory) ? purchasesHistory : []).find(
                                            (row) => String(row?.invoice_number || '').trim() === targetInv
                                                && String(row?.provider_id) === String(selectedPurchase.provider_id)
                                        );
                                        if (!found) {
                                            return Swal.fire('Referencia', `Factura afectada #${targetInv} no está en el rango cargado.`, 'info');
                                        }
                                        setSelectedPurchase(found);
                                        setPurchaseItemsDetail([]);
                                        if (PurchaseService?.getOne) {
                                            setLoadingDetail(true);
                                            try {
                                                const res = await PurchaseService.getOne(found.id);
                                                setPurchaseItemsDetail(Array.isArray(res?.data?.items) ? res.data.items : []);
                                            } catch (e) {
                                                console.error(e);
                                            } finally {
                                                setLoadingDetail(false);
                                            }
                                        }
                                    }}
                                    className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs border border-slate-200 hover:bg-slate-200"
                                >
                                    🔎 Ver Factura #{selectedPurchase.affected_invoice_number}
                                </button>
                            ) : <div />}
                            <button type="button" onClick={() => setSelectedPurchase(null)} className="px-5 py-2 rounded-xl bg-slate-800 text-white font-bold text-xs">
                                Cerrar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <ProviderModal show={showProviderModal} onClose={() => setShowProviderModal(false)} onSave={handleSaveProvider} />
                </>
            )}
        </div>
    );
});

export default PurchasesView;