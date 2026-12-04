import {
  EmailLayout, Heading, Paragraph, PrimaryButton, Card, DetailRows, OrderItems, OrderSummary, ShippingInformation,
  Notice, textEmail, textItems, textTotals, textAddress, formatMoney,
} from './components.js';

/**
 * Alerts to the store owner's inbox. Written for the team, not the customer:
 * who, what, how they paid, and a button straight into the admin portal.
 */

const customerRows = (vm) => [
  ['Customer', vm.customerName],
  ['Email', vm.customerEmail],
  ['Phone', vm.shippingAddress?.phone],
];

export function storeNewOrderEmail(vm) {
  const paid = vm.payment.statusLabel;
  const subject = `New order #${vm.orderNumber} · ${formatMoney(vm.totals.total)} · ${vm.payment.methodLabel}`;
  const html = EmailLayout({
    title: subject,
    preheader: `${vm.customerName || 'A customer'} placed an order for ${formatMoney(vm.totals.total)}.`,
    body: [
      Heading('New order received'),
      Card('', DetailRows([
        ['Order number', `#${vm.orderNumber}`, { bold: true }],
        ['Placed', vm.orderDate],
        ['Payment', `${vm.payment.methodLabel} · ${paid}`],
        ['Total', formatMoney(vm.totals.total), { bold: true }],
        ...customerRows(vm),
      ])),
      OrderItems(vm.items),
      OrderSummary(vm.totals),
      ShippingInformation(vm.shippingAddress),
      PrimaryButton({ href: vm.adminUrl, label: 'Open in admin' }),
    ].join(''),
  });
  const text = textEmail([
    `New order #${vm.orderNumber}`, '',
    `Placed: ${vm.orderDate}`,
    `Payment: ${vm.payment.methodLabel} · ${paid}`,
    `Customer: ${vm.customerName}${vm.customerEmail ? ` <${vm.customerEmail}>` : ''}`, '',
    textItems(vm.items), '', textTotals(vm.totals), '',
    'Ship to:', textAddress(vm.shippingAddress), '',
    `Open in admin: ${vm.adminUrl}`,
  ]);
  return { subject, html, text };
}

export function storeOrderCancelledEmail(vm) {
  const subject = `Order #${vm.orderNumber} cancelled by customer`;
  const reason = vm.cancellation?.reason;
  const html = EmailLayout({
    title: subject,
    preheader: `${vm.customerName || 'The customer'} cancelled an order of ${formatMoney(vm.totals.total)}.`,
    body: [
      Heading('Order cancelled by the customer'),
      Paragraph('Stock has been put back automatically. Do not ship this order.'),
      Card('', DetailRows([
        ['Order number', `#${vm.orderNumber}`, { bold: true }],
        ['Placed', vm.orderDate],
        ['Payment', `${vm.payment.methodLabel} · ${vm.payment.statusLabel}`],
        ['Total', formatMoney(vm.totals.total), { bold: true }],
        ['Reason', reason],
        ...customerRows(vm),
      ])),
      OrderItems(vm.items),
      PrimaryButton({ href: vm.adminUrl, label: 'Open in admin' }),
    ].join(''),
  });
  const text = textEmail([
    `Order #${vm.orderNumber} was cancelled by the customer.`, 'Stock has been put back. Do not ship this order.', '',
    `Total: ${formatMoney(vm.totals.total)} (${vm.payment.methodLabel} · ${vm.payment.statusLabel})`,
    reason ? `Reason: ${reason}` : null,
    `Customer: ${vm.customerName}`, '',
    textItems(vm.items), '',
    `Open in admin: ${vm.adminUrl}`,
  ]);
  return { subject, html, text };
}

export function storeReturnRequestedEmail(vm) {
  const subject = `Return requested · ${vm.returnNumber} for order #${vm.orderNumber}`;
  const html = EmailLayout({
    title: subject,
    preheader: `${vm.customerName || 'A customer'} wants to return ${vm.units} item(s) worth ${formatMoney(vm.itemsTotal)}.`,
    body: [
      Heading('New return request'),
      Paragraph('Review it in the admin portal and approve or reject it.'),
      Card('', DetailRows([
        ['Return number', vm.returnNumber, { bold: true }],
        ['Order number', `#${vm.orderNumber}`],
        ['Reason', vm.reasonLabel],
        ['Items value', formatMoney(vm.itemsTotal), { bold: true }],
        ['Photos', vm.photoCount ? String(vm.photoCount) : 'None'],
        ...customerRows(vm),
      ])),
      vm.note ? Notice(`Customer note: ${vm.note}`, 'info') : '',
      OrderItems(vm.items, { title: 'Items to return' }),
      PrimaryButton({ href: vm.adminUrl, label: 'Review return' }),
    ].join(''),
  });
  const text = textEmail([
    `New return request ${vm.returnNumber} for order #${vm.orderNumber}`, '',
    `Reason: ${vm.reasonLabel}`,
    vm.note ? `Note: ${vm.note}` : null,
    `Items value: ${formatMoney(vm.itemsTotal)}`,
    `Customer: ${vm.customerName}`, '',
    textItems(vm.items), '',
    `Review return: ${vm.adminUrl}`,
  ]);
  return { subject, html, text };
}

export default { storeNewOrderEmail, storeOrderCancelledEmail, storeReturnRequestedEmail };
