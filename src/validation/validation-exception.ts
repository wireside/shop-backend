import { BadRequestException, ParseUUIDPipe } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

const invalidRequest = 'Проверьте формат запроса.';
const priority = ['isString', 'isInt', 'isArray', 'isObject', 'minLength', 'maxLength', 'min', 'max', 'arrayMinSize', 'arrayMaxSize'];

function messagesFor(error: ValidationError, path: string[] = []): string[] {
  const location = [...path, error.property];
  if (!error.constraints) {
    return (error.children ?? []).flatMap(child => messagesFor(child, location));
  }

  const constraints = error.constraints;
  if ('whitelistValidation' in constraints) return ['Удалите неизвестные поля из запроса.'];
  if ('unknownValue' in constraints) return [invalidRequest];

  const message = priority.map(rule => constraints[rule]).find(Boolean) ?? Object.values(constraints).find(Boolean);
  if (!message || !/[а-яё]/i.test(message)) return [invalidRequest];
  if (location[0] === 'variants' && /^[0-9]+$/.test(location[1] ?? '')) {
    return [`Вариант ${Number(location[1]) + 1}. ${message}`];
  }
  return [message];
}

export function invalidInput(errors: ValidationError[]) {
  const messages = [...new Set(errors.flatMap(error => messagesFor(error)))];
  return new BadRequestException(messages.length ? messages : [invalidRequest]);
}

export const uuidParamPipe = new ParseUUIDPipe({
  exceptionFactory: () => new BadRequestException('Некорректный идентификатор записи.'),
});
