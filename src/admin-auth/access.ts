export const employeeRoles = ['super_user', 'admin', 'employee'] as const;
export const staffRoles = ['admin', 'employee'] as const;
export const staffPermissions = ['manage_products', 'manage_releases'] as const;
export const adminPermissions = [...staffPermissions, 'manage_staff'] as const;

export type EmployeeRole = typeof employeeRoles[number];
export type StaffRole = typeof staffRoles[number];
export type StaffPermission = typeof staffPermissions[number];
export type AdminPermission = typeof adminPermissions[number];

export function employeeIdentity(employee: {
  id: string;
  email: string;
  role: EmployeeRole;
  permissions: StaffPermission[];
}) {
  const { id, email, role, permissions } = employee;
  return { id, email, role, permissions: role === 'employee' ? permissions : [...adminPermissions] };
}
