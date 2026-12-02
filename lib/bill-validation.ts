type BillLineInput = { description: string; qty: string; rate: string; gst: string };

// Validate raw input before numeric conversion can turn malformed values into zero.
export function validateBillLines(lines: BillLineInput[]): string | null {
  if (!lines.length) return 'Add at least one item.';
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const prefix = `Item ${index + 1}: `;
    if (!line.description.trim()) return prefix + 'enter a description.';
    if (!line.qty.trim() || !Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0)
      return prefix + 'enter a quantity greater than zero.';
    if (!line.rate.trim() || !Number.isFinite(Number(line.rate)) || Number(line.rate) < 0)
      return prefix + 'enter a valid, non-negative rate.';
    if (!line.gst.trim() || !Number.isFinite(Number(line.gst)) || Number(line.gst) < 0 || Number(line.gst) > 28)
      return prefix + 'enter GST between 0 and 28.';
  }
  return null;
}
