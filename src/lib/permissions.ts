import type { UserRole } from './auth';
import { ROLE_MATRIX } from './roleMatrix';

export { ROLE_MATRIX };

export interface RoleCapabilities {
  createProject: boolean;
  deleteProject: boolean;
  createDirection: boolean;
  deleteTask: boolean;
  manageUsers: boolean;
  viewAudit: boolean;
  manageDirections: boolean;
  reopenProject: boolean;
  backup: boolean;
  manageAnyProject: boolean;
}

export function getRoleCapabilities(role: UserRole): RoleCapabilities {
  return (ROLE_MATRIX.capabilities[role] ??
    ROLE_MATRIX.capabilities.shift) as unknown as RoleCapabilities;
}
