import { useState, useEffect, useMemo } from 'react';
import Swal from 'sweetalert2';
import { ProviderService, PurchaseService } from '../api/services';

export const usePurchases = ({ bcvRate, products, onGlobalUpdate }) => {
    const [searchTerm, setSearchTerm] = useState('');
    // 1. Estado para la búsqueda optimizada (evita lag al escribir)
    const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
    const [providers, setProviders] = useState([]);

    // --- ESTADOS PARA MÓDULO DE COMPRAS ---
    const [purchaseCart, setPurchaseCart] = useState([]); // Carrito de compras al proveedor
    const [purchaseForm, setPurchaseForm] = useState({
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
    
    const [providerFilter, setProviderFilter] = useState('');
    const [purchasesHistory, setPurchasesHistory] = useState([]);
    const [duplicateInvoiceWarning, setDuplicateInvoiceWarning] = useState('');
    
    // --- ESTADOS PARA MODAL DE PROVEEDOR (NUEVO) ---
    const [showProviderModal, setShowProviderModal] = useState(false);
    
    // 3. Efecto "Debounce": Solo actualiza el filtro 300ms después de que dejas de escribir
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearchTerm(searchTerm);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchTerm]);
    
    // --- OPTIMIZACIÓN DE RENDIMIENTO (ESTO ELIMINA EL LAG AL TRANSCRIBIR) ---
    // Memorizamos la lista filtrada: Solo se recalcula si cambia el buscador (debounced) o los productos.
    // NO se recalcula si escribes en la factura, control o fecha.
    const filteredPurchaseProducts = useMemo(() => {
        // 1. Filtramos
        const filtered = products.filter(p =>
            p.name.toLowerCase().includes(debouncedSearchTerm.toLowerCase())
        );
        // 2. [OPTIMIZACIÓN CLAVE] Limitamos a 50 items visuales para no saturar el DOM
        // Si necesitas ver más, simplemente escribes más específico en el buscador.
        return filtered.slice(0, 50);
    }, [products, debouncedSearchTerm]);
    
    // Cargar proveedores e historial de compras para validación preventiva en vivo
    const fetchProviders = async (params = {}) => {
        try {
            const provRes = await ProviderService.getAll();
            setProviders(Array.isArray(provRes?.data) ? provRes.data : []);
        } catch (error) {
            console.error("Error cargando proveedores:", error);
            setProviders([]);
        }

        try {
            const getPurchasesFn =
                PurchaseService?.getAll ||
                PurchaseService?.getHistory ||
                PurchaseService?.list;

            if (typeof getPurchasesFn === 'function') {
                const purchRes = await getPurchasesFn.call(PurchaseService, params);
                setPurchasesHistory(Array.isArray(purchRes?.data) ? purchRes.data : []);
            } else {
                setPurchasesHistory([]);
            }
        } catch (error) {
            console.warn("Historial de compras no disponible para pre-chequeo:", error);
            setPurchasesHistory([]);
        }
    };

    useEffect(() => {
        const providerId = String(purchaseForm?.provider_id || '').trim();
        const rawInvoice = String(purchaseForm?.invoice_number || '').trim();
        const invoiceNum = rawInvoice.replace(/^0+/, '') || '0';
        if (!providerId || !rawInvoice) {
            setDuplicateInvoiceWarning('');
            return;
        }

        const docType = String(purchaseForm?.document_type || 'FACTURA').toUpperCase().trim();
        const exists = purchasesHistory.some((p) => {
            const pProv = String(p?.provider_id ?? p?.providerId ?? '').trim();
            const pDoc = String(p?.document_type || 'FACTURA').toUpperCase().trim();
            const pInvRaw = String(p?.invoice_number ?? p?.invoiceNumber ?? '').trim();
            const pInvNorm = pInvRaw.replace(/^0+/, '') || '0';
            return pProv === providerId && pDoc === docType && (pInvRaw === rawInvoice || pInvNorm === invoiceNum);
        });

        setDuplicateInvoiceWarning(
            exists
                ? `Ya existe un(a) ${docType} con ese número para este proveedor.`
                : ''
        );
    }, [purchaseForm?.provider_id, purchaseForm?.document_type, purchaseForm?.invoice_number, purchasesHistory]);

    // Auto-cálculo de Retención IVA (SENIAT) en Bs según carrito gravable y tasa BCV
    useEffect(() => {
        const retPct = Number(purchaseForm?.retention_percent || 0);
        if (retPct <= 0) {
            if (purchaseForm?.iva_retained_ves) {
                setPurchaseForm(prev => ({ ...prev, iva_retained_ves: '' }));
            }
            return;
        }
        const rate = Number(bcvRate) || 0;
        const taxableUsd = purchaseCart.reduce((acc, item) => {
            const isTaxable = item?.is_taxable === true || item?.is_taxable === 'true' || item?.is_taxable === 1;
            if (!isTaxable) return acc;
            return acc + ((parseFloat(item.quantity) || 0) * (parseFloat(item.cost_usd) || 0));
        }, 0);
        const ivaVes = taxableUsd * 0.16 * rate;
        const calcRet = Number((ivaVes * (retPct / 100)).toFixed(2));
        if (String(calcRet) !== String(purchaseForm?.iva_retained_ves || '')) {
            setPurchaseForm(prev => ({ ...prev, iva_retained_ves: calcRet.toFixed(2) }));
        }
    }, [purchaseForm?.retention_percent, purchaseCart, bcvRate]);
    
    // --- FUNCIÓN GUARDAR PROVEEDOR (SENIAT COMPLIANT) ---
    const handleSaveProvider = async (formData) => {
        // Ya no necesitamos e.preventDefault() aquí, el modal lo hace.

        // Validamos usando 'formData' (que viene limpio del modal)
        if (!formData.rif || !formData.name || !formData.address) {
            return Swal.fire('Error', 'RIF, Razón Social y Dirección son obligatorios', 'warning');
        }

        try {
            // CORRECCIÓN AQUÍ: Quitamos el "/api" extra porque API_URL ya lo trae
            // Antes: ${API_URL}/api/providers -> Ahora: ${API_URL}/providers
            // Blindaje: El servicio ya usa el apiClient con interceptor y timeout
            await ProviderService.create(formData); // <-- Enviamos formData

            Swal.fire('Éxito', 'Proveedor registrado correctamente', 'success');

            // Recargar select (Mantenemos tus funciones de refresco)
            fetchProviders();

            setShowProviderModal(false);

            // Ya no es necesario limpiar 'setProviderForm' aquí porque el modal 
            // maneja su propio estado y se limpia solo al reabrirse.

        } catch (error) {
            // Blindaje: Captura el error específico del backend o falla de red
            console.error("Error en registro de proveedor:", error);

            const serverMessage = error.response?.data?.message;
            const finalMsg = serverMessage || 'No se pudo registrar (Posible RIF duplicado o error de conexión)';

            Swal.fire('Error', finalMsg, 'error');
        }
    };
    
    // ↩ Iniciar Nota de Crédito desde una factura sin arrastrar número/control ni retención
    const startCreditNoteFromPurchase = (purchase, setPurchaseTab) => {
        if (!purchase) return;
        setPurchaseForm((prev) => ({
            ...prev,
            provider_id: purchase.provider_id,
            document_type: 'NOTA_CREDITO',
            affected_invoice_number: purchase.invoice_number || '',
            invoice_number: '',
            control_number: '',
            retention_percent: '0',
            retention_number: '',
            retention_date: '',
            iva_retained_ves: ''
        }));
        if (typeof setPurchaseTab === 'function') {
            setPurchaseTab('NEW');
        }
    };

    // 🛡️ Agregar item al "Carrito de Compra" (Blindado contra Stale Closures)
    const addToPurchaseCart = (product, quantity, costUsd) => {
        setPurchaseCart(prevCart => {
            const existing = prevCart.find(p => p.id === product.id);
            if (existing) {
                // Si ya existe, actualizamos usando el estado previo garantizado
                return prevCart.map(p =>
                    p.id === product.id ? { ...p, quantity: parseFloat(quantity), cost_usd: parseFloat(costUsd) } : p
                );
            } else {
                // Si es nuevo, lo anexamos de forma segura
                return [...prevCart, {
                    ...product,
                    quantity: parseFloat(quantity),
                    cost_usd: parseFloat(costUsd)
                }];
            }
        });
    };
    
    // Enviar la compra al servidor (CORREGIDO)
    const handleProcessPurchase = async () => {
        // Validación básica y fiscal
        if (!purchaseForm.provider_id || !purchaseForm.invoice_number || purchaseCart.length === 0) {
            return Swal.fire('Error', 'Faltan datos de factura o productos', 'error');
        }

        if (duplicateInvoiceWarning) {
            return Swal.fire('Factura duplicada', duplicateInvoiceWarning, 'warning');
        }

        const docType = String(purchaseForm.document_type || 'FACTURA').toUpperCase().trim();
        if (docType === 'NOTA_CREDITO' && !String(purchaseForm.affected_invoice_number || '').trim()) {
            return Swal.fire('Dato requerido', 'La Nota de Crédito exige el número de factura afectada.', 'warning');
        }

        const retPct = Number(purchaseForm.retention_percent || 0);
        if (retPct > 0 && !String(purchaseForm.retention_number || '').trim()) {
            return Swal.fire('Comprobante requerido', 'Indica el número de comprobante de retención de IVA.', 'warning');
        }

        const rate = Number(bcvRate) || 0;
        if (rate <= 0) {
            return Swal.fire('Tasa BCV no disponible', 'No hay una tasa BCV válida (> 0) para convertir la operación a Bolívares.', 'error');
        }

        try {
            const totalUsdCalc = purchaseCart.reduce(
                (acc, item) => acc + ((parseFloat(item.quantity) || 0) * (parseFloat(item.cost_usd) || 0)),
                0
            );
            const totalVesCalc = rate > 0 ? totalUsdCalc * rate : 0;

            const payload = {
                provider_id: purchaseForm.provider_id,
                invoice_number: purchaseForm.invoice_number,
                control_number: purchaseForm.control_number,
                purchase_date: purchaseForm.date,
                document_type: purchaseForm.document_type || 'FACTURA',
                affected_invoice_number: purchaseForm.affected_invoice_number || null,
                exchange_rate: rate,
                bcv_rate_snapshot: rate,
                total_ves: Number(totalVesCalc.toFixed(2)),
                retention_number: retPct > 0 ? (String(purchaseForm.retention_number || '').trim() || null) : null,
                retention_date: retPct > 0 ? (purchaseForm.retention_date || null) : null,
                retention_percent: retPct,
                iva_retained_ves: retPct > 0 ? Number(purchaseForm.iva_retained_ves || 0) : 0,
                items: purchaseCart.map(item => ({
                    product_id: item.id,
                    quantity: item.quantity,
                    cost_usd: item.cost_usd,
                    cost_bs: Number(((parseFloat(item.cost_usd) || 0) * rate).toFixed(4))
                }))
            };

            // 1. CORRECCIÓN DE URL:
            // Usamos `${API_URL}/purchases` directamente.
            // (Quitamos el extra "/api" porque API_URL ya lo incluye)
            const res = await PurchaseService.create(payload);
            const warnings = res?.data?.kardex_warnings || [];

            if (warnings.length > 0) {
                const detalleItems = warnings
                    .map((w) => {
                        const prod = products.find((p) => Number(p.id) === Number(w.product_id));
                        const nombre = prod?.name || `ID ${w.product_id}`;
                        return `<li><strong>${nombre}</strong>: BD ${w.previous_kardex_balance} vs esperado ${w.expected_previous_balance}</li>`;
                    })
                    .join('');

                await Swal.fire({
                    icon: 'warning',
                    title: 'Compra registrada con alerta de Kardex',
                    html: `<p class="text-sm text-slate-600 mb-2">El stock se actualizó, pero hay desfase histórico en ${warnings.length} ítem(s):</p><ul class="text-left text-xs space-y-1">${detalleItems}</ul>`,
                    customClass: { popup: 'rounded-[2rem]' }
                });
            } else {
                Swal.fire('Éxito', 'Compra registrada e inventario actualizado', 'success');
            }

            // Limpieza del formulario
            setPurchaseCart([]);
            setPurchaseForm({
                provider_id: purchaseForm.provider_id,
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

            // 2. Refrescar historial local de compras y recarga global
            await fetchProviders();
            if (onGlobalUpdate) onGlobalUpdate();

        } catch (error) {
            console.error(error);
            const msg = error.response?.data?.message || error.response?.data?.error || 'No se pudo registrar la compra';
            Swal.fire('Error', msg, 'error');
        }
    };

    return {
        searchTerm, setSearchTerm,
        debouncedSearchTerm, setDebouncedSearchTerm,
        providers, setProviders,
        purchaseCart, setPurchaseCart,
        purchaseForm, setPurchaseForm,
        providerFilter, setProviderFilter,
        showProviderModal, setShowProviderModal,
        purchasesHistory,
        filteredPurchaseProducts,
        duplicateInvoiceWarning,
        fetchProviders, handleSaveProvider,
        addToPurchaseCart, handleProcessPurchase, startCreditNoteFromPurchase
    };
};