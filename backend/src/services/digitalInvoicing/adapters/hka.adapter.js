if (!invoice.customerEmail || !invoice.customerEmail.includes('@')) {
  throw new Error('La imprenta digital requiere un correo electrónico válido del cliente (actualiza la ficha del cliente).');
}