import type { UserRole } from './auth';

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
}

const ALL_CAPABILITIES: RoleCapabilities = {
  createProject: true,
  deleteProject: true,
  createDirection: true,
  deleteTask: true,
  manageUsers: true,
  viewAudit: true,
  manageDirections: true,
  reopenProject: true,
  backup: true,
};

const ROLE_CAPABILITIES: Record<UserRole, RoleCapabilities> = {
  admin: ALL_CAPABILITIES,
  developer: {
    createProject: true,
    deleteProject: true,
    createDirection: true,
    deleteTask: true,
    manageUsers: false,
    viewAudit: false,
    manageDirections: false,
    reopenProject: false,
    backup: false,
  },
  engineer: {
    createProject: true,
    deleteProject: false,
    createDirection: false,
    deleteTask: true,
    manageUsers: false,
    viewAudit: false,
    manageDirections: false,
    reopenProject: false,
    backup: false,
  },
  shift: {
    createProject: false,
    deleteProject: false,
    createDirection: false,
    deleteTask: false,
    manageUsers: false,
    viewAudit: false,
    manageDirections: false,
    reopenProject: false,
    backup: false,
  },
};

export function getRoleCapabilities(role: UserRole): RoleCapabilities {
  return ROLE_CAPABILITIES[role] ?? ROLE_CAPABILITIES.shift;
}
