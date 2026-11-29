// src/types/auth.ts
// User roles, managed accounts, and sector permissions definitions

export type UserRole = 'admin' | 'editor' | 'viewer';

export interface ManagedUser {
  id: string;
  username: string;
  email?: string;
  displayName: string;
  password: string;
  role: UserRole;
  sector: string; // 'ALL' or primary geographic sector (backward compatibility)
  allowedSectors: string[]; // ['ALL'] or specific execution sectors assigned to this user
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthUser {
  id: string;
  username: string;
  email?: string;
  displayName: string;
  sector: string; // e.g., 'ALL' or primary sector
  allowedSectors: string[]; // ['ALL'] or assigned execution sectors
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  role: UserRole;
  permissions: string[];
  plainPassword?: string;
  token?: string;
  loginTime?: string;
}

export interface DemoAccount {
  username: string;
  displayName: string;
  plainPassword: string;
  sector: string;
  role: UserRole;
  description: string;
  tagColor: string;
}
