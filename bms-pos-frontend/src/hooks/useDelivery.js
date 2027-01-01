import { useState, useCallback } from 'react';
import Swal from 'sweetalert2';
import { DeliveryService } from '../api/services';

export const useDelivery = (onGlobalUpdate) => {
    const [deliveries, setDeliveries] = useState([]);
    const [drivers, setDrivers] = useState([]); // 🚨 Estado para motorizados
    const [isLoading, setIsLoading] = useState(false);

    const fetchDeliveries = useCallback(async () => {
        setIsLoading(true);
        try {
            const res = await DeliveryService.getActive();
            setDeliveries(res.data || []);
        } catch (error) {
            console.error("Error al cargar deliveries", error);
            // 🛡️ BLINDAJE UX: Mensaje de error adaptativo y corporativo
            Swal.fire({ 
                icon: 'error', 
                title: 'Error de Conexi\u00F3n', 
                text: 'No se pudieron cargar los despachos activos.', 
                buttonsStyling: false,
                customClass: { 
                    popup: 'rounded-2xl sm:rounded-[2rem] p-4 sm:p-6 shadow-2xl border border-white/80 backdrop-blur-xl bg-white/90',
                    confirmButton: 'w-full sm:w-auto bg-slate-900 hover:bg-black text-white font-bold py-3.5 px-8 rounded-xl transition-all shadow-lg active:scale-95 outline-none mt-2'
                } 
            });
        } finally {
            setIsLoading(false);
        }
    }, []);

    // 🚨 Función para buscar los motorizados activos (Intacta)
    const fetchDrivers = useCallback(async () => {
        try {
            const res = await DeliveryService.getDrivers();
            setDrivers(res.data || []);
        } catch (error) {
            console.error("Error al cargar motorizados", error);
        }
    }, []);

    const STATUS_LABELS = {
        PENDIENTE: 'Por Preparar',
        EN_RUTA: 'En Camino',
        ENTREGADO: 'Entregado',
        DEVUELTO: 'Devuelto',
        CANCELADO: 'Cancelado'
    };

    const changeStatus = async (saleId, newStatus) => {
        if (!saleId || !newStatus) return;

        // Confirmación explícita para acciones reversibles/sensibles (Devolver o Cancelar)
        if (newStatus === 'DEVUELTO' || newStatus === 'CANCELADO') {
            const isCancel = newStatus === 'CANCELADO';
            const confirm = await Swal.fire({
                title: isCancel ? '¿Cancelar este despacho?' : '¿Marcar pedido como devuelto?',
                text: isCancel
                    ? 'El pedido saldrá de la ruta activa. Recuerda emitir la Nota de Crédito en Ventas si corresponde.'
                    : 'El pedido quedará en Archivo Logístico como devuelto y podrás re-despacharlo luego.',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: isCancel ? 'Sí, cancelar' : 'Sí, devolver',
                cancelButtonText: 'Volver',
                confirmButtonColor: isCancel ? '#e11d48' : '#d97706',
                cancelButtonColor: '#0f172a',
                buttonsStyling: false,
                customClass: {
                    popup: 'rounded-[2rem] p-6 shadow-2xl',
                    actions: 'flex gap-3 w-full mt-5',
                    confirmButton: `flex-1 ${isCancel ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'} text-white font-bold py-3 rounded-xl`,
                    cancelButton: 'flex-1 bg-slate-100 text-slate-600 hover:bg-slate-200 font-bold py-3 rounded-xl'
                }
            });
            if (!confirm.isConfirmed) return;
        }

        try {
            // 🛡️ BLINDAJE UX: Loader nativo transparente (Glassmorphism)
            Swal.fire({ 
                title: '', 
                html: '<span class="text-sm font-bold text-slate-500 animate-pulse">Registrando movimiento log\u00EDstico...</span>',
                allowOutsideClick: false,
                background: 'transparent',
                backdrop: 'rgba(255,255,255,0.8)',
                didOpen: () => Swal.showLoading(), 
                customClass: { popup: 'shadow-none border-0' } 
            });
            
            await DeliveryService.updateStatus(saleId, newStatus);
            await fetchDeliveries();
            if (onGlobalUpdate) onGlobalUpdate();
            
            // 🛡️ BLINDAJE UX: Toast Neumórfico suave y moderno
            Swal.mixin({ 
                toast: true, 
                position: 'top', 
                showConfirmButton: false, 
                timer: 2000,
                timerProgressBar: true,
                customClass: { popup: 'rounded-xl shadow-lg border border-slate-100 font-sans mt-2' },
                didOpen: (toast) => {
                    toast.addEventListener('mouseenter', Swal.stopTimer)
                    toast.addEventListener('mouseleave', Swal.resumeTimer)
                }
            }).fire({
                icon: 'success', 
                title: `Movido a ${STATUS_LABELS[newStatus] || newStatus.replace('_', ' ')}` 
            });

        } catch (error) {
            // 🛡️ BLINDAJE UX: Error controlado adaptativo
            Swal.fire({ 
                icon: 'error', 
                title: 'Error de Actualizaci\u00F3n', 
                text: 'No se pudo actualizar el estatus del despacho.', 
                buttonsStyling: false,
                customClass: { 
                    popup: 'rounded-2xl sm:rounded-[2rem] p-4 sm:p-6 shadow-2xl border border-white/80',
                    confirmButton: 'w-full sm:w-auto bg-red-600 hover:bg-red-700 text-white font-bold py-3.5 px-8 rounded-xl transition-all shadow-lg active:scale-95 outline-none mt-2'
                } 
            });
        }
    };

   const reassignDriver = async (order) => {
        const saleId = order?.sale_id || order?.id;
        if (!saleId) return;

        if (String(order?.sale_status || '').toUpperCase() === 'ANULADO') {
            return Swal.fire({
                icon: 'warning',
                title: 'Venta anulada',
                text: 'No se puede reasignar transporte a un ticket ANULADO (Nota de Crédito).',
                customClass: { popup: 'rounded-[2rem]' }
            });
        }

        let activeDrivers = [];
        try {
            const res = await DeliveryService.getDrivers();
            const freshDrivers = res.data || [];
            setDrivers(freshDrivers);
            activeDrivers = freshDrivers.filter(d => String(d.status || 'ACTIVO').toUpperCase() === 'ACTIVO');
        } catch (e) {
            console.error('Error cargando motorizados activos:', e);
            activeDrivers = (drivers || []).filter(d => String(d.status || 'ACTIVO').toUpperCase() === 'ACTIVO');
        }

        const currentDriverId = String(order?.delivery_info?.driver_id || '');
        const candidates = activeDrivers.filter(d => String(d.id) !== currentDriverId);

        if (candidates.length === 0) {
            return Swal.fire({
                icon: 'info',
                title: 'Sin reemplazos activos',
                text: 'Registra o activa otro transportista en Directorio General → Transporte para reasignar.',
                customClass: { popup: 'rounded-[2rem]' }
            });
        }

        const optionsHtml = candidates
            .map(d => `<option value="${d.id}">${d.name}${d.vehicle_info ? ` (${d.vehicle_info})` : ''}</option>`)
            .join('');

        const { value } = await Swal.fire({
            title: `Reasignar Ticket #${saleId}`,
            html: `
                <div class="text-left font-sans space-y-3 mt-2">
                    <p class="text-xs text-slate-500">Actual: <b>${order?.delivery_info?.driver_name || 'POR ASIGNAR'}</b></p>
                    <div>
                        <label class="block text-[10px] font-black text-slate-500 uppercase mb-1">Nuevo motorizado activo *</label>
                        <select id="reassign-driver-select" class="w-full border border-slate-200 rounded-xl p-2.5 text-sm font-bold text-slate-700">${optionsHtml}</select>
                    </div>
                    <div>
                        <label class="block text-[10px] font-black text-slate-500 uppercase mb-1">Motivo (opcional)</label>
                        <input id="reassign-reason-input" class="w-full border border-slate-200 rounded-xl p-2.5 text-sm" placeholder="Ej: Avería en moto, cambio de ruta..." />
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: 'Confirmar reasignación',
            cancelButtonText: 'Cancelar',
            buttonsStyling: false,
            customClass: {
                popup: 'rounded-[2rem] p-6 shadow-2xl',
                actions: 'flex gap-3 w-full mt-5',
                confirmButton: 'flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 rounded-xl',
                cancelButton: 'flex-1 bg-slate-100 text-slate-600 hover:bg-slate-200 font-bold py-3 rounded-xl'
            },
            preConfirm: () => ({
                driver_id: document.getElementById('reassign-driver-select').value,
                reason: document.getElementById('reassign-reason-input').value.trim()
            })
        });

        if (!value?.driver_id) return;

        try {
            Swal.fire({
                title: '',
                html: '<span class="text-sm font-bold text-slate-500 animate-pulse">Reasignando transporte...</span>',
                allowOutsideClick: false,
                background: 'transparent',
                backdrop: 'rgba(255,255,255,0.8)',
                didOpen: () => Swal.showLoading(),
                customClass: { popup: 'shadow-none border-0' }
            });
            await DeliveryService.reassignDriver(saleId, value);
            await fetchDeliveries();
            if (onGlobalUpdate) onGlobalUpdate();
            Swal.fire({ icon: 'success', title: 'Transporte reasignado', timer: 1600, showConfirmButton: false, customClass: { popup: 'rounded-[2rem]' } });
        } catch (err) {
            Swal.fire({
                icon: 'error',
                title: 'No se pudo reasignar',
                text: err.response?.data?.message || 'Error de conexión.',
                customClass: { popup: 'rounded-[2rem]' }
            });
        }
    };

    return { deliveries, drivers, isLoading, fetchDeliveries, fetchDrivers, changeStatus, reassignDriver };
};