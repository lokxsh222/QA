export type UserRole =
  | 'business_analyst'
  | 'ba_lead'
  | 'product_manager'
  | 'program_manager'
  | 'product_owner';

export const USER_ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'business_analyst', label: 'Business Analyst' },
  { value: 'ba_lead', label: 'BA Lead' },
  { value: 'product_manager', label: 'Product Manager' },
  { value: 'program_manager', label: 'Program Manager' },
  { value: 'product_owner', label: 'Product Owner' },
];

export function roleLabel(role: UserRole | string): string {
  return USER_ROLE_OPTIONS.find((o) => o.value === role)?.label ?? 'Business Analyst';
}

/** Roles that may edit any user's execution (when they can see it). */
export function isBaLeadRole(role: string | null | undefined): boolean {
  const n = (role ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return n === 'ba_lead' || n === 'admin';
}
