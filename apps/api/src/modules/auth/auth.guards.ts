import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import * as jwt from 'jsonwebtoken';
import { ENV } from '../../common/config/env';

export interface UserJwtPayload {
  sub: string;
  email: string;
  actorType: 'user';
}

export interface AdminJwtPayload {
  sub: string;
  email: string;
  actorType: 'admin';
  roleCode: string;
  permissions: string[];
}

export interface AuthenticatedUserRequest extends Request {
  authUser: { userId: string; email: string };
  requestId?: string;
}

export interface AuthenticatedAdminRequest extends Request {
  authAdmin: { adminId: string; email: string; roleCode: string; permissions: string[] };
  requestId?: string;
}

export const PERMISSIONS_KEY = 'qashflow:required_permissions';
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

function extractBearer(req: Request): string {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    throw new UnauthorizedException({ code: 'MISSING_TOKEN', message: 'Bearer token required' });
  }
  return header.slice(7).trim();
}

@Injectable()
export class UserAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedUserRequest>();
    const token = extractBearer(req);
    try {
      const decoded = jwt.verify(token, ENV.JWT_ACCESS_SECRET) as UserJwtPayload;
      if (decoded.actorType !== 'user' || !decoded.sub) {
        throw new UnauthorizedException({ code: 'INVALID_TOKEN_SCOPE', message: 'Invalid user token' });
      }
      req.authUser = { userId: decoded.sub, email: decoded.email };
      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException({ code: 'INVALID_OR_EXPIRED_TOKEN', message: 'Invalid or expired token' });
    }
  }
}

@Injectable()
export class AdminAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedAdminRequest>();
    const token = extractBearer(req);
    try {
      const decoded = jwt.verify(token, ENV.JWT_ACCESS_SECRET) as AdminJwtPayload;
      if (decoded.actorType !== 'admin' || !decoded.sub) {
        throw new UnauthorizedException({ code: 'INVALID_ADMIN_TOKEN', message: 'Admin token required' });
      }
      req.authAdmin = {
        adminId: decoded.sub,
        email: decoded.email,
        roleCode: decoded.roleCode,
        permissions: Array.isArray(decoded.permissions) ? decoded.permissions : [],
      };
      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException({ code: 'INVALID_OR_EXPIRED_TOKEN', message: 'Invalid or expired admin token' });
    }
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;
    const req = context.switchToHttp().getRequest<AuthenticatedAdminRequest>();
    const perms = req.authAdmin?.permissions || [];
    const missing = required.filter((p) => !perms.includes(p));
    if (missing.length > 0) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_ADMIN_PERMISSIONS',
        message: `Missing required permissions: ${missing.join(', ')}`,
      });
    }
    return true;
  }
}
