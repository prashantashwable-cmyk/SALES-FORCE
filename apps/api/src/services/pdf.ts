import PDFDocument from 'pdfkit';
import { formatINR, formatBps } from '@aiec/shared';

interface QuotationPdfInput {
  quotation: any;
  version: any;
  items: any[];
  account: any;
  site: any | null;
  org: any;
}

// pdfkit's built-in Helvetica has no ₹ glyph; use "Rs." in the PDF.
const inr = (p: number) => formatINR(p).replace('₹', 'Rs. ');

/** Customer-facing quotation PDF. Never contains internal cost or margin. */
export function renderQuotationPdf({ quotation: q, version: v, items, account, site, org }: QuotationPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${q.number} v${v.versionNo}`, Author: org?.name ?? 'AIEC' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const navy = '#0f2a4a';
    doc.fillColor(navy).fontSize(18).font('Helvetica-Bold').text(org?.name ?? 'ALL INDIA ELEVATORS COMPANY');
    doc.fontSize(9).font('Helvetica').fillColor('#444').text([org?.address, org?.city, org?.state].filter(Boolean).join(', '));
    if (org?.gstin) doc.text(`GSTIN: ${org.gstin}`);
    doc.moveDown(0.8);
    doc.fillColor(navy).fontSize(14).font('Helvetica-Bold').text(`QUOTATION ${q.number}  (Revision ${v.versionNo})`);
    doc.fontSize(9).font('Helvetica').fillColor('#222')
      .text(`Date: ${new Date(v.createdAt).toLocaleDateString('en-IN')}    Valid until: ${q.validUntil ?? '—'}`);
    doc.moveDown(0.6);

    doc.font('Helvetica-Bold').text('Customer');
    doc.font('Helvetica').text(account?.name ?? '');
    if (account?.billingAddress) doc.text(account.billingAddress);
    if (account?.gstin) doc.text(`GSTIN: ${account.gstin}`);
    if (site) { doc.moveDown(0.3).font('Helvetica-Bold').text('Site'); doc.font('Helvetica').text(`${site.name}, ${site.address}`); }
    doc.moveDown(0.6);

    const sp = v.specs ?? {};
    doc.font('Helvetica-Bold').text('Elevator specification');
    doc.font('Helvetica').text([
      `Category: ${sp.elevatorCategory ?? '—'}`, `Lifts: ${sp.liftCount ?? 1}`, `Floors/Stops: ${sp.floors ?? '—'} / ${sp.stops ?? '—'}`,
      sp.capacityKg ? `Capacity: ${sp.capacityKg} kg` : null, sp.passengers ? `Passengers: ${sp.passengers}` : null, sp.speedMps ? `Speed: ${sp.speedMps} m/s` : null,
      sp.doorConfiguration ? `Doors: ${sp.doorConfiguration}` : null, sp.operation ? `Operation: ${sp.operation}` : null, sp.finish ? `Finish: ${sp.finish}` : null,
    ].filter(Boolean).join('   ·   '));
    doc.moveDown(0.8);

    // Line items table
    const cols = [48, 260, 300, 380, 430, 547];
    const header = ['Description', 'Qty', 'Unit price', 'GST', 'Amount'];
    let y = doc.y;
    doc.rect(48, y - 2, 499, 16).fill('#eef2f7');
    doc.fillColor(navy).font('Helvetica-Bold').fontSize(9);
    header.forEach((h, i) => doc.text(h, cols[i] + 2, y + 2, { width: cols[i + 1] - cols[i] - 4, align: i === 0 ? 'left' : 'right' }));
    y += 18;
    doc.font('Helvetica').fillColor('#222');
    for (const it of items) {
      const h = Math.max(14, doc.heightOfString(it.description, { width: cols[1] - cols[0] - 4 }) + 4);
      if (y + h > 760) { doc.addPage(); y = 48; }
      doc.text(it.description, cols[0] + 2, y, { width: cols[1] - cols[0] - 4 });
      doc.text(`${Number(it.qty)} ${it.unit ?? ''}`.trim(), cols[1] + 2, y, { width: cols[2] - cols[1] - 4, align: 'right' });
      doc.text(inr(it.unitPrice), cols[2] + 2, y, { width: cols[3] - cols[2] - 4, align: 'right' });
      doc.text(formatBps(it.taxRateBps), cols[3] + 2, y, { width: cols[4] - cols[3] - 4, align: 'right' });
      doc.text(inr(it.taxable), cols[4] + 2, y, { width: cols[5] - cols[4] - 4, align: 'right' });
      y += h;
      doc.moveTo(48, y).lineTo(547, y).strokeColor('#e3e7ee').stroke();
      y += 2;
    }
    const totals: [string, string][] = [
      ['Subtotal', inr(v.subtotal)],
      ['Discount', `- ${inr(v.headerDiscount)}`],
      ['GST', inr(v.taxTotal)],
      ['Grand total', inr(v.grandTotal)],
    ];
    y += 6;
    for (const [label, value] of totals) {
      doc.font(label === 'Grand total' ? 'Helvetica-Bold' : 'Helvetica').text(label, 330, y, { width: 100, align: 'right' }).text(value, 430, y, { width: 115, align: 'right' });
      y += 14;
    }
    doc.y = y + 8;
    doc.x = 48;

    doc.font('Helvetica-Bold').text('Payment schedule');
    doc.font('Helvetica');
    for (const m of (v.paymentSchedule ?? []) as any[]) doc.text(`• ${m.name}: ${(m.percentageBps / 100).toFixed(0)}%${m.dueDays ? ` (within ${m.dueDays} days)` : ''}`);
    const terms = v.terms ?? {};
    for (const [k, label] of [['delivery', 'Delivery'], ['warranty', 'Warranty'], ['exclusions', 'Exclusions'], ['commercial', 'Commercial conditions']] as const) {
      if (terms[k]) { doc.moveDown(0.4).font('Helvetica-Bold').text(label); doc.font('Helvetica').text(terms[k]); }
    }
    doc.moveDown(1);
    doc.fontSize(7.5).fillColor('#666').text('This quotation is a commercial offer. Technical suitability of the site is subject to review by an authorised engineer; statutory approvals and inspections are obtained from the competent authority and are not represented by this document.');
    doc.end();
  });
}
