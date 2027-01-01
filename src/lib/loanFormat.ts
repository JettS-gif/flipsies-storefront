// Display helpers for financing contracts (amounts in cents; dates as YYYY-MM-DD, shown as calendar days).
export const cents = (c: number) =>
  '$' + (Number(c || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const loanDay = (s: string | null | undefined) =>
  s ? new Date(`${String(s).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
