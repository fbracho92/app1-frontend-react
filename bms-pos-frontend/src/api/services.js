import apiClient from './apiClient';


export const ProductService = {
    getAll: () => apiClient.get('/products'),
    create: (data) => apiClient.post('/products', data),
    update: (id, data) => apiClient.put(`/products/${id}`, data),
    delete: (id) => apiClient.delete(`/products/${id}`),
};

export const SaleService = {
    getAll: () => apiClient.get('/sales'),
    getOne: (id) => apiClient.get(`/sales/${id}`),
    create: (data) => apiClient.post('/sales', data),
    
    // 🚨 FASE 2: Actualizado para soportar el objeto con la Nota de Crédito
    // Soporta tanto un string (compatibilidad vieja) como el objeto nuevo
    void: (id, payload) => apiClient.post(`/sales/${id}/void`, typeof payload === 'string' ? { reason: payload } : payload),
    
    payCredit: (id, data) => apiClient.post(`/sales/${id}/pay-credit`, data),

    // 🚨 FASE 5 (SAAS MULTI-MODAL): Nuevo Endpoint para formalizar Notas de Entrega a Facturas
    billDeliveryNote: (id, payload) => apiClient.put(`/sales/${id}/formalizar`, payload),
	
	registerRetention: (id, data) => apiClient.post(`/sales/${id}/retention`, data),
	
	removeRetention: (id) => apiClient.delete(`/sales/${id}/retention`),
};

export const ProviderService = {
    getAll: () => apiClient.get('/providers'),
    create: (data) => apiClient.post('/providers', data),
    update: (id, data) => apiClient.put(`/providers/${id}`, data),
};

export const PurchaseService = {
    create: (data) => apiClient.post('/purchases', data),
};

export const InventoryService = {
    getBatches: (id) => apiClient.get(`/inventory/batches/${id}`),
    getHistory: (id) => apiClient.get(`/inventory/history/${id}`),
    registerMovement: (data) => apiClient.post('/inventory/movement', data),
    processAudit: (data) => apiClient.post('/inventory/audit', data),
    getAuditHistory: () => apiClient.get('/inventory/audits'),
    getAuditDetails: (id) => apiClient.get(`/inventory/audits/${id}`),
};

export const CustomerService = {
    getAll: () => apiClient.get('/customers'),
    // Blindaje: Si query es null, envía string vacío para evitar error 400
    search: (query = '') => apiClient.get(`/customers/search?query=${query}`),
    save: (data) => apiClient.post('/customers', data),
    addInitialBalance: (id, data) => apiClient.post(`/customers/${id}/initial-balance`, data),
};

export const CreditService = {
    getPending: () => apiClient.get('/reports/credit-pending'),
    getGrouped: () => apiClient.get('/reports/credit-grouped'),
    getByCustomer: (id) => apiClient.get(`/credits/customer/${id}`),
    payAll: (customerId, data) => apiClient.post(`/credits/customer/${customerId}/pay-all`, data),
};

export const CashService = {
    getStatus: () => apiClient.get('/cash/current-status'),
    open: (data) => apiClient.post('/cash/open', data),
    close: (data) => apiClient.post('/cash/close', data),
};

export const ReportService = {
    // 🚀 OPTIMIZACIÓN MULTI-CAJA: Se añadió (params = {}) a los reportes que lo soportan en el backend
    getDaily: (params = {}) => apiClient.get('/reports/daily', { params }),
    getRecentSales: (params = {}) => apiClient.get('/reports/recent-sales', { params }),
    getLowStock: () => apiClient.get('/reports/low-stock'),
    getSalesToday: (params = {}) => apiClient.get('/reports/sales-today', { params }),
    // Blindaje: Asegura que params sea al menos un objeto vacío
    getSalesDetail: (params = {}) => apiClient.get('/reports/sales-detail', { params }),
    getInventoryDetail: () => apiClient.get('/reports/inventory-detail'),
    getAnalytics: (params = {}) => apiClient.get('/reports/analytics', { params }),
    getSalesBook: (params = {}) => apiClient.get('/reports/legal/sales-book', { params }),
    getAgedDebt: () => apiClient.get('/reports/legal/aged-debt'),
    getClosings: (params = {}) => apiClient.get('/reports/closings', { params }),
    getConnectivityLogs: () => apiClient.get('/reports/legal/connectivity-logs'),
};

export const AnalyticsService = {
    getGeneral: () => apiClient.get('/reports/analytics'),
};

export const SettingsService = {
    getExchangeRate: () => apiClient.get('/system'),
};

export const HeldOrderService = {
    getAll: () => apiClient.get('/held-orders'),
    save: (data) => apiClient.post('/held-orders', data),
    delete: (id) => apiClient.delete(`/held-orders/${id}`)
};

export const DeliveryService = {
    // Hacemos que getAll apunte a tu ruta existente de drivers
    getAll: () => apiClient.get('/delivery/drivers'), 
    // Nuevas rutas para crear y editar el perfil del transportista
    create: (data) => apiClient.post('/delivery/drivers', data), 
    update: (id, data) => apiClient.put(`/delivery/drivers/${id}`, data),
    
    getDrivers: () => apiClient.get('/delivery/drivers'),
    getActive: () => apiClient.get('/delivery/active'),
    linkSale: (data) => apiClient.post('/delivery/link', data),
    updateStatus: (id, status) => apiClient.put(`/delivery/${id}/status`, { status }),
    reassignDriver: (id, payload) => apiClient.put(`/delivery/${id}/reassign`, payload),
};
```[cite: 62]

#### 5. Frontend Hook: `src/hooks/useDelivery.js`
Agrega `reassignDriver` (con selector UX PRO de motorizados **ACTIVOS** excluyendo al actual, motivo opcional y refresco automático de `fetchDeliveries` + `onGlobalUpdate`):
```javascript
    const reassignDriver = async (order) => {
        const saleId = order?.sale_id || order?.id;
        if (!saleId) return;

        let activeDrivers = (drivers || []).filter(d => String(d.status || 'ACTIVO').toUpperCase() === 'ACTIVO');
        if (activeDrivers.length === 0) {
            try {
                const res = await DeliveryService.getDrivers();
                activeDrivers = (res.data || []).filter(d => String(d.status || 'ACTIVO').toUpperCase() === 'ACTIVO');
            } catch (e) {
                console.error('Error cargando motorizados activos:', e);
            }
        }

        const currentDriverId = String(order?.delivery_info?.driver_id || '');
        const candidates = activeDrivers.filter(d => String(d.id) !== currentDriverId);

        if (candidates.length === 0) {
            return Swal.fire({
                icon: 'info',
                title: 'Sin reemplazos activos',
                text: 'Registra o activa otro transportista en Directorio General → Transporte para reasignar.'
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
            preConfirm: () => ({
                driver_id: document.getElementById('reassign-driver-select').value,
                reason: document.getElementById('reassign-reason-input').value.trim()
            })
        });

        if (!value?.driver_id) return;

        try {
            Swal.fire({ title: '', html: '<span class="text-sm font-bold text-slate-500">Reasignando transporte...</span>', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
            await DeliveryService.reassignDriver(saleId, value);
            await fetchDeliveries();
            if (onGlobalUpdate) onGlobalUpdate();
            Swal.fire({ icon: 'success', title: 'Transporte reasignado', timer: 1600, showConfirmButton: false });
        } catch (err) {
            Swal.fire({ icon: 'error', title: 'No se pudo reasignar', text: err.response?.data?.message || 'Error de conexión.' });
        }
    };

export const SystemService = {
	// 🌐 Imprenta Digital (Multi-tenant)
    getDigitalConfig: () => apiClient.get('/system/digital/config'),
    updateDigitalConfig: (data) => apiClient.put('/system/digital/config', data),
    testDigitalConnection: (data = {}) => apiClient.post('/system/digital/test-connection', data),
	
    getSequences: () => apiClient.get('/system/sequences'),
    updateSequence: (data) => apiClient.put('/system/sequences', data),
    
    // 🚨 [NUEVO] Puente para enviar las configuraciones generales a la BD
    updateSettings: (data) => apiClient.put('/system/settings', data),
    getSettings: () => apiClient.get('/system/settings'),
    
    // 🚨 [NUEVO] Conexión Multi-Estación
    getRegisters: () => apiClient.get('/system/registers'),
    updateRegister: (id, data) => apiClient.put(`/system/registers/${id}`, data),
    createRegister: (data) => apiClient.post('/system/registers', data),

    // 🚨 PUENTE DE COMPATIBILIDAD FRONTEND: Evita que el modal falle si se llama desde SystemService
    billDeliveryNote: (id, payload) => apiClient.put(`/sales/${id}/formalizar`, payload)
};

export const AuthService = {
    // 🛡️ Enviar credenciales para iniciar sesión
    login: (credentials) => apiClient.post('/auth/login', credentials),
    
    // 🛡️ (Futuro) Solicitud de recuperación de clave
    recoverPassword: (email) => apiClient.post('/auth/recover', { email }),
    
    // 🚨 [NUEVO] Métodos para el Flujo de Recuperación de Contraseña
    forgotPassword: (data) => apiClient.post('/auth/forgot-password', data),
    resetPassword: (data) => apiClient.post('/auth/reset-password', data)
};

export const SaasService = {
	resendInvoiceNotice: (invoiceId) => apiClient.post(`/master/invoices/${invoiceId}/notify`),
    getAllTenants: () => apiClient.get('/master/tenants'),
    createTenant: (data) => apiClient.post('/master/tenants', data),
    renewLicense: (id, data) => apiClient.put(`/master/tenants/${id}/renew`, data),
    toggleSuspension: (id, suspender) => apiClient.put(`/master/tenants/${id}/suspend`, { suspender }),
    // 🚨 NUEVO: Servicio para actualizar la personalización del inquilino
    updateTenant: (id, data) => apiClient.put(`/master/tenants/${id}`, data),
    
    // 🚨 NUEVOS SERVICIOS FINANCIEROS Y AUDITORÍA SAAS
    getAllInvoices: () => apiClient.get('/master/invoices'),
    createInvoice: (data) => apiClient.post('/master/invoices', data),
    registerPayment: (invoiceId, data) => apiClient.post(`/master/invoices/${invoiceId}/pay`, data),
    getAuditLogs: () => apiClient.get('/master/audit-logs')
};
