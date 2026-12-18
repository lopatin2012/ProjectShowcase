import fs from 'node:fs';

const ROLE_MATRIX = JSON.parse(
  fs.readFileSync(new URL('../shared/role-matrix.json', import.meta.url), 'utf8'),
);

export const ROLES_DATA = ROLE_MATRIX;
export const ROLE_LABELS = Object.fromEntries(
  ROLE_MATRIX.roles.map((role) => [role.id, role.label]),
);
export const ROLE_CAPABILITIES = ROLE_MATRIX.capabilities;
export const ASSIGNABLE_ROLES = ROLE_MATRIX.roles
  .map((role) => role.id)
  .filter((id) => id !== 'admin');
