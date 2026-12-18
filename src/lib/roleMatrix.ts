import roleMatrixData from '../../shared/role-matrix.json';

export type RoleId = 'admin' | 'head' | 'direction_lead' | 'developer' | 'engineer' | 'shift';

export interface RoleMatrixRow {
  label: string;
  values: Record<RoleId, string>;
}

export interface RoleMatrixData {
  roles: { id: RoleId; label: string; shortLabel: string }[];
  capabilities: Record<RoleId, Record<string, boolean>>;
  matrix: RoleMatrixRow[];
  notes: string[];
}

export const ROLE_MATRIX = roleMatrixData as unknown as RoleMatrixData;

export const ROLE_LABELS = Object.fromEntries(
  ROLE_MATRIX.roles.map((role) => [role.id, role.label]),
) as Record<RoleId, string>;

export const ASSIGNABLE_ROLES = ROLE_MATRIX.roles
  .map((role) => role.id)
  .filter((id): id is Exclude<RoleId, 'admin'> => id !== 'admin');
