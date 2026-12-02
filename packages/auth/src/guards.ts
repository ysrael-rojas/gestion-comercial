import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import type { AppAbility, AppAction, AppSubject } from './abilities.js';

export interface RequiredAbilityRule {
  action: AppAction;
  subject: AppSubject;
}

export const CHECK_ABILITIES_KEY = 'check_abilities';

export const CheckAbilities = (...rules: RequiredAbilityRule[]) =>
  SetMetadata(CHECK_ABILITIES_KEY, rules);

export interface RequestWithAbility {
  appAbility?: AppAbility;
}

@Injectable()
export class AbilitiesGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const handlerRules = Reflect.getMetadata(CHECK_ABILITIES_KEY, context.getHandler()) as
      | RequiredAbilityRule[]
      | undefined;
    const classRules = Reflect.getMetadata(CHECK_ABILITIES_KEY, context.getClass()) as
      | RequiredAbilityRule[]
      | undefined;

    const rules = [...(classRules ?? []), ...(handlerRules ?? [])];
    if (rules.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithAbility>();
    const ability = request.appAbility;
    if (!ability) {
      throw new ForbiddenException('No tienes permisos para acceder a este recurso.');
    }

    const allowed = rules.every((rule) => ability.can(rule.action, rule.subject));
    if (!allowed) {
      throw new ForbiddenException('Tu perfil no tiene permiso para realizar esta acción.');
    }

    return true;
  }
}
