//export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';
export const API_URL = import.meta.env.VITE_API_URL || 'https://bmsposventa.onrender.com/api';
export const IVA_RATE = 0.16;

export const EMOJI_OPTIONS = [
    '🍔', '🍟', '🍕', '🌭', '🌮', '🌯', '🥙', '🧆', '🥪', '🫔', '🍝', '🍜', '🍲', '🥣', '🥗', '🥘', '🍣', '🍤', '🍙', '🍚', '🍛', '🦪', '🍢', '🍡', '🥟', '🥠', '🥡', '🍜', '🫓',
    '🥩', '🥓', '🍗', '🍖', '🥚', '🍳', '🐟', '🦞', '🦀', '🦐', '🦑',
    '🍎', '🍏', '🍊', '🍋', '🍅', '🍆', '🥑', '🥦', '🥬', '🥒', '🌶️', '🫑', '🧅', '🧄', '🍠', '🍄', '🥜', '🌰', '🌽', '🥕', '🥔', '🥐', '🍞', '🥖', '🥨', '🥯', '🧇', '🧀', '🧈', '🥛', '🍼', '🍯', '🥫', '🧂',
    '🍰', '🎂', '🧁', '🥧', '🍫', '🍬', '🍭', '🍮', '🍩', '🍪', '🍦', '🍧', '🍨', '🍿', '🥞',
    '🍉', '🍇', '🍓', '🍈', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝', '🍌', '🍐',
    '🥤', '🧋', '🫖', '☕️', '🍵', '🍾', '🍷', '🍸', '🍹', '🍺', '🍻', '🧃', '💧', '🧊',
    '🧼', '🧻', '🧴', '🪥', '🧽', '🚿', '🛀', '🧸',
    '🎄', '🎅', '🎁', '🎉', '🎈',
    '💻', '🖥️', '⌨️', '🖱️', '🖨️', '📱', '🔋', '🔌', '💡', '💾', '💿', '⏱️', '⌚', '🎙️', '🎧',
    '🏷️', '🛍️', '💸', '📦', '🛠️', '🧹', '🧺', '🛒', '🔑', '🔗', '📍'
];

export const PAYMENT_METHODS = [
    { name: 'Efectivo Ref', currency: 'Ref' },
    { name: 'Efectivo Bs', currency: 'Bs' },
    { name: 'Zelle', currency: 'Ref' },
    { name: 'Donación', currency: 'Ref' },
    { name: 'Crédito', currency: 'Ref' },
    { name: 'Pago Móvil', currency: 'Bs' },
    { name: 'Punto de Venta', currency: 'Bs' },
];

export const METHODS_REQUIRING_REFERENCE = ['Pago Móvil', 'Punto de Venta', 'Zelle'];
