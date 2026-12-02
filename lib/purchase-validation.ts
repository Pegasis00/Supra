type PurchaseLineInput = {
  description?: string | null; quantity: number | null; unit_rate: number | null;
  discount?: number | null; gst_rate?: number | null;
};

export function validatePurchaseLines(lines: PurchaseLineInput[]): string | null {
  if (!lines.length) return 'Add at least one purchase item.';
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index], prefix = `Line ${index + 1}: `;
    if (!line.description?.trim()) return prefix + 'enter a description.';
    if (line.quantity == null || !Number.isFinite(line.quantity) || line.quantity <= 0)
      return prefix + 'enter a quantity greater than zero.';
    if (line.unit_rate == null || !Number.isFinite(line.unit_rate) || line.unit_rate < 0)
      return prefix + 'enter a non-negative rate.';
    const discount = line.discount ?? 0, gst = line.gst_rate ?? 0;
    if (!Number.isFinite(discount) || discount < 0 || discount > 100)
      return prefix + 'enter a discount between 0% and 100%.';
    if (!Number.isFinite(gst) || gst < 0 || gst > 28)
      return prefix + 'enter GST between 0% and 28%.';
  }
  return null;
}
