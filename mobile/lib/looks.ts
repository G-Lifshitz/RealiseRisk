export const LOOKS = ['tabloid', 'receipts'] as const;
export type LookId = (typeof LOOKS)[number];
